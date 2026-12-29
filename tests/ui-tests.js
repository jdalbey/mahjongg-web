// UI tests: drive the real game page in an iframe with synthetic mouse and
// key events. Open tests/ui-tests.html through a local web server.

import { tilePosition, TILE_W, TILE_H } from '../js/view.js';

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok: !!ok, detail });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const frame = document.getElementById('game');
await new Promise((r) => frame.addEventListener('load', r, { once: true }));
const win = frame.contentWindow;
const doc = frame.contentDocument;
for (let i = 0; i < 200 && !(win.mjGame && win.mjGame.board.boardNum); i++) await sleep(50);
const game = win.mjGame;
const board = game.board;
const canvas = doc.getElementById('board');
const $ = (id) => doc.getElementById(id);

const firstBoard = board.boardNum; // checked below: a new player starts at board 1

// ---------- helpers ----------

const same = (a, b) => a && b && a.row === b.row && a.col === b.col;

/** A client point inside tile t where t is the tile that gets the click. */
function pointOn(t) {
  const p = tilePosition(t);
  const rect = canvas.getBoundingClientRect();
  for (const [fx, fy] of [[0.5, 0.5], [0.2, 0.8], [0.8, 0.8], [0.2, 0.2], [0.8, 0.2], [0.1, 0.95], [0.9, 0.95]]) {
    const css = game.view.toCss(p.x + fx * TILE_W, p.y + fy * TILE_H);
    const x = rect.left + css.x;
    const y = rect.top + css.y;
    if (same(game.view.tileAt(x, y), t)) return { x, y };
  }
  return null;
}

function click(t, button = 0) {
  const pt = pointOn(t);
  if (!pt) throw new Error(`no clickable point on tile ${t.row},${t.col}`);
  canvas.dispatchEvent(new win.PointerEvent('pointerup', { clientX: pt.x, clientY: pt.y, button, bubbles: true }));
}

function key(k, extra = {}) {
  doc.body.dispatchEvent(new win.KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra }));
}

const free = () => board.visibleTiles().filter((t) => t.value > 0 && !board.isBlocked(t.row, t.col));
const blocked = () => board.visibleTiles().filter((t) => t.value > 0 && board.isBlocked(t.row, t.col));

/** The colour drawn at logical point (lx, ly) of the board canvas: 'blue', 'orange' or 'other'. */
function colorAt(lx, ly) {
  const css = game.view.toCss(lx, ly);
  const k = canvas.width / canvas.clientWidth;
  const [r, g, b] = canvas.getContext('2d').getImageData(Math.floor(css.x * k), Math.floor(css.y * k), 1, 1).data;
  if (b > 200 && r < 80 && g < 120) return 'blue';
  if (r > 200 && g > 100 && g < 180 && b < 60) return 'orange';
  return 'other';
}
/** The outer and inner border colours on the left edge of tile t. */
function border(t) {
  const p = tilePosition(t);
  return [colorAt(p.x + 2, p.y + TILE_H / 2), colorAt(p.x + 6, p.y + TILE_H / 2)];
}
const openDialog = () => doc.querySelector('dialog[open]');

/** Wait until cond() is true, up to ms milliseconds. */
async function waitFor(cond, ms = 5000) {
  for (let t = 0; t < ms && !cond(); t += 50) await sleep(50);
  return cond();
}

function closeDialogs() {
  doc.querySelectorAll('dialog[open]').forEach((d) => d.close());
}

/** Play the stored solution from the current (full) board by clicking. */
function clickSolution(stopBefore = 0) {
  const steps = board.solution.slice(0, board.solution.length - stopBefore);
  for (const [p, q] of steps) {
    click(board.getTop(p.row, p.col));
    click(board.getTop(q.row, q.col));
  }
}

// ---------- tests ----------

game.deal(4821);
check('status bar shows the board number', $('status-board').textContent === 'Board: 4821');
check('clock shows minutes:seconds', /^\d+:\d\d$/.test($('status-clock').textContent));
check('the status bar has no tile count', !$('status-count'));
check('free pair count is shown left of Hint', game.moveCount > 0 && $('move-count').textContent === String(game.moveCount), `${game.moveCount}`);
{
  const [count, hint, undo] = [$('pairs-readout'), doc.querySelector('#toolbar [data-action="hint"]'), doc.querySelector('#toolbar [data-action="undo"]')].map((e) => e.getBoundingClientRect());
  check('count, Hint and Undo sit in one row, in that order', Math.abs(count.top - hint.top) < 1 && Math.abs(undo.top - hint.top) < 1 && count.right <= hint.left && hint.right <= undo.left);
  const stage = $('stage').getBoundingClientRect();
  check('the toolbar floats at the right edge of the window', Math.abs(stage.right - undo.right - 8) < 1.5, `${stage.right - undo.right}`);
  const tl = $('tiles-readout').getBoundingClientRect();
  const stageL = $('stage').getBoundingClientRect();
  check('the tiles-left box sits in the top left corner', Math.abs(tl.left - stageL.left - 8) < 1.5 && Math.abs(tl.top - stageL.top - 8) < 1.5, `${tl.left - stageL.left},${tl.top - stageL.top}`);
  check('the tiles-left panel is as tall as the free-pair panel and the buttons', Math.abs(tl.height - count.height) < 1 && Math.abs(count.height - hint.height) < 1, `${tl.height} ${count.height} ${hint.height}`);
  check('the panels are labelled "Tiles left" and "Open pairs"', $('tiles-readout').querySelector('.readout-label').textContent === 'Tiles left' && $('pairs-readout').querySelector('.readout-label').textContent === 'Open pairs');
  const btnBg = win.getComputedStyle(doc.querySelector('#toolbar button')).backgroundColor;
  check('the panels are not styled like the buttons', win.getComputedStyle($('pairs-readout')).backgroundColor !== btnBg && win.getComputedStyle($('pairs-readout')).borderStyle === 'none', btnBg);
  check('the tiles-left box shows the tiles on the board', $('tiles-left').textContent === String(board.tilesLeft), $('tiles-left').textContent);
  // No tile of the top row lies under the toolbar or the tiles-left box.
  const tb = $('toolbar').getBoundingClientRect();
  const cr = canvas.getBoundingClientRect();
  const under = (box) => (t) => {
    const p = tilePosition(t);
    const a = game.view.toCss(p.x, p.y);
    const z = game.view.toCss(p.x + TILE_W, p.y + TILE_H);
    return cr.left + a.x < box.right && cr.left + z.x > box.left && cr.top + a.y < box.bottom && cr.top + z.y > box.top;
  };
  const covered = board.visibleTiles().filter(under(tb));
  check('the tiles-left box covers no tile', board.visibleTiles().filter(under(tl)).length === 0);
  check('the toolbar covers no tile', covered.length === 0, covered.map((t) => `${t.row},${t.col}`).join(' '));
}

// Selecting and deselecting.
{
  const t = free()[0];
  click(t);
  check('left-click selects a free tile', same(game.selected, t));
  check('a selected tile with 4 of its kind left has a blue border only', border(t).join() === 'blue,other', border(t).join());
  const b = blocked().find((x) => pointOn(x));
  click(b);
  check('clicking a blocked tile keeps the selection', same(game.selected, t));
  click(t);
  check('clicking the selected tile deselects it', game.selected === null);
  check('deselecting removes the border', border(t)[0] !== 'blue' && !game.view.selectedLastPair, border(t).join());
}

// Changing the selection to a tile that doesn't match.
{
  const f = free();
  const a = f[0];
  const b = f.find((x) => x.value !== a.value && !(x.value >= 35 && a.value >= 35 && (x.value >= 39) === (a.value >= 39)));
  click(a);
  click(b);
  check('clicking a non-matching free tile moves the selection', same(game.selected, b));
  click(b);
}

// Removing a pair, the tile count after removal, and undo.
{
  const [p, q] = board.solution[0];
  const a = board.getTop(p.row, p.col);
  const b = board.getTop(q.row, q.col);
  click(a);
  click(b);
  check('clicking a matching free tile removes the pair', board.tilesLeft === 142);
  check('the tiles-left box counts down', $('tiles-left').textContent === '142');
  check('removal clears the selection', game.selected === null && !game.view.selectedLastPair);
  const sameKind = free().find((t) => board.remainingOfKind(t) === 2 && pointOn(t));
  if (sameKind) {
    click(sameKind);
    check('a tile with only 2 of its kind left gets an orange inner border', border(sameKind).join() === 'blue,orange', border(sameKind).join());
    click(sameKind);
  } else {
    check('a tile with only 2 of its kind left gets an orange inner border (no such free tile on this board)', true);
  }
  key('u');
  check('U undoes the move', board.tilesLeft === 144);
  check('undo is counted', game.stats.undos === 1);
}

// Undo brings back the plain blue border.
{
  const [p, q] = board.solution[0];
  click(board.getTop(p.row, p.col));
  click(board.getTop(q.row, q.col));
  const t = free().find((x) => board.remainingOfKind(x) === 2 && pointOn(x));
  if (t) {
    key('u');
    click(t);
    check('after undo a tile with 4 of its kind left again has a blue border only', border(t).join() === 'blue,other', border(t).join());
    click(t);
  } else {
    check('after undo the border is blue only (no such free tile on this board)', true);
  }
  if (board.tilesLeft < 144) key('u');
}

// Right-click does nothing.
{
  const t = free()[0];
  click(t, 2);
  check('right-click does not select', game.selected === null);
  const ev = new win.MouseEvent('contextmenu', { bubbles: true, cancelable: true });
  canvas.dispatchEvent(ev);
  check('the browser right-click menu is turned off over the board', ev.defaultPrevented);
  check('the mouse pointer is never changed', getComputedStyle(canvas).cursor === 'auto' || getComputedStyle(canvas).cursor === 'default');
}

// Hints.
{
  key('h');
  check('H shows a hint on two tiles', game.view.hinted.length === 2);
  check('the hint is counted', game.stats.hints === 1);
  await sleep(2700);
  check('the hint clears after 2.5 seconds', game.view.hinted.length === 0);
  doc.querySelector('#toolbar [data-action="hint"]').click();
  check('the Hint toolbar button shows a hint', game.view.hinted.length === 2);
}

// Pause.
{
  game.deal(950);
  await sleep(1100);
  const clockText = () => $('status-clock').textContent;
  const [pp, pq] = board.solution[0];
  click(board.getTop(pp.row, pp.col));
  click(board.getTop(pq.row, pq.col));
  check('no record before pausing', !game.stats.records.has(950));
  key('p');
  const rec = game.stats.records.get(950);
  check('pausing records the try in progress', rec?.result === 'TRY' && rec.tilesLeft === 142 && rec.tries === 1, JSON.stringify(rec));
  await waitFor(() => game.saves.manual?.boardNum === 950);
  check('pausing saves the game in the save slot', game.saves.manual?.boardNum === 950 && game.saves.manual.moves.length === 1 && $('paused-saved').textContent === 'Game saved: board 950, 142 tiles left.', $('paused-saved').textContent);
  check('P pauses with a Paused box', openDialog()?.id === 'dlg-paused' && game.pausedAt !== null);
  const frozen = game.elapsedSeconds();
  const shown = clockText();
  await sleep(2200);
  check('the clock stands still while paused', game.elapsedSeconds() === frozen && clockText() === shown, `${shown} -> ${clockText()}`);
  click(free()[0]);
  check('the board ignores clicks while paused', game.selected === null);
  doc.querySelector('#dlg-paused button').click();
  await sleep(100);
  check('Resume carries on from the same time', !openDialog() && game.pausedAt === null && game.elapsedSeconds() - frozen <= 1, `${frozen} -> ${game.elapsedSeconds()}`);
  await sleep(1100);
  check('the clock runs again after resuming', game.elapsedSeconds() > frozen);
  key('p');
  doc.querySelector('#dlg-paused button').click();
  await sleep(100);
  check('pausing again does not count a second try', game.stats.records.get(950).tries === 1);

  doc.querySelector('.menu-list [data-action="pause"]').click();
  check('Game > Pause pauses too', openDialog()?.id === 'dlg-paused');
  check('the Paused box says how to resume', $('dlg-paused').querySelector('p').textContent === 'The clock is stopped. Press Enter or click Resume.');
  doc.querySelector('#dlg-paused button').click();
  await sleep(100);
  check('Resume works from the menu pause too', !openDialog() && game.pausedAt === null);
}

// Keys with modifiers and upper case.
{
  const n = board.boardNum;
  key('n', { ctrlKey: true });
  check('Ctrl+N is left to the browser', board.boardNum === n);
  key('N');
  check('upper-case N works too', board.boardNum === n + 1);
}

// Statistics: a try is recorded when leaving a played board.
{
  game.deal(777);
  key('h');
  const [p, q] = board.solution[0];
  click(board.getTop(p.row, p.col));
  click(board.getTop(q.row, q.col));
  key('n');
  const rec = game.stats.records.get(777);
  check('leaving a played board records a TRY', rec && rec.result === 'TRY' && rec.tilesLeft === 142 && rec.tries === 1);
  check('the TRY keeps the hints of that try', rec && rec.hints === 1, JSON.stringify(rec));
  check('counters reset for the new board', game.stats.hints === 0 && game.stats.undos === 0);
  key('n');
  check('an untouched board is not recorded', !game.stats.records.has(778));
}

// Select board dialog.
{
  key('s');
  check('S opens the Select Board dialog', openDialog() && openDialog().id === 'dlg-select');
  const n = board.boardNum;
  key('n');
  check('letter keys are ignored while a dialog is open', board.boardNum === n);
  $('select-number').value = '40000';
  $('select-form').requestSubmit();
  check('an out-of-range number shows an error', $('select-error').textContent !== '' && openDialog());
  $('select-number').value = '500';
  $('select-form').requestSubmit();
  await sleep(10);
  check('a valid number deals that board', board.boardNum === 500 && !openDialog());
}

// Restart.
{
  const [p, q] = board.solution[0];
  click(board.getTop(p.row, p.col));
  click(board.getTop(q.row, q.col));
  key('r');
  check('R restarts the same board with all tiles', board.boardNum === 500 && board.tilesLeft === 144);
  check('restart records the try', game.stats.records.get(500)?.tries === 1);
}

// Is Winnable?
{
  // Near the end of a game: decided at once.
  game.deal(600);
  const sol = board.solution;
  for (const [p, q] of sol.slice(0, sol.length - 7)) {
    click(board.getTop(p.row, p.col));
    click(board.getTop(q.row, q.col));
  }
  check('(14 tiles left)', board.tilesLeft === 14);
  key('w');
  check('W starts the check', game.checking);
  const n = board.boardNum;
  key('n');
  check('game keys are ignored while it thinks', board.boardNum === n);
  await waitFor(() => !game.checking);
  const verdict = $('dlg-verdict');
  check('W shows the star for a board that can be won', openDialog()?.id === 'dlg-verdict' && verdict.dataset.result === 'win' && !!verdict.querySelector('svg polygon'), verdict.dataset.result);
  check('the icon carries the answer in words', $('verdict-icon').getAttribute('aria-label') === 'This board can be won.' && verdict.title === 'This board can be won.');
  check('the icon has no box around it', win.getComputedStyle(verdict).backgroundColor === 'rgba(0, 0, 0, 0)' && win.getComputedStyle(verdict).borderStyle === 'none');
  check('the board is unchanged by the check', board.tilesLeft === 14);
  const before = board.boardNum;
  key('n'); // sent to the page body, as a real key press may be
  await sleep(50);
  check('any key closes the icon', !openDialog());
  check('the key that closes it does nothing else', board.boardNum === before);

  // Left alone, an answer goes away by itself after one second (VERDICT_SHOW_MS).
  key('w');
  await waitFor(() => !game.checking);
  check('the answer icon shows', openDialog()?.id === 'dlg-verdict' && $('dlg-verdict').dataset.result === 'win');
  await sleep(500);
  check('it is still showing after half a second', openDialog()?.id === 'dlg-verdict');
  await sleep(900);
  check('it goes away by itself after one second', !openDialog());
  key('h');
  check('the game carries on after it goes', game.view.hinted.length === 2);
  game.view.clearHint();

  // A full board: also answered.
  game.deal(2);
  key('w');
  await waitFor(() => !game.checking, 20000);
  check('W answers on a full board', openDialog()?.id === 'dlg-verdict' && $('dlg-verdict').dataset.result === 'win', $('dlg-verdict').dataset.result);
  $('dlg-verdict').click();
  await sleep(50);
  check('a click closes the icon', !openDialog());

  // A hard full board (no quick answer): the spinner shows, and Cancel stops it.
  game.deal(25);
  key('w');
  await waitFor(() => openDialog()?.id === 'dlg-verdict', 3000);
  check('a long check shows the spinner icon', openDialog()?.id === 'dlg-verdict' && $('dlg-verdict').dataset.result === 'thinking' && !!$('verdict-icon').querySelector('svg'), `open=${openDialog()?.id} checking=${game.checking}`);
  check('its label says how long it may take', $('verdict-icon').getAttribute('aria-label').includes('10 seconds'), $('verdict-icon').getAttribute('aria-label'));
  click(free()[0]);
  check('board clicks are ignored while it thinks', game.selected === null);
  $('dlg-verdict').click();
  await sleep(300);
  check('a click on the spinner cancels with no answer', !openDialog() && !game.checking);
  key('h');
  check('the game carries on after Cancel', game.view.hinted.length === 2);
  game.view.clearHint();

  // Out of time: the question mark.
  const savedLimit = game.winnableTimeLimitMs;
  game.winnableTimeLimitMs = 100;
  key('w');
  await waitFor(() => !game.checking, 5000);
  check('a check that runs out of time shows the question mark', $('dlg-verdict').dataset.result === 'unknown' && $('verdict-icon').querySelector('text')?.textContent === '?', $('dlg-verdict').dataset.result);
  check('its label says no answer was found', $('verdict-icon').getAttribute('aria-label').startsWith('Outcome unknown'));
  game.winnableTimeLimitMs = savedLimit;
  $('dlg-verdict').dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
  await sleep(50);
  check('Esc closes it too', !openDialog());
}

// Menus.
{
  const n = board.boardNum;
  const gameMenu = [...doc.querySelectorAll('.menu-title')].find((b) => b.textContent === 'Game');
  gameMenu.click();
  check('clicking a menu title opens it', gameMenu.parentElement.classList.contains('open'));
  doc.querySelector('.menu-list [data-action="new"]').click();
  check('choosing Game > New deals the next board', board.boardNum === n + 1);
  check('the menu closes after choosing', !gameMenu.parentElement.classList.contains('open'));
  doc.querySelector('.menu-list [data-action="about"]').click();
  check('Help > About shows the board number', $('message-text').textContent.includes(`Board ${board.boardNum}`));
  closeDialogs();
}

// No more moves.
{
  game.deal(42);
  board.clear();
  board.replaceTop({ row: 1, col: 2, layer: 1, value: 5 });
  board.replaceTop({ row: 1, col: 13, layer: 1, value: 6 });
  board.replaceTop({ row: 3, col: 3, layer: 1, value: 7 });
  board.replaceTop({ row: 3, col: 12, layer: 1, value: 7 });
  board.tilesLeft = 4;
  game.boardChanged();
  click(board.getTop(3, 3));
  click(board.getTop(3, 12));
  await sleep(10);
  check('"No more moves." appears when no free pair is left', openDialog()?.id === 'dlg-message' && $('message-text').textContent === 'No more moves.');
  closeDialogs();
  key('w');
  await waitFor(() => !game.checking);
  check('Is Winnable? shows the red no-entry sign for a deadlock', $('dlg-verdict').dataset.result === 'lose' && $('verdict-icon').getAttribute('aria-label').startsWith('This board cannot be won'), $('dlg-verdict').dataset.result);
  check('the sign is red', $('verdict-icon').querySelector('circle')?.getAttribute('stroke') === '#d40000');
  closeDialogs();
}

// Developer fireworks preview.
{
  game.deal(1001);
  for (const [p, q] of board.solution.slice(0, 3)) {
    click(board.getTop(p.row, p.col));
    click(board.getTop(q.row, q.col));
  }
  game.selectTile(board.visibleTiles().find((t) => !board.isBlocked(t.row, t.col)));
  const before = JSON.stringify({ left: board.tilesLeft, hist: board.history, sel: game.selected, stats: [...game.stats.records], hints: game.stats.hints, undos: game.stats.undos });
  const start = game.startTime;
  key('f');
  check('F shows the fireworks', game.fireworks.running && !$('fireworks').hidden);
  key('n');
  const after = JSON.stringify({ left: board.tilesLeft, hist: board.history, sel: game.selected, stats: [...game.stats.records], hints: game.stats.hints, undos: game.stats.undos });
  check('a key closes the preview and nothing in the game changes', !game.fireworks.running && board.boardNum === 1001 && after === before && game.startTime === start && game.stoppedAt === null, after);
  key('f');
  $('fireworks').click();
  check('a click closes the preview', !game.fireworks.running && $('fireworks').hidden);
  game.selectTile(null);
}

// Winning.
{
  game.deal(1234);
  clickSolution();
  check('clearing the board wins', board.tilesLeft === 0);
  check('the fireworks start', game.fireworks.running && !$('fireworks').hidden);
  const rec = game.stats.records.get(1234);
  check('the win is recorded', rec && rec.result === 'WON' && rec.tries === 1 && rec.duration !== null);
  const clock = $('status-clock').textContent;
  await sleep(1500);
  check('the clock stops at the win', $('status-clock').textContent === clock);
  key('n');
  check('a key ends the fireworks and does nothing else', !game.fireworks.running && board.boardNum === 1234);

  // A click outside the board ends them too, and a menu choice then does its job.
  game.previewFireworks();
  $('status').dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  check('a click on the status bar ends the fireworks', !game.fireworks.running && $('fireworks').hidden);
  game.previewFireworks();
  const gameMenu = [...doc.querySelectorAll('.menu-title')].find((b) => b.textContent === 'Game');
  gameMenu.dispatchEvent(new win.PointerEvent('pointerdown', { bubbles: true, button: 0 }));
  check('clicking a menu title ends the fireworks', !game.fireworks.running);
  game.previewFireworks();
  doc.querySelector('.menu-list [data-action="new"]').click();
  check('choosing a menu item ends the fireworks and does it', !game.fireworks.running && $('fireworks').hidden && board.boardNum === 1235, board.boardNum);
  closeDialogs();
  game.menus.close();
  game.deal(1234);
  key('v');
  const rows = [...doc.querySelectorAll('#stats-body tr')].map((tr) => tr.textContent);
  check('V shows the statistics table, highest board first', openDialog()?.id === 'dlg-stats' && rows[0].startsWith('1234WON'), rows.join(' | '));
  closeDialogs();
}

// Animate Solution.
{
  game.deal(2024);
  for (const [p, q] of board.solution.slice(0, 2)) {
    click(board.getTop(p.row, p.col));
    click(board.getTop(q.row, q.col));
  }
  key('h');
  await sleep(1100);
  const position = JSON.stringify(board.snapshot());
  const counters = JSON.stringify([game.stats.hints, game.stats.undos]);
  const clockBefore = game.elapsedSeconds();
  key('a');
  check('Animate Solution starts from the full board', board.tilesLeft === 144 && game.animating, board.tilesLeft);
  check('starting it records nothing', !game.stats.records.has(2024));
  check('menu items are disabled while it runs', doc.querySelector('.menu-list [data-action="new"]').disabled);
  const n = board.boardNum;
  key('n');
  check('game keys are ignored while it runs', board.boardNum === n);
  const before = board.tilesLeft;
  click(free()[0] ?? board.visibleTiles()[0]);
  check('board clicks are ignored while it runs', game.selected === null && board.tilesLeft <= before);
  await sleep(72 * 150 + 400);
  check('the animation clears the board, then pauses', board.tilesLeft === 0 && game.animating);
  check('the clock is held while it runs', $('status-clock').textContent === `${Math.floor(clockBefore / 60)}:${String(clockBefore % 60).padStart(2, '0')}`, $('status-clock').textContent);
  await sleep(1500);
  check('afterwards the board is back as it was', !game.animating && JSON.stringify(board.snapshot()) === position && board.tilesLeft === 140);
  check('the hint and undo counts are unchanged', JSON.stringify([game.stats.hints, game.stats.undos]) === counters);
  check('the clock carries on from where it was', game.stoppedAt === null && game.elapsedSeconds() - clockBefore <= 1, `${clockBefore} -> ${game.elapsedSeconds()}`);
  check('menu items are enabled again', !doc.querySelector('.menu-list [data-action="new"]').disabled);
  check('the animation is not recorded', !game.stats.records.has(2024));
  key('u');
  check('undo still works on the restored game', board.tilesLeft === 142);
}

// Background chooser.
{
  doc.querySelector('.menu-list [data-action="background"]').click();
  check('Select background opens at once', openDialog()?.id === 'dlg-background');
  await sleep(500);
  const buttons = [...doc.querySelectorAll('#background-grid button')];
  const names = buttons.map((b) => b.title);
  const expected = (await win.fetch('../api/backgrounds').then((r) => r.json())).backgrounds.sort((a, b) =>
    a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true }),
  );
  check('the picture list shows every picture in the backgrounds folder', names.join() === expected.join() && names.length > 0, names.join(', '));
  check('the current picture is marked', doc.querySelector('#background-grid button.current')?.title === game.backgroundFile);
  const other = buttons.find((b) => b.title !== game.backgroundFile)?.title;
  buttons.find((b) => b.title === other)?.click();
  await sleep(1500);
  check('choosing a picture changes the background', other && game.backgroundFile === other && !openDialog(), `file=${game.backgroundFile} open=${openDialog()?.id}`);
  await game.server.flush();
  const saved = await win.fetch(`../api/players/${game.server.playerId}`).then((r) => r.json());
  check('the chosen picture is saved with the player', saved.settings?.background === other, JSON.stringify(saved.settings));

  // Switching to a player who chose a different picture shows theirs.
  const api = (path, body) =>
    win.fetch(`../api/players${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const third = buttons.find((b) => b.title !== other)?.title;
  const someone = await api('', {});
  await api(`/${someone.id}/settings`, { background: third });
  const meId = game.server.playerId;
  game.loadPlayer(game.server.use(await game.server.lookUp(someone.id)));
  await sleep(1500);
  closeDialogs();
  check("switching player shows that player's picture", game.backgroundFile === third, game.backgroundFile);
  const nobody = await api('', {});
  game.loadPlayer(game.server.use(await game.server.lookUp(nobody.id)));
  await sleep(300);
  closeDialogs();
  check('a player who never chose one keeps the picture showing', game.backgroundFile === third, game.backgroundFile);
  game.loadPlayer(game.server.use(await game.server.lookUp(meId)));
  await sleep(1500);
  closeDialogs();
  check('switching back shows your own picture again', game.backgroundFile === other, game.backgroundFile);
}

// How to Play.
{
  key('?');
  check('? opens How to Play', openDialog()?.id === 'dlg-help');
  closeDialogs();
}

// ---------- saved statistics (needs server.py) ----------

const serverRecords = async (id) => {
  const r = await win.fetch(`../api/players/${encodeURIComponent(id)}`, { cache: 'no-store' });
  return r.ok ? (await r.json()).records : null;
};
const recordOn = (records, n) => records?.find((r) => r.boardNum === n);
function playPairs(n) {
  for (const [p, q] of board.solution.slice(0, n)) {
    click(board.getTop(p.row, p.col));
    click(board.getTop(q.row, q.col));
  }
}

// Saving.
{
  const id = game.server.playerId;
  check('a new player starts at board 1', firstBoard === 1, firstBoard);
  check('a player ID is made at start-up', /^[a-z]+-[a-z]+-\d+$/.test(id ?? ''), id);
  check('the status bar shows the player', $('status-player').textContent === `Player: ${id}`);
  check('no warning while saving works', $('status-warning').hidden);
  await game.server.flush();
  const recs = await serverRecords(id);
  check('the win is saved on the server', recordOn(recs, 1234)?.result === 'WON' && recordOn(recs, 1234)?.duration !== null, JSON.stringify(recordOn(recs, 1234)));
  check('tries are saved on the server', recordOn(recs, 500)?.tries === 1 && recordOn(recs, 777)?.result === 'TRY');
  check('dates are saved as year-month-day', /^\d{4}-\d{2}-\d{2}$/.test(recordOn(recs, 1234)?.date ?? ''));
  key('v');
  check('the statistics say where they are saved', $('stats-note').textContent.includes(id));
  closeDialogs();
}

// Hiding or closing the tab saves the try in progress, counted once.
{
  game.deal(3000);
  playPairs(2);
  game.saveOnExit();
  await sleep(500);
  let rec = recordOn(await serverRecords(game.server.playerId), 3000);
  check('hiding the tab saves the try in progress', rec?.result === 'TRY' && rec.tries === 1 && rec.tilesLeft === 140, JSON.stringify(rec));
  playPairs(0);
  for (const [p, q] of board.solution.slice(2, 4)) {
    click(board.getTop(p.row, p.col));
    click(board.getTop(q.row, q.col));
  }
  game.saveOnExit();
  game.deal(3000);
  await game.server.flush();
  await sleep(300);
  rec = recordOn(await serverRecords(game.server.playerId), 3000);
  check('the same deal counts as one try, with the better result', rec?.tries === 1 && rec.tilesLeft === 136, JSON.stringify(rec));
}

// A failing save is kept and sent again.
{
  const realFetch = win.fetch;
  win.fetch = (url, opts) => (String(url).includes('/records') ? Promise.reject(new TypeError('offline')) : realFetch(url, opts));
  game.deal(2500);
  playPairs(1);
  game.deal(2501);
  await game.server.flush();
  check('a failed save shows a warning', !$('status-warning').hidden && $('status-warning').textContent.includes('not saved'));
  check('the failed record is kept', game.server.pending.size > 0);
  win.fetch = realFetch;
  await game.server.flush();
  const rec = recordOn(await serverRecords(game.server.playerId), 2500);
  check('it is saved once the server answers again', rec?.tries === 1 && game.server.pending.size === 0, JSON.stringify(rec));
  check('the warning goes away', $('status-warning').hidden);
}

// Saved games.
{
  const savesOnServer = async () => (await (await win.fetch(`../api/players/${game.server.playerId}`, { cache: 'no-store' })).json()).saves;
  const msg = () => $('message-text').textContent;
  const answer = async (value) => {
    doc.querySelector(`#dlg-confirm button[value="${value}"]`).click();
    await sleep(100);
  };
  const menu = async (action) => {
    doc.querySelector(`.menu-list [data-action="${action}"]`).click();
    await sleep(300);
  };

  game.forgetSave('manual');
  await sleep(300);
  game.deal(2210);
  await menu('load');
  check('Load with nothing saved says so', openDialog()?.id === 'dlg-message' && msg() === 'There is no saved game.', msg());
  closeDialogs();
  await menu('save');
  check('an untouched board cannot be saved', msg().startsWith('Remove at least one pair'), msg());
  closeDialogs();

  playPairs(2);
  key('h');
  await sleep(1100);
  await menu('save');
  check('Save game saves the game', msg() === 'Game saved: board 2210, 140 tiles left.' && game.saves.manual?.moves.length === 2, msg());
  closeDialogs();
  let saved = (await savesOnServer()).manual;
  check('the saved game is on the server, with its hint count and clock', saved?.boardNum === 2210 && saved.moves.length === 2 && saved.hints === 1 && saved.seconds >= 1, JSON.stringify(saved));
  await game.server.flush();
  check('saving also records the try', recordOn(await serverRecords(game.server.playerId), 2210)?.tries === 1);

  await menu('stats');
  check('the statistics window shows the saved game', !$('stats-saved').hidden && $('stats-saved-text').textContent.startsWith('Saved game: board 2210, 140 tiles left'), $('stats-saved-text').textContent);
  closeDialogs();

  // Play on, then go back to the saved game.
  const [p3, q3] = board.solution[2];
  click(board.getTop(p3.row, p3.col));
  click(board.getTop(q3.row, q3.col));
  await menu('load');
  check('Load asks first when the game has moved on', openDialog()?.id === 'dlg-confirm' && $('confirm-text').textContent.includes('board 2210'));
  await answer('no');
  check('No keeps the game as it is', board.tilesLeft === 138);
  await menu('load');
  await answer('yes');
  check('Yes loads the saved game', board.boardNum === 2210 && board.tilesLeft === 140 && board.history.length === 2 && game.stats.hints === 1, `${board.tilesLeft}`);
  check('the clock carries on from the saved time, not paused', game.pausedAt === null && game.elapsedSeconds() >= saved.seconds && game.elapsedSeconds() <= saved.seconds + 1, `${game.elapsedSeconds()} vs ${saved.seconds}`);
  check('loading carries on the same try', game.stats.records.get(2210).tries === 1, game.stats.records.get(2210).tries);
  key('u');
  check('Undo works after loading', board.tilesLeft === 142);
  const [p2, q2] = board.solution[1];
  click(board.getTop(p2.row, p2.col));
  click(board.getTop(q2.row, q2.col));

  // Load from the statistics window while on another board.
  game.deal(2220);
  playPairs(1);
  await menu('stats');
  $('stats-load').click();
  await sleep(300);
  check('the Load button in the statistics window asks first', openDialog()?.id === 'dlg-confirm');
  await answer('yes');
  check('and loads the saved game', board.boardNum === 2210 && board.tilesLeft === 140);
  check('the board left behind is recorded as a try', game.stats.records.get(2220)?.tries === 1);

  // Saving over the saved game asks first.
  game.deal(2230);
  playPairs(1);
  await menu('save');
  check('saving over a saved game asks first', openDialog()?.id === 'dlg-confirm' && $('confirm-text').textContent.startsWith('Replace your saved game (board 2210'), $('confirm-text').textContent);
  await answer('no');
  check('No keeps the old saved game', game.saves.manual.boardNum === 2210 && (await savesOnServer()).manual.boardNum === 2210);

  // Winning the saved board deletes the save.
  await menu('load');
  await answer('yes');
  for (const [p, q] of board.solution.slice(board.history.length)) {
    click(board.getTop(p.row, p.col));
    click(board.getTop(q.row, q.col));
  }
  check('the saved board can be won after loading', board.tilesLeft === 0 && game.stats.records.get(2210)?.result === 'WON');
  check('the win counts the loaded game as the same try', game.stats.records.get(2210).tries === 1, game.stats.records.get(2210).tries);
  game.endFireworks();
  await sleep(300);
  check('winning the saved board deletes the saved game', game.saves.manual === null && (await savesOnServer()).manual === null);
  await menu('save');
  check('a won board cannot be saved', msg().startsWith('This board has been won'), msg());
  closeDialogs();
  await menu('stats');
  check('the statistics window no longer shows a saved game', $('stats-saved').hidden);
  closeDialogs();

  // Pausing a different board asks before replacing the saved game.
  game.deal(2250);
  playPairs(1);
  await menu('save');
  closeDialogs();
  game.deal(2260);
  playPairs(1);
  key('p');
  await sleep(100);
  check('pausing another board asks before replacing the saved game', openDialog()?.id === 'dlg-confirm' && $('confirm-text').textContent.includes('board 2250'), $('confirm-text').textContent);
  await answer('no');
  check('No pauses without saving', openDialog()?.id === 'dlg-paused' && $('paused-saved').textContent === '' && game.saves.manual.boardNum === 2250);
  doc.querySelector('#dlg-paused button').click();
  await sleep(100);
  key('p');
  await sleep(100);
  await answer('yes');
  await waitFor(() => game.saves.manual?.boardNum === 2260);
  check('Yes pauses and saves this game instead', openDialog()?.id === 'dlg-paused' && game.saves.manual.boardNum === 2260 && (await savesOnServer()).manual.boardNum === 2260);
  doc.querySelector('#dlg-paused button').click();
  await sleep(100);
  const [p5, q5] = board.solution[1];
  click(board.getTop(p5.row, p5.col));
  click(board.getTop(q5.row, q5.col));
  key('p');
  await waitFor(() => game.saves.manual?.moves.length === 2);
  check('pausing the same board again replaces the save without asking', openDialog()?.id === 'dlg-paused' && game.saves.manual.moves.length === 2);
  doc.querySelector('#dlg-paused button').click();
  await sleep(100);

  // A saved game whose moves no longer fit is refused and deleted.
  game.saves.manual = { boardNum: 2240, moves: [[1, 2, 1, 2]], seconds: 0, hints: 0, undos: 0, tryCounted: false, date: '2026-12-20' };
  await menu('load');
  if (openDialog()?.id === 'dlg-confirm') await answer('yes');
  await sleep(200);
  check('a saved game that does not fit its board is deleted', msg().includes('no longer fits') && game.saves.manual === null, msg());
  closeDialogs();
}

// Player ID dialog.
{
  const firstId = game.server.playerId;
  const newId = `tester-${Date.now() % 100000}`;
  const openPlayer = () => doc.querySelector('.menu-list [data-action="player"]').click();
  const switchTo = async (id, ms = 500) => {
    $('player-input').value = id;
    $('player-switch').click();
    await sleep(ms);
  };
  const choose = async (value) => {
    doc.querySelector(`#dlg-confirm button[value="${value}"]`).click();
    await sleep(500);
  };
  const dialogsOpen = () => [...doc.querySelectorAll('dialog[open]')].map((d) => d.id).sort().join(',');

  openPlayer();
  check('Options > Player ID opens the dialog', openDialog()?.id === 'dlg-player' && $('player-current').textContent === firstId);
  check('the dialog has no Rename button', !$('player-rename'));
  await switchTo('ab', 300);
  check('a badly formed ID shows the reason and keeps the dialog open', dialogsOpen() === 'dlg-player' && $('player-error').textContent.includes('3 to 24'), $('player-error').textContent);

  // An ID that doesn't exist: offer to create it.
  await switchTo('no-such-player-here', 300);
  check('an unknown ID offers to create it', dialogsOpen() === 'dlg-confirm,dlg-player' && $('confirm-text').textContent.startsWith('There is no player called no-such-player-here'), $('confirm-text').textContent);
  await choose('no');
  check('No keeps the dialog open and changes nothing', dialogsOpen() === 'dlg-player' && game.server.playerId === firstId);
  await switchTo(newId.toUpperCase(), 300);
  await choose('yes');
  check('Yes creates the ID, closes the dialog and shows the new ID', !openDialog() && game.server.playerId === newId && $('status-player').textContent === `Player: ${newId}`);
  check('the statistics moved to the new ID', recordOn(await serverRecords(newId), 1234)?.result === 'WON' && (await serverRecords(firstId)) === null);
  check('the browser remembers the new ID', win.localStorage.getItem('mjPlayerId') === newId);

  // An existing ID while this one has statistics: Merge, Switch only or Cancel.
  const other = await (await win.fetch('../api/players', { method: 'POST', body: '{}' })).json();
  game.deal(3100);
  playPairs(1);
  openPlayer();
  await switchTo(other.id, 300);
  check('an existing ID asks Merge, Switch only or Cancel', dialogsOpen() === 'dlg-confirm,dlg-player' && [...$('confirm-buttons').children].map((b) => b.value).join() === 'merge,switch,cancel');
  await choose('cancel');
  check('Cancel keeps the dialog open and changes nothing', dialogsOpen() === 'dlg-player' && game.server.playerId === newId && board.boardNum === 3100);
  await switchTo(other.id, 300);
  await choose('switch');
  check('Switch only changes the player', !openDialog() && game.server.playerId === other.id && game.stats.records.size === 0);
  check('a player with no statistics starts at board 1', board.boardNum === 1, board.boardNum);
  await game.server.flush();
  check('the game left behind counts for the player who played it', recordOn(await serverRecords(newId), 3100)?.tries === 1 && (await serverRecords(other.id)).length === 0);
  check('Switch only keeps the old ID', (await serverRecords(newId)) !== null);

  // Back again: this ID has nothing, so it just switches.
  openPlayer();
  await switchTo(newId);
  check('switching from an ID with no statistics does not ask', game.server.playerId === newId && game.stats.records.get(1234)?.result === 'WON');
  check('switching back offers to resume the game left behind', openDialog()?.id === 'dlg-confirm' && board.boardNum === 3100 && board.tilesLeft === 142, `${openDialog()?.id} ${board.boardNum}`);
  await choose('no');
  check('No deals the next board', !openDialog() && board.boardNum === 3101 && board.tilesLeft === 144, board.boardNum);
  check('and resuming a game does not count another try', game.stats.records.get(3100)?.tries === 1);

  // Merge into an ID that has statistics of its own.
  const third = await (await win.fetch('../api/players', { method: 'POST', body: '{}' })).json();
  const rec = (boardNum, result, extra = {}) => ({ boardNum, result, tilesLeft: result === 'WON' ? 0 : 40, hints: 0, undos: 0, tries: 2, date: '2026-12-30', duration: result === 'WON' ? 100 : null, ...extra });
  await win.fetch(`../api/players/${third.id}/records`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ records: [rec(1234, 'TRY'), rec(4000, 'TRY')] }) });
  const mineBefore = game.stats.records.size;
  openPlayer();
  await switchTo(third.id, 300);
  await choose('merge');
  check('Merge switches to the other ID', !openDialog() && game.server.playerId === third.id && win.localStorage.getItem('mjPlayerId') === third.id);
  check('Merge keeps my win over their newer unfinished try, and adds the tries', game.stats.records.get(1234)?.result === 'WON' && game.stats.records.get(1234).tries === 3, JSON.stringify(game.stats.records.get(1234)));
  check('Merge brings in boards only one ID had', game.stats.records.has(4000) && game.stats.records.has(3100) && game.stats.records.size === mineBefore + 1, game.stats.records.size);
  check('Merge deletes the old ID', (await serverRecords(newId)) === null);
  check('and deals the board after the merged highest', board.boardNum === 4001, board.boardNum);
}

// Reloading the page keeps the player and the statistics.
{
  const id = game.server.playerId;
  const count = game.stats.records.size;
  const next = game.firstBoard();
  const picture = [...doc.querySelectorAll('#background-grid button')].map((b) => b.title).find((f) => f !== game.backgroundFile);
  await game.useBackground(picture);
  game.server.saveSettings({ background: picture });
  await game.server.flush();
  win.location.reload();
  await new Promise((r) => frame.addEventListener('load', r, { once: true }));
  const w2 = frame.contentWindow;
  for (let i = 0; i < 200 && !(w2.mjGame && w2.mjGame.board.boardNum); i++) await sleep(50);
  const g2 = w2.mjGame;
  check('after a reload the same player is used', g2.server.playerId === id);
  check('after a reload the statistics are back', g2.stats.records.size === count && g2.stats.records.get(1234)?.result === 'WON', `${g2.stats.records.size} vs ${count}`);
  check('after a reload the board is the one after the highest played', g2.board.boardNum === next, `${g2.board.boardNum} vs ${next}`);
  check("after a reload the player's chosen picture is back", g2.backgroundFile === picture, `${g2.backgroundFile} vs ${picture}`);
}

// Resuming after the page is closed.
{
  const reload = async () => {
    frame.contentWindow.location.reload();
    await new Promise((r) => frame.addEventListener('load', r, { once: true }));
    const w = frame.contentWindow;
    for (let i = 0; i < 200 && !(w.mjGame && w.mjGame.board.boardNum); i++) await sleep(50);
    await sleep(300);
    return w;
  };
  let w = frame.contentWindow;
  let g = w.mjGame;
  g.deal(2400);
  const [p, q] = g.board.solution[0];
  g.board.remove(p.row, p.col, q.row, q.col);
  g.boardChanged();
  g.saveOnExit();
  await sleep(300);
  w = await reload();
  g = w.mjGame;
  const confirm = w.document.getElementById('dlg-confirm');
  check('reopening the page asks to resume the unfinished game', confirm.open && w.document.getElementById('confirm-text').textContent.startsWith('Resume board 2400'), w.document.getElementById('confirm-text').textContent);
  check('the unfinished game is behind the question, clock held', g.board.boardNum === 2400 && g.board.tilesLeft === 142 && g.pausedAt !== null);
  confirm.querySelector('button[value="yes"]').click();
  await sleep(200);
  check('Yes carries on with the game', !confirm.open && g.board.boardNum === 2400 && g.board.tilesLeft === 142 && g.pausedAt === null);
  g.saveOnExit();
  await sleep(300);
  w = await reload();
  g = w.mjGame;
  w.document.querySelector('#dlg-confirm button[value="no"]').click();
  await sleep(300);
  check('No deals the next board instead', g.board.boardNum === 2401 && g.board.tilesLeft === 144, g.board.boardNum);
  const saves = (await (await w.fetch(`../api/players/${g.server.playerId}`, { cache: 'no-store' })).json()).saves;
  check('and forgets the unfinished game', g.saves.progress === null && saves.progress === null, JSON.stringify(saves.progress));
}

// ---------- report ----------

const failed = results.filter((r) => !r.ok);
document.getElementById('results').textContent =
  results.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail && !r.ok ? '  [' + r.detail + ']' : ''}`).join('\n') +
  `\n\n${results.length - failed.length} passed, ${failed.length} failed`;
// The title is read by tests/run_browser_tests.py.
document.title = `DONE: ${results.length - failed.length} passed, ${failed.length} failed` +
  (failed.length ? ` | FAILED: ${failed.map((r) => r.name + (r.detail ? ' [' + r.detail + ']' : '')).join(' | ')}` : '');
