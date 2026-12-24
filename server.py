#!/usr/bin/env python3
"""Mahjongg Solitaire stand-alone web server: serves the game and its
statistics API. Use it to play on your own computer, for the tests, or on a
server where you can run a long-lived program (a VPS). On shared hosting use
api.cgi instead. The API code lives in api.cgi, and this server loads it
from there, so both answer every request the same way.

Run from anywhere:
    python3 server.py                      # http://127.0.0.1:8000/
    python3 server.py --host 0.0.0.0       # reachable from other machines
    python3 server.py --port 8765 --db /tmp/test.sqlite3
    python3 server.py --behind-proxy       # behind Caddy or nginx on this machine

Only the game's own files are served (see ALLOWED_FILES and ALLOWED_DIRS);
the tests/ folder only with --serve-tests. API requests are limited per
address (--rate, --new-players; 0 turns a limit off). See API.md for the API.

Uses only the Python standard library. Statistics are kept in an SQLite file,
by default data/mjstats.sqlite3 next to this script.
"""

import argparse
import importlib.util
import json
import sys
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from importlib.machinery import SourceFileLoader
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
DEFAULT_DB = ROOT / "data" / "mjstats.sqlite3"


def load_api():
    """The API code from api.cgi (a Python file without the .py ending)."""
    loader = SourceFileLoader("mjapi", str(ROOT / "api.cgi"))
    module = importlib.util.module_from_spec(importlib.util.spec_from_loader("mjapi", loader))
    loader.exec_module(module)
    return module


api = load_api()

# The only files served: these at the top of the game folder, and anything
# inside these folders (the tests folder too with --serve-tests). Of the
# folders, only those in LISTED_DIRS show a file listing. Everything else,
# such as server.py, data/, .git and the documents, is "404 File not found".
ALLOWED_FILES = {"index.html", "help.html", "style.css"}
ALLOWED_DIRS = {"js", "tiles", "images", "backgrounds"}
LISTED_DIRS = {"backgrounds"}
TEST_DIR = "tests"
BLOCKED_SUFFIXES = {".py", ".pyc", ".cgi", ".sqlite3", ".sqlite3-wal", ".sqlite3-shm", ".sqlite3-journal", ".db"}

REQUEST_TIMEOUT = 30          # seconds a connection may sit idle before it is dropped


class Handler(SimpleHTTPRequestHandler):
    app = None  # set in main()
    server_version = "MJServer"
    sys_version = ""                 # don't announce the Python version
    timeout = REQUEST_TIMEOUT        # drop connections that stall (slowloris)
    serve_tests = False              # --serve-tests
    behind_proxy = False             # --behind-proxy

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        # Files: the browser may keep a copy but must check it is current on
        # every load (a cheap "304 Not Modified" when unchanged). Without this,
        # browsers can reuse old copies of the scripts after an update and the
        # game fails to start.
        if self.api_parts() is None:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def api_parts(self):
        """The path split into parts after /api/, or None if it is not an API path."""
        path = urlparse(self.path).path
        if path != "/api" and not path.startswith("/api/"):
            return None
        return [unquote(p) for p in path.split("/")[2:] if p]

    def client_address_text(self):
        """The visitor's address. Behind a proxy, the last X-Forwarded-For
        entry, which the proxy on this machine adds itself."""
        if self.behind_proxy:
            last = self.headers.get("X-Forwarded-For", "").split(",")[-1].strip()
            if last:
                return last
        return self.client_address[0]

    def run_api(self, method, parts):
        status, payload, retry_after = self.app.handle(
            method, parts,
            content_length=self.headers.get("Content-Length"),
            read_body=self.rfile.read,
            origin=self.headers.get("Origin"),
            host=self.headers.get("Host"),
            address=self.client_address_text(),
        )
        body = json.dumps(payload).encode()
        self.send_response(status)
        if retry_after:
            self.send_header("Retry-After", str(retry_after))
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def is_blocked(self):
        """True unless the path is one of the game's own files (see ALLOWED_FILES)."""
        raw = self.path.split("?", 1)[0].split("#", 1)[0]
        parts = [p for p in unquote(raw).split("/") if p]
        if any(p.startswith(".") or "\\" in p or "\0" in p for p in parts):
            return True
        if not parts:
            return False  # the game page
        top = parts[0]
        if len(parts) == 1 and top in ALLOWED_FILES:
            return False
        folders = ALLOWED_DIRS | ({TEST_DIR} if self.serve_tests else set())
        if top not in folders:
            return True
        if len(parts) == 1:  # the folder itself: a file listing
            return top not in LISTED_DIRS and not (self.serve_tests and top == TEST_DIR)
        return any(parts[-1].endswith(s) for s in BLOCKED_SUFFIXES)

    def do_GET(self):
        parts = self.api_parts()
        if parts is not None:
            return self.run_api("GET", parts)
        if self.is_blocked():
            return self.send_error(HTTPStatus.NOT_FOUND, "File not found")
        return super().do_GET()

    def do_HEAD(self):
        if self.api_parts() is not None or self.is_blocked():
            return self.send_error(HTTPStatus.NOT_FOUND, "File not found")
        return super().do_HEAD()

    def do_POST(self):
        parts = self.api_parts()
        if parts is None:
            return self.run_api("POST", ["-"])  # a JSON "Not found."
        return self.run_api("POST", parts)


    def other_method(self):
        if self.api_parts() is None:
            return self.send_error(HTTPStatus.NOT_IMPLEMENTED)
        return self.run_api(self.command, self.api_parts())  # a JSON 405

    do_PUT = do_DELETE = do_PATCH = other_method


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128  # the default of 5 refuses connections that arrive together


def main(argv=None):
    parser = argparse.ArgumentParser(description="Serve Mahjongg Solitaire and save players' statistics.")
    parser.add_argument("--host", default="127.0.0.1",
                        help="address to listen on (default 127.0.0.1; use 0.0.0.0 for all)")
    parser.add_argument("--port", type=int, default=8000, help="port (default 8000)")
    parser.add_argument("--db", default=str(DEFAULT_DB), help=f"SQLite file (default {DEFAULT_DB})")
    parser.add_argument("--rate", type=int, default=api.DEFAULT_RATE,
                        help=f"API requests per minute per address (default {api.DEFAULT_RATE}; 0 for no limit)")
    parser.add_argument("--new-players", type=int, default=api.DEFAULT_NEW_PLAYERS,
                        help=f"new players per hour per address (default {api.DEFAULT_NEW_PLAYERS}; 0 for no limit)")
    parser.add_argument("--behind-proxy", action="store_true",
                        help="take the visitor's address from X-Forwarded-For (only behind a proxy on this machine)")
    parser.add_argument("--timeout", type=float, default=REQUEST_TIMEOUT,
                        help=f"seconds an idle connection is kept (default {REQUEST_TIMEOUT})")
    parser.add_argument("--serve-tests", action="store_true",
                        help="also serve the tests/ folder (for the browser tests; never on a public server)")
    args = parser.parse_args(argv)

    Handler.app = api.App(api.Store(args.db), ROOT, rate=args.rate, new_players=args.new_players)
    Handler.behind_proxy = args.behind_proxy
    Handler.serve_tests = args.serve_tests
    Handler.timeout = args.timeout
    server = Server((args.host, args.port), Handler)
    shown = "localhost" if args.host in ("127.0.0.1", "0.0.0.0", "") else args.host
    print(f"Mahjongg running at http://{shown}:{args.port}/  (statistics in {args.db})", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.", file=sys.stderr)
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
