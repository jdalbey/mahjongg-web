// Is Winnable?: decides whether the current position can still be won.
//
// checkWinnable() gives one of three answers:
//   'win'     a sequence of moves that clears the board was found
//   'lose'    the board can never be cleared
//   'unknown' the time limit ran out before an answer was found
//
// It first runs two quick tests that can prove a dead end (mayBeWinnable):
//
//   1. Tiles remain but no two free tiles match.
//
//   2. A tile kind that can never be cleared. For each kind (Seasons and
//      Flowers each count as one kind) we take every tile of that kind still
//      on the board, buried tiles included, and imagine that every other tile
//      has already been removed. That is the most favourable case: removing
//      tiles never blocks anything. If even then the kind cannot be removed
//      pair by pair, the board cannot be won. The typical case is two tiles of
//      a kind left in the same stack, one on top of the other.
//
// Then it searches for a winning sequence (solve). The search rests on one
// fact: removing tiles never blocks anything, it only frees tiles. So some
// moves are always safe and need no trying:
//
//   - The last two tiles of a kind, when both are free. They can only pair
//     with each other, every winning sequence removes them at some point, and
//     removing them earlier only leaves the other tiles freer.
//   - All four tiles of a kind, when all four are free at once.
//
// The only real choices are kinds with all four tiles still in play, where
// there are different ways to pair them up. The search makes every safe move,
// then tries each choice in turn and backs up when one fails. Positions found
// to be lost are remembered so they are never searched twice.

import { groupKey, tilesMatch, ROW_MIN, ROW_MAX, COL_MIN, COL_MAX } from './board.js';
import { makeRng } from './rng.js';

function freeMatchExists(board) {
  const free = board.visibleTiles().filter((t) => t.value > 0 && !board.isBlocked(t.row, t.col));
  if (free.length === 0) return true; // empty board: already won, not stuck
  for (let i = 0; i < free.length; i++) {
    for (let j = i + 1; j < free.length; j++) {
      if (tilesMatch(free[i], free[j])) return true;
    }
  }
  return false;
}

// The four layer-4 stacks under the top tile H5.
const UNDER_TOP = [
  [4, 7],
  [4, 8],
  [6, 7],
  [6, 8],
];

/** Does tile u keep tile t from being removed for as long as u is on the board? */
function covers(u, t) {
  // Higher in the same stack.
  if (u.row === t.row && u.col === t.col) return u.layer > t.layer;
  // The top tile covers the four layer-4 stacks.
  if (u.row === 5 && u.col === 8) return UNDER_TOP.some(([r, c]) => r === t.row && c === t.col);
  // The centre row tile N5 blocks M4 and M6.
  if (u.row === 5 && u.col === 14) return (t.row === 4 || t.row === 6) && t.col === 13;
  return false;
}

/** Is t's left side blocked by one of the tiles in group? */
function leftBlocked(t, group) {
  if (t.row === 5 && t.col === 14) return true; // N5 is always blocked on the left
  if ((t.row === 4 || t.row === 6) && t.col === 2 && group.some((u) => u.row === 5 && u.col === 1)) return true; // by A5
  // A tile in the next stack at t's layer or higher: that stack stays at least
  // as tall as t while the tile is there.
  return group.some((u) => u.row === t.row && u.col === t.col - 1 && u.layer >= t.layer);
}

function rightBlocked(t, group) {
  return group.some((u) => u.row === t.row && u.col === t.col + 1 && u.layer >= t.layer);
}

/** Is t free when only the tiles in group are on the board? */
function freeAmong(t, group) {
  if (group.some((u) => u !== t && covers(u, t))) return false;
  return !(leftBlocked(t, group) && rightBlocked(t, group));
}

/** Can these tiles of one kind be removed in pairs, with nothing else on the board? */
export function kindCanBeCleared(tiles) {
  // Real play always leaves 2 or 4 of a kind; an odd count can't be reasoned about.
  if (tiles.length % 2 !== 0) return true;
  const seen = new Map();
  function solve(remaining) {
    if (remaining.length === 0) return true;
    const key = remaining.map((t) => `${t.row},${t.col},${t.layer}`).sort().join('|');
    if (seen.has(key)) return seen.get(key);
    const free = remaining.filter((t) => freeAmong(t, remaining));
    let ok = false;
    for (let i = 0; i < free.length && !ok; i++) {
      for (let j = i + 1; j < free.length && !ok; j++) {
        ok = solve(remaining.filter((t) => t !== free[i] && t !== free[j]));
      }
    }
    seen.set(key, ok);
    return ok;
  }
  return solve(tiles);
}

/** False if the board can definitely not be won; true if it may be winnable. */
export function mayBeWinnable(board) {
  if (!freeMatchExists(board)) return false;

  const kinds = new Map();
  for (const t of board.allTiles()) {
    if (t.value <= 0) continue;
    const key = groupKey(t.value);
    if (!kinds.has(key)) kinds.set(key, []);
    kinds.get(key).push(t);
  }
  for (const tiles of kinds.values()) {
    if (!kindCanBeCleared(tiles)) return false;
  }
  return true;
}

// ---------- Exact search ----------

class Timeout extends Error {}
class Restart extends Error {}

/**
 * Search for a sequence of moves that clears the board. The board is copied,
 * never changed. Options:
 *   timeLimitMs  give up after this long (default 10 seconds)
 *   onProgress   called now and then with the number of positions examined
 * Returns { result: 'win' | 'lose' | 'unknown', moves, positions, ms }, where
 * moves (for a win) is the list of pairs [{row, col}, {row, col}] in order.
 */
export function solve(source, { timeLimitMs = 10000, onProgress = null } = {}) {
  const started = performance.now();
  const deadline = started + timeLimitMs;
  const start = source.snapshot();
  start.history = [];
  const board = new source.constructor();
  board.restore(start);

  // Tiles left of each kind, buried ones included.
  const startLeft = new Map();
  for (const t of board.allTiles()) {
    if (t.value <= 0) continue;
    const k = groupKey(t.value);
    startLeft.set(k, (startLeft.get(k) ?? 0) + 1);
  }
  let left = new Map(startLeft);

  // Restarts: a search that goes wrong early can spend ages in a hopeless
  // corner. So each run gets a budget of positions; when it runs out, start
  // again with a little randomness in the order of choices and twice the
  // budget. Positions proven lost are kept, so no proof is ever redone.
  const rng = makeRng(12345);
  let runLimit = 1000;
  let runPositions = 0;
  let noise = 0;

  const lost = new Set(); // positions known to be lost
  const moves = []; // the current line of play
  let positions = 0;
  let nextReport = started + 200;

  function freeByKind() {
    const groups = new Map();
    for (const t of board.visibleTiles()) {
      if (t.value <= 0 || board.isBlocked(t.row, t.col)) continue;
      const k = groupKey(t.value);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(t);
    }
    return groups;
  }

  function countFree() {
    let n = 0;
    for (const t of board.visibleTiles()) if (t.value > 0 && !board.isBlocked(t.row, t.col)) n++;
    return n;
  }

  function remove(a, b) {
    board.remove(a.row, a.col, b.row, b.col);
    const k = groupKey(a.value);
    left.set(k, left.get(k) - 2);
    moves.push([{ row: a.row, col: a.col }, { row: b.row, col: b.col }]);
  }

  function undo() {
    const { alpha } = board.history[board.history.length - 1];
    board.undo();
    const k = groupKey(alpha.value);
    left.set(k, left.get(k) + 2);
    moves.pop();
  }

  /** A string that identifies the position: the height of every stack. */
  function positionKey() {
    let key = '';
    for (let r = ROW_MIN; r <= ROW_MAX; r++) {
      for (let c = COL_MIN; c <= COL_MAX; c++) key += board.size(r, c);
    }
    return key;
  }

  /** Make safe moves until there are none; returns how many pairs were removed. */
  function safeMoves() {
    let made = 0;
    for (;;) {
      let found = false;
      for (const [k, free] of freeByKind()) {
        const n = left.get(k);
        if ((n === 2 && free.length === 2) || (n === 4 && free.length === 4)) {
          remove(free[0], free[1]);
          made++;
          if (n === 4) {
            remove(free[2], free[3]);
            made++;
          }
          found = true;
          break; // freeing tiles changes the picture: look again
        }
      }
      if (!found) return made;
    }
  }

  function search() {
    positions++;
    if (++runPositions > runLimit) throw new Restart();
    if ((positions & 255) === 1) {
      const now = performance.now();
      if (now > deadline) throw new Timeout();
      if (onProgress && now > nextReport) {
        onProgress(positions);
        nextReport = now + 200;
      }
    }
    const made = safeMoves();
    if (board.tilesLeft === 0) return true;

    const key = positionKey();
    if (!lost.has(key)) {
      // The choices: pairs among the free tiles of kinds with four left.
      // (Any kind with two left and both free was taken as a safe move.)
      const choices = [];
      for (const [k, free] of freeByKind()) {
        if (left.get(k) !== 4) continue;
        for (let i = 0; i < free.length; i++) {
          for (let j = i + 1; j < free.length; j++) choices.push([free[i], free[j]]);
        }
      }
      // Try the most promising first: the pairs that leave the most tiles free.
      if (choices.length > 1) {
        for (const c of choices) {
          remove(c[0], c[1]);
          c.score = countFree() + noise * rng.next();
          undo();
        }
        choices.sort((x, y) => y.score - x.score);
      }
      for (const [a, b] of choices) {
        remove(a, b);
        if (search()) return true;
        undo();
      }
      lost.add(key);
    }
    for (let i = 0; i < made; i++) undo();
    return false;
  }

  let result;
  for (;;) {
    try {
      result = search() ? 'win' : 'lose';
      break;
    } catch (err) {
      if (err instanceof Timeout) {
        result = 'unknown';
        break;
      }
      if (!(err instanceof Restart)) throw err;
      board.restore(start);
      left = new Map(startLeft);
      moves.length = 0;
      runPositions = 0;
      runLimit *= 2;
      noise = 3;
    }
  }
  return {
    result,
    moves: result === 'win' ? moves.slice() : [],
    positions,
    ms: Math.round(performance.now() - started),
  };
}

/**
 * The full Is Winnable? check: the quick dead-end tests, then the search.
 * Returns the same object as solve(); proved tells how a 'lose' was found
 * ('dead end' from the quick tests, or 'search').
 */
export function checkWinnable(board, options = {}) {
  if (board.tilesLeft === 0) return { result: 'win', moves: [], positions: 0, ms: 0 };
  if (!mayBeWinnable(board)) return { result: 'lose', proved: 'dead end', moves: [], positions: 0, ms: 0 };
  const answer = solve(board, options);
  if (answer.result === 'lose') answer.proved = 'search';
  return answer;
}
