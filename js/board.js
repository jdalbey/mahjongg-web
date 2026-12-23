// The board model, ported from Board.java, Tile.java and TilePair.java.
//
// The board is a grid of stacks of tiles. Rows run 1-9 and columns 1-15
// (A-O in the Java code). Row 5 is the special centre row that holds only
// the left edge tile (A5), the two right edge tiles (N5, O5) and the top
// tile of the pyramid (H5, stored on layer 5 in an otherwise empty stack).
// The grid has one spare row and column on every side so neighbour checks
// never go out of range.
//
// A tile is a plain object: { row, col, layer, value }.
// Values: 1-34 come in sets of four identical tiles, 35-38 are the Seasons
// and 39-42 the Flowers (any Season matches any Season, any Flower any Flower).

export const ROW_MIN = 1;
export const ROW_MAX = 9;
export const COL_MIN = 1;
export const COL_MAX = 15;
export const LAYER_MAX = 5;
export const TILE_COUNT = 144;

const ROWS = ROW_MAX + 2; // 0..10
const COLS = COL_MAX + 2; // 0..16

/** Column number to letter (1 = A), for messages and tests. */
export function colLetter(col) {
  return String.fromCharCode(64 + col);
}

/** The match group of a tile value: Seasons and Flowers each form one group. */
export function groupKey(value) {
  if (value >= 35 && value <= 38) return 35;
  if (value >= 39 && value <= 42) return 39;
  return value;
}

/** Do two tiles match? (Tile.equals in Java) */
export function tilesMatch(a, b) {
  return groupKey(a.value) === groupKey(b.value);
}

function copyTile(t) {
  return { row: t.row, col: t.col, layer: t.layer, value: t.value };
}

export class Board {
  constructor() {
    this.boardNum = 0;
    this.solution = []; // removal order that clears the board: [[{row,col},{row,col}], ...]
    this.clear();
  }

  /** Empty the board and its move history. */
  clear() {
    this.stacks = [];
    for (let r = 0; r < ROWS; r++) {
      const row = [];
      for (let c = 0; c < COLS; c++) row.push([]);
      this.stacks.push(row);
    }
    this.tilesLeft = TILE_COUNT;
    this.history = []; // removed pairs, most recent last: { alpha, bravo }
  }

  inRange(row, col) {
    return row >= ROW_MIN && row <= ROW_MAX && col >= COL_MIN && col <= COL_MAX;
  }

  size(row, col) {
    return this.stacks[row][col].length;
  }

  /**
   * The tile on top of the stack at row, col. An empty stack (or a position
   * off the board) gives a faceless tile on layer 0 with value 0.
   */
  getTop(row, col) {
    if (!this.inRange(row, col) || this.size(row, col) === 0) {
      return { row, col, layer: 0, value: 0 };
    }
    const s = this.stacks[row][col];
    return s[s.length - 1];
  }

  removeTop(row, col) {
    if (this.inRange(row, col)) this.stacks[row][col].pop();
  }

  replaceTop(tile) {
    if (this.inRange(tile.row, tile.col)) this.stacks[tile.row][tile.col].push(copyTile(tile));
  }

  /** The top tile of every non-empty stack, in the Java order (columns O to A, rows 9 to 1). */
  visibleTiles() {
    const list = [];
    for (let col = COL_MAX; col >= COL_MIN; col--) {
      for (let row = ROW_MAX; row >= ROW_MIN; row--) {
        if (this.size(row, col) !== 0) list.push(this.getTop(row, col));
      }
    }
    return list;
  }

  /** Every tile on the board, buried ones included. */
  allTiles() {
    const list = [];
    for (let row = ROW_MIN; row <= ROW_MAX; row++) {
      for (let col = COL_MIN; col <= COL_MAX; col++) list.push(...this.stacks[row][col]);
    }
    return list;
  }

  /** Is the row completely empty at the given layer? */
  isRowVirgin(row, layer) {
    for (let col = COL_MAX; col >= COL_MIN; col--) {
      if (this.size(row, col) >= layer) return false;
    }
    return true;
  }

  isEmpty(row, col) {
    return this.size(row, col) === 0 || this.getTop(row, col).value <= 0;
  }

  /** Is the top tile at row, col blocked (not on a free left or right edge)? */
  isBlocked(row, col) {
    const current = this.size(row, col);
    // Layer 4 tiles are blocked by the top tile.
    if (current === 4) return this.size(5, 8) !== 0;
    // The right edge tiles of rows 4 and 6 are blocked by the centre row tile N5.
    if ((row === 4 || row === 6) && col === 13) return this.size(5, 14) !== 0;
    const right = this.size(row, col + 1);
    return this.isBlockedLeft(row, col) && current <= right;
  }

  isBlockedLeft(row, col) {
    // The left edge tiles of rows 4 and 6 are blocked by the centre row tile A5.
    if ((row === 4 || row === 6) && col === 2 && this.size(5, 1) === 1) return true;
    return this.heightAboveLeft(row, col) <= 0;
  }

  /** How many layers taller this stack is than its left neighbour. */
  heightAboveLeft(row, col) {
    if (row === 5 && col === 14) return 0; // centre row tile N5
    return this.size(row, col) - this.size(row, col - 1);
  }

  /** How many layers taller this stack is than the one below it on screen. */
  heightAboveBottom(row, col) {
    if (row === 5 && col === 8) return 1; // the top tile
    const current = this.size(row, col);
    // Row 4 sits directly above row 6 on screen (row 5 is the centre row).
    const bottom = row === 4 ? this.size(row + 2, col) : this.size(row + 1, col);
    return current - bottom;
  }

  /** Remove a pair of tiles and remember the move for undo. */
  remove(row1, col1, row2, col2) {
    const alpha = copyTile(this.getTop(row1, col1));
    this.removeTop(row1, col1);
    const bravo = copyTile(this.getTop(row2, col2));
    this.removeTop(row2, col2);
    this.tilesLeft -= 2;
    this.history.push({ alpha, bravo });
  }

  /** A copy of the position and move history, for restore(). */
  snapshot() {
    return {
      stacks: this.stacks.map((row) => row.map((stack) => stack.map(copyTile))),
      tilesLeft: this.tilesLeft,
      history: this.history.map(({ alpha, bravo }) => ({ alpha: copyTile(alpha), bravo: copyTile(bravo) })),
    };
  }

  /** Put the board back exactly as it was when snapshot() was taken. */
  restore(snap) {
    this.stacks = snap.stacks.map((row) => row.map((stack) => stack.map(copyTile)));
    this.tilesLeft = snap.tilesLeft;
    this.history = snap.history.map(({ alpha, bravo }) => ({ alpha: copyTile(alpha), bravo: copyTile(bravo) }));
  }

  /** Put the last removed pair back. Returns false if there was nothing to undo. */
  undo() {
    const move = this.history.pop();
    if (!move) return false;
    this.replaceTop(move.alpha);
    this.replaceTop(move.bravo);
    this.tilesLeft += 2;
    return true;
  }

  /** How many tiles of this tile's kind are still on the board (4 or 2). */
  remainingOfKind(tile) {
    const removedPairs = this.history.filter((m) => tilesMatch(m.alpha, tile)).length;
    return 4 - 2 * removedPairs;
  }

  isWon() {
    return this.tilesLeft === 0;
  }
}
