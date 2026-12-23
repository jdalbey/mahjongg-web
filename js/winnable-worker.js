// Runs the Is Winnable? search off the page's main thread, so the page stays
// responsive (and the spinner keeps turning) while it thinks.
//
// Message in:  { snapshot, timeLimitMs }   (snapshot from Board.snapshot())
// Messages out: { type: 'progress', positions }
//               { type: 'done', result, proved, moves, positions, ms }

import { Board } from './board.js';
import { checkWinnable } from './winnable.js';

self.onmessage = (e) => {
  const { snapshot, timeLimitMs } = e.data;
  const board = new Board();
  board.restore(snapshot);
  const answer = checkWinnable(board, {
    timeLimitMs,
    onProgress: (positions) => self.postMessage({ type: 'progress', positions }),
  });
  self.postMessage({ type: 'done', ...answer });
};
