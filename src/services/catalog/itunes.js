// Apple's catalogue (iTunes Search API, India storefront) for music (spec §5.2, Phase 12b).
//
// Searching for what people type happens in each person's browser (the API allows it and limits
// per IP, about 20 calls a minute), so this server never does that. It only:
//   - looks up the items people actually pick, so titles and covers come from Apple, never from
//     the request (many ids per call, so picks are cheap),
//   - builds the core set in the background (finding each listed artist, reading their songs and
//     albums, in Apple's popularity order), and keeps it current weekly, and
//   - reads Apple's free "most played in India" chart once a day for the hot set.
// Checked 29 Nov 2026: lookup and search answer with Access-Control-Allow-Origin: *; the India
// storefront (country=IN) ranks by popularity there; the chart feed needs no key.
import axios from 'axios';
import ApiError from '../../utils/ApiError.js';
import { createPacer, userAgent } from './http.js';
import { yearFrom } from './normalize.js';

export const PROVIDER = 'itunes';
const LOOKUP = 'https://itunes.apple.com/lookup';
const CHART = 'https://rss.marketingtools.apple.com/api/v2/in/music/most-played';
// Well inside the ~20 calls a minute Apple allows one IP.
const pace = createPacer({ name: 'iTunes', minIntervalMs: 3500, maxQueue: 50 });
const LOOKUP_BATCH = 100;

/** Apple's 100 px artwork URL at a size cards and lists can use (Apple serves any size). */
export const artwork = (url, size = 300) =>
  url ? url.replace(/\/\d+x\d+(bb)?\.(jpg|png)$/, `/${size}x${size}bb.jpg`) : null;

const subtitleOf = (artist, date) => [artist, yearFrom(date)].filter(Boolean).join(' · ');

/** One iTunes result (song, album or artist) → a catalogue hit, or null. */
const albumTitle = (name) =>
  String(name || '')
    .replace(/ - (Single|EP)$/, '')
    .replace(/\s*[([](?:deluxe|expanded|special|anniversary|bonus|remaster)[^)\]]*[)\]]$/i, '')
    .trim();

export const hitFromResult = (r) => {
  if (!r) return null;
  if (r.wrapperType === 'track' && r.kind === 'song') {
    return {
      kind: 'song',
      provider: PROVIDER,
      providerId: String(r.trackId),
      title: r.trackName,
      subtitle: subtitleOf(r.artistName, r.releaseDate),
      year: yearFrom(r.releaseDate),
      genres: r.primaryGenreName ? [r.primaryGenreName.toLowerCase()] : [],
      creatorIds: r.artistId ? [`${PROVIDER}:artist:${r.artistId}`] : [],
      creatorNames: r.artistName ? [r.artistName] : [],
      thumbUrl: artwork(r.artworkUrl100),
    };
  }
  if (r.wrapperType === 'collection') {
    return {
      kind: 'album',
      provider: PROVIDER,
      providerId: String(r.collectionId),
      // "Name - Single" / "- EP" and "(Deluxe)" are Apple's labels, not part of the title.
      title: albumTitle(r.collectionName),
      subtitle: subtitleOf(r.artistName, r.releaseDate),
      year: yearFrom(r.releaseDate),
      genres: r.primaryGenreName ? [r.primaryGenreName.toLowerCase()] : [],
      creatorIds: r.artistId ? [`${PROVIDER}:artist:${r.artistId}`] : [],
      creatorNames: r.artistName ? [r.artistName] : [],
      thumbUrl: artwork(r.artworkUrl100),
    };
  }
  if (r.wrapperType === 'artist') {
    return {
      kind: 'artist',
      provider: PROVIDER,
      providerId: String(r.artistId),
      title: r.artistName,
      subtitle: r.primaryGenreName || '',
      genres: r.primaryGenreName ? [r.primaryGenreName.toLowerCase()] : [],
      creatorIds: [],
      creatorNames: [],
      thumbUrl: null, // artists stay name-only (spec §5.2)
    };
  }
  return null;
};

const get = (url, params) =>
  pace(async () => {
    try {
      const { data } = await axios.get(url, {
        params,
        timeout: 10_000,
        headers: { 'User-Agent': userAgent(), Accept: 'application/json' },
      });
      return data;
    } catch (err) {
      const status = err?.response?.status;
      throw new ApiError(
        503,
        status === 403 || status === 429
          ? 'Apple is limiting requests right now. Try again in a minute.'
          : 'Apple’s catalogue isn’t available right now.',
        [],
        'CATALOG_UNAVAILABLE',
      );
    }
  });

/** Look up many ids at once (songs, albums or artists). → Map(id → hit). */
export const lookupMany = async (ids) => {
  const out = new Map();
  const wanted = [...new Set(ids.map(String).filter((id) => /^\d{1,15}$/.test(id)))];
  for (let i = 0; i < wanted.length; i += LOOKUP_BATCH) {
    const data = await get(LOOKUP, {
      id: wanted.slice(i, i + LOOKUP_BATCH).join(','),
      country: 'IN',
    });
    for (const r of data?.results || []) {
      const hit = hitFromResult(r);
      if (hit) out.set(hit.providerId, hit);
    }
  }
  return out;
};

/** Raw results of a lookup (the first one is the artist or album itself). */
export const lookupRaw = async (params) =>
  (await get(LOOKUP, { country: 'IN', ...params }))?.results || [];

/** Artists named like `name` on the India store, most relevant first (core set building only). */
export const searchArtists = async (name, limit = 8) =>
  (
    (
      await get('https://itunes.apple.com/search', {
        term: name,
        entity: 'musicArtist',
        country: 'IN',
        limit,
      })
    )?.results || []
  ).filter((r) => r.wrapperType === 'artist');

const SEARCH_ENTITY = { song: 'song', album: 'album', artist: 'musicArtist' };

/**
 * Search the India store by name. Only the admin "add by name" screen uses this (a few calls at a
 * time, paced); people's searches run in their own browsers, see the top of the file.
 */
export const searchApple = async (kind, q, limit = 8) => {
  const entity = SEARCH_ENTITY[kind];
  if (!entity) return [];
  const data = await get('https://itunes.apple.com/search', {
    term: q,
    entity,
    country: 'IN',
    limit,
  });
  return (data?.results || []).map(hitFromResult).filter((h) => h && h.kind === kind);
};

/** Adapter shape shared with the other providers: one id. */
export const lookup = async (kind, id) => {
  const hit = (await lookupMany([id])).get(String(id));
  return hit && hit.kind === kind ? hit : null;
};

/** Never used: searching happens in the browser (see top). */
export const search = async () => [];

/**
 * Apple's "most played in India" chart (songs or albums, up to 100), as hits with their rank.
 */
export const mostPlayedInIndia = async (type = 'songs', limit = 100) => {
  const data = await get(`${CHART}/${limit}/${type}.json`);
  return (data?.feed?.results || []).map((r, i) => ({
    kind: type === 'albums' ? 'album' : 'song',
    provider: PROVIDER,
    providerId: String(r.id),
    title: type === 'albums' ? String(r.name || '').replace(/ - (Single|EP)$/, '') : r.name,
    subtitle: subtitleOf(r.artistName, r.releaseDate),
    year: yearFrom(r.releaseDate),
    genres: (r.genres || []).map((g) => String(g.name || '').toLowerCase()).filter(Boolean),
    creatorIds: r.artistId ? [`${PROVIDER}:artist:${r.artistId}`] : [],
    creatorNames: r.artistName ? [r.artistName] : [],
    thumbUrl: artwork(r.artworkUrl100),
    chartRank: i + 1,
  }));
};
