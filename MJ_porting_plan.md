# MJ porting plan: Mahjongg Solitaire to HTML and JavaScript

This plan moves Mahjongg Solitaire (Java Swing, version 0.55) to a web page that runs in a desktop browser. The board is drawn on an HTML canvas, the menus and dialogs are plain HTML, and there is no server code: the game is a folder of static files.

## Decisions

| Topic | Decision |
| --- | --- |
| Technology | Plain HTML, CSS and JavaScript (ES modules). No framework and no build step. |
| Board drawing | One `<canvas>` element, scaled to fit the window. |
| Keyboard | Single-letter keys replace every Ctrl shortcut. Alt menu keys are dropped. |
| Tile count | Selecting a tile with a left-click shows 4 or 2 in the status bar: how many tiles of that kind are still in play. Right-click does nothing, and the mouse pointer never changes. |
| Not built | Exit, Pause, saving and opening games, saving statistics and settings, game sounds. |
| Board numbers | A new seeded random number generator. Each board number still gives the same layout every time, but not the same layout as the Java version. Old statistics will not match the new boards, which is accepted. |
| First board | Each page load deals a random board number from 1 to 32767. |
| Maintenance Mode | Left out, with no plan to bring it back. |
| Clock | Keeps running while the tab is in the background; the Duration statistic includes that time. |

**Later change (December 20, 2026): tile count shown by the border.** The "Tiles of this kind left" text was removed from the status bar. A selected tile always has the 4-pixel blue border; when only two tiles of its kind are left, a second 4-pixel border in orange is drawn just inside the blue one. The sections below that mention the tile count in the status bar describe the original design.

**Later change (December 20, 2026): toolbar in one row.** The free-pair count moved from the bottom right of the canvas into a box the size of a toolbar button. The toolbar is now one row at the top right of the window (not of the board): count, Hint, Undo. When it would cover the top row of tiles in a narrow window, the board is fitted into the space below it. A matching box in the top left corner of the window shows the number of tiles left on the board, with the same rule.

**Later change (December 23, 2026): labelled readouts.** The free-pair count and the tiles-left count are no longer button-sized boxes. Each is a dark, rounded panel with a label ("Open pairs", "Tiles left") and the number, so they don't look like the buttons.

**Later change (December 20, 2026): Pause.** Pause is back, as P and Game > Pause. It stops the clock and shows a Paused box over the dimmed board; Enter or Resume carries on, and paused time is left out of the Duration.

**Later change (December 22, 2026): merging player IDs.** The Rename button is gone from Options > Player ID.... Switch to this ID now covers everything: an ID that doesn't exist can be created, taking the statistics along (a rename); an existing ID, when the current one has statistics, offers Merge, Switch only or Cancel. Merge happens on the server in one transaction and deletes the merged ID. For a board both have, a win beats an unfinished try, then the newer date, fewer tiles left, fewer hints, and finally the other ID's record; Tries are added up; saved games move only into empty slots.

**Later change (December 20, 2026): saving and resuming games.** Saving is back, replacing the "saving and opening games" part of *Not built*. Game > Save game and Load saved game use one save slot per player, kept on the server; the statistics window shows the saved game with a Load button, and winning its board deletes it. No keyboard shortcut. Separately, the game in progress is kept when the tab is hidden or closed, and the next visit asks "Resume board N?" (Yes carries on; No does New). A saved game stores the board number and the pairs removed, and is checked move by move before loading. The clock carries on from the saved time. Pause also saves into the slot, asking first only when a different board is saved there.

**Later change (December 20, 2026): Animate Solution restores the game.** It no longer re-deals the board or records a try. It saves the position (tiles, undo history, clock), plays the solution from the full board, pauses 1.5 seconds on the cleared board, then puts the game back exactly as it was. The clock is held while it plays.

**Later change (December 20, 2026): exact Is Winnable?.** The check now searches for a way to clear the board, in a Web Worker with a 10-second limit and a spinner dialog (with Cancel) after 300 ms. Answers: can be won, cannot be won (quick dead-end test or exhausted search), or unknown (time ran out). The search makes "safe" moves without branching (the last two of a kind when both are free; all four of a kind when all are free), branches only on kinds with four left, orders choices by how many tiles they leave free, remembers lost positions, and restarts with a doubling budget and some randomness. In testing it answered 57 of 60 full boards and all positions with fewer than 108 tiles.

**Later change (December 20, 2026): saved statistics.** After the port, statistics became saved on a server, which replaces the "saving statistics" part of *Not built* and the *First board* rule above:

- `mj-web/server.py` (Python standard library, SQLite) serves the game and saves statistics. The game no longer runs under a plain file server: it still plays there, but warns that statistics are not saved.
- Several players, each with a random ID kept in the browser and changeable with Options > Player ID.... There are no passwords; that risk is accepted.
- The page opens on the board after the player's highest board number, or board 1 for a new player.
- Settings (the background) are still not saved. See `mj-web/README.md` for the details.

## Scope

**Kept, with the same behavior**

- Matching tiles with the mouse: select, deselect, change selection, remove a pair.
- Hint and Undo, on the toolbar and in the menus.
- New, Restart and Select (pick a board number from 1 to 32767).
- Every dealt board is winnable, and Animate Solution plays the solution.
- Is Winnable? (the deadlock check).
- The count of free pairs at the bottom right corner of the board.
- The status bar with the board number and the clock.
- The "No more moves." message and the fireworks when you win.
- View games played (statistics), for the current browser session only.
- Select background, from the pictures that come with the game, for the current session only.
- How to Play and About.

**Dropped**

| Feature | Reason |
| --- | --- |
| File menu (Open, Save, Save As, Exit) | Saving, opening and Exit are out of scope. With them gone the menu is empty. |
| Pause | Out of scope. The clock keeps running. |
| Game Sounds | Out of scope (it was never implemented in Java either). |
| Right-click pointer signal | Replaced by the tile count in the status bar. |
| Run Win Sequence | It reads moves from a saved file and waits for Enter in a terminal; neither exists in a browser. |
| Maintenance Mode | Its purpose is building custom boards to save, and saving is out of scope. |
| Alt+T and Alt+U toolbar keys, Alt menu keys | Covered by the single-letter keys; Alt keys clash with browser menus. |
| `mjstats.txt`, `mjsettings.properties` | Nothing is stored between visits. |

## Files

```
mj-web/
  index.html          page layout: menu bar, canvas, toolbar, status bar, dialogs
  style.css           layout and look
  js/main.js          start-up: load images, deal the first board, connect everything
  js/rng.js           seeded random number generator
  js/board.js         the board model: positions, blocking, remove, undo
  js/generate.js      deals a winnable board for a board number, and its solution
  js/hints.js         finds free matching pairs
  js/winnable.js      the deadlock check
  js/stats.js         statistics for the session
  js/view.js          draws the board on the canvas and finds the clicked tile
  js/ui.js            menus, toolbar, keyboard, dialogs, status bar
  js/fireworks.js     the win animation
  tiles/              tile pictures, copied from the Java project (r0_c0.png ...)
  backgrounds/        background pictures, copied from the Java project
  help.html           How to Play, from HelpMe.txt and the user manual
```

The page loads its pictures by URL, and browsers block that for pages opened straight from disk. During development, serve the folder with any local web server, for example `python3 -m http.server`.

## Game logic port

Port these Java classes to JavaScript one for one. Keep their rules exactly, except where noted.

| Java | JavaScript | Notes |
| --- | --- | --- |
| `Tile`, `TilePair` | `board.js` | The same grid: rows 1 to 9, columns A to O, 5 layers, with the half-row shift for row 5 and the top tile. Tile values and the matching rule (any Season matches any Season, any Flower matches any Flower) stay the same. |
| `Board` | `board.js` | Blocking, removing the top tile, the move history and undo, tiles left. Drop the text-console code (`Screen`, `show`) and the `.sav` load and save. |
| `EmptySpots`, `TileValuePairList`, `Board.generate` | `generate.js` | Same method of dealing winnable boards. Use the new generator from `rng.js` in place of `java.util.Random`. |
| `Hints`, `Queue` | `hints.js` | Use a plain array as the queue. Keep the order in which hints are shown, and the check that drops hints that are out of date. |
| `IsWinnable` | `winnable.js` | Both deadlock checks, unchanged. |
| `Stats` | `stats.js` | Same record rules, kept in memory (see Statistics). |

**Random numbers.** `rng.js` provides a small, well-known seeded generator such as mulberry32, seeded with the board number. Dealing a board, and the shuffle of tile pairs, use only this generator. The same board number must give the same layout on every visit and in every browser, so Restart and Select keep working.

## Screen layout

```
+--------------------------------------------------------------+
| Edit  Game  Tools  Options  Help                    menu bar |
+--------------------------------------------------------------+
|                                                    [Hint]    |
|                                                    [Undo]    |
|                    canvas: background + tiles                |
|                                                              |
|                                                         12   |  free pairs
+--------------------------------------------------------------+
| Board: 4821        Tiles of this kind left: 4          3:27  |  status bar
+--------------------------------------------------------------+
```

- The canvas fills the space between the menu bar and the status bar.
- The board is drawn at its original size (the Java window was 940 × 640 pixels) and scaled to fit, keeping its shape.
- On high-resolution screens the canvas is drawn at the screen's real pixel density (`devicePixelRatio`) so tiles stay sharp.
- The Hint and Undo buttons are HTML buttons placed over the top right corner of the canvas, not drawn on it, so they get normal focus, tooltips and keyboard behavior.
- The status bar is always shown. The Java version hid it on short screens, but it now carries the tile count.

## Drawing the board (`view.js`)

Redraw the whole canvas whenever something changes. The board is small, so there is no need to redraw only parts of it.

1. Draw the background picture, scaled to cover the canvas.
2. Draw tiles layer by layer from the bottom, using the same position rules as the Java `TileView`.
3. Draw shadows to the left of and below unselected tiles, the same way as `TileView`.
4. Draw the selected tile with a 4-pixel blue border inside its edge.
5. Draw a hinted tile with a blue wash at 25% opacity on top. Clear it after 2.5 seconds with `setTimeout`.
6. Draw the count of free pairs in white at the bottom right corner.

**Pictures.** Load all tile pictures and the background before drawing the first board. Show a short "Loading..." message until they are ready. This replaces the Java `MediaTracker`.

**Finding the clicked tile.** Convert the click from screen pixels to board pixels, allowing for the scale. Then find the tile under that point as `BoardView.FindClickedTile` does: where tiles overlap, the one on the higher layer wins.

## Mouse

The game acts on the left button's release (`pointerup`), as the Java version does.

| Action | Result |
| --- | --- |
| Left-click a free tile, nothing selected | Select it; show the tile count in the status bar. |
| Left-click a matching free tile | Remove both; clear the tile count. |
| Left-click a free tile that does not match | Move the selection to it; show that tile's count. |
| Left-click the selected tile | Deselect it; clear the tile count. |
| Left-click a blocked tile or empty space | Nothing changes. |
| Right-click anywhere on the board | Nothing. The browser's right-click menu is turned off over the canvas so it does not cover the board. |
| Any click while Animate Solution is running | Ignored. |

**Tile count.** When a tile is selected, the status bar shows how many tiles of its kind are still on the board:

- **4** if no pair of that kind has been removed yet.
- **2** if one pair of that kind has been removed.

All four Seasons count as one kind, and so do all four Flowers. Work out the number from the move history, so Undo is accounted for: 4 minus 2 for each removed pair of that kind. The field is blank whenever no tile is selected. The mouse pointer stays the normal arrow at all times.

## Keyboard

Keys work when the game page has focus and no dialog is open. They are ignored while Ctrl, Alt or Meta is held, so browser shortcuts such as Ctrl+N keep their normal meaning. Letters work in upper or lower case.

| Key | Action | Replaces |
| --- | --- | --- |
| H | Hint | Ctrl+H, Alt+T |
| U | Undo | Ctrl+U, Alt+U |
| N | New game | Ctrl+N |
| R | Restart | (no shortcut before) |
| S | Select board | (no shortcut before) |
| V | View games played | Ctrl+V |
| A | Animate Solution | Ctrl+A |
| W | Is Winnable? | (no shortcut before) |
| ? | How to Play | (no shortcut before) |
| Esc | Close the open dialog | |

Ctrl+O, Ctrl+S, Ctrl+P and Ctrl+X have no replacement, because Open, Save, Pause and Exit are not built. Show the key next to each menu item, for example "Hint   H".

## Menus

The menu bar is built from HTML buttons that open drop-down lists. Menus open on click and close on Esc or on a click elsewhere.

| Menu | Items |
| --- | --- |
| Edit | Undo Move (U) |
| Game | New (N), Restart (R), Select... (S) |
| Tools | View games played (V), Animate Solution (A), Is Winnable? (W) |
| Options | Select background... |
| Help | Hint (H), How to Play (?), About... |

## Dialogs

Replace every Java pop-up with an HTML `<dialog>` element. These don't stop the program the way Java pop-ups do, so code that ran after a pop-up closed must move into the dialog's close handler.

| Dialog | Contents |
| --- | --- |
| Select board | A number field (1 to 32767), OK and Cancel. A value that is not a number or is out of range shows a message in the dialog instead of being ignored. |
| No more moves | "No more moves." with an OK button. Shown after a removal that leaves tiles but no free pair. |
| Is Winnable? | "This board cannot be won (deadlock detected)." or "Outcome unknown, may be winnable." |
| Games played | The statistics table (see Statistics). |
| Select background | A grid of thumbnails of the pictures in `backgrounds/`. A click applies the picture and closes the dialog. |
| How to Play | `help.html` in a scrolling panel. |
| About | The version number and the current board number. |

Don't use the browser's `alert` and `prompt`: they can't be styled and some browsers let users block them.

## Status bar

| Left | Middle | Right |
| --- | --- | --- |
| `Board: 4821` | `Tiles of this kind left: 4` (blank when nothing is selected) | Clock, minutes:seconds |

The clock starts at 0:00 when a board is dealt (New, Restart, Select, or page load) and ticks once a second with `setInterval`. Count seconds from the time the board was dealt, not by adding 1 per tick, so the clock stays right when the browser slows timers in background tabs.

## Statistics (`stats.js`)

Statistics are kept in memory and cleared when the page is reloaded or closed. View games played shows the boards played in the current session.

- Keep the Java record rules: one record per board; WON or TRY; fewest tiles left; hints; undos; tries; date; and duration for wins.
- A board counts as a try once at least one pair is removed. The try is recorded when you leave the board with New, Restart or Select.
- Closing or reloading the page discards the current game without recording it.
- Show the records in an HTML table with the same columns as the Java window, highest board number first.
- **Bug fix:** reset the hint and undo counters every time a board is dealt. In Java they carry over after a win.
- **Bug fix:** save hints and undos on TRY records too. In Java these always show 0.

**First board.** With no saved statistics there is no "highest board played" to continue from. On page load, deal a random board number from 1 to 32767. New then moves to the next number, as in Java.

## Animations

Use `requestAnimationFrame` and `setTimeout` in place of the Java threads, `SwingWorker` and `Thread.sleep`.

- **Animate Solution:** reset the board to full if it isn't, then remove one solution pair every 150 ms until all 72 are gone. Turn off board clicks, Hint, Undo and the game keys while it runs.
- **Fireworks:** when the board is cleared, record the win, then play a fireworks animation on a canvas laid over the board. A click or any key ends it. Write the animation fresh; the Java version is an old Java applet.
- **Hint highlight:** clear it after 2.5 seconds.

## Work plan

1. **Model.** Port `board.js`, `rng.js`, `generate.js`, `hints.js` and `winnable.js`. Write browser-free tests: every board number from 1 to 1,000 deals 144 tiles, its solution clears the board, and dealing the same number twice gives the same layout.
2. **Drawing.** `view.js` with the picture loading, scaling, shadows, selection border and hint wash. Check the result against screenshots of the Java game.
3. **Mouse play.** Clicks, finding the clicked tile, removal, the tile count, Undo, Hint, the free-pair count and "No more moves."
4. **Page parts.** Menu bar, toolbar buttons, status bar and clock, keyboard keys.
5. **Dialogs.** Select board, Is Winnable?, About, How to Play, Select background.
6. **Statistics.** `stats.js` and the Games played table, with both bug fixes.
7. **Animations.** Animate Solution and fireworks.
8. **Browser testing.** Current Chrome, Firefox, Edge and Safari on the desktop, at several window sizes and at 100% and 200% display scaling.

## Testing checklist

- [ ] The same board number deals the same layout after a reload and in a different browser.
- [ ] Every dealt board can be cleared by Animate Solution.
- [ ] Blocked tiles can't be selected; tiles on the higher layer win where tiles overlap.
- [ ] The tile count shows 4, then 2 after one pair of that kind is removed, and goes back to 4 after Undo.
- [ ] Seasons and Flowers each count as one kind of four.
- [ ] The tile count clears on deselect, on removal, and on New, Restart and Select.
- [ ] Right-click does nothing and shows no browser menu over the board; the pointer never changes.
- [ ] Each letter key works, and does nothing while a dialog is open or with Ctrl, Alt or Meta held.
- [ ] Ctrl+N, Ctrl+S and other browser shortcuts still do their normal browser action.
- [ ] Hint cycles through the free pairs and the highlight clears after 2.5 seconds.
- [ ] "No more moves." appears when it should and not when a free pair remains.
- [ ] Statistics record tries and wins correctly, and the counters reset for each new board.
- [ ] The board scales cleanly as the window is resized and stays sharp at 200% scaling.
- [ ] Clicks, keys and the toolbar are ignored while Animate Solution runs.

