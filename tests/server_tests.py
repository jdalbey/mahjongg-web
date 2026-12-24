#!/usr/bin/env python3
"""Tests for server.py and api.cgi. Starts its own servers on free ports with
throwaway databases, so your real statistics are never touched. The API tests
run twice: against server.py, and against api.cgi through tests/cgi_host.py
(a stand-in for a shared host's Apache).

    python3 tests/server_tests.py
"""

import json
import socket
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
passed = failed = 0


def check(name, ok, detail=""):
    global passed, failed
    if ok:
        passed += 1
        print(f"  ok    {name}")
    else:
        failed += 1
        print(f"  FAIL  {name}  {detail}")


def free_port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Client:
    def __init__(self, base):
        self.base = base

    def call(self, method, path, body=None, raw=None, headers=None):
        data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
        req = urllib.request.Request(self.base + path, data=data, method=method, headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=10) as r:
                return r.status, r.headers.get("Content-Type", ""), r.read()
        except urllib.error.HTTPError as e:
            return e.code, e.headers.get("Content-Type", ""), e.read()

    def json(self, method, path, body=None, **kw):
        status, ctype, data = self.call(method, path, body, **kw)
        try:
            return status, json.loads(data)
        except ValueError:
            return status, {"_raw": data[:80], "_type": ctype}


def record(board, result="TRY", **kw):
    r = {"boardNum": board, "result": result, "tilesLeft": 0 if result == "WON" else 40,
         "hints": 1, "undos": 2, "tries": 1, "date": "2026-12-20",
         "duration": 300 if result == "WON" else None}
    r.update(kw)
    return r


def run(c):
    print("Players")
    s, p = c.json("POST", "/api/players", {})
    check("create gives a random ID", s == 201 and p.get("records") == [] and p["id"].count("-") == 2, p)
    pid = p["id"]
    s, p2 = c.json("POST", "/api/players", {})
    check("a second player gets a different ID", s == 201 and p2["id"] != pid)
    s, got = c.json("GET", f"/api/players/{pid}")
    no_saves = {"manual": None, "progress": None}
    check("get an existing player", s == 200 and got == {"id": pid, "records": [], "saves": no_saves, "settings": {"background": None}}, got)
    s, got = c.json("GET", f"/api/players/{pid.upper()}")
    check("IDs ignore case", s == 200 and got["id"] == pid)
    s, got = c.json("GET", "/api/players/nobody-here")
    check("unknown player is 404 JSON", s == 404 and "error" in got)

    print("Records")
    s, got = c.json("POST", f"/api/players/{pid}/records", {"records": [record(5), record(9, "WON")]})
    check("save two records", s == 200 and got == {"saved": 2}, got)
    s, got = c.json("POST", f"/api/players/{pid}/records", {"records": [record(5, tries=2, tilesLeft=20)]})
    check("saving a board again replaces it", s == 200)
    s, got = c.json("GET", f"/api/players/{pid}")
    recs = {r["boardNum"]: r for r in got["records"]}
    check("records come back as saved", recs.get(5) == record(5, tries=2, tilesLeft=20) and recs.get(9) == record(9, "WON"), got)
    s, got = c.json("GET", f"/api/players/{p2['id']}")
    check("players' records are separate", got["records"] == [])
    s, got = c.json("POST", "/api/players/nobody-here/records", {"records": [record(1)]})
    check("saving for an unknown player is 404", s == 404)

    print("Validation")
    bad = [
        ("board 0", record(0)), ("board too big", record(32768)), ("board as text", record("5")),
        ("unknown result", record(1, result="LOST")), ("odd tiles", record(1, tilesLeft=41)),
        ("TRY with 0 tiles", record(1, tilesLeft=0)), ("WON with tiles", record(1, "WON", tilesLeft=10)),
        ("WON without duration", record(1, "WON", duration=None)), ("TRY with duration", record(1, duration=5)),
        ("negative hints", record(1, hints=-1)), ("tries 0", record(1, tries=0)),
        ("true as a number", record(1, undos=True)), ("bad date", record(1, date="20/12/26")),
        ("not an object", 7),
    ]
    for name, r in bad:
        s, got = c.json("POST", f"/api/players/{pid}/records", {"records": [r]})
        check(f"rejects {name}", s == 400 and "error" in got, (s, got))
    s, got = c.json("POST", f"/api/players/{pid}/records", {"records": [record(2), record(3, tries=0)]})
    s2, after = c.json("GET", f"/api/players/{pid}")
    check("one bad record saves none of the batch", s == 400 and 2 not in {r["boardNum"] for r in after["records"]})
    s, got = c.json("POST", f"/api/players/{pid}/records", {"records": []})
    check("rejects an empty list", s == 400)
    s, got = c.json("POST", "/api/players", raw=b"[]")
    check("JSON that is not an object gets a 400 answer", s == 400 and "error" in got, (s, got))
    s, got = c.json("POST", "/api/players", raw=b"{nope")
    check("invalid JSON gets a 400 answer", s == 400 and "error" in got)
    s, got = c.json("POST", f"/api/players/{pid}/records", raw=b"x" * (70 * 1024))
    check("a body over 64 KB is refused", s == 413, s)
    s, got = c.json("POST", "/api/whatever", {})
    check("unknown API path is 404 JSON", s == 404 and "error" in got)

    print("Rename")
    s, got = c.json("POST", f"/api/players/{pid}/rename", {"newId": "Jade-Owl"})
    check("rename keeps the records", s == 200 and got["id"] == "jade-owl" and len(got["records"]) == 2, got)
    s, got = c.json("GET", f"/api/players/{pid}")
    check("the old ID is gone", s == 404)
    s, got = c.json("POST", f"/api/players/{p2['id']}/rename", {"newId": "jade-owl"})
    check("renaming to a taken ID is 409", s == 409)
    for new in ("ab", "x" * 25, "has space", "dot.dot", ""):
        s, got = c.json("POST", "/api/players/jade-owl/rename", {"newId": new})
        check(f"rejects new ID {new!r}", s == 400)
    s, got = c.json("POST", "/api/players/nobody-here/rename", {"newId": "fresh-id"})
    check("renaming an unknown player is 404", s == 404)
    s, got = c.json("POST", "/api/players/jade-owl/rename", {"newId": "jade-owl"})
    check("renaming to the same ID is fine", s == 200)

    print("Saves arriving together")
    errors = []

    def save(board):
        s, _ = c.json("POST", "/api/players/jade-owl/records", {"records": [record(board)]})
        if s != 200:
            errors.append(s)

    threads = [threading.Thread(target=save, args=(1000 + i,)) for i in range(40)]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    s, got = c.json("GET", "/api/players/jade-owl")
    kept = len([r for r in got["records"] if r["boardNum"] >= 1000])
    check("40 saves at once are all kept", kept == 40 and not errors, (kept, errors))

    print("Saved games")
    s, p = c.json("POST", "/api/players", {})
    gid = p["id"]
    check("a new player has no saved games", p.get("saves") == {"manual": None, "progress": None}, p)
    game = {"boardNum": 772, "moves": [[1, 2, 1, 13], [4, 1, 5, 1]], "seconds": 95, "hints": 1,
            "undos": 3, "tryCounted": True, "date": "2026-12-20"}
    s, got = c.json("POST", f"/api/players/{gid}/saves/manual", game)
    check("save a game", s == 200 and got == {"saved": "manual"}, (s, got))
    s, got = c.json("GET", f"/api/players/{gid}")
    check("the saved game comes back with the player", got["saves"] == {"manual": game, "progress": None}, got)
    s, _ = c.json("POST", f"/api/players/{gid}/saves/progress", dict(game, boardNum=5))
    s, got = c.json("GET", f"/api/players/{gid}")
    check("the two slots are separate", got["saves"]["manual"]["boardNum"] == 772 and got["saves"]["progress"]["boardNum"] == 5)
    s, _ = c.json("POST", f"/api/players/{gid}/saves/manual", dict(game, boardNum=9, moves=[[3, 3, 3, 4]]))
    s, got = c.json("GET", f"/api/players/{gid}")
    check("saving again replaces the slot", got["saves"]["manual"]["boardNum"] == 9 and got["saves"]["manual"]["moves"] == [[3, 3, 3, 4]])
    for name, bad in [
        ("no moves", dict(game, moves=[])),
        ("72 moves (a cleared board)", dict(game, moves=[[1, 2, 1, 3]] * 72)),
        ("a move off the board", dict(game, moves=[[0, 2, 1, 3]])),
        ("a move of 3 numbers", dict(game, moves=[[1, 2, 1]])),
        ("board 0", dict(game, boardNum=0)),
        ("negative seconds", dict(game, seconds=-1)),
        ("tryCounted not true/false", dict(game, tryCounted=1)),
        ("a bad date", dict(game, date="20/12/2026")),
    ]:
        s, got = c.json("POST", f"/api/players/{gid}/saves/manual", bad)
        check(f"refuses a saved game with {name}", s == 400 and "error" in got, (s, got))
    s, got = c.json("POST", f"/api/players/{gid}/saves/other", game)
    check("refuses an unknown slot", s == 404, s)
    s, got = c.json("POST", f"/api/players/nobody-here/saves/manual", game)
    check("refuses a save for an unknown player", s == 404, s)
    s, got = c.json("POST", f"/api/players/{gid}/rename", {"newId": "saver-test"})
    check("a rename keeps the saved games", s == 200 and got["saves"]["manual"]["boardNum"] == 9, got)
    s, got = c.json("POST", "/api/players/saver-test/saves/manual/delete", {})
    check("delete a saved game", s == 200 and got == {"deleted": True}, got)
    s, got = c.json("POST", "/api/players/saver-test/saves/manual/delete", {})
    check("deleting again reports nothing deleted", s == 200 and got == {"deleted": False}, got)
    s, got = c.json("GET", "/api/players/saver-test")
    check("only the deleted slot is gone", got["saves"]["manual"] is None and got["saves"]["progress"]["boardNum"] == 5, got)

    print("Merging players")
    _, a = c.json("POST", "/api/players", {})
    _, b = c.json("POST", "/api/players", {})
    aid, bid = a["id"], b["id"]
    mine = [
        record(1),                                                        # only mine
        record(2, result="WON", date="2026-12-01"),                       # my win vs their newer TRY
        record(3, tilesLeft=20, date="2026-12-10", tries=2),              # newer date wins
        record(4, tilesLeft=20, date="2026-12-05"),                       # same date: fewer tiles wins
        record(5, tilesLeft=30, hints=1, date="2026-12-05"),              # same tiles: fewer hints wins
        record(6, tilesLeft=30, hints=2, undos=9, date="2026-12-05"),     # full tie: theirs kept
        record(7, result="WON", date="2026-12-01", duration=500),         # both won: newer wins
    ]
    theirs = [
        record(2, tilesLeft=10, date="2026-12-10", tries=3),
        record(3, tilesLeft=4, date="2026-12-01"),
        record(4, tilesLeft=30, date="2026-12-05"),
        record(5, tilesLeft=30, hints=4, date="2026-12-05"),
        record(6, tilesLeft=30, hints=2, undos=1, date="2026-12-05"),
        record(7, result="WON", date="2026-12-09", duration=900),
        record(8),                                                        # only theirs
    ]
    c.json("POST", f"/api/players/{aid}/records", {"records": mine})
    c.json("POST", f"/api/players/{bid}/records", {"records": theirs})
    game = {"boardNum": 9, "moves": [[1, 2, 1, 13]], "seconds": 5, "hints": 0, "undos": 0,
            "tryCounted": True, "date": "2026-12-20"}
    c.json("POST", f"/api/players/{aid}/saves/manual", game)
    c.json("POST", f"/api/players/{aid}/saves/progress", dict(game, boardNum=10))
    c.json("POST", f"/api/players/{bid}/saves/manual", dict(game, boardNum=11))
    s, got = c.json("POST", f"/api/players/{aid}/merge", {"into": bid.upper()})
    check("merge answers with the merged player", s == 200 and got.get("id") == bid, (s, got))
    by = {r["boardNum"]: r for r in got["records"]}
    check("merge keeps boards only one ID has", set(by) == set(range(1, 9)), sorted(by))
    check("a win beats a newer unfinished try", by[2]["result"] == "WON" and by[2]["date"] == "2026-12-01", by[2])
    check("then the newer date wins", by[3]["tilesLeft"] == 20, by[3])
    check("then fewer tiles left", by[4]["tilesLeft"] == 20, by[4])
    check("then fewer hints", by[5]["hints"] == 1, by[5])
    check("a full tie keeps the record of the ID merged into", by[6]["undos"] == 1, by[6])
    check("of two wins the newer is kept", by[7]["duration"] == 900, by[7])
    check("Tries are added up", by[2]["tries"] == 4 and by[3]["tries"] == 3 and by[1]["tries"] == 1, (by[2]["tries"], by[3]["tries"]))
    check("the ID merged into keeps its own saved game", got["saves"]["manual"]["boardNum"] == 11, got["saves"])
    check("an empty slot takes the merged ID's saved game", got["saves"]["progress"]["boardNum"] == 10, got["saves"])
    s, got = c.json("GET", f"/api/players/{aid}")
    check("the merged ID is deleted", s == 404, s)
    s, got = c.json("POST", f"/api/players/{bid}/merge", {"into": bid})
    check("merging into yourself is refused", s == 400 and "error" in got, (s, got))
    s, got = c.json("POST", f"/api/players/{bid}/merge", {"into": "nobody-here"})
    check("merging into an unknown ID is 404", s == 404, s)
    s, got = c.json("POST", f"/api/players/{bid}/merge", {"into": "x"})
    check("merging into a badly formed ID is 400", s == 400, s)
    s, got = c.json("GET", f"/api/players/{bid}")
    check("a refused merge changes nothing", len(got["records"]) == 8, len(got["records"]))

    print("Player settings")
    s, p = c.json("POST", "/api/players", {})
    me = p["id"]
    check("a new player has no background chosen", p.get("settings") == {"background": None}, p.get("settings"))
    s, p = c.json("POST", f"/api/players/{me}/settings", {"background": "bkgd1.jpg"})
    check("a background can be saved", s == 200 and p == {"settings": {"background": "bkgd1.jpg"}}, (s, p))
    s, p = c.json("GET", f"/api/players/{me}")
    check("it comes back with the player", p.get("settings") == {"background": "bkgd1.jpg"}, p.get("settings"))
    for bad in ("../server.py", "nope.jpg", "data/mjstats.sqlite3", "bkgd1.jpg/../x.jpg", "x" * 200 + ".jpg", 5, "", "bkgd1.txt"):
        s, p = c.json("POST", f"/api/players/{me}/settings", {"background": bad})
        check(f"a bad background name is refused: {str(bad)[:30]!r}", s == 400, (s, p))
    s, p = c.json("GET", f"/api/players/{me}")
    check("a refused name changes nothing", p.get("settings") == {"background": "bkgd1.jpg"}, p.get("settings"))
    s, p = c.json("POST", "/api/players/nobody-here/settings", {"background": "bkgd1.jpg"})
    check("settings for an unknown player is 404", s == 404, s)
    s, p = c.json("POST", f"/api/players/{me}/settings", {"background": None})
    check("null goes back to the default picture", s == 200 and p["settings"]["background"] is None, p)
    c.json("POST", f"/api/players/{me}/settings", {"background": "bkgd1.jpg"})
    s, p = c.json("POST", f"/api/players/{me}/rename", {"newId": me + "-x"})
    check("a rename keeps the background", s == 200 and p.get("settings") == {"background": "bkgd1.jpg"}, p.get("settings"))
    me += "-x"
    other_pic = sorted(f.name for f in (ROOT / "backgrounds").iterdir() if f.name != "bkgd1.jpg")[0]
    s, a = c.json("POST", "/api/players", {})
    s, b = c.json("POST", "/api/players", {})
    c.json("POST", f"/api/players/{b['id']}/settings", {"background": other_pic})
    s, p = c.json("POST", f"/api/players/{me}/merge", {"into": b["id"]})
    check("a merge keeps the background of the ID merged into", p.get("settings") == {"background": other_pic}, p.get("settings"))
    s, a = c.json("POST", "/api/players", {})
    c.json("POST", f"/api/players/{a['id']}/settings", {"background": "bkgd1.jpg"})
    s, d = c.json("POST", "/api/players", {})
    s, p = c.json("POST", f"/api/players/{a['id']}/merge", {"into": d["id"]})
    check("an ID with no background takes the merged one's", p.get("settings") == {"background": "bkgd1.jpg"}, p.get("settings"))

    print("Background list")
    s, p = c.json("GET", "/api/backgrounds")
    on_disk = sorted((f.name for f in (ROOT / "backgrounds").iterdir()), key=lambda n: (n.lower(), n))
    check("the API lists the background pictures", s == 200 and p.get("backgrounds") == on_disk, p)


def files(c, db_path):
    print("Files")
    s, ctype, body = c.call("GET", "/")
    check("serves the game page", s == 200 and b"<canvas" in body)
    req = urllib.request.Request(c.base + "/js/main.js")
    with urllib.request.urlopen(req, timeout=10) as r:
        cache = r.headers.get("Cache-Control")
    check("files tell the browser to check for a newer copy", cache == "no-cache", cache)
    s, ctype, body = c.call("GET", "/backgrounds/")
    check("lists the backgrounds folder", s == 200 and b"<a href" in body)
    for path in ("/server.py", "/data/", "/data/mjstats.sqlite3", "/tests/server_tests.py", "/.hidden",
                 "/tests/ui-tests.html", "/tests/", "/README.md", "/API.md", "/.git/config", "//.git/config",
                 "/js/../server.py", "/js/", "/tiles/", "/%2e%2e/server.py", "/js/%2e%2e/data/mjstats.sqlite3"):
        s, _, _ = c.call("GET", path)
        check(f"does not serve {path}", s == 404, s)
    for path in ("/index.html", "/help.html", "/style.css", "/js/main.js", "/images/hint.gif"):
        s, _, _ = c.call("GET", path)
        check(f"serves {path}", s == 200, s)
    check("the test database is outside the game folder", ROOT not in Path(db_path).resolve().parents)


def start(port, db, *extra, cgi=False):
    script = ROOT / "tests" / "cgi_host.py" if cgi else ROOT / "server.py"
    proc = subprocess.Popen(
        [sys.executable, str(script), "--port", str(port), "--db", db, *extra],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE,
    )
    c = Client(f"http://127.0.0.1:{port}")
    for _ in range(50):
        try:
            c.call("GET", "/")
            break
        except OSError:
            time.sleep(0.1)
    return proc, c


def hardening(c, port, cgi=False):
    print("Hardening")
    if not cgi:
        req = urllib.request.Request(c.base + "/")
        with urllib.request.urlopen(req, timeout=10) as r:
            server = r.headers.get("Server", "")
        check("the Server header doesn't name the Python version", "Python" not in server, server)
    s, p = c.json("POST", "/api/players/amber-fox-1/records", raw=b'{"records":[{"boardNum":' + b"9" * 5000 + b"}]}")
    check("a number thousands of digits long is a bad request, not a server error", s == 400, (s, p))
    s, p = c.json("POST", "/api/players/amber-fox-1/records", raw=b"[" * 20000)
    check("very deep nesting is a bad request", s == 400, (s, p))
    host = f"127.0.0.1:{port}"
    s, p = c.json("POST", "/api/players", {}, headers={"Origin": "https://evil.example", "Content-Type": "text/plain"})
    check("a write from another website is refused", s == 403, (s, p))
    s, p = c.json("POST", "/api/players", {}, headers={"Origin": "null"})
    check("a write from a sandboxed page (Origin: null) is refused", s == 403, (s, p))
    s, p = c.json("POST", "/api/players", {}, headers={"Origin": f"http://{host}"})
    check("a write from the game's own pages is accepted", s == 201, (s, p))
    s, p = c.json("GET", "/api/players/nobody-here", headers={"Origin": "https://evil.example"})
    check("reads from elsewhere are still answered (the browser keeps the reply from that page)", s == 404, s)
    ids = set()
    for _ in range(20):
        ids.add(c.json("POST", "/api/players", {})[1]["id"])
    check("random IDs are all different", len(ids) == 20)
    s, p = c.json("PUT", "/api/players", {})
    check("other request methods get a JSON 405", s == 405 and "error" in p, (s, p))
    if cgi:
        return  # the host's web server handles connections
    # An idle connection is dropped (this server runs with --timeout 2).
    sock = socket.create_connection(("127.0.0.1", port))
    sock.sendall(b"POST /api/players HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\n")
    sock.settimeout(10)
    t = time.time()
    try:
        sock.recv(200)
        sock.recv(200)
        dropped = True
    except (socket.timeout, OSError):
        dropped = False
    sock.close()
    check("a connection that stops sending is dropped after the timeout", dropped and time.time() - t < 6,
          round(time.time() - t, 1))


def upgrade(tmp, cgi=False):
    print("Older databases")
    import sqlite3
    path = str(Path(tmp) / ("old-cgi.sqlite3" if cgi else "old.sqlite3"))
    db = sqlite3.connect(path)
    db.execute("CREATE TABLE players (id TEXT PRIMARY KEY, created TEXT NOT NULL DEFAULT (date('now')))")
    db.execute("INSERT INTO players (id) VALUES ('old-player-1')")
    db.commit()
    db.close()
    port = free_port()
    proc, c = start(port, path, "--rate", "0", cgi=cgi)
    try:
        s, p = c.json("GET", "/api/players/old-player-1")
        check("a database from before settings is upgraded, keeping its players",
              s == 200 and p.get("settings") == {"background": None}, (s, p))
        s, p = c.json("POST", "/api/players/old-player-1/settings", {"background": "bkgd1.jpg"})
        check("and settings can be saved in it", s == 200, (s, p))
        version = sqlite3.connect(path).execute("PRAGMA user_version").fetchone()[0]
        check("the upgraded database is marked up to date", version == 2, version)
    finally:
        proc.terminate()
        proc.wait(5)


def unreachable_cwd(tmp):
    """api.cgi on a host whose CGI working folder can't be looked up by name."""
    print("api.cgi with a working folder that can't be looked up (as on some shared hosts)")
    if subprocess.run(["unshare", "-r", "true"], capture_output=True).returncode != 0:
        print("  skipped: this computer doesn't allow `unshare -r`")
        return
    jail = Path(tmp) / "jail"
    jail.mkdir()

    def cgi(method, path, body=b""):
        env = {"PATH": "/usr/bin:/bin", "MJ_DB": "/db/test.sqlite3", "REQUEST_METHOD": method,
               "PATH_INFO": path, "CONTENT_LENGTH": str(len(body)) if body else ""}
        out = subprocess.run(["unshare", "-r", sys.executable, str(ROOT / "tests" / "jail_run.py"), str(ROOT),
                              str(jail), "api.cgi"], input=body, env=env, capture_output=True, timeout=30)
        head, _, payload = out.stdout.partition(b"\r\n\r\n")
        try:
            return int(head.split()[1]), json.loads(payload)
        except (IndexError, ValueError):
            return None, (out.stdout[:200], out.stderr[-300:])

    s, p = cgi("GET", "/backgrounds")
    check("the background list is answered", s == 200 and "bkgd1.jpg" in p.get("backgrounds", []), (s, p))
    s, p = cgi("POST", "/players", b"{}")
    check("a player can be created", s == 201 and "id" in p, (s, p))
    if s == 201:
        s, p = cgi("POST", f"/players/{p['id']}/settings", b'{"background": "bkgd1.jpg"}')
        check("a background can be saved (the picture is found)", s == 200, (s, p))


def limits(tmp, cgi=False):
    print("Request limits")
    port = free_port()
    proc, c = start(port, str(Path(tmp) / ("limits-cgi.sqlite3" if cgi else "limits.sqlite3")),
                    "--rate", "20", "--new-players", "4", cgi=cgi)
    try:
        made = [c.json("POST", "/api/players", {})[0] for _ in range(3)]
        check("a few new players are allowed at once", made[:2] == [201, 201], made)
        check("then new players must wait", made[2] == 429, made)
        statuses = [c.json("GET", "/api/players/nobody-here")[0] for _ in range(15)]
        check("lookups are limited too (burst of 10 at 20 a minute)", 404 in statuses and statuses[-1] == 429, statuses)
        req = urllib.request.Request(c.base + "/api/players/nobody-here")
        try:
            urllib.request.urlopen(req, timeout=10)
            retry = None
        except urllib.error.HTTPError as e:
            retry = e.headers.get("Retry-After")
        check("a refused request says when to try again", retry is not None and int(retry) >= 1, retry)
        s, _, _ = c.call("GET", "/js/main.js")
        check("game files are not limited", s == 200, s)
    finally:
        proc.terminate()
        proc.wait(5)


def main():
    port = free_port()
    with tempfile.TemporaryDirectory() as tmp:
        db = str(Path(tmp) / "test.sqlite3")
        proc, c = start(port, db, "--rate", "0", "--new-players", "0", "--timeout", "2")
        try:
            run(c)
            files(c, db)
            hardening(c, port)
        finally:
            proc.terminate()
            proc.wait(5)
        upgrade(tmp)
        limits(tmp)

        print("\n=== api.cgi, through a stand-in for the host's web server ===")
        port = free_port()
        db = str(Path(tmp) / "cgi.sqlite3")
        proc, c = start(port, db, cgi=True)
        try:
            run(c)
            hardening(c, port, cgi=True)
            s, ctype, body = c.call("GET", "/backgrounds/")
            check("the host shows no folder listings (the game uses the API list instead)", s in (403, 404), s)
            journal = __import__("sqlite3").connect(db).execute("PRAGMA journal_mode").fetchone()[0]
            check("api.cgi uses the classic rollback journal by default", journal == "delete", journal)
        finally:
            proc.terminate()
            proc.wait(5)
        upgrade(tmp, cgi=True)
        limits(tmp, cgi=True)
        unreachable_cwd(tmp)
        s = subprocess.run([sys.executable, str(ROOT / "api.cgi")], capture_output=True,
                           env={"MJ_DB": "/proc/no-such-place/x.sqlite3", "REQUEST_METHOD": "GET",
                                "PATH_INFO": "/backgrounds", "PATH": "/usr/bin:/bin"})
        out = s.stdout.decode()
        check("api.cgi still answers in JSON when the database can't be opened",
              out.startswith("Status: 500") and '"error"' in out, out[:80])
    print(f"\n{passed} passed, {failed} failed")
    sys.exit(1 if failed else 0)


if __name__ == "__main__":
    main()
