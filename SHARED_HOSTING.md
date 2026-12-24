# Running Mahjongg on shared web hosting

On a shared host the game needs no long-running program. The host's web
server (Apache or LiteSpeed) serves the game's files, and runs `api.cgi` once
for each statistics request. The script reads the request, updates the SQLite
database, prints a JSON reply and exits.

## What the host must allow

- Python 3 CGI scripts (Python 3.8 or later, with the standard `sqlite3` module).
- `.htaccess` files with `Options +ExecCGI` and `mod_rewrite`. Most cPanel hosts allow both.

## Files to upload

Upload these into the folder the game should live in, for example `public_html/mahjongg/`:

| File or folder | Notes |
| --- | --- |
| `index.html`, `help.html`, `style.css` | |
| `js/`, `tiles/`, `images/`, `backgrounds/` | |
| `api.cgi` | The whole statistics API in one file. Must be executable: permissions `755` |
| `.htaccess` | Sends `/api/...` to `api.cgi`, hides private files, sets cache and security headers |

Don't upload `server.py`, `tests/`, `data/`, `.git/` or the documents. `.htaccess` refuses to serve them anyway, in case they get uploaded by mistake.

Upload `api.cgi` with Unix line endings (LF). A script saved with Windows line endings fails with a "500 Internal Server Error" and nothing useful in the log.

## The database

By default `api.cgi` keeps the database in `mahjongg-data/mjstats.sqlite3` in your home folder, which is outside `public_html` and so can never be downloaded. The folder and the database are created on the first request.

To put it elsewhere, set `MJ_DB` in `.htaccess`, if your host allows `SetEnv`:

```
SetEnv MJ_DB /home/youruser/mahjongg-data/mjstats.sqlite3
```

Otherwise, change `default_db()` near the top of `api.cgi`.

To move existing statistics to the host, copy your local `data/mjstats.sqlite3` to that location while `server.py` is stopped. `api.cgi` switches the database to SQLite's classic rollback journal, because shared hosts often keep files on network storage, where WAL mode isn't safe. On a host you know uses a local disk, `SetEnv MJ_WAL 1` turns WAL back on.

Back up the database now and then. Most hosts' control panels can schedule a copy, or download it over SFTP.

## Other settings

These are also set with `SetEnv` in `.htaccess`:

| Variable | Default | Meaning |
| --- | --- | --- |
| `MJ_RATE` | `120` | API requests per minute from one address (`0` for no limit) |
| `MJ_NEW_PLAYERS` | `10` | New players per hour from one address (`0` for no limit) |

The limits are stored in the database, since nothing stays in memory between requests.

## If the Python path is different

`api.cgi` starts with `#!/usr/bin/env python3`. If your host's Python 3 lives somewhere else, such as `/usr/local/bin/python3.11` (the control panel or the host's help pages will say), change that first line to its full path.

## Checking it works

1. Open `https://yourdomain/mahjongg/api/backgrounds`. You should see a JSON list of picture names. A "500 Internal Server Error" usually means wrong permissions on `api.cgi` (`755`), Windows line endings, or the wrong Python path; the host's error log says which.
2. Open `https://yourdomain/mahjongg/`. The game should start and show a player ID under Options > Player ID....
3. Open `https://yourdomain/mahjongg/api.cgi`. You should get the JSON reply `{"error": "Not found."}`. If you see the script's Python code instead, the host isn't running `.cgi` files as programs; check the `AddHandler` and `Options` lines in `.htaccess`.

## Hosts with an unusual working folder

Some hosts, IONOS among them, start CGI scripts in a folder whose full path can't be looked up (`os.getcwd()` fails with `FileNotFoundError`), although files in it can still be opened by relative name. `api.cgi` is written for this: it is a single file, and it only uses relative paths (`backgrounds/`) and absolute ones (the database). If you change it, don't add code that asks for its own folder's full path, such as `os.getcwd()`, `os.path.abspath()` or `Path.resolve()`, or that imports a second file of your own.

## If the host has no mod_rewrite

The game sends its requests to `api/...`. Without rewriting, change `const API = 'api/players';` in `js/server.js` to `'api.cgi/players'`, and `const API_LIST = 'api/backgrounds';` in `js/backgrounds.js` to `'api.cgi/backgrounds'`.

## Testing on your own computer

`tests/cgi_host.py` stands in for the host's web server: it runs `api.cgi` as a new process for every request, and shows no folder listings. To run all the tests that way:

```
python3 tests/server_tests.py               # tests both server.py and api.cgi
python3 tests/run_browser_tests.py --cgi
```
