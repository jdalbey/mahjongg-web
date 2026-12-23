// Browser-free model tests (they need no canvas or DOM beyond printing results).
// Open tests/model-tests.html through a local web server to run them.

import { Board, tilesMatch, ROW_MIN, ROW_MAX, COL_MIN, COL_MAX, TILE_COUNT } from '../js/board.js';
import { generateBoard } from '../js/generate.js';
import { Hints, countMoves } from '../js/hints.js';
import { mayBeWinnable, checkWinnable, solve } from '../js/winnable.js';
import { parseListing } from '../js/backgrounds.js';
import { makeRng } from '../js/rng.js';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok, detail });
}

function dump(board) {
  const parts = [];
  for (let r = ROW_MIN; r <= ROW_MAX; r++) {
    for (let c = COL_MIN; c <= COL_MAX; c++) {
      parts.push(board.stacks[r][c].map((t) => `${t.layer}:${t.value}`).join(','));
    }
  }
  return parts.join('|');
}

function countTiles(board) {
  let n = 0;
  const values = new Map();
  for (let r = ROW_MIN; r <= ROW_MAX; r++) {
    for (let c = COL_MIN; c <= COL_MAX; c++) {
      for (const t of board.stacks[r][c]) {
        n++;
        values.set(t.value, (values.get(t.value) || 0) + 1);
      }
    }
  }
  return { n, values };
}

/** Play the stored solution. Returns an error message, or '' if it cleared the board. */
function playSolution(board) {
  for (const [p, q] of board.solution) {
    const a = board.getTop(p.row, p.col);
    const b = board.getTop(q.row, q.col);
    if (a.value <= 0 || b.value <= 0) return `empty position in solution`;
    if (board.isBlocked(p.row, p.col) || board.isBlocked(q.row, q.col)) return `blocked tile in solution`;
    if (!tilesMatch(a, b)) return `tiles in a solution pair don't match`;
    board.remove(p.row, p.col, q.row, q.col);
  }
  if (board.tilesLeft !== 0) return `${board.tilesLeft} tiles left`;
  if (countTiles(board).n !== 0) return 'stacks not empty';
  return '';
}

// 1. Every board from 1 to 1000 deals a full, correct, winnable board.
{
  const board = new Board();
  const failures = [];
  let attemptsMax = 0;
  const t0 = performance.now();
  for (let n = 1; n <= 1000; n++) {
    const attempts = generateBoard(board, n);
    attemptsMax = Math.max(attemptsMax, attempts);
    const { n: count, values } = countTiles(board);
    let bad = count !== TILE_COUNT || board.tilesLeft !== TILE_COUNT || board.solution.length !== 72;
    for (let v = 1; v <= 34; v++) if (values.get(v) !== 4) bad = true;
    for (let v = 35; v <= 42; v++) if (values.get(v) !== 1) bad = true;
    if (bad) {
      failures.push(`board ${n}: wrong tile set`);
      continue;
    }
    if (countMoves(board) === 0) failures.push(`board ${n}: no moves at start`);
    const err = playSolution(board);
    if (err) failures.push(`board ${n}: ${err}`);
  }
  const ms = performance.now() - t0;
  check(
    'boards 1-1000: 144 tiles, right tile set, solution clears the board',
    failures.length === 0,
    failures.slice(0, 5).join('; ') + ` (${ms.toFixed(0)} ms total, at most ${attemptsMax} attempts per board)`,
  );
}

// 2. The same number deals the same layout; different numbers differ.
{
  const a = new Board();
  const b = new Board();
  generateBoard(a, 4821);
  generateBoard(b, 4821);
  check('same board number gives the same layout', dump(a) === dump(b));
  generateBoard(b, 4822);
  check('neighbouring board numbers give different layouts', dump(a) !== dump(b));
  generateBoard(b, 32767);
  check('board 32767 deals', b.tilesLeft === TILE_COUNT);
}

// 3. Blocking rules on a full board.
{
  const board = new Board();
  generateBoard(board, 7);
  check('top tile H5 is free on a full board', !board.isBlocked(5, 8));
  check('layer-4 tile G4 is blocked by the top tile', board.isBlocked(4, 7));
  check('left edge tile A5 is free', !board.isBlocked(5, 1));
  check('B4 is blocked while A5 is present', board.isBlocked(4, 2));
  check('far right O5 is free', !board.isBlocked(5, 15));
  check('N5 is blocked while O5 is present', board.isBlocked(5, 14));
  check('M4 is blocked while N5 is present', board.isBlocked(4, 13));
  check('B1 (left end of row 1) is free', !board.isBlocked(1, 2));
  check('F1 (middle of row 1) is blocked', board.isBlocked(1, 6));
}

// 4. Remove, undo and the tile count.
{
  const board = new Board();
  generateBoard(board, 99);
  const before = dump(board);
  const [p, q] = board.solution[0];
  const tile = { ...board.getTop(p.row, p.col) };
  check('tile count is 4 before any removal', board.remainingOfKind(tile) === 4);
  board.remove(p.row, p.col, q.row, q.col);
  check('remove takes two tiles', board.tilesLeft === TILE_COUNT - 2);
  check('tile count is 2 after removing a pair of that kind', board.remainingOfKind(tile) === 2);
  board.undo();
  check('undo restores the board exactly', dump(board) === before && board.tilesLeft === TILE_COUNT);
  check('tile count is 4 again after undo', board.remainingOfKind(tile) === 4);
  check('undo with nothing to undo returns false', board.undo() === false);
}

// 5. Seasons and Flowers each count as one kind.
{
  check('any Season matches any Season', tilesMatch({ value: 35 }, { value: 38 }));
  check('any Flower matches any Flower', tilesMatch({ value: 39 }, { value: 42 }));
  check('a Season does not match a Flower', !tilesMatch({ value: 38 }, { value: 39 }));
  check('Bamboo 1 does not match Bamboo 3', !tilesMatch({ value: 11 }, { value: 13 }));
  const board = new Board();
  board.history.push({ alpha: { value: 36 }, bravo: { value: 37 } });
  check('Season count is 2 after a Season pair is removed', board.remainingOfKind({ value: 35 }) === 2);
  check('Flower count stays 4', board.remainingOfKind({ value: 40 }) === 4);
}

// 6. Hints.
{
  const board = new Board();
  generateBoard(board, 123);
  const hints = new Hints(board);
  const n = countMoves(board);
  const key = ([a, b]) => `${a.row},${a.col}-${b.row},${b.col}`;
  const seen = [];
  let allValid = true;
  for (let i = 0; i < n; i++) {
    const pair = hints.next();
    const [a, b] = pair;
    if (!tilesMatch(a, b) || board.isBlocked(a.row, a.col) || board.isBlocked(b.row, b.col)) allValid = false;
    seen.push(key(pair));
  }
  check('hints are free matching pairs', allValid);
  check('hints cycle through every free pair before repeating', new Set(seen).size === n, `${new Set(seen).size} of ${n}`);
  check('hints start over after the last pair', key(hints.next()) === seen[0]);
}

// 7. Is Winnable?
{
  const board = new Board();
  generateBoard(board, 55);
  check('a fresh board may be winnable', mayBeWinnable(board));
  playSolution(board);
  check('an empty board is not reported as stuck', mayBeWinnable(board));
  // Build a stuck position: two free tiles that don't match.
  const stuck = new Board();
  stuck.clear();
  stuck.replaceTop({ row: 1, col: 2, layer: 1, value: 1 });
  stuck.replaceTop({ row: 1, col: 4, layer: 1, value: 2 });
  stuck.tilesLeft = 2;
  check('two free tiles that do not match is a deadlock', mayBeWinnable(stuck) === false);
}

// 8. Is Winnable? never reports a dead end on a position that can be won.
{
  const board = new Board();
  const wrong = [];
  for (let n = 1; n <= 300; n++) {
    generateBoard(board, n);
    for (const [p, q] of board.solution) {
      if (!mayBeWinnable(board)) {
        wrong.push(`board ${n} with ${board.tilesLeft} tiles left`);
        break;
      }
      board.remove(p.row, p.col, q.row, q.col);
    }
  }
  check('Is Winnable? finds no dead end anywhere along 300 solutions', wrong.length === 0, wrong.slice(0, 5).join('; '));
}

// 9. Is Winnable? and buried tiles, on hand-built positions.
{
  // build([[row, col, [values from the bottom up]], ...]); H5 goes on layer 5.
  function build(stacks) {
    const b = new Board();
    b.clear();
    let n = 0;
    for (const [row, col, values] of stacks) {
      values.forEach((value, i) => {
        const layer = row === 5 && col === 8 ? 5 : i + 1;
        b.replaceTop({ row, col, layer, value });
        n++;
      });
    }
    b.tilesLeft = n;
    return b;
  }
  const freePair = [
    [9, 2, [20]],
    [9, 13, [20]],
  ];

  check(
    'two of a kind in the same stack is a dead end',
    mayBeWinnable(build([[3, 5, [7, 7]], ...freePair])) === false,
  );
  check(
    'three of a kind in one stack and the fourth elsewhere is a dead end',
    mayBeWinnable(build([[3, 6, [7, 7, 7]], [1, 2, [7]], ...freePair])) === false,
  );
  check(
    'two stacks of two of a kind side by side can still be cleared',
    mayBeWinnable(build([[3, 6, [7, 7]], [3, 7, [7, 7]], ...freePair])) === true,
  );
  check(
    'a kind buried under the top tile, whose partner is the top tile, is a dead end',
    mayBeWinnable(
      build([[4, 7, [1, 2, 3, 7]], [4, 8, [1, 2, 3, 8]], [5, 8, [7]], [1, 2, [8]], ...freePair]),
    ) === false,
  );
  check(
    'two layer-4 tiles of a kind under a top tile of another kind are not a dead end',
    mayBeWinnable(build([[4, 7, [1, 2, 3, 9]], [4, 8, [1, 2, 3, 9]], [5, 8, [35]], [1, 2, [36]]])) === true,
  );
  check(
    'M4 next to L4 of its kind is not a dead end while N5 is present',
    mayBeWinnable(
      build([[4, 12, [9]], [4, 13, [9]], [5, 14, [21]], [5, 15, [22]], [1, 2, [21]], [1, 13, [22]]]),
    ) === true,
  );
  check(
    'N5 and O5 as the last two of a kind is a dead end',
    mayBeWinnable(build([[5, 14, [21]], [5, 15, [21]], ...freePair])) === false,
  );
}

// 9b. The exact Is Winnable? check (search).
{
  function build(stacks) {
    const b = new Board();
    b.clear();
    let n = 0;
    for (const [row, col, values] of stacks) {
      values.forEach((value, i) => {
        b.replaceTop({ row, col, layer: row === 5 && col === 8 ? 5 : i + 1, value });
        n++;
      });
    }
    b.tilesLeft = n;
    return b;
  }
  /** Do these moves clear the board, each pair free and matching when played? */
  function movesClear(board, moves) {
    const c = new Board();
    c.restore(board.snapshot());
    for (const [p, q] of moves) {
      if (c.size(p.row, p.col) === 0 || c.size(q.row, q.col) === 0) return false;
      if (c.isBlocked(p.row, p.col) || c.isBlocked(q.row, q.col)) return false;
      if (!tilesMatch(c.getTop(p.row, p.col), c.getTop(q.row, q.col))) return false;
      c.remove(p.row, p.col, q.row, q.col);
    }
    return c.tilesLeft === 0;
  }

  // The 14-tile position from the screenshot: seven kinds, two of each, and
  // one blocked tile (2 Bamboo in the middle of row 2).
  const fourteen = build([
    [1, 4, [28]], [1, 5, [27]],
    [2, 4, [17]], [2, 5, [12]], [2, 6, [24]],
    [3, 4, [18]], [3, 5, [17]],
    [4, 3, [18]], [4, 4, [24]],
    [6, 3, [8]], [6, 4, [28]],
    [7, 4, [8]],
    [8, 4, [12]], [8, 5, [27]],
  ]);
  check('the 14-tile screenshot position has a blocked tile', fourteen.isBlocked(2, 5));
  check('the quick tests alone could only say "may be winnable" there', mayBeWinnable(fourteen) === true);
  const a14 = checkWinnable(fourteen);
  check('the 14-tile screenshot position can be won', a14.result === 'win' && movesClear(fourteen, a14.moves), JSON.stringify(a14).slice(0, 200));
  check('it is decided without any real choices', a14.positions <= 2, a14.positions);
  check('the check does not change the board', fourteen.tilesLeft === 14 && fourteen.history.length === 0 && fourteen.size(2, 5) === 1);

  // Four of a kind, two of them stacked: pairing the two loose ones first
  // leaves the stacked pair stuck; the search must find the other order.
  const choice = build([[3, 6, [7, 7]], [1, 2, [7]], [9, 13, [7]]]);
  const ac = checkWinnable(choice);
  check('four of a kind with two stacked: the search finds the right pairing', ac.result === 'win' && movesClear(choice, ac.moves), JSON.stringify(ac.moves));
  const wrong = build([[3, 6, [7, 7]], [1, 2, [7]], [9, 13, [7]]]);
  wrong.remove(1, 2, 9, 13);
  check('and pairing the loose ones first really loses', checkWinnable(wrong).result === 'lose');

  // Two kinds that block each other across two stacks, plus one free pair.
  // Each quick test passes; only the search sees that it is stuck.
  const crossed = build([[3, 5, [1, 2]], [3, 9, [2, 1]], [9, 2, [20]], [9, 13, [20]]]);
  check('crossed kinds: the quick tests miss it', mayBeWinnable(crossed) === true);
  const ax = checkWinnable(crossed);
  check('crossed kinds: the search proves it cannot be won', ax.result === 'lose' && ax.proved === 'search', JSON.stringify(ax));
  const dead = build([[3, 5, [7, 7]], [9, 2, [20]], [9, 13, [20]]]);
  check('a dead end found by the quick tests is reported as such', checkWinnable(dead).proved === 'dead end');

  // Positions along real solutions can always be won, and the moves found work.
  const b = new Board();
  const bad = [];
  for (let n = 1; n <= 20; n++) {
    generateBoard(b, n);
    const sol = b.solution;
    for (let k = 0; k < sol.length; k++) {
      if (k === 30 || k === 50 || k === 65) {
        const a = checkWinnable(b, { timeLimitMs: 5000 });
        if (a.result !== 'win' || !movesClear(b, a.moves)) bad.push(`board ${n} after ${k}: ${a.result}`);
      }
      const [p, q] = sol[k];
      b.remove(p.row, p.col, q.row, q.col);
    }
  }
  check('positions along 20 solutions can be won, with working moves', bad.length === 0, bad.slice(0, 5).join('; '));

  // Random play: every answer is consistent (wins come with working moves,
  // and a position with no free pair is never called winnable).
  const rng = makeRng(7);
  const problems = [];
  let wins = 0;
  let losses = 0;
  for (let n = 300; n < 320; n++) {
    generateBoard(b, n);
    for (let step = 0; ; step++) {
      const free = b.visibleTiles().filter((t) => t.value > 0 && !b.isBlocked(t.row, t.col));
      const pairs = [];
      for (let i = 0; i < free.length; i++) for (let j = i + 1; j < free.length; j++) if (tilesMatch(free[i], free[j])) pairs.push([free[i], free[j]]);
      if (step >= 40 && step % 8 === 0 || pairs.length === 0) {
        const a = checkWinnable(b, { timeLimitMs: 5000 });
        if (a.result === 'win') {
          wins++;
          if (!movesClear(b, a.moves)) problems.push(`board ${n} step ${step}: moves do not clear`);
        } else if (a.result === 'lose') losses++;
        if (pairs.length === 0 && b.tilesLeft > 0 && a.result !== 'lose') problems.push(`board ${n}: stuck but ${a.result}`);
      }
      if (pairs.length === 0) break;
      const [x, y] = pairs[rng.nextInt(pairs.length)];
      b.remove(x.row, x.col, y.row, y.col);
    }
  }
  check(`random play positions are answered consistently (${wins} win, ${losses} lose)`, problems.length === 0 && wins > 0 && losses > 0, problems.slice(0, 5).join('; '));

  // The time limit.
  generateBoard(b, 5);
  const t = solve(b, { timeLimitMs: -1 });
  check('a search that runs out of time answers unknown', t.result === 'unknown' && t.moves.length === 0);
}

// 10. Reading the backgrounds folder listing.
{
  const folder = 'http://localhost:8000/backgrounds/';
  const python = `<html><body><h1>Directory listing for /backgrounds/</h1><ul>
    <li><a href="bkgdA.jpg">bkgdA.jpg</a></li>
    <li><a href="trees%26field.jpg">trees&amp;field.jpg</a></li>
    <li><a href="my%20lake.PNG">my lake.PNG</a></li>
    <li><a href="notes.txt">notes.txt</a></li>
    <li><a href="old/">old/</a></li>
    <li><a href="bkgd1.jpg">bkgd1.jpg</a></li></ul></body></html>`;
  check(
    'folder listing (python): pictures only, decoded and sorted',
    parseListing(python, folder).join('|') === 'bkgd1.jpg|bkgdA.jpg|my lake.PNG|trees&field.jpg',
    parseListing(python, folder).join('|'),
  );
  const apache = `<table><tr><th><a href="?C=N;O=D">Name</a></th></tr>
    <tr><td><a href="/">Parent Directory</a></td></tr>
    <tr><td><a href="waves.jpg">waves.jpg</a></td></tr>
    <tr><td><a href="/backgrounds/grey.jpg">grey.jpg</a></td></tr>
    <tr><td><a href="old/sky.jpg">sky.jpg</a></td></tr>
    <tr><td><a href="http://elsewhere.example/backgrounds/x.jpg">x.jpg</a></td></tr></table>`;
  check(
    'folder listing (Apache style): skips sort links, parent, subfolders and other sites',
    parseListing(apache, folder).join('|') === 'grey.jpg|waves.jpg',
    parseListing(apache, folder).join('|'),
  );
  check('an empty listing gives no pictures', parseListing('<html></html>', folder).length === 0);
}

// Print the results.
const failed = results.filter((r) => !r.ok);
const out = document.getElementById('results');
out.textContent =
  results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? '  [' + r.detail + ']' : ''}`).join('\n') +
  `\n\n${results.length - failed.length} passed, ${failed.length} failed`;
// The title is read by tests/run_browser_tests.py.
document.title = `DONE: ${results.length - failed.length} passed, ${failed.length} failed` +
  (failed.length ? ` | FAILED: ${failed.map((r) => r.name + (r.detail ? ' [' + r.detail + ']' : '')).join(' | ')}` : '');
