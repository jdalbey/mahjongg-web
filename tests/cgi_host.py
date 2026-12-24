#!/usr/bin/env python3
"""A stand-in for a shared host's Apache, for testing api.cgi on this computer.

Serves the game's files as Apache would with the project's .htaccess
(no folder listings, no .py, .md or database files) and runs api.cgi as a new
process for every /api/... request, with the usual CGI environment.

    python3 tests/cgi_host.py --port 8766 --db /tmp/test.sqlite3 [--rate 0 --new-players 0]

For tests only: never use it as a real server.
"""

import argparse
import os
import subprocess
import sys
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent.parent
DENIED = (".py", ".pyc", ".md", ".txt", ".log", ".db", ".sqlite3", ".sqlite3-wal", ".sqlite3-shm", ".sqlite3-journal")


class Handler(SimpleHTTPRequestHandler):
    env = {}

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def log_message(self, *args):
        pass

    def api_path(self):
        path = urlparse(self.path).path
        if path == "/api" or path.startswith("/api/"):
            return unquote(path[4:])  # PATH_INFO, decoded as Apache does
        return None

    def denied(self):
        parts = [p for p in unquote(urlparse(self.path).path).split("/") if p]
        if any(p.startswith(".") for p in parts) or parts[:1] in (["data"], ["__pycache__"]):
            return True
        if parts and parts[-1].endswith(DENIED):
            return True
        target = ROOT.joinpath(*parts)
        return target.is_dir() and not (target / "index.html").exists()  # Options -Indexes

    def run_cgi(self, method, path_info):
        length = int(self.headers.get("Content-Length") or 0)
        body = self.rfile.read(length) if length else b""
        env = dict(os.environ, **self.env)
        env.update({
            "GATEWAY_INTERFACE": "CGI/1.1", "REQUEST_METHOD": method, "PATH_INFO": path_info,
            "CONTENT_LENGTH": str(length) if length else "", "CONTENT_TYPE": self.headers.get("Content-Type", ""),
            "REMOTE_ADDR": self.client_address[0], "HTTP_HOST": self.headers.get("Host", ""),
            "SCRIPT_NAME": "/api.cgi", "SERVER_PROTOCOL": "HTTP/1.1",
        })
        if self.headers.get("Origin") is not None:
            env["HTTP_ORIGIN"] = self.headers["Origin"]
        else:
            env.pop("HTTP_ORIGIN", None)
        out = subprocess.run([sys.executable, str(ROOT / "api.cgi")], input=body, env=env,
                             capture_output=True, timeout=30).stdout
        head, _, payload = out.partition(b"\r\n\r\n")
        status, headers = 200, []
        for line in head.decode().split("\r\n"):
            name, _, value = line.partition(":")
            if name.lower() == "status":
                status = int(value.split()[0])
            elif name:
                headers.append((name, value.strip()))
        self.send_response(status)
        for name, value in headers:
            self.send_header(name, value)
        self.end_headers()
        self.wfile.write(payload)

    def do_GET(self):
        path_info = self.api_path()
        if path_info is not None:
            return self.run_cgi("GET", path_info)
        if self.denied():
            return self.send_error(HTTPStatus.NOT_FOUND if not self.path.endswith("/") else HTTPStatus.FORBIDDEN)
        return super().do_GET()

    def do_POST(self):
        path_info = self.api_path()
        if path_info is None:
            return self.send_error(HTTPStatus.METHOD_NOT_ALLOWED)
        return self.run_cgi("POST", path_info)

    def do_PUT(self):  # Apache passes any method to the script
        path_info = self.api_path()
        if path_info is None:
            return self.send_error(HTTPStatus.METHOD_NOT_ALLOWED)
        return self.run_cgi("PUT", path_info)

    def end_headers(self):
        if self.api_path() is None:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128


def main():
    p = argparse.ArgumentParser()
    p.add_argument("--port", type=int, default=8766)
    p.add_argument("--db", required=True)
    p.add_argument("--rate", default="0")
    p.add_argument("--new-players", default="0")
    a = p.parse_args()
    Handler.env = {"MJ_DB": a.db, "MJ_RATE": a.rate, "MJ_NEW_PLAYERS": a.new_players}
    print(f"CGI test host at http://127.0.0.1:{a.port}/", flush=True)
    Server(("127.0.0.1", a.port), Handler).serve_forever()


if __name__ == "__main__":
    main()
