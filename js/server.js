// Talks to the statistics server (server.py).
//
// The player's ID is kept in the browser's localStorage. Records waiting to be
// saved are kept in memory and sent again later if a save fails, so a short
// server outage loses nothing unless the page is closed during it.

const STORAGE_KEY = 'mjPlayerId';
const RETRY_MS = 30000;
const API = 'api/players';

export class ServerError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}

async function request(method, path, body) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : {},
      body: body ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    throw new ServerError('The statistics server cannot be reached.', 0);
  }
  const isJson = (response.headers.get('Content-Type') || '').includes('application/json');
  if (!isJson) {
    // Something other than server.py answered, such as a plain file server.
    throw new ServerError('The statistics server is not running.', response.status);
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new ServerError(data.error || `Request failed (${response.status}).`, response.status);
  return data;
}

const playerUrl = (id) => `${API}/${encodeURIComponent(id)}`;

export class StatsServer {
  constructor() {
    this.playerId = null;
    /** Records waiting to be saved, keyed "id board": { id, record }. */
    this.pending = new Map();
    /** Player settings waiting to be saved: { id, settings }, or null. */
    this.pendingSettings = null;
    this.saving = null;
    this.again = false;
    this.retryTimer = null;
    /** Called with true when saving works, false when it is failing. */
    this.onSaveState = () => {};
    this.saveFailing = false;
  }

  /**
   * Load the player saved in this browser, or create a new one.
   * Resolves to { id, records }. Rejects with ServerError if the server
   * cannot be used.
   */
  async connect() {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        return this.use(await request('GET', playerUrl(saved)));
      } catch (err) {
        if (err.status !== 404) throw err; // ID gone from the server: make a new one
      }
    }
    return this.use(await request('POST', API, {}));
  }

  use(player) {
    this.playerId = player.id;
    localStorage.setItem(STORAGE_KEY, player.id);
    return player;
  }

  /** Give the current player a new ID. Resolves to { id, records }. */
  async rename(newId) {
    await this.flush();
    const oldId = this.playerId;
    const player = await request('POST', `${playerUrl(oldId)}/rename`, { newId });
    // Records still waiting for the old ID now belong to the new one.
    for (const [key, item] of [...this.pending]) {
      if (item.id === oldId) {
        this.pending.delete(key);
        this.pending.set(`${player.id} ${item.record.boardNum}`, { id: player.id, record: item.record });
      }
    }
    if (this.pendingSettings?.id === oldId) this.pendingSettings.id = player.id;
    return this.use(player);
  }

  /**
   * Move the current player's statistics and saved games into another
   * existing player, delete the current ID, and switch to the other one.
   * Resolves to { id, records, saves }.
   */
  async merge(intoId) {
    await this.flush();
    const player = await request('POST', `${playerUrl(this.playerId)}/merge`, { into: intoId });
    return this.use(player);
  }

  /**
   * Look up an existing player without switching to it. Resolves to
   * { id, records }; pass the result to use() to switch.
   */
  async lookUp(id) {
    const wanted = String(id).trim().toLowerCase();
    if (!wanted) throw new ServerError('Please enter a player ID.', 400);
    return request('GET', playerUrl(wanted));
  }

  /**
   * Save a game in a slot ('manual' or 'progress') for the current player.
   * Rejects with ServerError if it was not saved.
   */
  async saveGame(slot, game) {
    if (!this.playerId) throw new ServerError('The statistics server could not be reached when the page was opened.', 0);
    await request('POST', `${playerUrl(this.playerId)}/saves/${slot}`, game);
  }

  /** Delete the game saved in a slot. Failures are only logged. */
  deleteGame(slot) {
    if (!this.playerId) return Promise.resolve();
    return request('POST', `${playerUrl(this.playerId)}/saves/${slot}/delete`, {}).catch((err) =>
      console.warn('Saved game not deleted:', err.message),
    );
  }

  /**
   * Save (or, with game null, delete) a slot as the page is hidden or closed,
   * using sendBeacon.
   */
  beaconGame(slot, game) {
    if (!this.playerId || !navigator.sendBeacon) return;
    const url = `${playerUrl(this.playerId)}/saves/${slot}${game ? '' : '/delete'}`;
    navigator.sendBeacon(url, new Blob([JSON.stringify(game ?? {})], { type: 'application/json' }));
  }

  /**
   * Save the current player's settings, such as { background: 'bkgd1.jpg' }.
   * Like records, they are sent again later if the server can't be reached.
   */
  saveSettings(settings) {
    if (!this.playerId) return;
    this.pendingSettings = { id: this.playerId, settings: { ...settings } };
    this.flush();
  }

  /** Queue one record for the current player and try to save it. */
  save(record) {
    if (!this.playerId) return;
    this.pending.set(`${this.playerId} ${record.boardNum}`, { id: this.playerId, record: { ...record } });
    this.flush();
  }

  /** Send everything waiting. Resolves when done (it never rejects). */
  async flush() {
    if (this.saving) {
      this.again = true;
      return this.saving;
    }
    this.saving = (async () => {
      do {
        this.again = false;
        await this.sendPending();
      } while (this.again && !this.saveFailing);
    })();
    try {
      await this.saving;
    } finally {
      this.saving = null;
    }
  }

  async sendPending() {
    if (this.pending.size === 0 && !this.pendingSettings) return;
    clearTimeout(this.retryTimer);
    const settings = this.pendingSettings;
    if (settings) {
      try {
        await request('POST', `${playerUrl(settings.id)}/settings`, settings.settings);
        if (this.pendingSettings === settings) this.pendingSettings = null;
      } catch (err) {
        if (err.status === 400 || err.status === 404) {
          if (this.pendingSettings === settings) this.pendingSettings = null; // never accepted
          console.warn('Settings not saved:', err.message);
        } else {
          this.setFailing(true);
          this.retryTimer = setTimeout(() => this.flush(), RETRY_MS);
          return;
        }
      }
    }
    if (this.pending.size === 0) {
      this.setFailing(false);
      return;
    }
    const batch = new Map(this.pending);
    const byPlayer = new Map();
    for (const { id, record } of batch.values()) {
      if (!byPlayer.has(id)) byPlayer.set(id, []);
      byPlayer.get(id).push(record);
    }
    try {
      for (const [id, records] of byPlayer) {
        await request('POST', `${playerUrl(id)}/records`, { records });
      }
      // Remove what was sent, unless it changed again in the meantime.
      for (const [key, item] of batch) {
        if (this.pending.get(key) === item) this.pending.delete(key);
      }
      this.setFailing(false);
    } catch (err) {
      if (err.status === 400 || err.status === 404) {
        // The server will never accept these: drop them rather than retry forever.
        for (const [key, item] of batch) {
          if (this.pending.get(key) === item) this.pending.delete(key);
        }
        console.warn('Statistics not saved:', err.message);
        return;
      }
      this.setFailing(true);
      this.retryTimer = setTimeout(() => this.flush(), RETRY_MS);
    }
  }

  setFailing(failing) {
    if (failing === this.saveFailing) return;
    this.saveFailing = failing;
    this.onSaveState(!failing);
  }

  /**
   * Last-chance save as the page is hidden or closed, using sendBeacon, which
   * the browser completes even after the page is gone.
   */
  sendOnExit() {
    if (!navigator.sendBeacon) return;
    const settings = this.pendingSettings;
    if (settings) {
      const blob = new Blob([JSON.stringify(settings.settings)], { type: 'application/json' });
      if (navigator.sendBeacon(`${playerUrl(settings.id)}/settings`, blob)) this.pendingSettings = null;
    }
    if (this.pending.size === 0) return;
    const byPlayer = new Map();
    for (const { id, record } of this.pending.values()) {
      if (!byPlayer.has(id)) byPlayer.set(id, []);
      byPlayer.get(id).push(record);
    }
    let allQueued = true;
    for (const [id, records] of byPlayer) {
      const blob = new Blob([JSON.stringify({ records })], { type: 'application/json' });
      if (!navigator.sendBeacon(`${playerUrl(id)}/records`, blob)) allQueued = false;
    }
    if (allQueued) this.pending.clear();
  }
}
