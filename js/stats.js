// Statistics, ported from Stats.java. The records are saved on the server
// (see server.js): every change is passed to onChange.
//
// One record per board number:
//   result    'WON' or 'TRY'
//   tilesLeft fewest tiles left over all tries (0 for a win)
//   hints     hints used: in the winning game, or in the best try
//   undos     undos used: in the winning game, or in the best try
//   tries     times the board was played, counting the winning game
//   date      when the record was made, as YYYY-MM-DD
//   duration  seconds on the clock at the win (WON only)
//
// Changes from the Java version:
//   - The hint and undo counters reset every time a board is dealt
//     (Java carried them over after a win).
//   - TRY records keep the hints and undos of the best try (Java stored 0).
//   - A board can only be recorded as won once per deal.
//   - A try can be recorded before the board is left (when the tab is hidden
//     or closed); it is still counted only once per deal.

import { TILE_COUNT } from './board.js';

export function formatDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Today's local date as YYYY-MM-DD. */
export function today() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export class Stats {
  constructor() {
    this.records = new Map();
    /** Called with a copy of a record each time it is created or changed. */
    this.onChange = () => {};
    this.startBoard();
  }

  /** Replace all records, for example with those loaded from the server. */
  load(records) {
    this.records = new Map(records.map((r) => [r.boardNum, { ...r }]));
  }

  /** Reset the per-game counters. Call whenever a board is dealt. */
  startBoard() {
    this.hints = 0;
    this.undos = 0;
    this.winRecorded = false;
    this.tryCounted = false;
  }

  addHint() {
    this.hints++;
  }

  addUndo() {
    this.undos++;
  }

  changed(record) {
    this.onChange({ ...record });
  }

  /**
   * Record the current game as a try. An untouched board, a cleared board or
   * a board already won in this deal is not recorded. Safe to call more than
   * once per deal: Tries goes up only the first time.
   */
  recordTry(board) {
    const left = board.tilesLeft;
    if (left <= 0 || left >= TILE_COUNT || this.winRecorded) return;
    const old = this.records.get(board.boardNum);
    if (!old) {
      const record = {
        boardNum: board.boardNum,
        result: 'TRY',
        tilesLeft: left,
        hints: this.hints,
        undos: this.undos,
        tries: 1,
        date: today(),
        duration: null,
      };
      this.records.set(board.boardNum, record);
      this.tryCounted = true;
      this.changed(record);
    } else if (old.result === 'TRY') {
      let change = false;
      if (!this.tryCounted) {
        old.tries++;
        this.tryCounted = true;
        change = true;
      }
      if (left < old.tilesLeft) {
        old.tilesLeft = left;
        old.hints = this.hints;
        old.undos = this.undos;
        change = true;
      }
      if (change) this.changed(old);
    }
    // A board already won keeps its record unchanged.
  }

  /** Record the current game as a try, then reset for the next board. */
  leaveBoard(board) {
    this.recordTry(board);
    this.startBoard();
  }

  /** Record a win. seconds is the time on the clock. */
  recordWin(board, seconds) {
    if (this.winRecorded) return;
    this.winRecorded = true;
    const old = this.records.get(board.boardNum);
    // If this deal was already counted as a try, the win replaces that try.
    const tries = old ? old.tries + (this.tryCounted && old.result === 'TRY' ? 0 : 1) : 1;
    const record = {
      boardNum: board.boardNum,
      result: 'WON',
      tilesLeft: 0,
      hints: this.hints,
      undos: this.undos,
      tries,
      date: today(),
      duration: seconds,
    };
    this.records.set(board.boardNum, record);
    this.changed(record);
  }

  /** The highest board number in the records, or 0 if there are none. */
  highestBoard() {
    let high = 0;
    for (const n of this.records.keys()) high = Math.max(high, n);
    return high;
  }

  /** All records, highest board number first. */
  rows() {
    return [...this.records.values()].sort((a, b) => b.boardNum - a.boardNum);
  }
}
