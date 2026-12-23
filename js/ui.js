// Menus, toolbar, keyboard and dialogs.

import { formatDuration } from './stats.js';
import { backgroundUrl } from './backgrounds.js';

const $ = (id) => document.getElementById(id);

// ---------- Menus and toolbar ----------

/**
 * Wire up the menu bar and the toolbar. Every element with a data-action
 * attribute calls onAction(name) when clicked.
 */
export function setupMenus(onAction) {
  const menus = [...document.querySelectorAll('#menubar .menu')];
  let openMenu = null;

  function open(menu) {
    if (openMenu && openMenu !== menu) close();
    openMenu = menu;
    menu.classList.add('open');
    menu.querySelector('.menu-title').setAttribute('aria-expanded', 'true');
  }

  function close() {
    if (!openMenu) return;
    openMenu.classList.remove('open');
    openMenu.querySelector('.menu-title').setAttribute('aria-expanded', 'false');
    openMenu = null;
  }

  for (const menu of menus) {
    const title = menu.querySelector('.menu-title');
    title.addEventListener('click', () => (openMenu === menu ? close() : open(menu)));
    // Once a menu is open, moving to another title opens that one, as on the desktop.
    title.addEventListener('mouseenter', () => {
      if (openMenu && openMenu !== menu) open(menu);
    });
    menu.addEventListener('keydown', (e) => {
      const items = [...menu.querySelectorAll('.menu-list button:not(:disabled)')];
      const i = items.indexOf(document.activeElement);
      if (e.key === 'ArrowDown') {
        if (!menu.classList.contains('open')) open(menu);
        items[(i + 1) % items.length]?.focus();
        e.preventDefault();
      } else if (e.key === 'ArrowUp') {
        items[(i - 1 + items.length) % items.length]?.focus();
        e.preventDefault();
      } else if (e.key === 'Escape') {
        close();
        title.focus();
        e.stopPropagation();
      }
    });
  }

  document.addEventListener('pointerdown', (e) => {
    if (openMenu && !openMenu.contains(e.target)) close();
  });

  document.querySelectorAll('[data-action]').forEach((el) => {
    el.addEventListener('click', () => {
      close();
      onAction(el.dataset.action);
      // Leave focus on the page, so letter keys keep working.
      if (el.closest('#menubar') || el.closest('#toolbar')) el.blur();
    });
  });

  return { close, isOpen: () => openMenu !== null };
}

/** Enable or disable every menu item and toolbar button for the given actions. */
export function setActionsEnabled(actions, enabled) {
  for (const name of actions) {
    document.querySelectorAll(`[data-action="${name}"]`).forEach((el) => {
      el.disabled = !enabled;
    });
  }
}

// ---------- Keyboard ----------

/**
 * Call keyMap[key]() for single-letter keys. Keys are ignored while a
 * dialog is open, while typing in a field, and with Ctrl, Alt or Meta held,
 * so browser shortcuts keep their normal meaning.
 * intercept(e) runs first; if it returns true the key is consumed.
 */
export function bindKeys(keyMap, intercept) {
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.altKey || e.metaKey) return;
    if (document.querySelector('dialog[open]')) return;
    const t = e.target;
    if (t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement) return;
    if (intercept && intercept(e)) {
      e.preventDefault();
      return;
    }
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const action = keyMap[key];
    if (action) {
      e.preventDefault();
      action();
    }
  });
}

// ---------- Dialogs ----------

/**
 * Resolves once the dialog has closed, with its return value. Watches the
 * dialog's open attribute as well as the close event, because the close event
 * is delivered later, as a separate task, and some browsers hold it back.
 */
function whenClosed(dialog) {
  return new Promise((resolve) => {
    let done = false;
    const observer = new MutationObserver(() => {
      if (!dialog.open) finish();
    });
    function finish() {
      if (done) return;
      done = true;
      observer.disconnect();
      dialog.removeEventListener('close', finish);
      resolve(dialog.returnValue);
    }
    observer.observe(dialog, { attributes: true, attributeFilter: ['open'] });
    dialog.addEventListener('close', finish);
  });
}

function openDialog(dialog) {
  const closed = whenClosed(dialog);
  dialog.returnValue = '';
  dialog.showModal();
  return closed;
}

/** A message with an OK button. Resolves when it is closed. */
export function showMessage(title, text) {
  $('message-title').textContent = title;
  $('message-text').textContent = text;
  return openDialog($('dlg-message'));
}

/**
 * A question with a row of buttons, given as [value, label] pairs; the first
 * is the default. Resolves to the value of the button chosen, or '' for Esc.
 */
export function askChoice(title, text, buttons) {
  $('confirm-title').textContent = title;
  $('confirm-text').textContent = text;
  const row = $('confirm-buttons');
  row.replaceChildren(
    ...buttons.map(([value, label], i) => {
      const b = document.createElement('button');
      b.value = value;
      b.textContent = label;
      if (i === 0) b.autofocus = true;
      return b;
    }),
  );
  return openDialog($('dlg-confirm'));
}

/** A question with Yes and No buttons. Resolves to true for Yes. */
export async function askYesNo(title, text) {
  return (await askChoice(title, text, [['yes', 'Yes'], ['no', 'No']])) === 'yes';
}

/** Ask for a board number. Resolves to the number, or null if cancelled. */
export function askBoardNumber() {
  const dialog = $('dlg-select');
  const form = $('select-form');
  const input = $('select-number');
  const error = $('select-error');
  input.value = '';
  error.textContent = '';

  return new Promise((resolve) => {
    let result = null;
    function onSubmit(e) {
      e.preventDefault();
      const text = input.value.trim();
      const n = Number(text);
      if (!/^\d+$/.test(text) || n < 1 || n > 32767) {
        error.textContent = 'Please enter a whole number from 1 to 32767.';
        input.focus();
        return;
      }
      result = n;
      dialog.close();
    }
    function onCancel() {
      dialog.close();
    }
    form.addEventListener('submit', onSubmit);
    $('select-cancel').addEventListener('click', onCancel);
    openDialog(dialog).then(() => {
      form.removeEventListener('submit', onSubmit);
      $('select-cancel').removeEventListener('click', onCancel);
      resolve(result);
    });
    input.focus();
  });
}

/** Show a YYYY-MM-DD date in the browser's own short date format. */
function formatDate(text) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || '');
  if (!m) return text ?? '';
  const date = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return date.toLocaleDateString(undefined, { year: '2-digit', month: 'numeric', day: 'numeric' });
}

/**
 * The Player ID dialog. switchTo(id) is async; if it rejects, the Error's
 * message is shown and the dialog stays open, and if it resolves to 'stay'
 * the dialog stays open too. Resolves when the dialog is closed.
 */
export function askPlayer(currentId, { switchTo }) {
  const dialog = $('dlg-player');
  const form = $('player-form');
  const input = $('player-input');
  const error = $('player-error');
  const buttons = [$('player-switch')];
  $('player-current').textContent = currentId ?? '(none: the statistics server is not reachable)';
  buttons.forEach((b) => (b.disabled = !currentId));
  input.value = '';
  error.textContent = '';

  async function run(action) {
    const value = input.value.trim().toLowerCase();
    if (!value) {
      error.textContent = 'Please enter a player ID.';
      input.focus();
      return;
    }
    buttons.forEach((b) => (b.disabled = true));
    error.textContent = '';
    try {
      if ((await action(value)) !== 'stay') dialog.close();
    } catch (err) {
      error.textContent = err.message;
      input.focus();
    } finally {
      buttons.forEach((b) => (b.disabled = !currentId));
    }
  }
  const onSwitch = () => run(switchTo);
  const onCancel = () => dialog.close();
  // Enter in the box is the same as Switch.
  const onSubmit = (e) => {
    e.preventDefault();
    if (!buttons[0].disabled) onSwitch();
  };

  buttons[0].addEventListener('click', onSwitch);
  $('player-cancel').addEventListener('click', onCancel);
  form.addEventListener('submit', onSubmit);
  const closed = openDialog(dialog).then(() => {
    buttons[0].removeEventListener('click', onSwitch);
    $('player-cancel').removeEventListener('click', onCancel);
    form.removeEventListener('submit', onSubmit);
  });
  input.focus();
  return closed;
}

// ---------- Is Winnable? icon ----------

const VERDICT_ICONS = {
  // A ring with a turning arc (the whole icon spins, see style.css).
  thinking:
    '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="38" fill="none" stroke="#e3e9f5" stroke-width="12"/>' +
    '<path d="M50 12 A38 38 0 0 1 88 50" fill="none" stroke="#2a5bd7" stroke-width="12" stroke-linecap="round"/></svg>',
  win:
    '<svg viewBox="0 0 100 100"><polygon points="50,5 61.8,37.6 96.6,38.8 69.1,60.1 78.8,93.2 50,73.8 21.2,93.2 30.9,60.1 3.4,38.8 38.2,37.6" ' +
    'fill="#ffd23f" stroke="#a87400" stroke-width="4" stroke-linejoin="round"/></svg>',
  lose:
    '<svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="38" fill="none" stroke="#d40000" stroke-width="12"/>' +
    '<line x1="23" y1="23" x2="77" y2="77" stroke="#d40000" stroke-width="12"/></svg>',
  unknown:
    '<svg viewBox="0 0 100 100"><text x="50" y="84" text-anchor="middle" font-family="Georgia, serif" font-size="96" font-weight="bold" ' +
    'fill="#2a5bd7" stroke="#ffffff" stroke-width="4" paint-order="stroke">?</text></svg>',
};

let verdictReady = false;
let verdictTimer = null;
const VERDICT_SHOW_MS = 2000; // how long an answer icon stays before it goes away by itself

/** Any key or click closes the icon early; the key or click does nothing else. */
function setUpVerdict(dialog) {
  if (verdictReady) return;
  verdictReady = true;
  const dismiss = (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (dialog.open) dialog.close();
  };
  // Keys are caught at the document, before anything else sees them, so it
  // doesn't matter where the browser's focus is.
  document.addEventListener(
    'keydown',
    (e) => {
      if (dialog.open && !(e.ctrlKey || e.altKey || e.metaKey)) dismiss(e);
    },
    true,
  );
  dialog.addEventListener('click', dismiss);
  dialog.addEventListener('cancel', dismiss); // Esc
  dialog.addEventListener('close', () => {
    clearTimeout(verdictTimer);
    verdictTimer = null;
  });
}

/**
 * Show the Is Winnable? icon: 'thinking' (a spinner), 'win' (a star), 'lose'
 * (a red circle with a slash) or 'unknown' (a question mark). label is the
 * answer in words, for screen readers and as a tooltip. If the icon is
 * already showing it changes in place. An answer icon goes away by itself
 * after two seconds; any key or click closes it sooner. The spinner stays until
 * the answer replaces it or the player cancels. Resolves when the icon closes.
 */
export function showVerdict(kind, label) {
  const dialog = $('dlg-verdict');
  const icon = $('verdict-icon');
  setUpVerdict(dialog);
  dialog.dataset.result = kind;
  icon.innerHTML = VERDICT_ICONS[kind];
  icon.setAttribute('aria-label', label);
  dialog.title = label;
  clearTimeout(verdictTimer);
  verdictTimer = kind === 'thinking' ? null : setTimeout(() => dialog.open && dialog.close(), VERDICT_SHOW_MS);
  if (dialog.open) return whenClosed(dialog);
  return openDialog(dialog);
}

/**
 * The spinner while Is Winnable? thinks. onCancel is called if the player
 * dismisses it (any key or click). Returns { update(positions, ms), close() }.
 */
export function showThinking(limitMs, onCancel) {
  const limit = Math.round(limitMs / 1000);
  let closing = false;
  showVerdict('thinking', `Checking whether this board can be won (up to ${limit} seconds). Press any key or click to cancel.`).then(() => {
    if (!closing) onCancel();
  });
  return {
    update(positions, ms) {
      $('dlg-verdict').title =
        `Checking: ${Math.floor(ms / 1000)} of up to ${limit} seconds, ${positions.toLocaleString()} positions examined. Press any key or click to cancel.`;
    },
    close() {
      closing = true;
    },
  };
}

/** The Paused dialog. Resolves when the player resumes (Resume, Enter or Esc). */
export function showPaused() {
  return openDialog($('dlg-paused'));
}

/** Describe a saved game: "board 772, 64 tiles left, saved 12/20/26". */
export function describeSave(game) {
  return `board ${game.boardNum}, ${144 - 2 * game.moves.length} tiles left, saved ${formatDate(game.date)}`;
}

/**
 * The Games Played table. saved is the manual saved game, or null. Resolves
 * to 'load' if the player chose Load for the saved game.
 */
export function showStats(rows, note, saved = null) {
  $('stats-note').textContent = note;
  $('stats-saved').hidden = !saved;
  $('stats-saved-text').textContent = saved ? `Saved game: ${describeSave(saved)}.` : '';
  const body = $('stats-body');
  body.replaceChildren();
  if (rows.length === 0) {
    const tr = body.insertRow();
    const td = tr.insertCell();
    td.colSpan = 8;
    td.className = 'empty';
    td.textContent = 'No boards played yet.';
  }
  for (const r of rows) {
    const tr = body.insertRow();
    const cells = [
      r.boardNum,
      r.result,
      r.tilesLeft,
      r.hints,
      r.undos,
      r.tries,
      formatDate(r.date),
      r.result === 'WON' ? formatDuration(r.duration) : '',
    ];
    for (const value of cells) tr.insertCell().textContent = value;
  }
  return openDialog($('dlg-stats'));
}

/**
 * Pick a background picture. files is a promise of the picture names, so the
 * dialog can open at once and fill in when the folder has been read.
 * Resolves to the chosen file name, or null.
 */
export function chooseBackground(files, current) {
  const dialog = $('dlg-background');
  const grid = $('background-grid');
  const message = (text) => {
    const p = document.createElement('p');
    p.className = 'grid-message';
    p.textContent = text;
    grid.replaceChildren(p);
  };
  message('Looking for pictures...');
  let chosen = null;
  const closed = openDialog(dialog);

  Promise.resolve(files).then((list) => {
    if (!dialog.open) return;
    if (list.length === 0) {
      message('No pictures found in the backgrounds folder.');
      return;
    }
    grid.replaceChildren();
    for (const file of list) {
      const button = document.createElement('button');
      button.type = 'button';
      if (file === current) button.classList.add('current');
      const img = document.createElement('img');
      img.src = backgroundUrl(file);
      img.alt = '';
      const label = document.createElement('span');
      label.textContent = file.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ');
      button.title = file;
      button.append(img, label);
      button.addEventListener('click', () => {
        chosen = file;
        dialog.close();
      });
      grid.append(button);
    }
    // Start keyboard focus on the current picture rather than the grid itself.
    (grid.querySelector('.current') || grid.querySelector('button')).focus();
  });

  return closed.then(() => chosen);
}

/** How to Play. */
export function showHelp() {
  const frame = $('help-frame');
  if (!frame.getAttribute('src')) frame.src = 'help.html';
  return openDialog($('dlg-help'));
}
