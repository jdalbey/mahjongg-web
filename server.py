#!/usr/bin/env python3
"""Mahjongg Solitaire web server: serves the game and saves players' statistics.

Run from anywhere:
    python3 server.py                      # http://127.0.0.1:8000/
    python3 server.py --host 0.0.0.0       # reachable from other machines
    python3 server.py --port 8765 --db /tmp/test.sqlite3
    python3 server.py --behind-proxy       # behind Caddy or nginx on this machine

Only the game's own files are served (see ALLOWED_FILES and ALLOWED_DIRS);
the tests/ folder only with --serve-tests. API requests are limited per
address (--rate, --new-players; 0 turns a limit off).

Uses only the Python standard library. Statistics are kept in an SQLite file,
by default data/mjstats.sqlite3 next to this script.

Players are identified by an ID only (for example blue-fox-4821), with no
password: anyone who knows an ID can read and change that player's statistics.
That is an accepted risk for this game.

API (all replies are JSON; errors are {"error": "message"}):
    POST /api/players                    create a player with a random free ID
                                         -> 201 {"id", "records": []}
    GET  /api/players/<id>               -> 200 {"id", "records": [...]} | 404
    POST /api/players/<id>/rename        body {"newId"} -> 200 {"id", "records"}
                                         | 400 bad ID | 404 | 409 ID taken
    POST /api/players/<id>/records       body {"records": [record, ...]}
                                         saves (inserts or replaces) each record
                                         -> 200 {"saved": n} | 400 | 404

A record is one board's statistics, as the game keeps them:
    {"boardNum": 772, "result": "WON" | "TRY", "tilesLeft": 0, "hints": 2,
     "undos": 5, "tries": 3, "date": "2026-12-20", "duration": 431 | null}
"""

import argparse
import json
import secrets
import threading
import time
import re
import sqlite3
import sys
from contextlib import closing
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
DEFAULT_DB = ROOT / "data" / "mjstats.sqlite3"

MAX_BODY = 64 * 1024          # bytes in one request body
MAX_RECORDS_PER_SAVE = 500
SAVE_SLOTS = ("manual", "progress")
BOARD_MAX = 32767
TILE_COUNT = 144
COUNT_MAX = 1_000_000         # upper bound for hints, undos and tries
DURATION_MAX = 10 * 365 * 24 * 3600

ID_PATTERN = re.compile(r"[a-z0-9_-]{3,24}")
ID_RULE = "Use 3 to 24 letters, numbers, hyphens or underscores."
DATE_PATTERN = re.compile(r"\d{4}-\d{2}-\d{2}")

ADJECTIVES = """amber blue brave bright calm clever cosmic crisp dapper eager fancy
    gentle golden green happy jolly keen lucky merry misty noble plucky quick
    quiet red rosy silver sly sunny swift tidy witty""".split()
ANIMALS = """badger bear beaver crane deer dolphin eagle falcon ferret fox gecko
    heron ibis koala lemur lynx marten moose newt otter owl panda puffin quail
    raven robin seal stoat tiger toad walrus wolf wren yak""".split()

# The only files served: these at the top of the game folder, and anything
# inside these folders (the tests folder too with --serve-tests). Of the
# folders, only those in LISTED_DIRS show a file listing (the background
# chooser reads it). Everything else, such as server.py, data/, .git and the
# documents, is "404 File not found".
ALLOWED_FILES = {"index.html", "help.html", "style.css"}
ALLOWED_DIRS = {"js", "tiles", "images", "backgrounds"}
LISTED_DIRS = {"backgrounds"}
TEST_DIR = "tests"
BLOCKED_SUFFIXES = {".py", ".pyc", ".sqlite3", ".sqlite3-wal", ".sqlite3-shm", ".db"}

REQUEST_TIMEOUT = 30          # seconds a connection may sit idle before it is dropped
DEFAULT_RATE = 120            # API requests per minute per address
DEFAULT_NEW_PLAYERS = 10      # new players per hour per address


class ApiError(Exception):
    def __init__(self, status, message, retry_after=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.retry_after = retry_after


class RateLimiter:
    """A token bucket per address: up to `burst` requests at once, refilled
    at `per_minute` requests a minute. per_minute 0 means no limit."""

    def __init__(self, per_minute, burst):
        self.rate = per_minute / 60.0
        self.burst = burst
        self.buckets = {}  # address -> (tokens, time of last update)
        self.lock = threading.Lock()
        self.calls = 0

    def allow(self, address):
        """True if the request may go ahead; otherwise the seconds to wait."""
        if self.rate <= 0:
            return True
        now = time.monotonic()
        with self.lock:
            self.calls += 1
            if self.calls % 1000 == 0:  # forget addresses whose bucket is full again
                full = self.burst / self.rate
                self.buckets = {a: b for a, b in self.buckets.items() if now - b[1] < full}
            tokens, last = self.buckets.get(address, (self.burst, now))
            tokens = min(self.burst, tokens + (now - last) * self.rate)
            if tokens >= 1:
                self.buckets[address] = (tokens - 1, now)
                return True
            self.buckets[address] = (tokens, now)
            return max(1, int((1 - tokens) / self.rate + 0.999))


# ---------- Database ----------

class Store:
    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as db:
            db.execute("PRAGMA journal_mode = WAL")
            db.executescript("""
                CREATE TABLE IF NOT EXISTS players (
                    id         TEXT PRIMARY KEY,
                    created    TEXT NOT NULL DEFAULT (date('now')),
                    background TEXT  -- the player's chosen background picture, or NULL
                );
                CREATE TABLE IF NOT EXISTS records (
                    player    TEXT NOT NULL
                              REFERENCES players(id) ON UPDATE CASCADE ON DELETE CASCADE,
                    board     INTEGER NOT NULL,
                    result    TEXT NOT NULL CHECK (result IN ('WON', 'TRY')),
                    tiles     INTEGER NOT NULL,
                    hints     INTEGER NOT NULL,
                    undos     INTEGER NOT NULL,
                    tries     INTEGER NOT NULL,
                    date      TEXT NOT NULL,
                    duration  INTEGER,
                    PRIMARY KEY (player, board)
                );
                -- Saved games: one 'manual' save (Game > Save game) and one
                -- 'progress' save (the game in progress when the page was
                -- last hidden or closed) per player.
                CREATE TABLE IF NOT EXISTS saves (
                    player    TEXT NOT NULL
                              REFERENCES players(id) ON UPDATE CASCADE ON DELETE CASCADE,
                    slot      TEXT NOT NULL CHECK (slot IN ('manual', 'progress')),
                    board     INTEGER NOT NULL,
                    moves     TEXT NOT NULL,
                    seconds   INTEGER NOT NULL,
                    hints     INTEGER NOT NULL,
                    undos     INTEGER NOT NULL,
                    counted   INTEGER NOT NULL,
                    date      TEXT NOT NULL,
                    PRIMARY KEY (player, slot)
                );
            """)
            # Databases made before player settings existed: add the column.
            columns = {row[1] for row in db.execute("PRAGMA table_info(players)")}
            if "background" not in columns:
                db.execute("ALTER TABLE players ADD COLUMN background TEXT")
            db.commit()

    def connect(self):
        db = sqlite3.connect(self.path, timeout=10, isolation_level=None)
        db.execute("PRAGMA foreign_keys = ON")
        db.execute("PRAGMA busy_timeout = 10000")
        return db

    def records(self, db, player_id):
        rows = db.execute(
            "SELECT board, result, tiles, hints, undos, tries, date, duration"
            " FROM records WHERE player = ? ORDER BY board",
            (player_id,),
        ).fetchall()
        return [
            {"boardNum": b, "result": r, "tilesLeft": t, "hints": h, "undos": u,
             "tries": n, "date": d, "duration": s}
            for b, r, t, h, u, n, d, s in rows
        ]

    def saves(self, db, player_id):
        result = {slot: None for slot in SAVE_SLOTS}
        rows = db.execute(
            "SELECT slot, board, moves, seconds, hints, undos, counted, date FROM saves WHERE player = ?",
            (player_id,),
        ).fetchall()
        for slot, b, m, sec, h, u, c, d in rows:
            result[slot] = {"boardNum": b, "moves": json.loads(m), "seconds": sec, "hints": h,
                            "undos": u, "tryCounted": bool(c), "date": d}
        return result

    def settings(self, db, player_id):
        row = db.execute("SELECT background FROM players WHERE id = ?", (player_id,)).fetchone()
        return {"background": row[0] if row else None}

    def player(self, db, player_id):
        return {"id": player_id, "records": self.records(db, player_id), "saves": self.saves(db, player_id),
                "settings": self.settings(db, player_id)}

    def exists(self, db, player_id):
        return db.execute("SELECT 1 FROM players WHERE id = ?", (player_id,)).fetchone() is not None

    def get_player(self, player_id):
        with closing(self.connect()) as db:
            if not self.exists(db, player_id):
                raise ApiError(HTTPStatus.NOT_FOUND, "No player with that ID.")
            return self.player(db, player_id)

    def create_player(self):
        with closing(self.connect()) as db:
            for _ in range(50):
                player_id = (f"{secrets.choice(ADJECTIVES)}-{secrets.choice(ANIMALS)}"
                             f"-{secrets.randbelow(10000)}")
                try:
                    db.execute("INSERT INTO players (id) VALUES (?)", (player_id,))
                except sqlite3.IntegrityError:
                    continue  # taken; try another
                return {"id": player_id, "records": [], "saves": {slot: None for slot in SAVE_SLOTS},
                        "settings": {"background": None}}
        raise ApiError(HTTPStatus.SERVICE_UNAVAILABLE, "Could not find a free player ID. Try again.")

    def rename_player(self, old_id, new_id):
        with closing(self.connect()) as db:
            try:
                db.execute("BEGIN IMMEDIATE")
                if not self.exists(db, old_id):
                    raise ApiError(HTTPStatus.NOT_FOUND, "No player with that ID.")
                if new_id != old_id:
                    db.execute("UPDATE players SET id = ? WHERE id = ?", (new_id, old_id))
                result = self.player(db, new_id)
                db.execute("COMMIT")
                return result
            except sqlite3.IntegrityError:
                db.execute("ROLLBACK")
                raise ApiError(HTTPStatus.CONFLICT, "That ID is already in use.")
            except BaseException:
                if db.in_transaction:
                    db.execute("ROLLBACK")
                raise

    def save_records(self, player_id, records):
        with closing(self.connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                if not self.exists(db, player_id):
                    raise ApiError(HTTPStatus.NOT_FOUND, "No player with that ID.")
                db.executemany(
                    "INSERT INTO records (player, board, result, tiles, hints, undos, tries, date, duration)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
                    " ON CONFLICT (player, board) DO UPDATE SET"
                    " result = excluded.result, tiles = excluded.tiles, hints = excluded.hints,"
                    " undos = excluded.undos, tries = excluded.tries, date = excluded.date,"
                    " duration = excluded.duration",
                    [(player_id, r["boardNum"], r["result"], r["tilesLeft"], r["hints"], r["undos"],
                      r["tries"], r["date"], r["duration"]) for r in records],
                )
                db.execute("COMMIT")
            except BaseException:
                db.execute("ROLLBACK")
                raise
            return len(records)

    def merge_player(self, from_id, into_id):
        """Copy from_id's records and saved games into into_id, then delete from_id.

        A board both have keeps one record, chosen by merge_choice(), with the
        Tries of both added up. A saved game moves only into an empty slot.
        Everything happens in one transaction.
        """
        if from_id == into_id:
            raise ApiError(HTTPStatus.BAD_REQUEST, "That is your current ID.")
        with closing(self.connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                if not self.exists(db, from_id) or not self.exists(db, into_id):
                    raise ApiError(HTTPStatus.NOT_FOUND, "No player with that ID.")
                theirs = {r["boardNum"]: r for r in self.records(db, into_id)}
                merged = []
                for mine in self.records(db, from_id):
                    other = theirs.get(mine["boardNum"])
                    if other is None:
                        merged.append(mine)
                    else:
                        keep = dict(merge_choice(mine, other))
                        keep["tries"] = min(mine["tries"] + other["tries"], COUNT_MAX)
                        merged.append(keep)
                db.executemany(
                    "INSERT INTO records (player, board, result, tiles, hints, undos, tries, date, duration)"
                    " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
                    " ON CONFLICT (player, board) DO UPDATE SET"
                    " result = excluded.result, tiles = excluded.tiles, hints = excluded.hints,"
                    " undos = excluded.undos, tries = excluded.tries, date = excluded.date,"
                    " duration = excluded.duration",
                    [(into_id, r["boardNum"], r["result"], r["tilesLeft"], r["hints"], r["undos"],
                      r["tries"], r["date"], r["duration"]) for r in merged],
                )
                # Saved games: the ID being switched to keeps its own; an empty slot
                # takes the one from the merged ID.
                db.execute(
                    "INSERT OR IGNORE INTO saves (player, slot, board, moves, seconds, hints, undos, counted, date)"
                    " SELECT ?, slot, board, moves, seconds, hints, undos, counted, date FROM saves WHERE player = ?",
                    (into_id, from_id),
                )
                # Settings: the ID being switched to keeps its own; one not set
                # takes the merged ID's.
                db.execute(
                    "UPDATE players SET background = COALESCE(background,"
                    " (SELECT background FROM players WHERE id = ?)) WHERE id = ?",
                    (from_id, into_id),
                )
                db.execute("DELETE FROM players WHERE id = ?", (from_id,))  # cascades to its rows
                result = self.player(db, into_id)
                db.execute("COMMIT")
                return result
            except BaseException:
                if db.in_transaction:
                    db.execute("ROLLBACK")
                raise

    def write_save(self, player_id, slot, g):
        with closing(self.connect()) as db:
            if not self.exists(db, player_id):
                raise ApiError(HTTPStatus.NOT_FOUND, "No player with that ID.")
            db.execute(
                "INSERT INTO saves (player, slot, board, moves, seconds, hints, undos, counted, date)"
                " VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)"
                " ON CONFLICT (player, slot) DO UPDATE SET"
                " board = excluded.board, moves = excluded.moves, seconds = excluded.seconds,"
                " hints = excluded.hints, undos = excluded.undos, counted = excluded.counted,"
                " date = excluded.date",
                (player_id, slot, g["boardNum"], json.dumps(g["moves"]), g["seconds"], g["hints"],
                 g["undos"], int(g["tryCounted"]), g["date"]),
            )

    def write_settings(self, player_id, settings):
        with closing(self.connect()) as db:
            changed = db.execute("UPDATE players SET background = ? WHERE id = ?",
                                 (settings["background"], player_id)).rowcount
            if not changed:
                raise ApiError(HTTPStatus.NOT_FOUND, "No player with that ID.")
            return self.settings(db, player_id)

    def delete_save(self, player_id, slot):
        with closing(self.connect()) as db:
            if not self.exists(db, player_id):
                raise ApiError(HTTPStatus.NOT_FOUND, "No player with that ID.")
            return db.execute("DELETE FROM saves WHERE player = ? AND slot = ?", (player_id, slot)).rowcount > 0


# ---------- Validation ----------

def normalize_id(value):
    if not isinstance(value, str):
        return ""
    return value.strip().lower()


def check_id(player_id):
    if not ID_PATTERN.fullmatch(player_id):
        raise ApiError(HTTPStatus.BAD_REQUEST, ID_RULE)
    return player_id


def whole(value, low, high):
    return isinstance(value, int) and not isinstance(value, bool) and low <= value <= high


def check_record(r):
    """Return a clean copy of one record, or raise ApiError."""
    if not isinstance(r, dict):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Each record must be an object.")

    def bad(field):
        return ApiError(HTTPStatus.BAD_REQUEST, f"Record has a bad {field}.")

    board, result = r.get("boardNum"), r.get("result")
    tiles, duration = r.get("tilesLeft"), r.get("duration")
    if not whole(board, 1, BOARD_MAX):
        raise bad("boardNum")
    if result not in ("WON", "TRY"):
        raise bad("result")
    if result == "WON":
        if tiles != 0:
            raise bad("tilesLeft")
        if not whole(duration, 0, DURATION_MAX):
            raise bad("duration")
    else:
        if not whole(tiles, 2, TILE_COUNT - 2) or tiles % 2:
            raise bad("tilesLeft")
        if duration is not None:
            raise bad("duration")
    for field in ("hints", "undos"):
        if not whole(r.get(field), 0, COUNT_MAX):
            raise bad(field)
    if not whole(r.get("tries"), 1, COUNT_MAX):
        raise bad("tries")
    date = r.get("date")
    if not isinstance(date, str) or not DATE_PATTERN.fullmatch(date):
        raise bad("date")
    return {"boardNum": board, "result": result, "tilesLeft": tiles, "hints": r["hints"],
            "undos": r["undos"], "tries": r["tries"], "date": date, "duration": duration}


BACKGROUND_PATTERN = re.compile(r"[A-Za-z0-9][A-Za-z0-9 ._()+,'&-]{0,119}\.(?:jpe?g|png|gif|webp|avif|bmp)", re.IGNORECASE)


def check_settings(data):
    """Return clean player settings, or raise ApiError. background is the
    file name of a picture in the backgrounds folder, or null for the default."""
    background = data.get("background")
    if background is not None:
        if (not isinstance(background, str) or not BACKGROUND_PATTERN.fullmatch(background)
                or ".." in background or not (ROOT / "backgrounds" / background).is_file()):
            raise ApiError(HTTPStatus.BAD_REQUEST, "No background picture with that name.")
    return {"background": background}


def merge_choice(mine, theirs):
    """Of two records of the same board, the one a merge keeps.

    In order: a win beats an unfinished board; then the newer date; then fewer
    tiles left; then fewer hints. If still tied, the record of the ID being
    merged into (theirs) is kept.
    """
    def rank(r):
        return (r["result"] == "WON", r["date"], -r["tilesLeft"], -r["hints"])
    return mine if rank(mine) > rank(theirs) else theirs


def check_save(g):
    """Return a clean copy of a saved game, or raise ApiError."""
    if not isinstance(g, dict):
        raise ApiError(HTTPStatus.BAD_REQUEST, "The saved game must be an object.")

    def bad(field):
        return ApiError(HTTPStatus.BAD_REQUEST, f"Saved game has a bad {field}.")

    if not whole(g.get("boardNum"), 1, BOARD_MAX):
        raise bad("boardNum")
    moves = g.get("moves")
    # At least one pair removed, and the board not cleared (a won game is not saved).
    if not isinstance(moves, list) or not 1 <= len(moves) <= TILE_COUNT // 2 - 1:
        raise bad("moves")
    for m in moves:
        if not (isinstance(m, list) and len(m) == 4
                and whole(m[0], 1, 9) and whole(m[1], 1, 15) and whole(m[2], 1, 9) and whole(m[3], 1, 15)):
            raise bad("moves")
    if not whole(g.get("seconds"), 0, DURATION_MAX):
        raise bad("seconds")
    for field in ("hints", "undos"):
        if not whole(g.get(field), 0, COUNT_MAX):
            raise bad(field)
    if not isinstance(g.get("tryCounted"), bool):
        raise bad("tryCounted")
    date = g.get("date")
    if not isinstance(date, str) or not DATE_PATTERN.fullmatch(date):
        raise bad("date")
    return {"boardNum": g["boardNum"], "moves": [list(m) for m in moves], "seconds": g["seconds"],
            "hints": g["hints"], "undos": g["undos"], "tryCounted": g["tryCounted"], "date": date}


# ---------- HTTP ----------

class Handler(SimpleHTTPRequestHandler):
    store = None  # set in main()
    server_version = "MJServer"
    sys_version = ""                 # don't announce the Python version
    timeout = REQUEST_TIMEOUT        # drop connections that stall (slowloris)
    serve_tests = False              # --serve-tests
    behind_proxy = False             # --behind-proxy
    api_limit = RateLimiter(0, 1)    # replaced in main()
    create_limit = RateLimiter(0, 1)

    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    # --- helpers ---

    def end_headers(self):
        # Files: the browser may keep a copy but must check it is current on
        # every load (a cheap "304 Not Modified" when unchanged). Without this,
        # browsers can reuse old copies of the scripts after an update and the
        # game fails to start.
        if self.api_parts() is None:
            self.send_header("Cache-Control", "no-cache")
        super().end_headers()

    def send_json(self, status, payload, retry_after=None):
        body = json.dumps(payload).encode()
        self.send_response(status)
        if retry_after:
            self.send_header("Retry-After", str(retry_after))
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ApiError(HTTPStatus.BAD_REQUEST, "Bad Content-Length.")
        if length < 0:
            raise ApiError(HTTPStatus.BAD_REQUEST, "Bad Content-Length.")
        if length > MAX_BODY:
            raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Request is too large.")
        try:
            raw = self.rfile.read(length) if length else b"{}"
        except TimeoutError:
            raise ApiError(HTTPStatus.REQUEST_TIMEOUT, "The request took too long to arrive.")
        try:
            data = json.loads(raw or b"{}")
        except (ValueError, RecursionError):  # bad JSON, bad text, a number too long to read, deep nesting
            raise ApiError(HTTPStatus.BAD_REQUEST, "Invalid JSON.")
        if not isinstance(data, dict):
            raise ApiError(HTTPStatus.BAD_REQUEST, "Request body must be a JSON object.")
        return data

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
            forwarded = self.headers.get("X-Forwarded-For", "")
            last = forwarded.split(",")[-1].strip()
            if last:
                return last
        return self.client_address[0]

    def check_limits(self, creating=False):
        address = self.client_address_text()
        wait = self.api_limit.allow(address)
        if wait is True and creating:
            wait = self.create_limit.allow(address)
        if wait is not True:
            raise ApiError(HTTPStatus.TOO_MANY_REQUESTS, "Too many requests. Try again shortly.", wait)

    def check_origin(self):
        """Refuse API writes sent by pages on other websites. Requests with no
        Origin header (scripts, curl) are allowed."""
        origin = self.headers.get("Origin")
        if origin is None:
            return
        host = (self.headers.get("Host") or "").lower()
        if origin == "null" or urlparse(origin).netloc.lower() != host:
            raise ApiError(HTTPStatus.FORBIDDEN, "Requests from other websites are not accepted.")

    def run_api(self, handler, creating=False, writing=False):
        retry_after = None
        try:
            self.check_limits(creating)
            if writing:
                self.check_origin()
            status, payload = handler()
        except ApiError as e:
            status, payload, retry_after = e.status, {"error": e.message}, e.retry_after
        except Exception as e:  # keep the server up and always answer
            self.log_error("API error: %r", e)
            status, payload = HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Server error."}
        self.send_json(status, payload, retry_after)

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

    # --- methods ---

    def do_GET(self):
        parts = self.api_parts()
        if parts is not None:
            return self.run_api(lambda: self.api_get(parts))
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
            return self.send_json(HTTPStatus.NOT_FOUND, {"error": "Not found."})
        return self.run_api(lambda: self.api_post(parts), creating=parts == ["players"], writing=True)

    def api_get(self, parts):
        if len(parts) == 2 and parts[0] == "players":
            return HTTPStatus.OK, self.store.get_player(normalize_id(parts[1]))
        raise ApiError(HTTPStatus.NOT_FOUND, "Not found.")

    def api_post(self, parts):
        data = self.read_json()
        if parts == ["players"]:
            return HTTPStatus.CREATED, self.store.create_player()
        if len(parts) == 3 and parts[0] == "players":
            player_id = normalize_id(parts[1])
            if parts[2] == "rename":
                new_id = check_id(normalize_id(data.get("newId")))
                return HTTPStatus.OK, self.store.rename_player(player_id, new_id)
            if parts[2] == "records":
                records = data.get("records")
                if not isinstance(records, list) or not records:
                    raise ApiError(HTTPStatus.BAD_REQUEST, "records must be a non-empty list.")
                if len(records) > MAX_RECORDS_PER_SAVE:
                    raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Too many records in one request.")
                clean = {}
                for r in records:
                    c = check_record(r)
                    clean[c["boardNum"]] = c  # the last one for a board wins
                return HTTPStatus.OK, {"saved": self.store.save_records(player_id, list(clean.values()))}
        # POST /api/players/<id>/settings  {"background": file or null}
        if len(parts) == 3 and parts[0] == "players" and parts[2] == "settings":
            return HTTPStatus.OK, {"settings": self.store.write_settings(normalize_id(parts[1]), check_settings(data))}
        # POST /api/players/<id>/merge  {"into": other}: move <id>'s statistics into other
        if len(parts) == 3 and parts[0] == "players" and parts[2] == "merge":
            into = check_id(normalize_id(data.get("into")))
            return HTTPStatus.OK, self.store.merge_player(normalize_id(parts[1]), into)
        # POST /api/players/<id>/saves/<slot>          save a game in that slot
        # POST /api/players/<id>/saves/<slot>/delete   delete it
        # (Both are POST so that navigator.sendBeacon can send them.)
        if len(parts) in (4, 5) and parts[0] == "players" and parts[2] == "saves" and parts[3] in SAVE_SLOTS:
            player_id, slot = normalize_id(parts[1]), parts[3]
            if len(parts) == 4:
                self.store.write_save(player_id, slot, check_save(data))
                return HTTPStatus.OK, {"saved": slot}
            if parts[4] == "delete":
                return HTTPStatus.OK, {"deleted": self.store.delete_save(player_id, slot)}
        raise ApiError(HTTPStatus.NOT_FOUND, "Not found.")


class Server(ThreadingHTTPServer):
    daemon_threads = True
    request_queue_size = 128  # the default of 5 refuses connections that arrive together


def main(argv=None):
    parser = argparse.ArgumentParser(description="Serve Mahjongg Solitaire and save players' statistics.")
    parser.add_argument("--host", default="127.0.0.1",
                        help="address to listen on (default 127.0.0.1; use 0.0.0.0 for all)")
    parser.add_argument("--port", type=int, default=8000, help="port (default 8000)")
    parser.add_argument("--db", default=str(DEFAULT_DB), help=f"SQLite file (default {DEFAULT_DB})")
    parser.add_argument("--rate", type=int, default=DEFAULT_RATE,
                        help=f"API requests per minute per address (default {DEFAULT_RATE}; 0 for no limit)")
    parser.add_argument("--new-players", type=int, default=DEFAULT_NEW_PLAYERS,
                        help=f"new players per hour per address (default {DEFAULT_NEW_PLAYERS}; 0 for no limit)")
    parser.add_argument("--behind-proxy", action="store_true",
                        help="take the visitor's address from X-Forwarded-For (only behind a proxy on this machine)")
    parser.add_argument("--timeout", type=float, default=REQUEST_TIMEOUT,
                        help=f"seconds an idle connection is kept (default {REQUEST_TIMEOUT})")
    parser.add_argument("--serve-tests", action="store_true",
                        help="also serve the tests/ folder (for the browser tests; never on a public server)")
    args = parser.parse_args(argv)

    Handler.store = Store(args.db)
    Handler.api_limit = RateLimiter(args.rate, burst=max(1, args.rate // 2))
    Handler.create_limit = RateLimiter(args.new_players / 60.0, burst=max(1, args.new_players // 2))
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
