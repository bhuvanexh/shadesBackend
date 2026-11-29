// "How well known is this artist?" signals for the one-off index cleanup (spec §5.5). ListenBrainz
// listeners alone under-count artists whose audience is on Spotify or YouTube, so the cleanup also
// looks at YouTube subscribers (or views when subscribers are hidden) and whether the artist has
// Wikipedia pages. Nothing here is stored: the cleanup keeps only its keep/remove decision, as
// YouTube's API terms ask stored API data to be refreshed or deleted.
//
// Checked 29 Nov 2026:
// - YouTube Data API v3 channels.list: 1 quota unit per call, up to 50 ids per call, 10,000 units
//   a day by default. Returns viewCount, subscriberCount (absent when hidden), videoCount.
// - Wikidata Query Service (POST /sparql): MusicBrainz artist id (P434) → YouTube channel id
//   (P2397) and Wikipedia sitelinks. Generic User-Agent, no contact details.
// - MusicBrainz artist url-rels (type "youtube"), 1 request a second.
import axios from 'axios';
import ApiError from '../../utils/ApiError.js';
import { catalog } from '../../config/env.js';
import { createPacer, userAgent } from './http.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mbPace = createPacer({ name: 'MusicBrainz', minIntervalMs: 1100, maxQueue: 100_000 });
const UC_ID = /^UC[\w-]{22}$/;

/** A channel reference from a YouTube URL: { id } | { handle } | { username } | null. */
export const parseYoutubeUrl = (url) => {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)youtube\.com$/.test(u.hostname)) return null;
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts[0] === 'channel' && UC_ID.test(parts[1] || '')) return { id: parts[1] };
  if (parts[0]?.startsWith('@')) return { handle: decodeURIComponent(parts[0]) };
  if (parts[0] === 'user' && parts[1]) return { username: parts[1] };
  return null; // /c/Name, /Name and playlists can't be resolved cheaply
};

/**
 * Wikidata: { mbid → { youtubeId | null, wikis } } for the MusicBrainz ids given.
 * `wikis` is the number of Wikipedia language editions with an article (0 when no item) and
 * `enTitle` the English article's title. Having an article says little (Wikipedia lists many
 * obscure artists), so the cleanup judges by `wikipediaViews` instead.
 */
export const wikidataFor = async (mbids) => {
  const out = new Map();
  for (let i = 0; i < mbids.length; i += 100) {
    const batch = mbids.slice(i, i + 100);
    const query = `SELECT ?m ?yt ?en (COUNT(DISTINCT ?sl) AS ?wikis) WHERE {
      VALUES ?m { ${batch.map((m) => `"${m}"`).join(' ')} }
      ?a wdt:P434 ?m .
      OPTIONAL { ?a wdt:P2397 ?yt }
      OPTIONAL { ?sl schema:about ?a ; schema:isPartOf/wikibase:wikiGroup "wikipedia" }
      OPTIONAL { ?e schema:about ?a ; schema:isPartOf <https://en.wikipedia.org/> ; schema:name ?en }
    } GROUP BY ?m ?yt ?en`;
    try {
      const { data } = await axios.post(
        'https://query.wikidata.org/sparql',
        new URLSearchParams({ query, format: 'json' }),
        {
          timeout: 60_000,
          signal: AbortSignal.timeout(75_000), // a hung connection must not stall a long run
          headers: {
            'User-Agent': 'Shades/0.3 (music catalogue cleanup)',
            Accept: 'application/json',
          },
        },
      );
      for (const row of data.results.bindings) {
        const prev = out.get(row.m.value);
        const wikis = Number(row.wikis?.value || 0);
        // An artist can have several channels on Wikidata: keep the first, the largest wiki count.
        out.set(row.m.value, {
          youtubeId: prev?.youtubeId || row.yt?.value || null,
          enTitle: prev?.enTitle || row.en?.value || null,
          wikis: Math.max(prev?.wikis || 0, wikis),
        });
      }
    } catch (err) {
      throw new ApiError(503, `Wikidata isn’t available: ${err.code || err.message}`);
    }
    await sleep(1000);
  }
  return out;
};

/** English Wikipedia views of one article over the last 12 full months (0 when none/unknown). */
export const wikipediaViews = async (title, now = new Date(), attempt = 0) => {
  if (!title) return 0;
  const month = (offset) => {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, 1));
    return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}01`;
  };
  const article = encodeURIComponent(title.replace(/ /g, '_'));
  const url =
    'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user/' +
    `${article}/monthly/${month(-12)}/${month(-1)}`;
  try {
    const { data } = await axios.get(url, {
      timeout: 20_000,
      signal: AbortSignal.timeout(25_000), // a hung connection must not stall a long run
      headers: { 'User-Agent': 'Shades/0.3 (music catalogue cleanup)' },
    });
    await sleep(250); // polite: a few calls a second, one at a time
    return (data.items || []).reduce((sum, item) => sum + item.views, 0);
  } catch (err) {
    const status = err?.response?.status;
    if (status === 404) return 0; // no views recorded
    const dropped = ['ERR_CANCELED', 'ECONNABORTED', 'ECONNRESET', 'ETIMEDOUT'].includes(err?.code);
    if ((status === 429 || status >= 500 || dropped) && attempt < 4) {
      const wait = Number(err?.response?.headers?.['retry-after']);
      await sleep(Number.isFinite(wait) && wait > 0 ? wait * 1000 : 3000 * (attempt + 1));
      return wikipediaViews(title, now, attempt + 1);
    }
    throw new ApiError(503, `Wikipedia page views aren’t available: ${status || err.code}`);
  }
};

/** MusicBrainz: the artist's official YouTube channel reference, or null. */
export const musicbrainzYoutube = (mbid) =>
  mbPace(async () => {
    try {
      const { data } = await axios.get(`https://musicbrainz.org/ws/2/artist/${mbid}`, {
        params: { inc: 'url-rels', fmt: 'json' },
        timeout: 15_000,
        headers: { 'User-Agent': userAgent(), Accept: 'application/json' },
      });
      for (const rel of data.relations || []) {
        if (rel.type !== 'youtube') continue;
        const ref = parseYoutubeUrl(rel.url?.resource || '');
        if (ref) return ref;
      }
      return null;
    } catch (err) {
      if (err?.response?.status === 404) return null;
      throw new ApiError(503, `MusicBrainz isn’t available: ${err?.response?.status || err.code}`);
    }
  });

const statsOf = (item) => ({
  channelId: item.id,
  title: item.snippet?.title || '',
  hidden: Boolean(item.statistics?.hiddenSubscriberCount),
  subs: item.statistics?.subscriberCount != null ? Number(item.statistics.subscriberCount) : null,
  views: Number(item.statistics?.viewCount || 0),
  videos: Number(item.statistics?.videoCount || 0),
});

/** Stops the cleanup before the daily quota is gone. */
export const youtubeUsage = { units: 0, max: 8000 };

const ytList = async (params) => {
  if (!catalog.youtubeKey) {
    throw new ApiError(503, 'Set YT_API_KEY (YouTube Data API v3) to look up channels.');
  }
  if (youtubeUsage.units >= youtubeUsage.max) {
    throw new ApiError(429, 'YouTube quota budget for this run is used up.');
  }
  youtubeUsage.units += 1;
  try {
    const { data } = await axios.get('https://www.googleapis.com/youtube/v3/channels', {
      params: { part: 'statistics,snippet', key: catalog.youtubeKey, ...params },
      timeout: 20_000,
      signal: AbortSignal.timeout(25_000),
    });
    return data.items || [];
  } catch (err) {
    const reason = err?.response?.data?.error?.errors?.[0]?.reason;
    if (reason === 'quotaExceeded') throw new ApiError(429, 'YouTube daily quota is used up.');
    throw new ApiError(
      503,
      `YouTube isn’t available: ${reason || err?.response?.status || err.code}`,
    );
  }
};

/** Channel statistics for refs ({id}|{handle}|{username}); { key → stats | null }. */
export const youtubeStats = async (refs) => {
  const out = new Map();
  const ids = [...new Set(refs.filter((r) => r.id).map((r) => r.id))];
  for (let i = 0; i < ids.length; i += 50) {
    for (const item of await ytList({ id: ids.slice(i, i + 50).join(',') })) {
      out.set(item.id, statsOf(item));
    }
  }
  for (const ref of refs.filter((r) => !r.id)) {
    const [item] = await ytList(
      ref.handle ? { forHandle: ref.handle } : { forUsername: ref.username },
    );
    if (item) out.set(ref.handle || ref.username, statsOf(item));
  }
  return out;
};

export const refKey = (ref) => ref.id || ref.handle || ref.username;
