// Google Maps links → a point (Phase 14). Admins and submitters paste the link of a venue that
// isn't in our places list; the coordinates are inside the link (or the page it redirects to).
// We never call a Google API: short links (maps.app.goo.gl) are followed hop by hop, only between
// Google hosts, and only the Location header is read.

const HOSTS =
  /^(?:www\.)?(?:google\.[a-z.]{2,6}|maps\.google\.[a-z.]{2,6}|maps\.app\.goo\.gl|goo\.gl)$/i;
const SHORT = /^(?:maps\.app\.goo\.gl|goo\.gl)$/i;
const NUM = '(-?\\d{1,3}\\.\\d+)';
const PATTERNS = [
  new RegExp(`!3d${NUM}!4d${NUM}`), // the place's own pin (most exact)
  new RegExp(`[?&](?:q|query|ll|destination|daddr|center)=${NUM},\\s*${NUM}`),
  new RegExp(`@${NUM},${NUM}`), // the map's centre
];

/** Pure: is this a Google Maps URL we accept? */
export const isMapsUrl = (raw) => {
  try {
    const u = new URL(String(raw).trim());
    return (u.protocol === 'https:' || u.protocol === 'http:') && HOSTS.test(u.hostname);
  } catch {
    return false;
  }
};

/** Pure: a Google Maps URL → { lat, lng, name } | null. */
export const parseMapsUrl = (raw) => {
  let text;
  try {
    text = decodeURIComponent(String(raw));
  } catch {
    text = String(raw);
  }
  for (const re of PATTERNS) {
    const m = text.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
        const place = text.match(/\/maps\/place\/([^/@?]+)/);
        const name = place ? place[1].replace(/\+/g, ' ').trim().slice(0, 150) : null;
        return { lat, lng, name: name || null };
      }
    }
  }
  return null;
};

/**
 * A pasted link → { lat, lng, name }. Short links are followed (up to 4 hops, Google hosts only,
 * 5 s per hop). Throws { code } errors the caller turns into a friendly message.
 */
export const resolveMapsLink = async (raw, { fetchImpl = fetch } = {}) => {
  if (!isMapsUrl(raw))
    throw Object.assign(new Error('Not a Google Maps link'), { code: 'NOT_MAPS_LINK' });
  let url = String(raw).trim();
  for (let hop = 0; hop < 5; hop += 1) {
    const found = parseMapsUrl(url);
    if (found) return found;
    if (!SHORT.test(new URL(url).hostname) && hop > 0) break;
    const res = await fetchImpl(url, {
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; link preview)' },
    });
    const next = res.headers.get('location');
    if (!next) break;
    url = new URL(next, url).toString();
    if (!isMapsUrl(url)) break;
  }
  throw Object.assign(new Error('No location in that link'), { code: 'NO_LOCATION' });
};
