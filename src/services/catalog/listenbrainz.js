// ListenBrainz adapter (spec §5.5): popularity for the local music index. Same MusicBrainz ids
// as the MusicBrainz adapter, so imported items and live picks are the same catalogue items.
//
// Checked 28 Nov 2026 (Phase 12 report):
// - GET /1/popularity/top-release-groups-for-artist/{mbid}, …/top-recordings-for-artist/{mbid}:
//   names, ids, release type, tags, Cover Art Archive ids and total_user_count, most popular first.
// - POST /1/popularity/{artist|recording|release-group}: up to 1,000 ids per call.
// - GET /1/stats/sitewide/{artists|recordings|release-groups}: top 1,000 per range only.
// - At most one call per second; responses carry X-RateLimit-Remaining / X-RateLimit-Reset-In.
//   A User-Agent with contact is required. A user token (optional) may raise the limit.
import axios from 'axios';
import ApiError from '../../utils/ApiError.js';
import { catalog } from '../../config/env.js';
import { createPacer, userAgent } from './http.js';
import { songMatchKey, yearFrom } from './normalize.js';

const BASE = 'https://api.listenbrainz.org/1';
const PROVIDER = 'musicbrainz';
// Background work only (importer, weekly refresh), so a long queue is fine.
const pace = createPacer({ name: 'ListenBrainz', minIntervalMs: 1100, maxQueue: 1000 });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export const BATCH_MAX = 1000;
export const ALBUM_TYPES = new Set(['Album', 'EP']);

let holdUntil = 0;

// Transient network failures (no HTTP status) are worth another try, like 429 and 5xx.
const NETWORK_ERRORS = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNABORTED', 'EAI_AGAIN', 'EPIPE']);

const request = async (method, path, { params, data, list = false } = {}, attempt = 0) => {
  const wait = holdUntil - Date.now();
  if (wait > 0) await sleep(wait);
  try {
    const res = await axios.request({
      method,
      url: `${BASE}${path}`,
      params,
      data,
      timeout: 30_000,
      headers: {
        'User-Agent': userAgent(),
        Accept: 'application/json',
        ...(catalog.listenbrainzToken && { Authorization: `Token ${catalog.listenbrainzToken}` }),
      },
    });
    // Out of calls for this window: hold every caller until it resets.
    const remaining = Number(res.headers?.['x-ratelimit-remaining']);
    const resetIn = Number(res.headers?.['x-ratelimit-reset-in']);
    if (Number.isFinite(remaining) && remaining <= 1 && Number.isFinite(resetIn)) {
      holdUntil = Date.now() + (resetIn + 1) * 1000;
    }
    // The per-artist endpoints answer with a list. Anything else (an error body sent with 200,
    // an HTML page from a proxy) is a bad answer, not "no data": retry it, then give up.
    if (list && !Array.isArray(res.data)) {
      const bad = new Error('unexpected response shape');
      bad.code = 'BAD_SHAPE';
      throw bad;
    }
    return res.data;
  } catch (err) {
    const status = err?.response?.status;
    if (status === 404 || status === 400) return null;
    // Since late Nov 2026 the per-artist top lists need a user token ("bad actors and AI
    // scrapers"); sitewide stats and batch popularity still work without one.
    if (status === 401) {
      throw new ApiError(
        503,
        catalog.listenbrainzToken
          ? 'ListenBrainz rejected LISTENBRAINZ_TOKEN. Check the token at listenbrainz.org/settings.'
          : 'ListenBrainz needs a token for this. Set LISTENBRAINZ_TOKEN (listenbrainz.org/settings).',
        [],
        'LISTENBRAINZ_TOKEN_REQUIRED',
      );
    }
    const transient =
      status === 429 || status >= 500 || NETWORK_ERRORS.has(err?.code) || err?.code === 'BAD_SHAPE';
    if (transient && attempt < 3) {
      const resetIn = Number(err?.response?.headers?.['x-ratelimit-reset-in']);
      await sleep(Number.isFinite(resetIn) ? (resetIn + 1) * 1000 : 5000 * (attempt + 1));
      return request(method, path, { params, data, list }, attempt + 1);
    }
    console.warn(`[catalog:ListenBrainz] ${status || err.code || 'error'} for ${path}`);
    throw new ApiError(503, 'ListenBrainz isn’t available right now.', [], 'CATALOG_UNAVAILABLE');
  }
};

const call = (method, path, options) => pace(() => request(method, path, options));

/** Cover Art Archive 250px thumbnail from the ids ListenBrainz gives. No request needed. */
export const coverUrl = (caaReleaseMbid, caaId) =>
  caaReleaseMbid && caaId
    ? `https://coverartarchive.org/release/${caaReleaseMbid}/${caaId}-250.jpg`
    : null;

/** ListenBrainz tags → { genres, tags }: entries with a MusicBrainz genre id count as genres. */
export const splitTags = (entries = [], limit = 8) => {
  const sorted = [...entries].filter((e) => e?.tag).sort((a, b) => (b.count || 0) - (a.count || 0));
  const pick = (list) => [...new Set(list.map((e) => e.tag.toLowerCase()))].slice(0, limit);
  return {
    genres: pick(sorted.filter((e) => e.genre_mbid)),
    tags: pick(sorted.filter((e) => !e.genre_mbid)),
  };
};

const creditOf = (artists = []) => ({
  creatorIds: artists
    .filter((a) => a.artist_mbid)
    .map((a) => `${PROVIDER}:artist:${a.artist_mbid}`),
  creatorNames: artists.map((a) => a.artist_credit_name || a.name).filter(Boolean),
  display: artists
    .map((a) => `${a.artist_credit_name || a.name || ''}${a.join_phrase || ''}`)
    .join('')
    .trim(),
});

/** One top-release-groups entry → an album hit (or null for singles, broadcasts, …). */
export const albumFromEntry = (entry) => {
  const rg = entry?.release_group;
  if (!entry?.release_group_mbid || !rg?.name || !ALBUM_TYPES.has(rg.type)) return null;
  const c = creditOf(entry.artist?.artists);
  const display = entry.artist?.name || c.display;
  const year = yearFrom(rg.date);
  const { genres, tags } = splitTags(entry.tag?.release_group);
  return {
    kind: 'album',
    provider: PROVIDER,
    providerId: entry.release_group_mbid,
    title: rg.name,
    subtitle: [display, year].filter(Boolean).join(' · '),
    year,
    language: null,
    genres,
    tags,
    creatorIds: c.creatorIds,
    creatorNames: c.creatorNames,
    thumbUrl: coverUrl(rg.caa_release_mbid, rg.caa_id),
    matchKey: null,
    popularity: entry.total_user_count || 0,
  };
};

/** The artist's own record, from the first release-group entry that credits them. */
export const artistFromEntries = (mbid, entries = []) => {
  for (const entry of entries) {
    const a = entry?.artist?.artists?.find((x) => x.artist_mbid === mbid);
    if (!a) continue;
    const { genres, tags } = splitTags(
      (entry.tag?.artist || []).filter((t) => !t.artist_mbid || t.artist_mbid === mbid),
    );
    return {
      kind: 'artist',
      provider: PROVIDER,
      providerId: mbid,
      title: a.name,
      subtitle: a.area || '',
      year: null,
      language: null,
      genres,
      tags,
      creatorIds: [],
      creatorNames: [],
      thumbUrl: null,
      matchKey: null,
    };
  }
  return null;
};

/** One top-recordings entry → a song hit. */
export const songFromEntry = (entry) => {
  if (!entry?.recording_mbid || !entry.recording_name) return null;
  const c = creditOf(entry.artists);
  const primary = entry.artist_mbids?.[0] || entry.artists?.[0]?.artist_mbid;
  const { genres, tags } = splitTags(entry.tags);
  return {
    kind: 'song',
    provider: PROVIDER,
    providerId: entry.recording_mbid,
    title: entry.recording_name,
    subtitle: entry.artist_name || c.display,
    year: null,
    language: null,
    genres,
    tags,
    creatorIds: c.creatorIds.length
      ? c.creatorIds
      : (entry.artist_mbids || []).map((id) => `${PROVIDER}:artist:${id}`),
    creatorNames: c.creatorNames.length ? c.creatorNames : [entry.artist_name].filter(Boolean),
    thumbUrl: coverUrl(entry.caa_release_mbid, entry.caa_id),
    matchKey: songMatchKey(entry.recording_name, primary ? `${PROVIDER}:artist:${primary}` : null),
    popularity: entry.total_user_count || 0,
  };
};

const SITEWIDE_FIELD = {
  artists: 'artists',
  recordings: 'recordings',
  'release-groups': 'release_groups',
};

/** Sitewide top lists (at most 1,000 per range). */
export const sitewide = async (
  entity,
  { range = 'all_time', count = BATCH_MAX, offset = 0 } = {},
) => {
  const data = await call('get', `/stats/sitewide/${entity}`, { params: { range, count, offset } });
  return data?.payload?.[SITEWIDE_FIELD[entity]] || [];
};

export const topReleaseGroupsForArtist = async (mbid) =>
  (await call('get', `/popularity/top-release-groups-for-artist/${mbid}`, { list: true })) || [];

export const topRecordingsForArtist = async (mbid) =>
  (await call('get', `/popularity/top-recordings-for-artist/${mbid}`, { list: true })) || [];

const POPULARITY = {
  artist: ['artist', 'artist_mbids', 'artist_mbid'],
  album: ['release-group', 'release_group_mbids', 'release_group_mbid'],
  song: ['recording', 'recording_mbids', 'recording_mbid'],
};

/** Listeners per id, batched by 1,000. Ids with no data are left out of the map. */
export const popularity = async (kind, mbids) => {
  const [path, field, idField] = POPULARITY[kind];
  const out = new Map();
  for (let i = 0; i < mbids.length; i += BATCH_MAX) {
    const batch = mbids.slice(i, i + BATCH_MAX);
    const data = await call('post', `/popularity/${path}`, { data: { [field]: batch } });
    for (const row of data || []) {
      if (row?.[idField] && row.total_user_count != null)
        out.set(row[idField], row.total_user_count);
    }
  }
  return out;
};
