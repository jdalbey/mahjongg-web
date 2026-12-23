# Mahjongg Solitaire for the browser

A browser version of the [Java Mahjongg Solitaire](https://sourceforge.net/projects/mahjongg-solitaire/) game, written in plain HTML, CSS and JavaScript. See `../MJ_porting_plan.md` for the design.  The original Java version was hand written by the author.  This port is entirely AI coded by Claude Code.

## Running it locally

`server.py` serves the game and saves each player's statistics. (On shared web hosting, `api.cgi` takes its place; see [SHARED_HOSTING.md](SHARED_HOSTING.md).) It needs only Python 3 (standard library; SQLite 3.24 or later, which any current Python has).

```
python3 server.py
```

Then open <http://localhost:8000/> in the browser. Command options:

| Option | Default | Meaning |
| --- | --- | --- |
| `--host` | `127.0.0.1` | Address to listen on. `127.0.0.1` accepts only this computer; use `0.0.0.0` to accept other machines. |
| `--port` | `8000` | Port. |
| `--db` | `data/mjstats.sqlite3` | The statistics database. Made on first run. |
| `--rate` | `120` | API requests allowed per minute from one address, with bursts of up to half that. `0` turns the limit off. Game files aren't limited. |
| `--new-players` | `10` | New players allowed per hour from one address. `0` turns the limit off. |
| `--behind-proxy` | off | Take the visitor's address from the `X-Forwarded-For` header, so the limits apply per visitor. Use only when a proxy on the same machine (Caddy, nginx) passes requests on. |
| `--timeout` | `30` | Seconds a connection may sit idle before the server drops it. |
| `--serve-tests` | off | Also serve the `tests/` folder, for running the browser tests. Never use it on a public server: the tests write to the database. |



## Players and saved statistics

- The first visit from a browser makes a player with a random ID such as `amber-otter-4821`, kept in that browser. Options > Player ID... switches to another ID, for example to play as yourself on another computer. Typing an ID that doesn't exist offers to create it, taking the current statistics along (a rename, `POST /api/players/<id>/rename`). Switching to an existing ID while the current one has statistics offers Merge, Switch only or Cancel. Merge (`POST /api/players/<id>/merge` with `{"into": other}`) copies the records into the other ID in one transaction and deletes the current ID: for a board both have, a win beats an unfinished try, then the newer date, then fewer tiles left, then fewer hints, then the other ID's record; Tries are added up; a saved game moves only into an empty slot.
- There is no password. Anyone who knows or guesses an ID can read and change that player's statistics, and anyone who can reach the server can make new players. This is an accepted risk for this game.
- The page opens on the board after the player's highest board number, or board 1 for a new player.
- Every change to a record is sent to the server at once. If a save fails, the status bar shows "Statistics not saved", the record is kept in memory, and the game tries again every 30 seconds and on the next change. When the tab is hidden or closed, the try in progress is recorded and sent with `navigator.sendBeacon`.
-   The code records the board you're playing at these moments:

    1. When you win: the win is recorded straight away.
    2. When you leave a board: New (N), Restart (R) or Select (S) records the
       board you were on as a try before dealing the next one.
    3. When you switch player: Options > Player ID… > Switch records the game in
       progress for the player who was playing it.
    4. When the tab is hidden or closed: switching tabs, minimizing the window or
       closing the page records the try in progress.
    5. When you pause: Pause (P) records the try in progress, and saves the game in the save slot (asking first if a different board is saved there).
    6. When you save: Game > Save game records the try in progress.
    7. When you load a saved game: the game you leave is recorded as a try.
- The server serves only the game's own files: `index.html`, `help.html`, `style.css` and the `js/`, `tiles/`, `images/` and `backgrounds/` folders (only `backgrounds/` shows a file listing). Everything else, including `server.py`, `data/`, `tests/`, `.git` and these documents, gets "404 File not found".
- API writes sent from pages on other websites are refused (checked with the `Origin` header). A request over the limits gets `429 Too Many Requests` with a `Retry-After` header; the game treats it like any failed save and tries again later.
- To back up the statistics, copy `data/mjstats.sqlite3` while the server is stopped.

### Saved games

- Each player has two slots. `manual` is the one save slot of Game > Save game and Load saved game. `progress` is the game in progress, written with `navigator.sendBeacon` when the tab is hidden or closed (and deleted then if there is nothing to resume), and used to ask "Resume board N?" when the page is opened or the player is switched back to.
- Winning a board deletes either slot holding that board.
- A saved game stores only the moves, not the tiles: the board number always deals the same layout, so loading deals it again and replays the pairs. Before loading, the game checks that every move is legal on that board; a saved game that no longer fits (for example after a change to how boards are dealt) is deleted with a message.
- Saving and deleting are POST requests so that `sendBeacon`, which can only POST, can send them. Saved games are in the `saves` table of the same database, and follow a player through renames.

### Putting it on the internet

On shared web hosting, where long-running programs aren't allowed, use `api.cgi` instead of `server.py`: see [SHARED_HOSTING.md](SHARED_HOSTING.md). On a machine you control, such as a VPS:

Run it with `--host 0.0.0.0` on a machine that can be reached, or better, keep the default `127.0.0.1` and put a web server such as nginx or Caddy in front of it to add HTTPS. The game uses relative URLs, so it also works under a sub-path such as `https://example.com/mj/` if the proxy passes that path through to the server's root. `server.py` is a small threaded server meant for a handful of players, not heavy traffic.

## Background pictures

The "select background" functions lists every picture in the `backgrounds/` folder (JPEG, PNG, GIF, WebP, AVIF or BMP). To add one, drop the file in the folder; to remove one, delete it. The list is read fresh each time the dialog opens, so there is no need to reload.

The list comes from the API request `GET api/backgrounds`, answered by `server.py` or `api.cgi`. Without either, the game falls back to the folder listing that web servers such as `python3 -m http.server` provide, and then to a `backgrounds/index.json` file listing the pictures' names, for example `["lake.jpg", "cliffs.jpg"]`.  

Pictures larger than 1920×1080 only make the page slower to load, so shrink big photos before adding them.

The game starts with `bkgd1.jpg`, or with the first picture in the folder if that one is missing.

The picture a player chooses is saved with their player ID on the server, so it comes back on their next visit and on any computer where they use that ID. A player who never chose one sees `bkgd1.jpg`. If a saved picture is later removed from the folder, the game quietly falls back to `bkgd1.jpg`.

## How IsWinnable? works

Is Winnable? (`js/winnable.js`) decides whether the current position can still be cleared. It gives one of three answers: **can be won** (it found a sequence of moves that clears the board), **cannot be won**, or **unknown** (it ran out of time, 10 seconds by default).

1. **Quick dead-end tests.** First, two cheap tests that can prove a board is lost:
   - Tiles remain but no two free tiles match.
   - A kind of tile that could never be cleared. For each kind (all four Seasons count as one kind, and so do the four Flowers), take every tile of that kind still on the board, buried ones included, and imagine every other tile is already gone. If even then that kind can't be removed pair by pair, the board can't be won. The usual cause is two tiles of a kind stacked one on top of the other.

2. **Safe moves.** The search rests on one fact: removing tiles never blocks anything, it only frees tiles. So some moves can always be made without trying alternatives:
   - The last two tiles of a kind, when both are free. They can only pair with each other, every winning sequence must remove them at some point, and removing them earlier only leaves the other tiles freer.
   - All four tiles of a kind, when all four are free at once.

   Late in a game most kinds are down to their last two tiles, so most positions are decided by safe moves alone, with no search at all.

3. **Choices.** The only real decisions are kinds with all four tiles still in play, where there are different ways to pair them up (choosing wrongly can, for example, leave the last two of a kind stacked on each other). When no safe move is left, the search tries each pairing of those kinds' free tiles in turn, depth first, and backs up when one fails. It tries first the pair that leaves the most tiles free.

4. **Remembering lost positions.** Every position found to be lost is stored (as the height of every stack), so it is never searched twice.

5. **Restarts.** A search that chooses badly early on can spend ages in a hopeless corner. So each run gets a budget of positions, starting at 1,000; when it runs out, the search starts again from the top with a little randomness in the order of choices and twice the budget. The remembered lost positions are kept, so no proof is ever redone.

6. **Off the main page.** The check runs in a Web Worker (`js/winnable-worker.js`), so the page stays responsive. If it takes more than 300 ms, a spinning ring appears; any key or click cancels, and its tooltip shows the time so far and the positions examined. The answer replaces it as a bare icon (a star, a red circle with a slash, or a question mark), which goes away by itself after two seconds (`VERDICT_SHOW_MS` in `js/ui.js`) or sooner with any key or click. The icons are inline SVG in `js/ui.js`. The board and keys are paused while it thinks.

A "can be won" or "cannot be won" answer is always right; only "unknown" is uncertain. In testing, every position with fewer than 108 tiles was answered, nearly always within a second or two; 57 of 60 full boards were answered (all "can be won", most in well under a second); and about 1 in 25 early random-play positions (108 tiles or more) came back unknown. The search examines about 150,000 positions a second.

## Tests

Run everything with:

```
python3 tests/server_tests.py
python3 tests/run_browser_tests.py
```

`python3 tests/server_tests.py` tests the server on its own. It starts its own copy on a free port with a temporary database and checks every API request, the validation rules, renaming, 40 saves arriving at once, and that private files are not served. It then runs the same API tests against `api.cgi`, through `tests/cgi_host.py`, a stand-in for a shared host's web server that starts the script for every request.

`run_browser_tests.py` starts its own server on a free port with a throwaway database (with `--cgi`, `api.cgi` behind `tests/cgi_host.py` instead), runs both test pages in headless Chromium in real time, and prints the results (about 30 seconds). It reads each page's result from its title through Chromium's debugging port, so it needs no extra Python packages. 

To watch the browser-tests in a normal browser instead, start a server with a throwaway database, on a different port from your real game, so the tests never touch your statistics:

```
python3 server.py --port 8765 --db /tmp/mj-test.sqlite3 --serve-tests --rate 0 --new-players 0
```

Then open <http://localhost:8765/tests/model-tests.html>. It deals boards 1 to 1,000, checks each one can be cleared by its solution, and tests blocking, undo, the tile count, hints and Is Winnable?: the quick dead-end tests, and the exact search on hand-built positions (including a 14-tile position with one blocked tile, four of a kind where the pairing order matters, and two kinds that block each other), on positions along 20 solutions, and on random-play positions, where every winning answer is replayed to check it really clears the board.

<http://localhost:8765/tests/ui-tests.html> drives the real page with simulated clicks and keys: selecting and removing tiles, the selection borders (blue, plus orange when two of a kind are left), right-click, hints, undo, every key, the menus and dialogs, statistics, winning, Animate Solution, and Is Winnable? (answers, the spinner on a long check, Cancel, and the board being paused while it thinks). It also checks saving: records reaching the server, the try saved when the tab is hidden, a failed save being retried, the Player ID dialog, and a reload bringing the statistics back. It takes about 25 seconds because it waits for the hint highlight and the animation.



## Developer shortcut(s)

Press **F** to play the win fireworks without winning. The board, selected tile, clock and statistics are left exactly as they were; a click or any key closes the preview. F is not listed in the menus, the How to Play page or the user manual.

## Files

| File | Contents |
| --- | --- |
| `server.py` | Stand-alone web server: serves the game and the statistics API |
| `api.cgi` | The statistics API as a CGI script, for shared hosting (see `SHARED_HOSTING.md`) |
| `mjapi.py` | The API rules and SQLite database code, shared by `server.py` and `api.cgi` |
| `.htaccess` | Apache settings for shared hosting: runs `api.cgi`, hides private files |
| `data/mjstats.sqlite3` | The statistics database used by `server.py` (not served) |
| `index.html`, `style.css` | Page layout: menu bar, board, toolbar, status bar, dialogs |
| `js/main.js` | Start-up and game control |
| `js/board.js` | Board model: positions, blocking, remove, undo |
| `js/generate.js` | Deals a winnable board for a board number |
| `js/rng.js` | Seeded random number generator |
| `js/hints.js` | Free matching pairs |
| `js/winnable.js` | Is Winnable?: quick dead-end tests and the exact search |
| `js/winnable-worker.js` | Runs Is Winnable? in a Web Worker, so the page stays responsive |
| `js/stats.js` | Statistics: the record rules |
| `js/server.js` | Loads and saves statistics on the server; the player ID |
| `js/backgrounds.js` | Reads the list of background pictures |
| `js/view.js` | Canvas drawing and click hit-testing |
| `js/ui.js` | Menus, keyboard, dialogs |
| `js/fireworks.js` | Win animation |
| `help.html` | How to Play |
| `USER_MANUAL.md` | User manual |
| `tests/` | Model, page and server tests; `run_browser_tests.py` runs the pages; `cgi_host.py` runs `api.cgi` as a host would |

## Changes from the Java version

- Single-letter keys replace the Ctrl shortcuts.
- Right-click no longer changes the mouse pointer. Instead, a selected tile with only two of its kind left gets an orange border inside the blue one.
- There is no File menu. Exit is gone (close the tab instead). Saving moved to Game > Save game and Load saved game, with one save slot kept on the server instead of a `BRDnnnnn.sav` file per board, and an unfinished game can be resumed when the page is opened again.
- Game Sounds, Run Win Sequence and Maintenance Mode are gone. Pause is now P (it was Ctrl+P).
- Statistics are saved on a server under a player ID, instead of in `mjstats.txt`, so several people can keep their own statistics. The chosen background picture is saved with the player ID too.
- As in the Java version, the game starts on the board after your highest one; a new player starts at board 1. Board numbers produce different layouts from the Java version, so old statistics do not match the new boards.
- Is Winnable? searches for a way to clear the board, so it can answer "can be won" as well as "cannot be won", instead of only spotting some dead ends. It also considers buried tiles and no longer gives false alarms near the top tile and the edge tiles.
- Fireworks play on the board instead of in a separate window.

## License

MIT License

