// Draws the board on the canvas and finds the tile under a click.
// Tile positions, borders and shadows follow BoardView.java and TileView.java.

import { LAYER_MAX } from './board.js';

export const TILE_W = 60;
export const TILE_H = 75;

// The board is drawn in a fixed "logical" area the size of the Java board
// panel, then scaled to fit the window.
export const LOGICAL_W = 940;
export const LOGICAL_H = 640;
const ORIGIN_X = 10; // room for the shadow of the left edge tile
const ORIGIN_Y = 12;

const HINT_MS = 2500;
const GRAY = 'rgb(128,128,128)';

/** Top left corner of a tile in logical pixels (TileView constructor). */
export function tilePosition(tile) {
  const { row, col, layer } = tile;
  let x = (col - 1) * TILE_W + 4 * (layer - 1);
  const i = row > 5 ? row - 1 : row; // row 5 is the centre row, drawn half a row up
  let y = (i - 1) * TILE_H - 4 * (layer - 1);
  if (row === 5) y -= Math.floor(TILE_H / 2);
  if (layer === 5) x -= TILE_W / 2; // the top tile sits over the middle of the pyramid
  return { x: x + ORIGIN_X, y: y + ORIGIN_Y };
}

// Right edge of the top row of tiles (row 1 ends at column M). Rows 2-4 end
// no further right, so a toolbar clear of this is clear of the tiles.
const TOP_ROW_RIGHT = tilePosition({ row: 1, col: 13, layer: 1 }).x + TILE_W;
// Left edge of the top row (row 1 starts at column B).
const TOP_ROW_LEFT = tilePosition({ row: 1, col: 2, layer: 1 }).x;

// Selection borders.
const BORDER_BLUE = '#1f4fff';
const BORDER_ORANGE = '#ff8c00'; // only two of the kind left

export class BoardView {
  /**
   * @param canvas the board canvas
   * @param board the Board model
   * @param tileImages array of images indexed by tile value
   */
  constructor(canvas, board, tileImages) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.board = board;
    this.tileImages = tileImages;
    this.background = null;
    this.selected = null; // { row, col } of the selected tile
    this.selectedLastPair = false; // only two of the selected tile's kind are left
    /** Space kept free in the top right corner, in CSS pixels: { width, height }. */
    this.reserve = null;
    /** The same for the top left corner. */
    this.reserveLeft = null;
    this.hinted = []; // [{ row, col }, ...] tiles showing the hint wash
    this.hintTimer = null;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.dpr = 1;
    this.onLayout = null; // called after a resize with the view, so overlays can follow the board
  }

  setBackground(image) {
    this.background = image;
    this.render();
  }

  /** Fit the canvas to its container and work out the board's scale. */
  resize() {
    const parent = this.canvas.parentElement;
    const w = parent.clientWidth;
    const h = parent.clientHeight;
    this.dpr = window.devicePixelRatio || 1;
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.canvas.width = Math.max(1, Math.round(w * this.dpr));
    this.canvas.height = Math.max(1, Math.round(h * this.dpr));
    this.cssWidth = w;
    this.cssHeight = h;
    this.scale = Math.min(w / LOGICAL_W, h / LOGICAL_H);
    this.offsetX = (w - LOGICAL_W * this.scale) / 2;
    this.offsetY = (h - LOGICAL_H * this.scale) / 2;
    // If the toolbar in the top right corner, or the box in the top left
    // corner, would cover the top row, fit the board in the space below them.
    const r = this.reserve;
    const l = this.reserveLeft;
    const rightCovers = r && w - r.width < this.offsetX + TOP_ROW_RIGHT * this.scale;
    const leftCovers = l && l.width > this.offsetX + TOP_ROW_LEFT * this.scale;
    if (rightCovers || leftCovers) {
      const top = Math.max(rightCovers ? r.height : 0, leftCovers ? l.height : 0);
      const room = Math.max(1, h - top);
      this.scale = Math.min(w / LOGICAL_W, room / LOGICAL_H);
      this.offsetX = (w - LOGICAL_W * this.scale) / 2;
      this.offsetY = top + (room - LOGICAL_H * this.scale) / 2;
    }
    this.render();
    if (this.onLayout) this.onLayout(this);
  }

  /** Convert a logical board point to CSS pixels within the canvas. */
  toCss(x, y) {
    return { x: this.offsetX + x * this.scale, y: this.offsetY + y * this.scale };
  }

  /** The tile under a mouse event, or null. Where tiles overlap the higher one wins. */
  tileAt(clientX, clientY) {
    const rect = this.canvas.getBoundingClientRect();
    const x = (clientX - rect.left - this.offsetX) / this.scale;
    const y = (clientY - rect.top - this.offsetY) / this.scale;
    let found = null;
    for (const tile of this.board.visibleTiles()) {
      if (tile.value <= 0) continue;
      const p = tilePosition(tile);
      if (p.x <= x && x <= p.x + TILE_W && p.y <= y && y <= p.y + TILE_H) {
        if (!found || found.layer < tile.layer) found = tile;
      }
    }
    return found;
  }

  /**
   * Select a tile (or null). lastPair: only two tiles of its kind are left,
   * shown with an orange inner border inside the blue one.
   */
  select(tile, lastPair = false) {
    this.selected = tile ? { row: tile.row, col: tile.col } : null;
    this.selectedLastPair = !!tile && lastPair;
    this.render();
  }

  /** Tint a pair of tiles blue for 2.5 seconds. */
  showHint(pair) {
    clearTimeout(this.hintTimer);
    this.hinted = pair.map((t) => ({ row: t.row, col: t.col }));
    this.render();
    this.hintTimer = setTimeout(() => {
      this.hinted = [];
      this.render();
    }, HINT_MS);
  }

  clearHint() {
    clearTimeout(this.hintTimer);
    this.hinted = [];
  }

  render() {
    const ctx = this.ctx;
    const { width, height } = this.canvas;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#7a7a7a';
    ctx.fillRect(0, 0, width, height);
    if (this.background && this.background.naturalWidth) this.drawCover(this.background, width, height);

    const s = this.scale * this.dpr;
    ctx.setTransform(s, 0, 0, s, this.offsetX * this.dpr, this.offsetY * this.dpr);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';

    // Tiles layer by layer from the bottom.
    const tiles = this.board.visibleTiles().filter((t) => t.value > 0);
    for (let layer = 1; layer <= LAYER_MAX; layer++) {
      for (const tile of tiles) {
        if (tile.layer === layer) this.drawTile(tile);
      }
    }
  }

  /** Draw an image scaled to cover the whole canvas, cropping the overflow. */
  drawCover(img, width, height) {
    const k = Math.max(width / img.naturalWidth, height / img.naturalHeight);
    const w = img.naturalWidth * k;
    const h = img.naturalHeight * k;
    this.ctx.drawImage(img, (width - w) / 2, (height - h) / 2, w, h);
  }

  isAt(list, tile) {
    return list.some((p) => p.row === tile.row && p.col === tile.col);
  }

  drawTile(tile) {
    const ctx = this.ctx;
    const img = this.tileImages[tile.value];
    const { x, y } = tilePosition(tile);
    const selected = this.selected && this.selected.row === tile.row && this.selected.col === tile.col;
    const hinted = this.isAt(this.hinted, tile);

    if (selected) {
      // A 4-pixel blue border, plus a 4-pixel orange one inside it when only
      // two tiles of this kind are left; the tile face shows inside.
      const rings = this.selectedLastPair ? [BORDER_BLUE, BORDER_ORANGE] : [BORDER_BLUE];
      rings.forEach((color, i) => this.ring(x + 4 * i, y + 4 * i, TILE_W - 8 * i, TILE_H - 8 * i, color));
      const inset = 4 * rings.length;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x + inset, y + inset, TILE_W - 2 * inset, TILE_H - 2 * inset);
      ctx.clip();
      ctx.drawImage(img, x, y, TILE_W, TILE_H);
      ctx.restore();
    } else {
      ctx.drawImage(img, x, y, TILE_W, TILE_H);
    }

    if (hinted) {
      ctx.fillStyle = 'rgba(0, 0, 255, 0.25)';
      ctx.fillRect(x, y, TILE_W, TILE_H);
    }

    // Shadows (the sides of the stack) only on plain tiles.
    if (!hinted && !selected) {
      const left = this.board.heightAboveLeft(tile.row, tile.col);
      for (let k = 0; k < left; k++) this.shadowLeft(x - 4 * k, y + 4 * k);
      const below = this.board.heightAboveBottom(tile.row, tile.col);
      for (let k = 0; k < below; k++) this.shadowBelow(x - 4 * k, y + 4 * k);
    }
  }

  /** A 4-pixel frame just inside the rectangle x, y, w, h. */
  ring(x, y, w, h, color) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.fillRect(x, y, w, 4);
    ctx.fillRect(x, y + h - 4, w, 4);
    ctx.fillRect(x, y, 4, h);
    ctx.fillRect(x + w - 4, y, 4, h);
  }

  /** A one-pixel line between pixel centres, like AWT drawLine. */
  line(x1, y1, x2, y2) {
    const ctx = this.ctx;
    ctx.beginPath();
    ctx.moveTo(x1 + 0.5, y1 + 0.5);
    ctx.lineTo(x2 + 0.5, y2 + 0.5);
    ctx.stroke();
  }

  shadowLeft(x, y) {
    const ctx = this.ctx;
    const h = TILE_H;
    ctx.lineWidth = 1;
    ctx.lineCap = 'square';
    ctx.strokeStyle = 'black';
    this.line(x, y, x - 4, y + 4);
    this.line(x - 4, y + 4, x - 4, y + h + 3);
    this.line(x - 1, y + h, x - 3, y + h + 2);
    ctx.strokeStyle = GRAY;
    this.line(x - 3, y + 4, x - 3, y + h + 1);
    this.line(x - 2, y + 3, x - 2, y + h);
    this.line(x - 1, y + 2, x - 1, y + h - 1);
  }

  shadowBelow(x, y) {
    const ctx = this.ctx;
    const w = TILE_W;
    const h = TILE_H;
    ctx.lineWidth = 1;
    ctx.lineCap = 'square';
    ctx.strokeStyle = 'black';
    this.line(x - 3, y + h + 3, x + w - 4, y + h + 3);
    this.line(x + w - 1, y + h, x + w - 4, y + h + 3);
    ctx.strokeStyle = GRAY;
    this.line(x - 2, y + h + 2, x + w - 4, y + h + 2);
    this.line(x - 1, y + h + 1, x + w - 3, y + h + 1);
    this.line(x, y + h, x + w - 2, y + h);
  }
}
