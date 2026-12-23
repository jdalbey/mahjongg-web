// Deals a winnable board for a board number.
// Ported from Board.generate/fillBoard, EmptySpots.java and TileValuePairList.java.
//
// The method builds the board pair by pair, only ever placing a tile where it
// would be free to remove. Removing the pairs in the reverse order of placing
// them therefore clears the board, and that order is kept as the solution.

import { makeRng } from './rng.js';

const MAGIC = 99; // marks a starting spot on a row and layer that has no tiles yet

// Where tiles sit on a finished board: LAYOUT[layer][row], one character per
// column A-O. '.' means no tile. Layer 0 and row 0 are padding so indexing is
// 1-based; layer 6 is empty so "the layer above" always exists.
const BLANK = '...............';
const LAYOUT = [
  [BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK],
  [
    BLANK,
    '.BCDEFGHIJKLM..',
    '...DEFGHIJK....',
    '..CDEFGHIJKL...',
    '.BCDEFGHIJKLM..',
    'A............NO',
    '.BCDEFGHIJKLM..',
    '..CDEFGHIJKL...',
    '...DEFGHIJK....',
    '.BCDEFGHIJKLM..',
  ],
  [
    BLANK,
    BLANK,
    '....EFGHIJ.....',
    '....EFGHIJ.....',
    '....EFGHIJ.....',
    BLANK,
    '....EFGHIJ.....',
    '....EFGHIJ.....',
    '....EFGHIJ.....',
    BLANK,
  ],
  [
    BLANK,
    BLANK,
    BLANK,
    '.....FGHI......',
    '.....FGHI......',
    BLANK,
    '.....FGHI......',
    '.....FGHI......',
    BLANK,
    BLANK,
  ],
  [BLANK, BLANK, BLANK, BLANK, '......GH.......', BLANK, '......GH.......', BLANK, BLANK, BLANK],
  [BLANK, BLANK, BLANK, BLANK, BLANK, '.......H.......', BLANK, BLANK, BLANK, BLANK],
  [BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK, BLANK],
];

/** Is there a tile position at layer, row, col (col 1 = A)? */
function inLayout(layer, row, col) {
  const line = LAYOUT[layer][row];
  return col >= 1 && col <= 15 && line[col - 1] !== '.';
}

/** The list of spots where the next tile may be placed. */
class EmptySpots {
  constructor(board, rng) {
    this.board = board;
    this.rng = rng;
    this.spots = [];
  }

  /** On an empty board, any bottom-layer position in columns B-M may start a row. */
  initialize() {
    this.spots = [];
    for (let row = 1; row <= 9; row++) {
      for (let col = 2; col <= 13; col++) {
        if (inLayout(1, row, col)) this.spots.push({ row, col, layer: 1, value: MAGIC });
      }
    }
  }

  get size() {
    return this.spots.length;
  }

  /** Take a random spot out of the list. Returns null if the list is empty. */
  selectSpot() {
    if (this.spots.length === 0) return null;
    const i = this.rng.nextInt(this.spots.length);
    const spot = this.spots[i];
    this.spots.splice(i, 1);
    // Once a row and layer has a tile, its other starting spots are gone:
    // tiles on that row must now be added next to existing ones.
    if (spot.value === MAGIC) {
      this.spots = this.spots.filter(
        (s) => !(s.value === MAGIC && s.row === spot.row && s.layer === spot.layer),
      );
    }
    return spot;
  }

  addSpot(spot) {
    const present = this.spots.some(
      (s) => s.value === spot.value && s.row === spot.row && s.col === spot.col && s.layer === spot.layer,
    );
    if (!present) this.spots.push(spot);
  }

  /** After a tile is placed at spot, add the spots that placing it opened up. */
  updateSpot(spot) {
    const b = this.board;
    // The top tile, once all four layer-4 tiles are in place.
    if (
      spot.layer === 4 &&
      b.getTop(4, 7).layer === 4 &&
      b.getTop(4, 8).layer === 4 &&
      b.getTop(6, 7).layer === 4 &&
      b.getTop(6, 8).layer === 4
    ) {
      this.addSpot({ row: 5, col: 8, layer: 5, value: 0 });
    }
    // The far left centre tile A5, once B4 and B6 are in place.
    if (spot.col === 2 && (spot.row === 4 || spot.row === 6)) {
      if (!b.isEmpty(6, 2) && !b.isEmpty(4, 2)) this.addSpot({ row: 5, col: 1, layer: 1, value: 0 });
    }
    // The right centre tile N5, once M4 and M6 are in place.
    if (spot.col === 13 && (spot.row === 4 || spot.row === 6)) {
      if (!b.isEmpty(6, 13) && !b.isEmpty(4, 13)) this.addSpot({ row: 5, col: 14, layer: 1, value: 0 });
    }
    // The far right centre tile O5, once N5 is in place.
    if (spot.col === 14) this.addSpot({ row: 5, col: 15, layer: 1, value: 0 });

    const { row, col, layer } = spot;

    // Left neighbour: in the layout and not yet filled.
    if (col > 1 && inLayout(layer, row, col - 1) && b.getTop(row, col - 1).layer === layer - 1) {
      this.addSpot({ row, col: col - 1, layer, value: 0 });
    }
    // Right neighbour.
    if (col < 15 && inLayout(layer, row, col + 1) && b.getTop(row, col + 1).layer === layer - 1) {
      this.addSpot({ row, col: col + 1, layer, value: 0 });
    }
    // The position on top of this one.
    if (inLayout(layer + 1, row, col)) {
      if (b.isRowVirgin(row, layer + 1)) {
        this.addSpot({ row, col, layer: layer + 1, value: MAGIC });
      } else if (b.getTop(row, col + 1).layer > layer || b.getTop(row, col - 1).layer > layer) {
        // Only add it if it will sit next to a tile already on that layer.
        this.addSpot({ row, col, layer: layer + 1, value: 0 });
      }
    }
  }
}

/**
 * The 72 pairs of tile values to place, shuffled. Tiles 1-34 give two pairs
 * each; the four Seasons and the four Flowers are paired at random.
 */
function createPairList(rng) {
  const pairs = [];
  for (let v = 1; v <= 34; v++) {
    pairs.push([v, v], [v, v]);
  }
  const seasons = rng.shuffle([35, 36, 37, 38]);
  pairs.push([seasons[0], seasons[1]], [seasons[2], seasons[3]]);
  const flowers = rng.shuffle([39, 40, 41, 42]);
  pairs.push([flowers[0], flowers[1]], [flowers[2], flowers[3]]);
  return rng.shuffle(pairs);
}

/** Try to fill the board. Returns the solution, or null if this attempt got stuck. */
function fillBoard(board, spots, pairs) {
  const solution = [];
  for (const [value1, value2] of pairs) {
    const first = spots.selectSpot();
    const second = spots.selectSpot();
    // No spot left for the second tile: placing it would block the first.
    if (!first || !second) return null;

    const tileA = { row: first.row, col: first.col, layer: first.layer, value: value1 };
    const tileB = { row: second.row, col: second.col, layer: second.layer, value: value2 };
    board.replaceTop(tileA);
    board.replaceTop(tileB);
    // The pair placed last is the first one removed.
    solution.unshift([
      { row: tileA.row, col: tileA.col },
      { row: tileB.row, col: tileB.col },
    ]);
    spots.updateSpot(second);
    spots.updateSpot(first);
  }
  return solution;
}

const MAX_ATTEMPTS = 100000;

/** Deal board number boardNum onto board. Every board dealt is winnable. */
export function generateBoard(board, boardNum) {
  board.boardNum = boardNum;
  // One generator for spot choices across all attempts, as in the Java version,
  // and a fresh pair list from the board number on each attempt.
  const spotRng = makeRng(boardNum);
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    board.clear();
    const spots = new EmptySpots(board, spotRng);
    spots.initialize();
    const pairs = createPairList(makeRng(boardNum + 0x5bd1e995));
    const solution = fillBoard(board, spots, pairs);
    if (solution) {
      board.solution = solution;
      return attempt + 1;
    }
  }
  throw new Error(`Could not deal board ${boardNum}`);
}
