// Finds the background pictures in the backgrounds/ folder, so a picture
// added to the folder appears in Select background without changing code.
//
// 1. The statistics API (server.py or api.cgi) lists them: GET api/backgrounds.
// 2. Otherwise, a web server that lists folders (python -m http.server,
//    Apache with Indexes) returns a page linking the folder's files; the
//    picture names are read from its links.
// 3. A server that does neither can serve backgrounds/index.json instead:
//    a JSON array of file names, e.g. ["lake.jpg", "sky.png"].
// If none works the list is empty.

export const BACKGROUND_FOLDER = 'backgrounds/';
const API_LIST = 'api/backgrounds';
const IMAGE_FILE = /\.(jpe?g|png|gif|webp|avif|bmp)$/i;

/** URL of a background picture, safe for names with spaces, & or #. */
export function backgroundUrl(name) {
  return BACKGROUND_FOLDER + encodeURIComponent(name);
}

function byName(a, b) {
  return a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true });
}

/**
 * The picture file names linked from a folder listing page.
 * folderUrl is the absolute URL of the folder; only files directly inside it count.
 */
export function parseListing(html, folderUrl) {
  const folder = new URL(folderUrl);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const names = new Set();
  for (const a of doc.querySelectorAll('a[href]')) {
    let url;
    try {
      url = new URL(a.getAttribute('href'), folder);
    } catch {
      continue;
    }
    if (url.origin !== folder.origin) continue;
    const dir = url.pathname.slice(0, url.pathname.lastIndexOf('/') + 1);
    if (dir !== folder.pathname) continue; // not directly in the folder
    let name;
    try {
      name = decodeURIComponent(url.pathname.slice(dir.length));
    } catch {
      continue;
    }
    if (IMAGE_FILE.test(name)) names.add(name);
  }
  return [...names].sort(byName);
}

/** The background picture names, sorted. Fetched fresh each time. */
export async function listBackgrounds() {
  const usable = (list) => list.filter((n) => typeof n === 'string' && IMAGE_FILE.test(n)).sort(byName);
  try {
    const res = await fetch(API_LIST, { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') || '').includes('json')) {
      const list = (await res.json()).backgrounds;
      if (Array.isArray(list) && list.length > 0) return usable(list);
    }
  } catch {
    // Fall through to the folder listing.
  }
  const folderUrl = new URL(BACKGROUND_FOLDER, document.baseURI).href;
  try {
    const res = await fetch(folderUrl, { cache: 'no-store' });
    if (res.ok && (res.headers.get('content-type') || '').includes('html')) {
      const names = parseListing(await res.text(), res.url || folderUrl);
      if (names.length > 0) return names;
    }
  } catch {
    // Fall through to the manifest.
  }
  try {
    const res = await fetch(folderUrl + 'index.json', { cache: 'no-store' });
    if (res.ok) {
      const list = await res.json();
      if (Array.isArray(list)) {
        return usable(list);
      }
    }
  } catch {
    // No list available.
  }
  return [];
}
