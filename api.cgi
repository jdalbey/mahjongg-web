#!/usr/bin/env python3
"""Mahjongg Solitaire statistics API as a CGI script, for shared web hosting.

The host's web server runs this once per API request; nothing keeps running
between requests. The game's files are served by the web server itself, and
.htaccess sends /api/... here (so /api/players/x arrives as PATH_INFO
/players/x). The rules and the database code are in mjapi.py, which must sit
next to this file.

Settings come from environment variables (set them with SetEnv in .htaccess,
if the host allows it) or from the defaults below:

    MJ_DB           the SQLite file; keep it OUTSIDE the public web folder
                    (default: ~/mahjongg-data/mjstats.sqlite3)
    MJ_WAL          1 to use SQLite's WAL journal (only on a local disk; default 0)
    MJ_RATE         API requests per minute per address (default 120; 0 = no limit)
    MJ_NEW_PLAYERS  new players per hour per address (default 10; 0 = no limit)
"""

import json
import os
import sys
from http import HTTPStatus
from pathlib import Path

sys.dont_write_bytecode = True  # no __pycache__ folder in the public web folder


def script_folder():
    """The folder holding this script. Some shared hosts start CGI scripts in
    a working folder whose name can't be looked up (os.getcwd() fails), while
    files in it can still be opened; then the relative path "." is used."""
    try:
        return Path(__file__).resolve().parent
    except OSError:
        return Path(os.path.dirname(__file__) or ".")


def load_mjapi():
    """Load mjapi.py from this script's folder. When that folder is only known
    as "." (see script_folder), Python's import system would look up the
    working folder and fail, so the file is run into a module directly."""
    if HERE.is_absolute():
        sys.path.insert(0, str(HERE))
        import mjapi
        return mjapi
    import types
    path = HERE / "mjapi.py"
    module = types.ModuleType("mjapi")
    module.__file__ = str(path)
    sys.modules["mjapi"] = module
    exec(compile(path.read_text(encoding="utf-8"), str(path), "exec"), module.__dict__)
    return module


HERE = script_folder()

def default_db():
    """Where the database goes when MJ_DB isn't set: outside the web folder."""
    return Path.home() / "mahjongg-data" / "mjstats.sqlite3"


def reply(status, payload, retry_after=None):
    body = json.dumps(payload).encode()
    out = sys.stdout.buffer
    out.write(f"Status: {int(status)} {HTTPStatus(status).phrase}\r\n".encode())
    if retry_after:
        out.write(f"Retry-After: {retry_after}\r\n".encode())
    out.write(b"Content-Type: application/json; charset=utf-8\r\n")
    out.write(f"Content-Length: {len(body)}\r\n".encode())
    out.write(b"Cache-Control: no-store\r\n")
    out.write(b"X-Content-Type-Options: nosniff\r\n\r\n")
    out.write(body)
    out.flush()


def number(name, default):
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def main():
    try:
        mjapi = load_mjapi()
        App, Store = mjapi.App, mjapi.Store
        env = os.environ
        store = Store(env.get("MJ_DB") or default_db(), wal=env.get("MJ_WAL") == "1")
        app = App(store, HERE, rate=number("MJ_RATE", 120), new_players=number("MJ_NEW_PLAYERS", 10))
        parts = [p for p in env.get("PATH_INFO", "").split("/") if p]
        reply(*app.handle(
            env.get("REQUEST_METHOD", "GET").upper(), parts,
            content_length=env.get("CONTENT_LENGTH"),
            read_body=sys.stdin.buffer.read,
            origin=env.get("HTTP_ORIGIN"),
            host=env.get("HTTP_HOST"),
            address=env.get("REMOTE_ADDR", "unknown"),
        ))
    except Exception as e:  # e.g. the database folder can't be created: still answer in JSON
        print(f"api.cgi: {e!r}", file=sys.stderr)  # goes to the host's error log
        reply(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Server error."})


if __name__ == "__main__":
    main()
