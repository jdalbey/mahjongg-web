#!/usr/bin/env python3
"""Mahjongg Solitaire statistics API: a CGI script for shared web hosting.

The host's web server runs this once per API request; nothing keeps running
between requests. The game's files are served by the web server itself, and
.htaccess sends /api/... here (so /api/players/x arrives as PATH_INFO
/players/x). The web server starts the script in its own folder, so the
backgrounds folder is found by the relative path "backgrounds".

server.py, the stand-alone server for local play and the tests, loads the API
code from this file too, so both answer every request the same way. See API.md
for the requests and replies.

Settings come from environment variables (set them with SetEnv in .htaccess,
if the host allows it) or from the defaults below:

    MJ_DB           the SQLite file; keep it OUTSIDE the public web folder
                    (default: ~/mahjongg-data/mjstats.sqlite3)
    MJ_WAL          1 to use SQLite's WAL journal (only on a local disk; default 0)
    MJ_RATE         API requests per minute per address (default 120; 0 = no limit)
    MJ_NEW_PLAYERS  new players per hour per address (default 10; 0 = no limit)

Players are identified by an ID only (for example blue-fox-4821), with no
password: anyone who knows an ID can read and change that player's statistics.
That is an accepted risk for this game.

A record is one board's statistics, as the game keeps them:
    {"boardNum": 772, "result": "WON" | "TRY", "tilesLeft": 0, "hints": 2,
     "undos": 5, "tries": 3, "date": "2026-12-20", "duration": 431 | null}

Uses only the Python standard library.
"""

import json
import math
import os
import re
import secrets
import sqlite3
import sys
import time
from contextlib import closing
from http import HTTPStatus
from pathlib import Path
from urllib.parse import urlparse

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

SCHEMA_VERSION = 2            # PRAGMA user_version once the tables are up to date

DEFAULT_RATE = 120            # API requests per minute per address
DEFAULT_NEW_PLAYERS = 10      # new players per hour per address


class ApiError(Exception):
    def __init__(self, status, message, retry_after=None):
        super().__init__(message)
        self.status = status
        self.message = message
        self.retry_after = retry_after


# ---------- Database ----------

class Store:
    def __init__(self, path, wal=True):
        """Open (creating if needed) the database at path. wal chooses SQLite's
        WAL journal (best on a local disk) or its classic rollback journal
        (safer where the disk may be network storage, as on shared hosts)."""
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as db:
            mode = db.execute("PRAGMA journal_mode").fetchone()[0].lower()
            wanted = "wal" if wal else "delete"
            if mode != wanted:
                db.execute(f"PRAGMA journal_mode = {wanted}")
            if db.execute("PRAGMA user_version").fetchone()[0] != SCHEMA_VERSION:
                self.create_tables(db)

    def create_tables(self, db):
        """Create the tables, or bring a database made by an older version up to date."""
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
            -- Request limits: a token bucket per kind of request and address.
            CREATE TABLE IF NOT EXISTS limits (
                bucket    TEXT NOT NULL,
                address   TEXT NOT NULL,
                tokens    REAL NOT NULL,
                updated   REAL NOT NULL,   -- Unix time
                PRIMARY KEY (bucket, address)
            );
        """)
        # Databases made before player settings existed: add the column.
        columns = {row[1] for row in db.execute("PRAGMA table_info(players)")}
        if "background" not in columns:
            db.execute("ALTER TABLE players ADD COLUMN background TEXT")
        db.execute(f"PRAGMA user_version = {SCHEMA_VERSION}")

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

    def take_token(self, bucket, address, per_minute, burst):
        """Token-bucket request limit, kept in the database so it works when
        every request is a new process. True if the request may go ahead;
        otherwise the whole seconds to wait."""
        rate = per_minute / 60.0
        now = time.time()
        with closing(self.connect()) as db:
            db.execute("BEGIN IMMEDIATE")
            try:
                row = db.execute("SELECT tokens, updated FROM limits WHERE bucket = ? AND address = ?",
                                 (bucket, address)).fetchone()
                tokens, last = row if row else (burst, now)
                tokens = min(burst, tokens + max(0.0, now - last) * rate)
                if tokens >= 1:
                    tokens -= 1
                    answer = True
                else:
                    answer = max(1, math.ceil((1 - tokens) / rate))
                db.execute("INSERT INTO limits (bucket, address, tokens, updated) VALUES (?, ?, ?, ?)"
                           " ON CONFLICT (bucket, address) DO UPDATE SET tokens = excluded.tokens,"
                           " updated = excluded.updated", (bucket, address, tokens, now))
                if secrets.randbelow(500) == 0:  # now and then, forget addresses not seen for a day
                    db.execute("DELETE FROM limits WHERE updated < ?", (now - 86400,))
                db.execute("COMMIT")
            except BaseException:
                if db.in_transaction:
                    db.execute("ROLLBACK")
                raise
        return answer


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


def list_backgrounds(root):
    """The picture file names in the game's backgrounds folder, sorted."""
    folder = Path(root) / "backgrounds"
    try:
        names = [f.name for f in folder.iterdir() if f.is_file() and BACKGROUND_PATTERN.fullmatch(f.name)]
    except OSError:
        return []
    return sorted(names, key=lambda n: (n.lower(), n))


def check_settings(data, root):
    """Return clean player settings, or raise ApiError. background is the
    file name of a picture in the backgrounds folder, or null for the default."""
    background = data.get("background")
    if background is not None:
        if (not isinstance(background, str) or not BACKGROUND_PATTERN.fullmatch(background)
                or ".." in background or not (Path(root) / "backgrounds" / background).is_file()):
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


# ---------- Requests ----------

class Limiter:
    """A request limit of per_minute requests a minute per address, with
    bursts of up to burst. per_minute 0 means no limit."""

    def __init__(self, store, bucket, per_minute, burst):
        self.store, self.bucket, self.per_minute, self.burst = store, bucket, per_minute, burst

    def allow(self, address):
        if self.per_minute <= 0:
            return True
        return self.store.take_token(self.bucket, address, self.per_minute, self.burst)


def read_json(content_length, read_body):
    """Parse the request body. read_body(n) returns n bytes (it may raise
    TimeoutError if they don't arrive)."""
    try:
        length = int(content_length or "0")
    except ValueError:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Bad Content-Length.")
    if length < 0:
        raise ApiError(HTTPStatus.BAD_REQUEST, "Bad Content-Length.")
    if length > MAX_BODY:
        raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Request is too large.")
    try:
        raw = read_body(length) if length else b"{}"
    except TimeoutError:
        raise ApiError(HTTPStatus.REQUEST_TIMEOUT, "The request took too long to arrive.")
    try:
        data = json.loads(raw or b"{}")
    except (ValueError, RecursionError):  # bad JSON, bad text, a number too long to read, deep nesting
        raise ApiError(HTTPStatus.BAD_REQUEST, "Invalid JSON.")
    if not isinstance(data, dict):
        raise ApiError(HTTPStatus.BAD_REQUEST, "Request body must be a JSON object.")
    return data


def origin_allowed(origin, host):
    """Refuse API writes sent by pages on other websites. Requests with no
    Origin header (scripts, curl) are allowed."""
    if origin is None:
        return True
    return origin != "null" and urlparse(origin).netloc.lower() == (host or "").lower()


class App:
    """Answers API requests. Used by server.py for each request it receives,
    and by api.cgi once per process."""

    def __init__(self, store, root=".", rate=DEFAULT_RATE, new_players=DEFAULT_NEW_PLAYERS, log=None):
        self.store = store
        self.root = Path(root)
        self.api_limit = Limiter(store, "api", rate, max(1, rate // 2))
        self.create_limit = Limiter(store, "create", new_players / 60.0, max(1, new_players // 2))
        self.log = log or (lambda message: print(message, file=sys.stderr))

    def handle(self, method, parts, *, content_length=None, read_body=lambda n: b"", origin=None,
               host=None, address="unknown"):
        """Answer one API request. parts is the path after /api/, split on
        "/" and decoded. Returns (status, payload, retry_after)."""
        try:
            creating = method == "POST" and parts == ["players"]
            wait = self.api_limit.allow(address)
            if wait is True and creating:
                wait = self.create_limit.allow(address)
            if wait is not True:
                raise ApiError(HTTPStatus.TOO_MANY_REQUESTS, "Too many requests. Try again shortly.", wait)
            if method == "GET":
                return (*self.get(parts), None)
            if method == "POST":
                if not origin_allowed(origin, host):
                    raise ApiError(HTTPStatus.FORBIDDEN, "Requests from other websites are not accepted.")
                return (*self.post(parts, read_json(content_length, read_body)), None)
            raise ApiError(HTTPStatus.METHOD_NOT_ALLOWED, "Use GET or POST.")
        except ApiError as e:
            return e.status, {"error": e.message}, e.retry_after
        except Exception as e:  # always answer, in JSON
            self.log(f"API error: {e!r}")
            return HTTPStatus.INTERNAL_SERVER_ERROR, {"error": "Server error."}, None

    def get(self, parts):
        if len(parts) == 2 and parts[0] == "players":
            return HTTPStatus.OK, self.store.get_player(normalize_id(parts[1]))
        if parts == ["backgrounds"]:
            return HTTPStatus.OK, {"backgrounds": list_backgrounds(self.root)}
        raise ApiError(HTTPStatus.NOT_FOUND, "Not found.")

    def post(self, parts, data):
        store = self.store
        if parts == ["players"]:
            return HTTPStatus.CREATED, store.create_player()
        if len(parts) == 3 and parts[0] == "players":
            player_id, action = normalize_id(parts[1]), parts[2]
            if action == "rename":
                return HTTPStatus.OK, store.rename_player(player_id, check_id(normalize_id(data.get("newId"))))
            if action == "records":
                records = data.get("records")
                if not isinstance(records, list) or not records:
                    raise ApiError(HTTPStatus.BAD_REQUEST, "records must be a non-empty list.")
                if len(records) > MAX_RECORDS_PER_SAVE:
                    raise ApiError(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "Too many records in one request.")
                clean = {}
                for r in records:
                    c = check_record(r)
                    clean[c["boardNum"]] = c  # the last one for a board wins
                return HTTPStatus.OK, {"saved": store.save_records(player_id, list(clean.values()))}
            if action == "settings":  # {"background": file or null}
                return HTTPStatus.OK, {"settings": store.write_settings(player_id, check_settings(data, self.root))}
            if action == "merge":  # {"into": other}: move this ID's statistics into other
                return HTTPStatus.OK, store.merge_player(player_id, check_id(normalize_id(data.get("into"))))
        # /players/<id>/saves/<slot>          save a game in that slot
        # /players/<id>/saves/<slot>/delete   delete it
        # (Both are POST so that navigator.sendBeacon can send them.)
        if len(parts) in (4, 5) and parts[0] == "players" and parts[2] == "saves" and parts[3] in SAVE_SLOTS:
            player_id, slot = normalize_id(parts[1]), parts[3]
            if len(parts) == 4:
                store.write_save(player_id, slot, check_save(data))
                return HTTPStatus.OK, {"saved": slot}
            if parts[4] == "delete":
                return HTTPStatus.OK, {"deleted": store.delete_save(player_id, slot)}
        raise ApiError(HTTPStatus.NOT_FOUND, "Not found.")


# ---------- CGI ----------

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


def setting(name, default):
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


def main():
    env = os.environ
    try:
        store = Store(env.get("MJ_DB") or default_db(), wal=env.get("MJ_WAL") == "1")
        app = App(store, ".", rate=setting("MJ_RATE", DEFAULT_RATE),
                  new_players=setting("MJ_NEW_PLAYERS", DEFAULT_NEW_PLAYERS))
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
