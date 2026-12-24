#!/usr/bin/env python3
"""Run a CGI script with a working folder whose name can't be looked up, as
some shared hosts do (os.getcwd() fails there, but files in the folder can
still be opened). Used by server_tests.py through `unshare -r`, which gives
the right to chroot without being root:

    unshare -r python3 tests/jail_run.py GAME_FOLDER EMPTY_FOLDER api.cgi

The script runs with GAME_FOLDER as its working folder but EMPTY_FOLDER as
the root, so absolute paths (such as MJ_DB) are inside EMPTY_FOLDER.
"""

import os
import sys
# Everything api.cgi and mjapi.py use must be loaded before the chroot, which
# hides the Python library.
import contextlib, http, json, linecache, math, pathlib, re, secrets, sqlite3, time, traceback, types, urllib.parse  # noqa: E401,F401

game, jail, script = sys.argv[1:4]
os.chdir(game)
os.chroot(jail)
try:
    os.getcwd()
    sys.exit("jail_run: os.getcwd() still works, so this is not a real test")
except FileNotFoundError:
    pass
sys.argv = [script]
code = open(script, encoding="utf-8").read()  # a relative open still works
exec(compile(code, script, "exec"), {"__name__": "__main__", "__file__": script})
