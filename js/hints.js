// Finds free matching pairs. Ported from Hints.java.

import { tilesMatch } from './board.js';

/** Every free tile on the board, in the board's visible-tile order. */
function freeTiles(board) {
  return board.visibleTiles().filter((t) => t.value > 0 && !board.isBlocked(t.row, t.col));
}

/** Every pair of free tiles that match. */
export function findMatches(board) {
  const free = freeTiles(board);
  const pairs = [];
  for (let i = 0; i < free.length; i++) {
    for (let j = i + 1; j < free.length; j++) {
      if (tilesMatch(free[i], free[j])) pairs.push([free[i], free[j]]);
    }
  }
  return pairs;
}

/** How many matching pairs are free to remove right now. */
export function countMoves(board) {
  return findMatches(board).length;
}

/**
 * Hands out hints one at a time, cycling through all free pairs.
 * Call reset() whenever the board changes.
 */
export class Hints {
  constructor(board) {
    this.board = board;
    this.queue = [];
  }

  reset() {
    this.queue = [];
  }

  /** The next free matching pair, or null if there is none. */
  next() {
    for (;;) {
      if (this.queue.length === 0) this.queue = findMatches(this.board);
      if (this.queue.length === 0) return null;
      const pair = this.queue.shift();
      if (this.isValid(pair)) return pair;
    }
  }

  /** Are both tiles of the pair still on top of their stacks and free? */
  isValid([a, b]) {
    const board = this.board;
    return [a, b].every((t) => {
      const top = board.getTop(t.row, t.col);
      return top.value === t.value && top.layer === t.layer && !board.isBlocked(t.row, t.col);
    });
  }
}
