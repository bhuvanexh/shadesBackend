// Cover images for share cards (spec §11.1). satori needs the image bytes, so the server fetches
// each cover, with care: only our own providers' image hosts, a short timeout, a size cap, and
// only JPEG/PNG/GIF. A cover that is slow or missing is simply left off the card; it never
// blocks or breaks it. `thumbUrl`s come from our catalogue, never from user input.
import axios from 'axios';
import { userAgent } from '../catalog/http.js';

const HOSTS = [
  /^coverartarchive\.org$/,
  /^is\d+-ssl\.mzstatic\.com$/, // Apple Music artwork (Phase 12b)
  /^image\.tmdb\.org$/,
  /^covers\.openlibrary\.org$/,
];
const TYPES = new Set(['image/jpeg', 'image/png', 'image/gif']);
const MAX_BYTES = 400_000;
const FETCH_TIMEOUT_MS = 4000; // Cover Art Archive redirects twice and takes about 3 s
const BUDGET_MS = 6000; // for all covers on one card
const KEEP = 300; // covers kept in memory
const FAILED_FOR_MS = 10 * 60 * 1000;

const good = new Map(); // url → data URI (insertion order = age)
const failed = new Map(); // url → time it failed

export const isCoverUrl = (url) => {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
};

export const clearCoverCache = () => {
  good.clear();
  failed.clear();
};

const fetchOne = async (url) => {
  if (good.has(url)) return good.get(url);
  const failedAt = failed.get(url);
  if (failedAt && Date.now() - failedAt < FAILED_FOR_MS) return null;
  try {
    const res = await axios.get(url, {
      responseType: 'arraybuffer',
      timeout: FETCH_TIMEOUT_MS,
      maxContentLength: MAX_BYTES,
      maxBodyLength: MAX_BYTES,
      maxRedirects: 3,
      headers: { 'User-Agent': userAgent(), Accept: 'image/jpeg,image/png,image/*;q=0.5' },
    });
    const type = String(res.headers?.['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();
    if (!TYPES.has(type)) throw new Error(`not a usable image: ${type || 'unknown'}`);
    const dataUri = `data:${type};base64,${Buffer.from(res.data).toString('base64')}`;
    good.set(url, dataUri);
    if (good.size > KEEP) good.delete(good.keys().next().value);
    return dataUri;
  } catch {
    failed.set(url, Date.now());
    return null;
  }
};

/**
 * → { covers: Map(url → data URI), missed } for the allowed URLs given. `missed` counts covers
 * that could not be had (slow, 404, not an image), so the caller can keep such a card's cache
 * short and try again soon.
 */
export const fetchCovers = async (urls, { budgetMs = BUDGET_MS } = {}) => {
  const wanted = [...new Set(urls.filter(Boolean))].filter(isCoverUrl);
  const covers = new Map();
  if (!wanted.length) return { covers, missed: 0 };
  let timer;
  const deadline = new Promise((resolve) => {
    timer = setTimeout(resolve, budgetMs);
  });
  await Promise.race([
    Promise.all(
      wanted.map(async (url) => {
        const uri = await fetchOne(url);
        if (uri) covers.set(url, uri);
      }),
    ),
    deadline,
  ]);
  clearTimeout(timer);
  return { covers, missed: wanted.length - covers.size };
};
