### API

How the game client communicates with the server. `server.py` and `api.cgi` answer the same requests in the same way: the API code is in `api.cgi`, and `server.py` loads it from there.

All replies are JSON; errors look like `{"error": "message"}`.

Any request can also get:

- `429 Too Many Requests`, with a `Retry-After` header in seconds, when one address sends more than the server allows (`--rate` requests a minute; `--new-players` new players an hour for `POST /api/players`; for `api.cgi`, `MJ_RATE` and `MJ_NEW_PLAYERS`).
- `403` for a `POST` whose `Origin` header names another website (or is `null`). Requests with no `Origin` header, such as from scripts, are accepted.
- `400` for a body that isn't valid JSON, including numbers too long to read; `408` if the body stops arriving.
- `405` for a method other than `GET` or `POST`.

| Request                                      | Body                   | Reply                                                        |
| -------------------------------------------- | ---------------------- | ------------------------------------------------------------ |
| `POST /api/players`                          | `{}`                   | `201 {"id", "records": [], "saves", "settings"}`: a new player with a random ID |
| `GET /api/players/<id>`                      |                        | `200 {"id", "records", "saves", "settings"}`, or `404`       |
| `GET /api/backgrounds`                       |                        | `200 {"backgrounds": [file names]}`: the pictures in `backgrounds/`, sorted |
| `POST /api/players/<id>/rename`              | `{"newId"}`            | `200 {"id", "records", "saves", "settings"}`; `400` bad ID; `404`; `409` taken |
| `POST /api/players/<id>/merge`               | `{"into"}`             | `200 {"id", "records", "saves", "settings"}` of the player merged into (see below); `400` bad ID or same ID; `404` either player unknown |
| `POST /api/players/<id>/saves/<slot>`        | a saved game           | `200 {"saved": slot}`: replaces the game in that slot; `400` if invalid; `404` |
| `POST /api/players/<id>/saves/<slot>/delete` | `{}`                   | `200 {"deleted": true/false}`; `404`                         |
| `POST /api/players/<id>/settings`            | `{"background"}`       | `200 {"settings"}`: saves the player's settings; `400` if the picture isn't in `backgrounds/`; `404` |
| `POST /api/players/<id>/records`             | `{"records": [ ... ]}` | `200 {"saved": n}`: each record is inserted or replaces that board's record; `400` if any record is invalid (then none is saved) |

A record: `{"boardNum": 772, "result": "WON", "tilesLeft": 0, "hints": 2, "undos": 5, "tries": 3, "date": "2026-12-20", "duration": 431}`. A `TRY` has an even `tilesLeft` from 2 to 142 and `"duration": null`. IDs are 3 to 24 lower-case letters, numbers, hyphens or underscores; upper case is accepted and lowered. Request bodies are limited to 64 KB.

A saved game: `{"boardNum": 772, "moves": [[1, 2, 1, 13], [4, 1, 5, 1]], "seconds": 95, "hints": 1, "undos": 3, "tryCounted": true, "date": "2026-12-20"}`. Each move is the row and column of the two tiles removed, in order (rows 1 to 9, columns 1 to 15); there are 1 to 71 moves. `saves` in a player reply is `{"manual": game or null, "progress": game or null}`.

Settings: `{"background": "bkgd1.jpg"}`, the file name of a picture in the `backgrounds/` folder (JPEG, PNG, GIF, WebP, AVIF or BMP, up to 124 characters), or `null` for the default picture. The server refuses a name that isn't a file in that folder.

**Merging.** `POST /api/players/<id>/merge` with `{"into": "other-id"}` moves everything of `<id>` into `other-id` in one transaction, then deletes `<id>` (with its records and saved games). If anything fails, nothing changes.

- A board only one player has keeps its record.
- For a board both have, one record is kept: a `WON` beats a `TRY`; then the newer `date`; then fewer `tilesLeft`; then fewer `hints`; if still tied, the record of `other-id`. Its `tries` becomes the sum of both records' `tries`; the other fields come from the record kept.
- Saved games: `other-id` keeps the games in its own slots; a slot it has empty takes `<id>`'s game.
- Settings: `other-id` keeps its own background; if it has none, it takes `<id>`'s.

The game uses `rename` to create a new ID that keeps the current statistics, and `merge` to combine two existing IDs.
