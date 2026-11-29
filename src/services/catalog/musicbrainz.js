// MusicBrainz adapter: artists, albums (release groups) and songs (recordings). Spec §5.2,
// DECISIONS Phase 2: chosen over Spotify, whose Developer Policy forbids profiling users and
// feeding its content to AI models.
//
// Terms: core data is CC0; genres/tags are CC BY-NC-SA 3.0 (fine for a non-commercial project).
// Limits: about 1 request/second per IP and a User-Agent with contact details is required.
// https://musicbrainz.org/doc/MusicBrainz_API/Rate_Limiting
import { createPacer, getJson } from './http.js';
import { songMatchKey, topNames, yearFrom } from './normalize.js';

const BASE = 'https://musicbrainz.org/ws/2';
const pace = createPacer({ name: 'MusicBrainz', minIntervalMs: 1500, maxQueue: 15 });
const PROVIDER = 'musicbrainz';
const LIMIT = 8;

const ENTITY = { artist: 'artist', album: 'release-group', song: 'recording' };

// Lucene query building, tuned against the live API (Phase 2 report):
// - an exact-phrase boost ranks "in rainbows" → Radiohead's In Rainbows first;
// - title words OR artist words lets "holocene bon iver" find the right song;
// - wildcards flatten Lucene scores, so only artists (typed as partial names) get a prefix term.
// MusicBrainz has no popularity signal; catalogue items Shades users already picked are merged
// in first by services/catalog/index.js.
const escape = (s) => s.replace(/([+\-&|!(){}[\]^"~*?:\\/])/g, '\\$1');

// Every typed word must be in the title or in the artist's name (in any order), so "not you too
// drake" finds Drake's song. The earlier "any word matches" form made MusicBrainz scan far too much
// and time out at our 2.5 s limit whenever title and artist were typed together.
const eachWord = (field, words) =>
  words.map((word) => `(${field}:${word} OR artist:${word})`).join(' AND ');

export const queryFor = (kind, q) => {
  const words = escape(q.trim()).split(/\s+/).filter(Boolean);
  const w = words.join(' ');
  const phrase = `"${words.join(' ')}"`;
  if (kind === 'artist') {
    const last = words[words.length - 1] || '';
    const prefix = last.length >= 3 ? ` OR artist:(${last}*)^0.5` : '';
    return `artist:${phrase}^4 OR artist:(${w}) OR alias:(${w})${prefix}`;
  }
  if (kind === 'album') {
    return `(releasegroup:${phrase}^4 OR (${eachWord('releasegroup', words)})^2) AND (primarytype:album OR primarytype:ep)`;
  }
  return `(recording:${phrase}^4 OR (${eachWord('recording', words)})^2) AND video:false`;
};

const credit = (artistCredit = []) => {
  const artists = artistCredit.map((c) => c.artist).filter(Boolean);
  return {
    creatorIds: artists.map((a) => `${PROVIDER}:artist:${a.id}`),
    creatorNames: artists.map((a) => a.name),
    display: artistCredit
      .map((c) => `${c.name}${c.joinphrase || ''}`)
      .join('')
      .trim(),
  };
};

const fromArtist = (a) => ({
  kind: 'artist',
  provider: PROVIDER,
  providerId: a.id,
  title: a.name,
  subtitle: [a.disambiguation, a.country].filter(Boolean).join(' · '),
  year: null,
  language: null,
  genres: topNames(a.genres),
  tags: topNames(a.tags),
  creatorIds: [],
  creatorNames: [],
  thumbUrl: null,
  matchKey: null,
  // Not stored; the importer's starter list uses them to pick the right artist (spec §5.5).
  country: a.country || null,
  score: a.score ?? null,
});

const fromReleaseGroup = (rg) => {
  const c = credit(rg['artist-credit']);
  return {
    kind: 'album',
    provider: PROVIDER,
    providerId: rg.id,
    title: rg.title,
    subtitle: [c.display, yearFrom(rg['first-release-date'])].filter(Boolean).join(' · '),
    year: yearFrom(rg['first-release-date']),
    language: null,
    genres: topNames(rg.genres),
    tags: topNames(rg.tags),
    creatorIds: c.creatorIds,
    creatorNames: c.creatorNames,
    thumbUrl: null, // cover art is the labels' copyright; Shades stays typographic (spec §11.1)
    matchKey: null,
  };
};

const fromRecording = (r) => {
  const c = credit(r['artist-credit']);
  const primary = r['artist-credit']?.[0]?.artist?.id;
  return {
    kind: 'song',
    provider: PROVIDER,
    providerId: r.id,
    title: r.title,
    subtitle: [c.display, yearFrom(r['first-release-date'])].filter(Boolean).join(' · '),
    year: yearFrom(r['first-release-date']),
    language: null,
    genres: topNames(r.genres),
    tags: topNames(r.tags),
    creatorIds: c.creatorIds,
    creatorNames: c.creatorNames,
    thumbUrl: null,
    matchKey: songMatchKey(r.title, primary ? `${PROVIDER}:artist:${primary}` : null),
  };
};

const MAP = { artist: fromArtist, album: fromReleaseGroup, song: fromRecording };
const LIST_FIELD = { artist: 'artists', album: 'release-groups', song: 'recordings' };

export const kinds = ['artist', 'album', 'song'];

export const search = async (kind, q) => {
  const data = await pace(() =>
    getJson('MusicBrainz', `${BASE}/${ENTITY[kind]}`, {
      params: { query: queryFor(kind, q), fmt: 'json', limit: kind === 'song' ? 20 : LIMIT },
    }),
  );
  const items = (data?.[LIST_FIELD[kind]] || []).map(MAP[kind]);
  if (kind !== 'song') return items.slice(0, LIMIT);
  // Many recordings of one song: keep the best-scored one per song.
  const seen = new Set();
  return items
    .filter((item) => {
      const key = item.matchKey || item.providerId;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, LIMIT);
};

const INC = {
  artist: 'genres+tags',
  album: 'genres+tags+artist-credits',
  song: 'genres+tags+artist-credits',
};

/** Full record by id, with genres and credits. null when the id doesn't exist. */
export const lookup = async (kind, id) => {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const data = await pace(() =>
    getJson('MusicBrainz', `${BASE}/${ENTITY[kind]}/${id}`, {
      params: { inc: INC[kind], fmt: 'json' },
    }),
  );
  return data ? MAP[kind](data) : null;
};

/**
 * Albums and EPs an artist released on or after `since` (YYYY-MM-DD), for the weekly freshness
 * check (spec §5.5). Live albums, compilations and other secondary types are left out.
 */
export const recentReleaseGroups = async (artistMbid, since) => {
  if (!/^[0-9a-f-]{36}$/i.test(artistMbid)) return [];
  const data = await pace(() =>
    getJson('MusicBrainz', `${BASE}/release-group`, {
      params: {
        query: `arid:${artistMbid} AND firstreleasedate:[${since} TO *] AND (primarytype:album OR primarytype:ep)`,
        fmt: 'json',
        limit: 25,
      },
    }),
  );
  return (data?.['release-groups'] || [])
    .filter((rg) => !(rg['secondary-types'] || []).length)
    .map(fromReleaseGroup);
};

/**
 * Songs or albums by title and artist separately (the nightly reconcile, for typed "Title -
 * Artist" items). A plain search for "karma police radiohead" fills up with covers whose titles
 * contain the artist's name; fielded terms don't.
 */
export const searchTitleArtist = async (kind, title, artist) => {
  const field = { song: 'recording', album: 'releasegroup' }[kind];
  if (!field) return search(kind, `${title} ${artist}`);
  const t = escape(title.trim());
  const a = escape(artist.trim());
  const type = kind === 'album' ? ' AND (primarytype:album OR primarytype:ep)' : ' AND video:false';
  const data = await pace(() =>
    getJson('MusicBrainz', `${BASE}/${ENTITY[kind]}`, {
      params: {
        query: `${field}:"${t}"^4 AND (artist:"${a}"^2 OR artist:(${a}))${type}`,
        fmt: 'json',
        limit: kind === 'song' ? 20 : LIMIT,
      },
    }),
  );
  const items = (data?.[LIST_FIELD[kind]] || []).map(MAP[kind]);
  const seen = new Set();
  return items
    .filter((item) => {
      const key = item.matchKey || item.providerId;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, LIMIT);
};
