# Winnable Mahjongg (web version)

Mahjongg Solitaire (web version 1.0) is a solitaire board game: clear all 144 tiles from the board by removing matching pairs. The unique feature of this implementation of Mahjongg is that every board can be won.  This manual covers starting the game, the mouse, the keyboard, every menu and toolbar item, and the statistics the game keeps.

## Starting the game

The game is a web page served by its own small server, which also saves your statistics. From the `mj-web` folder run:

```
python3 server.py
```

Then open http://localhost:8000/ in a desktop browser. If someone runs the server for you on the internet, just open the address they give you. (Opening `index.html` straight from the disk shows a "Loading..." message that never goes away.)

The page opens on the board after the highest board number in your statistics, so you always get a board you have not played before. The first time you play, it starts at board 1. Every board the game deals is guaranteed to be winnable, and a board number always produces the same layout, so you can replay any board or share a board number with someone else.

## How matching works

- Tiles are removed two at a time, and only from the left or right edge of a row. A tile with a neighbour on both sides, or a tile on top of it, is blocked.
- The board has 5 levels, and each level has its own left and right edges, so more tiles are free than it first appears.
- Most tiles match only an identical tile: Bamboo 1 matches Bamboo 1, not Bamboo 3 or Dots 1.
- Any Season matches any other Season (SPR, SUM, AUT, WIN), and any Flower matches any other Flower (PLUM, BAM, ORC, MUM).
- You win when the board is empty. You are stuck when tiles remain but no free pair matches.

## The screen

- The menu bar is at the top: Edit, Game, Tools, Options and Help.
- The board fills the rest of the window, over a background picture you can change. It grows and shrinks with the window and stays sharp on high-resolution screens.
- A dark panel labelled **Tiles left** in the top left corner of the window shows how many tiles are left on the board: 144 at the start, counting down by 2 with each pair removed.
- The toolbar sits in one row at the top right corner of the window. The items are (from left to right): a dark panel labelled **Open pairs** with the number of matching pairs free to remove right now, the Hint button and the Undo button. The two panels only show numbers; they are not buttons.
- The status bar along the bottom shows, from left to right:
  - on the left, the board number and your player ID.
  - on the right, the elapsed time playing the current board in minutes and seconds.

## Removing tiles with the mouse

A move is two left-clicks: click a free tile, then click its match. Clicks on blocked tiles are ignored.

| Mouse action | Where | What happens |
| --- | --- | --- |
| Left-click | A free tile, nothing selected | Selects the tile and draws a thick blue border around it. An orange border inside the blue one means only two tiles of this kind are left (see below). |
| Left-click | A matching free tile | Removes both tiles. Any tile underneath is revealed. |
| Left-click | A free tile that does not match | Moves the selection to the new tile. |
| Left-click | The selected tile again | Clears the selection. |
| Left-click | A blocked tile or empty space | Nothing. The current selection stays. |

**Reading the selection border**

The border around the selected tile tells you how many tiles of that kind are still in play:

- **Blue border only**: all 4 are still in play; no pair of this kind has been removed yet.
- **Blue border with an orange border inside it**: only 2 are left, because a pair has already been removed. The selected tile's match is the last one of its kind.

All four Seasons count as one kind, and so do all four Flowers. Undone moves are taken into account. Use it to decide which of three free identical tiles to take.

**Hints**

Each press of Hint shows a different free pair. When all pairs have been shown, it starts over. Every hint is counted in your statistics.

**When you are stuck or win**

- If you remove a pair and no free pair is left, a "No more moves." message appears. Undo, Restart or start a new game.
- When you clear the board, the clock stops and an animated fireworks display appears with "You won!" and your time. Click or press any key to stop the fireworks. The win is recorded in your statistics.

**Where tiles overlap**

The single tile on top of the pyramid partly covers four tiles. A click where tiles overlap always goes to the higher tile.

## Keyboard controls

You cannot pick tiles with the keyboard; moves need the mouse. Everything else has a single-letter key, with no Ctrl needed.

| Key | Action | Menu |
| --- | --- | --- |
| H | Show a hint | Help |
| U | Undo the last move | Edit |
| N | New game (next board number) | Game |
| R | Restart this board | Game |
| S | Select a board by number | Game |
| P | Pause the clock | Game |
| V | View games played (statistics) | Tools |
| A | Animate the solution (reveals the winning sequence) | Tools |
| W | Is Winnable? | Tools |
| ? | How to Play | Help |
| Esc | Close an open menu or dialog | |

- Upper- and lower-case letters both work.
- The keys are ignored while Ctrl, Alt or Meta is held, so the browser's own shortcuts (Ctrl+N, Ctrl+R and so on) still do what the browser normally does.
- The keys do nothing while a dialog is open, and while the fireworks are running any key just ends them.
- In an open menu, the left and right arrow keys move between menus, up and down move between items, and Enter chooses one.

## Menu options and toolbar actions

Click a menu title to open it. While one menu is open, moving the pointer over another title opens that menu instead. Each item shows its key on the right.

**Toolbar** 

| Button | Action |
| --- | --- |
| Open pairs | A label shows how many matching pairs are free to remove right now. Updated after every move. |
| Hint | Tints one free matching pair blue for 2.5 seconds. Same as Help > Hint. |
| Undo | Puts the last removed pair back on the board. You can keep pressing it to go back move by move, to the start of the game. Same as Edit > Undo Move. |

**Edit menu**

| Item | What it does |
| --- | --- |
| Undo Move (U) | Puts the last removed pair back. Each undo is counted in your statistics. Undoing after a win starts the clock again. |

**Game menu**

| Item | What it does |
| --- | --- |
| New (N) | Records the current game, then deals the next board number. After 32767 it goes back to 1. |
| Restart (R) | Records the current game as a try, then deals the same board again from the start and resets the clock. |
| Select... (S) | Allows the user to enter a board number from 1 to 32767 and deals that board. Use it to replay a board or try a particular one. |
| Save game | Keeps the game you're playing in your one save slot, together with its statistics. See *Saving and resuming games*. |
| Load saved game | Goes back to your saved game. See *Saving and resuming games*. |
| Pause (P) | Stops the clock and shows a Paused box over the dimmed board. Press Enter or click Resume to carry on; the clock picks up where it stopped. Pausing also saves the game in your save slot (see *Saving and resuming games*). |

**Tools menu**

| Item | What it does |
| --- | --- |
| View games played (V) | Opens the statistics table (see the next section). |
| Animate Solution (A) | Shows the solution: starting from the full board, it removes all 72 pairs in order, about 7 per second, then shows the cleared board for a moment. Afterwards your game comes back exactly as it was: the same tiles, your undo history, and the clock, which is paused while the animation plays. |
| Is Winnable? (W) | Computes whether the current position can still be won (see below). The game looks for a way to clear the board from the current position, trying every sequence of moves. The answer appears as a single icon over the board (see below). If it takes more than a moment, a spinning ring shows while it thinks; press any key or click to stop. |

**About IsWinnable?**

The game looks for a way to clear the board from the current position, trying every sequence of moves.  When the computation completes, the answer appears as an icon, with no box around it, over the board:

| Icon | Answer | Meaning |
| --- | --- | --- |
| Gold star | This board can be won. | It found a way to clear every tile from here. |
| Red circle with a slash | This board cannot be won. | A quick check found a dead end (such as no free pair, or two tiles of a kind stacked on top of each other), or it tried every possibility and none clears the board. |
| Blue question mark | Outcome unknown. | No answer was found within 10 seconds. |

While it thinks, a spinning blue ring shows instead. The answer icon goes away by itself after two seconds; any key or mouse click closes it sooner, and that key or click does nothing else in the game. Closing the spinning ring stops the check. Pointing at the icon shows the answer in words.

The "can be won" and "cannot be won" answers are always right. Near the end of a game the answer comes almost at once, because few real choices are left: when only two tiles of a kind remain, they can only pair with each other, so the game simply takes them. The hard cases are early in a game, when many kinds still have all four tiles in play; then the check can take a few seconds or, now and then, run out of time. While it thinks, the board and keys are paused; the clock keeps running.

**Options menu**

| Item | What it does |
| --- | --- |
| Player ID... | Shows your player ID and lets you switch to another one, create a new one, or merge your statistics into another (see Your player ID). |
| Select background... | Opens a picture chooser with previews of the pictures in the `backgrounds` folder. The current picture is marked. Click one to use it, or press Esc to keep the current one.  Your choice is saved with your player ID, so it comes back next time, on any computer where you use that ID. Until you choose one, the game uses `bkgd1.jpg`. |

**Help menu**

| Item | What it does |
| --- | --- |
| Hint (H) | Same as the Hint button. |
| How to Play (?) | Shows the rules, the mouse actions and the keys. |
| About... | Shows the version number and the current board number. |

## Saving and resuming games

**Save game and Load saved game (Game menu)**

- You have one save slot. **Game > Save game** keeps the game you're playing: the board, every pair removed (so Undo still works after loading), the clock and the hint and undo counts. The board is also recorded as a try in your statistics.
- You can save once you've removed at least one pair. A board you've won can't be saved.
- If you already have a saved game, Save asks before replacing it.
- **Pause (P) saves too.** It saves the game you're playing in the same slot, and the Paused box says "Game saved: board 772, 136 tiles left." If the slot holds a different board, Pause first asks whether to replace it; No pauses without saving. A save of the same board is replaced without asking.
- **Game > Load saved game** puts the saved game back on the board, and the clock carries on from the saved time. If you're in the middle of another game, it asks first; the game you leave is recorded as a try. Loading carries on the same try, so it doesn't add to the board's Tries.
- The saved game stays until you replace it or win its board. Winning that board deletes it.
- The Games Played Statistics window shows your saved game above the table (board, tiles left and the date saved), with a **Load** button.
- Saved games are kept on the server under your player ID, so they follow you to another computer.

**Resuming after closing the page**

- When you close the page or switch to another tab, the game you're playing is temporarily remembered, separately from your saved game.
- The next time you open the page, it asks "Resume board 772 where you left off?". **Yes** carries on with that game, clock included. **No** does what New does: it deals the next board.
- The same question appears when you switch back to a player ID that left a game unfinished.
- An untouched or won board isn't kept, so the question only appears when there's something to resume.

## Your player ID

Your statistics are saved on the server under a player ID. The first time you open the game in a browser, it makes up a random ID such as `amber-otter-4821` and remembers it in that browser, so next time you carry on where you left off.

Options > Player ID... shows your ID. Type an ID in the box (3 to 24 letters, numbers, hyphens or underscores; capitals become lower case) and choose **Switch to this ID** (or press Enter). **Cancel** or Esc closes the dialog without changes. What happens next depends on the ID you typed:

| The ID you typed | What happens |
| --- | --- |
| Doesn't exist yet | The game asks "There is no player called *peace*. Create it and move your statistics to it?" **Yes** gives your current ID, with all its statistics and saved games, the new name; use it to swap a random ID for one you can remember. **No** keeps the dialog open. |
| Exists, and you have no statistics under your current ID | You switch straight away. |
| Exists, and you have statistics under your current ID | The game asks what to do with them: **Merge**, **Switch only** or **Cancel** (see below). |

**Merge** copies your statistics into the other ID, switches to it, and deletes your current ID. Use it to combine the statistics you built up on two computers. It can't be undone. For a board both IDs have played, one record is kept, chosen in this order:

1. a win is kept over an unfinished try;
2. then the record with the newer date;
3. then the one with fewer tiles left;
4. then the one with fewer hints;
5. if they are still tied, the other ID's record.

The Tries of both records are added together. If both IDs have a saved game (or a game in progress), the other ID keeps its own; an empty slot takes yours. The same goes for the background picture: the other ID keeps its own choice, and takes yours only if it never chose one. The game you were playing is recorded first, so it is merged too.

**Switch only** plays as the other ID and leaves both IDs as they are, so you can switch back later. The game you were playing counts as a try for the ID you were using.

After switching or merging, if the ID left a game unfinished you're asked whether to resume it (see *Resuming after closing the page*); otherwise play continues on the board after that ID's highest.

- **Keep your ID somewhere safe.** It is the only way to get your statistics back in another browser, or after clearing this browser's data.
- **Starting over.** There is no way to clear your statistics, and creating an ID in this dialog takes your statistics with it. To start afresh with a new ID, clear this site's data in your browser (or open the game in a private window): the game then makes up a new random ID with no history, starting at board 1. Write down your old ID first if you may want to switch back to it.
- **There is no password.** Anyone who knows your ID can see and change your statistics, so don't use anything private as an ID.

## Statistics

The game keeps one record per board number: whether you won it, your best result if you did not, and how much help you used. View them with Tools > View games played (V). Boards are listed highest number first, and the list is scrollable.

| Column | Meaning |
| --- | --- |
| Board | The board number. |
| Result | WON if you cleared the board, TRY if you left it unfinished. |
| Tiles left | Fewest tiles you have left on the board over all your tries (0 for a win). |
| Hints | Hints used in the winning game, or in your best try. |
| Undos | Undos used in the winning game, or in your best try. |
| Tries | How many times you have played this board, counting the winning game. |
| Date | The date the record was made: your first try for a TRY, the day you won for a WON. |
| Duration | Time on the clock when you won (minutes:seconds). Shown only for WON boards. |

**What counts as a try**

- A board is recorded only after you have removed at least one pair. A full, untouched board is never recorded.
- A try is recorded when you leave the board with New, Restart, Select, Load saved game or Switch to this ID, and when you save the game. It is also recorded when you pause, switch to another tab or close the page, so an unfinished board is never lost. Coming back and carrying on doesn't count a second try.
- Each new try on a TRY board adds 1 to Tries. Tiles, Hints and Undos are replaced only when you get closer to clearing the board.
- Once a board is WON, leaving a replay unfinished changes nothing. Winning it again replaces the record with the new game's numbers, and Tries goes up by 1.
- A board can be recorded as won only once per deal. Undoing after a win and clearing the board again does not add a second win.

**Things to know**

- Statistics are saved on the server after every change, under your player ID. They come back when you reload the page or open the game later.
- If the server stops answering, a red "Statistics not saved" warning appears in the status bar. Keep playing: the game holds on to your records and sends them as soon as the server answers again. Closing the page while the warning shows can lose the latest changes.
- If the server couldn't be reached when the page opened, the warning stays and nothing is saved until you reload the page with the server running.
- Hint and undo counts start at 0 each time a board is dealt.
- The clock starts at 0:00 whenever a board is dealt or restarted, and stops when you win. Pause (P) stops it until you resume, and paused time doesn't count toward your Duration. Otherwise the clock keeps running, even while the tab is in the background.

