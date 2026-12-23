// Seeded random number generator (mulberry32).
// The same seed always gives the same sequence, in every browser,
// so a board number always deals the same layout.

export function makeRng(seed) {
  // Mix the seed so neighbouring board numbers start far apart.
  let state = Math.imul((seed | 0) ^ 0x9e3779b9, 0x85ebca6b) >>> 0;

  function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  return {
    /** A float in [0, 1). */
    next,
    /** An integer in [0, n). */
    nextInt(n) {
      return Math.floor(next() * n);
    },
    /** Shuffle an array in place (Fisher-Yates). */
    shuffle(arr) {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(next() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    },
  };
}
