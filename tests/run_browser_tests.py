#!/usr/bin/env python3
"""Run the browser test pages (model-tests.html and ui-tests.html) in headless
Chromium, in real time, and print the results.

    python3 tests/run_browser_tests.py [--browser chromium] [--cgi]

It starts its own copy of server.py on a free port with a throwaway database,
(with --cgi: api.cgi behind tests/cgi_host.py, as on a shared host)
so your real statistics are never touched. Each page reports its result in
its title ("DONE: n passed, m failed | FAILED: ..."), which this script reads
through Chromium's debugging port (plain HTTP, no extra packages needed).

Why not chromium --dump-dom? That saves the page as soon as it loads, unless
the browser's simulated clock (--virtual-time-budget) is used, and the
simulated clock does not keep time with Web Workers, which Is Winnable? uses.
"""

import argparse
import json
import shutil
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = [("model-tests.html", 180), ("ui-tests.html", 240)]  # (page, time limit in seconds)


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def wait_until(fn, seconds, step=0.25):
    end = time.time() + seconds
    while time.time() < end:
        try:
            value = fn()
            if value:
                return value
        except OSError:
            pass
        time.sleep(step)
    return None


def run_page(browser, url, limit, tmp):
    port = free_port()
    profile = tempfile.mkdtemp(dir=tmp)
    proc = subprocess.Popen(
        [browser, "--headless", "--disable-gpu", "--no-sandbox", "--no-first-run",
         f"--remote-debugging-port={port}", f"--user-data-dir={profile}",
         "--window-size=1200,900", url],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )

    def title():
        with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=2) as r:
            for target in json.load(r):
                if target.get("type") == "page" and target.get("url", "").startswith(url):
                    t = target.get("title", "")
                    return t if t.startswith("DONE:") else None
        return None

    try:
        return wait_until(title, limit)
    finally:
        proc.terminate()
        try:
            proc.wait(10)
        except subprocess.TimeoutExpired:
            proc.kill()


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--browser", default=shutil.which("chromium") or shutil.which("chromium-browser")
                        or shutil.which("google-chrome") or "chromium")
    parser.add_argument("--cgi", action="store_true",
                        help="test against api.cgi behind a stand-in for a shared host's web server")
    args = parser.parse_args()

    with tempfile.TemporaryDirectory() as tmp:
        port = free_port()
        db = str(Path(tmp) / "test.sqlite3")
        command = ([str(ROOT / "tests" / "cgi_host.py"), "--port", str(port), "--db", db] if args.cgi else
                   [str(ROOT / "server.py"), "--port", str(port), "--db", db, "--serve-tests"])
        server = subprocess.Popen(
            [sys.executable, *command, "--rate", "0", "--new-players", "0"],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        ok = True
        try:
            base = f"http://127.0.0.1:{port}"
            wait_until(lambda: urllib.request.urlopen(base + "/", timeout=2).status == 200, 10)
            for page, limit in PAGES:
                started = time.time()
                result = run_page(args.browser, f"{base}/tests/{page}", limit, tmp)
                secs = round(time.time() - started)
                if result is None:
                    print(f"{page}: no result within {limit} seconds")
                    ok = False
                    continue
                summary, _, failures = result.partition(" | FAILED: ")
                print(f"{page}: {summary[6:]}  ({secs} s)")
                for f in failures.split(" | ") if failures else []:
                    print(f"    FAIL  {f}")
                if failures:
                    ok = False
        finally:
            server.terminate()
            server.wait(5)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
