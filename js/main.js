// Start-up and game control: dealing boards, handling clicks, the clock,
// and connecting the menus, toolbar and keys to game actions.

import { Board, tilesMatch } from './board.js';
import { generateBoard } from './generate.js';
import { Hints, countMoves } from './hints.js';
import { checkWinnable } from './winnable.js';
import { Stats, formatDuration, today } from './stats.js';
import { BoardView } from './view.js';
import { Fireworks } from './fireworks.js';
import { listBackgrounds, backgroundUrl } from './backgrounds.js';
import { StatsServer } from './server.js';
import {
  setupMenus,
  setActionsEnabled,
  bindKeys,
  showMessage,
  askBoardNumber,
  showStats,
  chooseBackground,
  showHelp,
  askPlayer,
  showThinking,
  showVerdict,
  showPaused,
  askYesNo,
  askChoice,
  describeSave,
} from './ui.js';

const VERSION = '1.0';
const BOARD_MAX = 32767;
const ANIMATE_STEP_MS = 150;
const WINNABLE_TIME_LIMIT_MS = 10000; // Is Winnable? gives up after this long
const ANIMATE_END_PAUSE_MS = 1500; // how long the cleared board shows before the game comes back

// Used at start-up if present; otherwise the first picture in the folder.
const DEFAULT_BACKGROUND = 'bkgd1.jpg';

// Where each tile value's picture is in tiles/ (row, column of the original tile sheet).
const TILE_SHEET = [
  [3, 8], // 0: empty
  [0, 0], [0, 1], [0, 2], [0, 3], [0, 4], [0, 5], [0, 6], [0, 7], [0, 8], // 1-9 Dots
  [4, 5], // 10
  [1, 0], [1, 1], [1, 2], [1, 3], [1, 4], [1, 5], [1, 6], [1, 7], [1, 8], // 11-19 Bamboo
  [4, 7], // 20
  [2, 0], [2, 1], [2, 2], [2, 3], [2, 4], [2, 5], [2, 6], [2, 7], [2, 8], // 21-29 Characters
  [4, 6], // 30
  [3, 4], [3, 5], [3, 6], [3, 7], // 31-34 winds N, S, E, W
  [3, 2], [3, 0], [3, 1], [3, 3], // 35-38 Seasons
  [4, 0], [4, 2], [4, 3], [4, 1], // 39-42 Flowers
];

// Actions turned off while Animate Solution runs.
const GAME_ACTIONS = ['undo', 'hint', 'new', 'restart', 'select', 'pause', 'save', 'load', 'animate', 'winnable'];

const $ = (id) => document.getElementById(id);

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Could not load ${src}`));
    img.src = src;
  });
}

class Game {
  constructor(tileImages) {
    this.board = new Board();
    this.hints = new Hints(this.board);
    this.stats = new Stats();
    this.server = new StatsServer();
    this.stats.onChange = (record) => this.server.save(record);
    this.server.onSaveState = (ok) => this.showSaveState(ok);
    this.view = new BoardView($('board'), this.board, tileImages);
    this.fireworks = new Fireworks($('fireworks'));
    this.selected = null;
    this.animating = false;
    this.checking = false; // Is Winnable? is thinking
    this.pausedAt = null; // when Pause was chosen (performance.now()), while paused
    this.winnableTimeLimitMs = WINNABLE_TIME_LIMIT_MS;
    this.backgroundFile = DEFAULT_BACKGROUND;
    this.startTime = performance.now();
    this.stoppedAt = null; // clock value in seconds once the board is won
    /** Saved games: manual (Game > Save game) and progress (for resuming). */
    this.saves = { manual: null, progress: null };

    // Keep the board clear of the toolbar (top right corner, fixed size).
    const toolbar = $('toolbar');
    this.view.reserve = {
      width: toolbar.offsetWidth + 8 + 6, // right margin + a small gap
      height: toolbar.offsetTop + toolbar.offsetHeight + 4,
    };
    const tilesBox = $('tiles-readout');
    this.view.reserveLeft = {
      width: tilesBox.offsetLeft + tilesBox.offsetWidth + 6,
      height: tilesBox.offsetTop + tilesBox.offsetHeight + 4,
    };
    this.view.onLayout = () => {
      if (this.fireworks.running) this.fireworks.resize();
    };
    new ResizeObserver(() => this.view.resize()).observe($('stage'));
    window.matchMedia('(resolution: 1dppx)').addEventListener?.('change', () => this.view.resize());

    const canvas = $('board');
    canvas.addEventListener('pointerup', (e) => {
      if (e.button === 0) this.onClick(e.clientX, e.clientY);
    });
    $('stage').addEventListener('contextmenu', (e) => e.preventDefault());
    $('fireworks').addEventListener('click', () => this.endFireworks());
    // A click anywhere else (menu bar, toolbar, status bar) ends the fireworks
    // too, and then does its usual job, so a menu or button works first time.
    // A click on the fireworks over the board only ends them (handled above).
    document.addEventListener(
      'pointerdown',
      (e) => {
        if (this.fireworks.running && e.target !== $('fireworks')) this.endFireworks();
      },
      true,
    );

    this.menus = setupMenus((action) => this.doAction(action));
    bindKeys(
      {
        h: () => this.doAction('hint'),
        u: () => this.doAction('undo'),
        n: () => this.doAction('new'),
        r: () => this.doAction('restart'),
        s: () => this.doAction('select'),
        p: () => this.doAction('pause'),
        v: () => this.doAction('stats'),
        a: () => this.doAction('animate'),
        w: () => this.doAction('winnable'),
        '?': () => this.doAction('help'),
        f: () => this.previewFireworks(), // developer key, not in the menus
      },
      (e) => {
        // While the fireworks run, any key ends them and does nothing else.
        if (this.fireworks.running) {
          this.endFireworks();
          return true;
        }
        if (this.menus.isOpen()) {
          this.menus.close();
          return e.key === 'Escape';
        }
        return false;
      },
    );

    setInterval(() => this.updateClock(), 250);

    // Save the try in progress when the tab is hidden or closed.
    const onHide = () => this.saveOnExit();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') onHide();
    });
    window.addEventListener('pagehide', onHide);
  }

  async start() {
    const player = await this.connectPlayer();
    // The player's own picture if they chose one and it is still there.
    const chosen = player?.settings?.background;
    if (!(chosen && (await this.useBackground(chosen)))) {
      if (!(await this.useBackground(DEFAULT_BACKGROUND))) {
        // The default picture is missing: use the first one in the folder, if any.
        const [first] = await listBackgrounds();
        this.backgroundFile = null;
        if (first) await this.useBackground(first);
      }
    }
    this.view.resize();
    await this.openFirstBoard();
  }

  /** Show a background picture. Resolves to true if it loaded. */
  async useBackground(file) {
    try {
      const img = await loadImage(backgroundUrl(file));
      this.backgroundFile = file;
      this.view.setBackground(img);
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Deal the first board for the player: offer to resume the game left
   * unfinished last time, or else deal the board after their highest.
   * record: whether to record the game on the board now as a try first.
   */
  async openFirstBoard({ record = true } = {}) {
    const g = this.saves.progress;
    if (g) {
      if (this.restoreGame(g, { record })) {
        // Hold the clock while the question is open.
        this.pausedAt = performance.now();
        this.updateClock();
        const yes = await askYesNo(
          'Resume game',
          `Resume board ${g.boardNum} where you left off? ` +
            `${144 - 2 * g.moves.length} tiles left, ${formatDuration(g.seconds)} on the clock.`,
        );
        this.startTime += performance.now() - this.pausedAt;
        this.pausedAt = null;
        this.updateClock();
        if (!yes) {
          this.forgetSave('progress');
          this.doAction('new');
        }
        return;
      }
      this.forgetSave('progress'); // it no longer fits its board
    }
    this.deal(this.firstBoard(), { record });
  }

  // ---------- Saved games ----------

  /**
   * The game in progress as a saved game, or null if there is nothing worth
   * saving (no pair removed yet, or the board won). During Animate Solution
   * it is the game as it was before the animation.
   */
  currentGame() {
    const before = this.beforeAnimation;
    const snap = before ? before.board : this.board;
    if (snap.history.length === 0 || snap.tilesLeft === 0 || this.stats.winRecorded) return null;
    return {
      boardNum: this.board.boardNum,
      moves: snap.history.map(({ alpha, bravo }) => [alpha.row, alpha.col, bravo.row, bravo.col]),
      seconds: before ? before.clock : (this.stoppedAt ?? this.elapsedSeconds()),
      hints: this.stats.hints,
      undos: this.stats.undos,
      tryCounted: this.stats.tryCounted,
      date: today(),
    };
  }

  /** Can these moves be played, in order, on a fresh deal of the board? */
  static movesFit(boardNum, moves) {
    const b = new Board();
    generateBoard(b, boardNum);
    for (const [r1, c1, r2, c2] of moves) {
      if (!b.inRange(r1, c1) || !b.inRange(r2, c2) || (r1 === r2 && c1 === c2)) return false;
      const t1 = b.getTop(r1, c1);
      const t2 = b.getTop(r2, c2);
      if (t1.value <= 0 || t2.value <= 0 || b.isBlocked(r1, c1) || b.isBlocked(r2, c2) || !tilesMatch(t1, t2)) return false;
      b.remove(r1, c1, r2, c2);
    }
    return !b.isWon();
  }

  /**
   * Put a saved game on the board: its moves (so Undo still works), clock,
   * hint and undo counts. The game on the board before is recorded as a try
   * first, unless record is false. Returns false, changing nothing, if the
   * moves do not fit the board.
   */
  restoreGame(g, { record = true } = {}) {
    if (!Game.movesFit(g.boardNum, g.moves)) return false;
    if (record) this.stats.leaveBoard(this.board);
    generateBoard(this.board, g.boardNum);
    for (const [r1, c1, r2, c2] of g.moves) this.board.remove(r1, c1, r2, c2);
    this.stats.startBoard();
    this.stats.hints = g.hints;
    this.stats.undos = g.undos;
    this.stats.tryCounted = g.tryCounted; // carry on the same try
    this.startTime = performance.now() - g.seconds * 1000;
    this.stoppedAt = null;
    this.boardChanged();
    this.updateClock();
    return true;
  }

  /** Delete a saved game here and on the server. */
  forgetSave(slot) {
    if (!this.saves[slot]) return;
    this.saves[slot] = null;
    this.server.deleteGame(slot);
  }

  /** Game > Save game: keep the game in progress in the single save slot. */
  async saveGame() {
    if (this.board.tilesLeft === 0 || this.stats.winRecorded) {
      return showMessage('Save game', 'This board has been won, so there is nothing to save.');
    }
    if (this.board.history.length === 0) {
      return showMessage('Save game', 'Remove at least one pair before saving.');
    }
    if (!this.server.playerId) {
      return showMessage('Save game', 'Games cannot be saved: the statistics server could not be reached when the page was opened.');
    }
    const old = this.saves.manual;
    if (old && !(await askYesNo('Save game', `Replace your saved game (${describeSave(old)})?`))) return;
    this.stats.recordTry(this.board); // the statistics are saved too
    const game = this.currentGame();
    try {
      await this.server.saveGame('manual', game);
    } catch (err) {
      return showMessage('Save game', `The game was not saved. ${err.message}`);
    }
    this.saves.manual = game;
    showMessage('Save game', `Game saved: board ${game.boardNum}, ${this.board.tilesLeft} tiles left.`);
  }

  /** Game > Load saved game (also the Load button in the statistics window). */
  async loadSavedGame() {
    const g = this.saves.manual;
    if (!g) return showMessage('Load saved game', 'There is no saved game.');
    const now = this.currentGame();
    const same = now && now.boardNum === g.boardNum && JSON.stringify(now.moves) === JSON.stringify(g.moves);
    if (now && !same) {
      const ok = await askYesNo(
        'Load saved game',
        `Load your saved game (${describeSave(g)})? The game you are playing on board ${this.board.boardNum} will be recorded as a try.`,
      );
      if (!ok) return;
    }
    if (!this.restoreGame(g)) {
      this.forgetSave('manual');
      showMessage('Load saved game', 'The saved game no longer fits its board, so it has been deleted.');
    }
  }

  /** After a win: a saved game of this board is no longer needed. */
  forgetSavesOfBoard(boardNum) {
    for (const slot of ['manual', 'progress']) {
      if (this.saves[slot]?.boardNum === boardNum) this.forgetSave(slot);
    }
  }

  // ---------- Player and saved statistics ----------

  /** Load the player's statistics from the server. */
  async connectPlayer() {
    try {
      const player = await this.server.connect();
      this.stats.load(player.records);
      this.saves = player.saves ?? { manual: null, progress: null };
      this.showPlayer();
      return player;
    } catch (err) {
      this.stats.load([]);
      this.showPlayer();
      this.showWarning(
        'Statistics not saved',
        `${err.message} Statistics will not be saved this time. Start the game with server.py and reload the page.`,
      );
    }
  }

  /** The board after the highest one played, or board 1 for a new player. */
  firstBoard() {
    const high = this.stats.highestBoard();
    if (high === 0) return 1;
    return high >= BOARD_MAX ? 1 : high + 1;
  }

  showPlayer() {
    const id = this.server.playerId;
    $('status-player').textContent = id ? `Player: ${id}` : '';
  }

  showWarning(text, detail) {
    const el = $('status-warning');
    el.textContent = text ? `\u26a0 ${text}` : '';
    el.title = detail ?? '';
    el.hidden = !text;
  }

  showSaveState(ok) {
    if (ok) this.showWarning(null);
    else this.showWarning('Statistics not saved', 'The statistics server is not answering. The game will keep trying.');
  }

  saveOnExit() {
    // During Animate Solution, record the game as it was before the animation.
    const saved = this.beforeAnimation?.board;
    this.stats.recordTry(saved ? { boardNum: this.board.boardNum, tilesLeft: saved.tilesLeft } : this.board);
    this.server.sendOnExit();
    // Keep the game in progress, so it can be resumed next time.
    const game = this.currentGame();
    if (game) {
      this.saves.progress = game;
      this.server.beaconGame('progress', game);
    } else if (this.saves.progress) {
      this.saves.progress = null;
      this.server.beaconGame('progress', null);
    }
  }

  /** Before switching player: keep the game in progress for the old player. Resolves when sent. */
  saveProgress() {
    const game = this.currentGame();
    if (game) {
      this.saves.progress = game;
      return this.server.saveGame('progress', game).catch((err) => console.warn('Game in progress not saved:', err.message));
    }
    if (this.saves.progress) {
      this.saves.progress = null;
      return this.server.deleteGame('progress');
    }
    return Promise.resolve();
  }

  /**
   * Options > Player ID...: switch to another ID. Depending on the ID typed:
   *   - it doesn't exist: offer to create it, taking the statistics along
   *     (the current ID is renamed);
   *   - it exists and this ID has statistics: Merge, Switch only or Cancel;
   *   - it exists and this ID has nothing: just switch.
   */
  async changePlayer() {
    await askPlayer(this.server.playerId, {
      switchTo: async (id) => {
        if (id === this.server.playerId) return;
        if (!/^[a-z0-9_-]{3,24}$/.test(id)) throw new Error('Use 3 to 24 letters, numbers, hyphens or underscores.');
        let player;
        try {
          player = await this.server.lookUp(id);
        } catch (err) {
          if (err.status !== 404) throw err;
          const create = await askYesNo(
            'Player ID',
            `There is no player called ${id}. Create it and move your statistics to it? ` +
              `Your ID ${this.server.playerId} will be replaced by ${id}.`,
          );
          if (!create) return 'stay';
          await this.server.rename(id);
          this.showPlayer();
          return;
        }
        const hasStats = this.stats.records.size > 0 || this.currentGame() !== null || !!this.saves.manual;
        if (!hasStats) return this.switchToPlayer(player);
        const choice = await askChoice(
          'Player ID',
          `${id} already has statistics. Merge your statistics from ${this.server.playerId} into ${id}? ` +
            `For a board you both played, a win is kept over an unfinished try, then the newer record; ` +
            `the tries are added together. ${id} keeps its own saved game, if it has one. ` +
            `${this.server.playerId} is then deleted; this cannot be undone. ` +
            `Switch leaves both IDs as they are.`,
          [['merge', 'Merge'], ['switch', 'Switch'], ['cancel', 'Cancel']],
        );
        if (choice === 'switch') return this.switchToPlayer(player);
        if (choice !== 'merge') return 'stay';
        // Record the game in progress first, so it is merged too.
        this.stats.recordTry(this.board);
        await this.saveProgress(); // before leaveBoard resets the hint, undo and try counters
        this.stats.leaveBoard(this.board);
        const merged = await this.server.merge(id);
        this.loadPlayer(merged);
      },
    });
  }

  /** Switch to an existing player, leaving the current ID as it is. */
  async switchToPlayer(player) {
    // The game in progress counts as a try for the player who played it,
    // and can be resumed when they come back.
    this.stats.recordTry(this.board);
    this.saveProgress(); // before leaveBoard resets the hint, undo and try counters
    this.stats.leaveBoard(this.board);
    this.server.use(player);
    this.loadPlayer(player);
  }

  /** Show a player's statistics and deal their first board. */
  loadPlayer(player) {
    this.stats.load(player.records);
    this.saves = player.saves ?? { manual: null, progress: null };
    this.showPlayer();
    // Switch to that player's picture; with none chosen, keep the current one.
    const chosen = player.settings?.background;
    if (chosen && chosen !== this.backgroundFile) this.useBackground(chosen);
    this.openFirstBoard({ record: false });
  }

  // ---------- Dealing ----------

  /** Record the current game if needed, then deal board n. */
  deal(n, { record = true } = {}) {
    if (record) this.stats.leaveBoard(this.board);
    generateBoard(this.board, n);
    this.stats.startBoard();
    this.startTime = performance.now();
    this.stoppedAt = null;
    this.boardChanged();
    this.updateClock();
  }

  /** Clear the selection and hints and redraw after any change to the board. */
  boardChanged() {
    this.hints.reset();
    this.view.clearHint();
    this.selected = null;
    this.view.selected = null;
    this.moveCount = countMoves(this.board);
    $('move-count').textContent = this.moveCount;
    $('tiles-left').textContent = this.board.tilesLeft;
    this.view.render();
    this.updateStatus();
  }

  // ---------- Status bar and clock ----------

  updateStatus() {
    $('status-board').textContent = `Board: ${this.board.boardNum}`;
  }

  /** Seconds on the clock. While paused, the clock stands at the moment of pausing. */
  elapsedSeconds() {
    const now = this.pausedAt ?? performance.now();
    return Math.floor((now - this.startTime) / 1000);
  }

  /** Pause: stop the clock until the player resumes. */
  async pause() {
    if (this.pausedAt !== null) return;
    this.pausedAt = performance.now();
    this.updateClock();
    // Record the game in progress, as when the tab is hidden, and save it in
    // the save slot (asking first if a different board is saved there).
    this.stats.recordTry(this.board);
    const game = this.currentGame();
    const old = this.saves.manual;
    let save = !!game && !!this.server.playerId;
    if (save && old && old.boardNum !== game.boardNum) {
      save = await askYesNo('Pause', `Save this game? It will replace your saved game (${describeSave(old)}).`);
    }
    const status = $('paused-saved');
    status.textContent = save ? 'Saving the game...' : '';
    if (save) {
      this.server.saveGame('manual', game).then(
        () => {
          this.saves.manual = game;
          status.textContent = `Game saved: board ${game.boardNum}, ${144 - 2 * game.moves.length} tiles left.`;
        },
        (err) => {
          status.textContent = `The game was not saved. ${err.message}`;
        },
      );
    }
    await showPaused();
    // Move the start time on by the length of the pause, so it doesn't count.
    this.startTime += performance.now() - this.pausedAt;
    this.pausedAt = null;
    this.updateClock();
  }

  updateClock() {
    const seconds = this.stoppedAt ?? this.elapsedSeconds();
    $('status-clock').textContent = formatDuration(seconds);
  }

  // ---------- Mouse ----------

  onClick(clientX, clientY) {
    if (this.animating || this.checking || this.pausedAt !== null || this.fireworks.running) return;
    const tile = this.view.tileAt(clientX, clientY);
    if (!tile || this.board.isBlocked(tile.row, tile.col)) return;

    const sel = this.selected;
    if (!sel) {
      this.selectTile(tile);
    } else if (sel.row === tile.row && sel.col === tile.col) {
      this.selectTile(null);
    } else if (tilesMatch(tile, sel)) {
      this.board.remove(tile.row, tile.col, sel.row, sel.col);
      this.boardChanged();
      this.afterRemoval();
    } else {
      this.selectTile(tile);
    }
  }

  selectTile(tile) {
    this.selected = tile ? { ...tile } : null;
    this.view.select(tile, !!tile && this.board.remainingOfKind(tile) === 2);
    this.updateStatus();
  }

  afterRemoval() {
    if (this.board.isWon()) {
      this.stoppedAt = this.elapsedSeconds();
      this.updateClock();
      this.stats.recordWin(this.board, this.stoppedAt);
      this.forgetSavesOfBoard(this.board.boardNum);
      this.fireworks.start([
        'You won!',
        `Board ${this.board.boardNum} cleared in ${formatDuration(this.stoppedAt)}`,
        'Click or press any key to continue',
      ]);
    } else if (this.moveCount === 0) {
      showMessage('Mahjongg', 'No more moves.');
    }
  }

  /**
   * Developer preview: play the win fireworks without touching the game.
   * The board, selection, clock and statistics are left as they are.
   */
  previewFireworks() {
    if (this.animating || this.fireworks.running) return;
    const seconds = this.stoppedAt ?? this.elapsedSeconds();
    this.fireworks.start([
      'You won!',
      `Board ${this.board.boardNum} cleared in ${formatDuration(seconds)}`,
      'Preview (F): click or press any key to close',
    ]);
  }

  endFireworks() {
    this.fireworks.stop();
  }

  // ---------- Actions ----------

  doAction(name) {
    if (this.fireworks.running) this.endFireworks(); // a menu choice ends them, then runs
    if (this.checking) return;
    if (this.animating && GAME_ACTIONS.includes(name)) return;
    switch (name) {
      case 'hint':
        return this.hint();
      case 'undo':
        return this.undo();
      case 'new':
        return this.deal(this.board.boardNum >= BOARD_MAX ? 1 : this.board.boardNum + 1);
      case 'restart':
        return this.deal(this.board.boardNum);
      case 'pause':
        return this.pause();
      case 'select':
        return this.select();
      case 'save':
        return this.saveGame();
      case 'load':
        return this.loadSavedGame();
      case 'stats':
        return this.showStatistics();
      case 'animate':
        return this.animateSolution();
      case 'winnable':
        return this.isWinnable();
      case 'background':
        return this.selectBackground();
      case 'player':
        return this.changePlayer();
      case 'help':
        return showHelp();
      case 'about':
        return showMessage(
          'About Mahjongg',
          `You are playing Mahjongg Solitaire, web version ${VERSION}. \nBoard ${this.board.boardNum}.\nwww.github.com/jdalbey/mahjongg-web`,
        );
    }
  }

  async showStatistics() {
    const choice = await showStats(this.stats.rows(), this.statsNote(), this.saves.manual);
    if (choice === 'load') this.loadSavedGame();
  }

  statsNote() {
    const id = this.server.playerId;
    return id
      ? `Saved on the server for player ${id}.`
      : 'Not saved: the statistics server could not be reached when the page was opened.';
  }

  hint() {
    const pair = this.hints.next();
    if (!pair) return;
    this.stats.addHint();
    this.view.showHint(pair);
  }


  undo() {
    if (!this.board.undo()) return;
    this.stats.addUndo();
    if (this.stoppedAt !== null) this.stoppedAt = null; // back in play after a win
    this.boardChanged();
  }

  async select() {
    const n = await askBoardNumber();
    if (n !== null) this.deal(n);
  }

  /** Is Winnable?: search for a way to clear the board, with a spinner while it thinks. */
  async isWinnable() {
    this.checking = true;
    let answer;
    try {
      answer = await this.runWinnableCheck();
    } finally {
      this.checking = false;
    }
    if (!answer) return; // cancelled
    const seconds = Math.round(this.winnableTimeLimitMs / 1000);
    const text = {
      win: 'This board can be won.',
      lose:
        answer.proved === 'dead end'
          ? 'This board cannot be won (deadlock detected).'
          : 'This board cannot be won: every way of playing on gets stuck.',
      unknown: `Outcome unknown: no answer was found within ${seconds} second${seconds === 1 ? '' : 's'}.`,
    }[answer.result];
    await showVerdict(answer.result, text);
  }

  /**
   * Run the check in a worker. The spinner appears if it takes more than a
   * moment. Resolves to the answer, or null if the player cancels.
   */
  runWinnableCheck() {
    const limit = this.winnableTimeLimitMs;
    const snapshot = this.board.snapshot();
    return new Promise((resolve) => {
      let worker;
      try {
        worker = new Worker(new URL('./winnable-worker.js', import.meta.url), { type: 'module' });
      } catch {
        // No module workers: think on the page itself (the page freezes meanwhile).
        resolve(checkWinnable(this.board, { timeLimitMs: limit }));
        return;
      }
      let finished = false;
      let spinner = null;
      const started = performance.now();
      const showTimer = setTimeout(() => {
        spinner = showThinking(limit, () => finish(null));
      }, 300);
      const finish = (answer) => {
        if (finished) return;
        finished = true;
        clearTimeout(showTimer);
        worker.terminate();
        spinner?.close();
        resolve(answer);
      };
      worker.onmessage = (e) => {
        if (e.data.type === 'progress') spinner?.update(e.data.positions, performance.now() - started);
        else if (e.data.type === 'done') finish(e.data);
      };
      worker.onerror = (e) => {
        e.preventDefault?.();
        if (finished) return;
        // The worker could not start: fall back to thinking on the page.
        clearTimeout(showTimer);
        finished = true;
        worker.terminate();
        spinner?.close();
        resolve(checkWinnable(this.board, { timeLimitMs: limit }));
      };
      worker.postMessage({ snapshot, timeLimitMs: limit });
    });
  }

  async selectBackground() {
    const file = await chooseBackground(listBackgrounds(), this.backgroundFile);
    if (!file) return;
    if (await this.useBackground(file)) this.server.saveSettings({ background: file });
    else showMessage('Select background', `Could not load ${file}.`);
  }

  /**
   * Show the solution: from a full board, remove the solution pairs one by
   * one, pause on the cleared board, then put the game back exactly as it was
   * (tiles, undo history, clock). The clock is held while the animation runs,
   * and nothing is recorded in the statistics.
   */
  animateSolution() {
    const clock = this.stoppedAt ?? this.elapsedSeconds();
    this.beforeAnimation = {
      board: this.board.snapshot(),
      clock,
      wasStopped: this.stoppedAt !== null, // the board had been won
    };
    this.stoppedAt = clock; // hold the clock
    while (this.board.undo()) {} // back to the full board
    this.animating = true;
    setActionsEnabled(GAME_ACTIONS, false);
    this.boardChanged();

    const steps = this.board.solution;
    let i = 0;
    const timer = setInterval(() => {
      const [p, q] = steps[i++];
      this.board.remove(p.row, p.col, q.row, q.col);
      this.boardChanged();
      if (i >= steps.length) {
        clearInterval(timer);
        setTimeout(() => this.endAnimation(), ANIMATE_END_PAUSE_MS);
      }
    }, ANIMATE_STEP_MS);
  }

  /** Put the game back as it was before Animate Solution. */
  endAnimation() {
    const { board, clock, wasStopped } = this.beforeAnimation;
    this.beforeAnimation = null;
    this.board.restore(board);
    if (!wasStopped) {
      this.startTime = performance.now() - clock * 1000;
      this.stoppedAt = null;
    }
    this.animating = false;
    setActionsEnabled(GAME_ACTIONS, true);
    this.boardChanged();
    this.updateClock();
  }
}

async function main() {
  const loading = $('loading');
  loading.firstChild.textContent = 'Loading...';
  let images;
  try {
    images = await Promise.all(TILE_SHEET.map(([r, c]) => loadImage(`tiles/r${r}_c${c}.png`)));
  } catch (err) {
    loading.firstChild.textContent = 'Could not load the tile pictures.';
    loading.querySelector('small').textContent = String(err.message);
    return;
  }
  loading.hidden = true;
  const game = new Game(images);
  window.mjGame = game; // handy for testing from the browser console
  await game.start();
}

main();
