// Offline Apple catalogue for tests and development (CATALOG_PROVIDER_MOCK=true). Same shape as
// itunes.js; tests can add items with __setItunesFixtures.
import { hitFromResult } from './itunes.js';

const DEFAULT = [
  {
    wrapperType: 'track',
    kind: 'song',
    trackId: 1406109863,
    trackName: "God's Plan",
    artistId: 271256,
    artistName: 'Drake',
    releaseDate: '2018-01-19T08:00:00Z',
    primaryGenreName: 'Hip-Hop/Rap',
    artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/x/100x100bb.jpg',
  },
  {
    wrapperType: 'collection',
    collectionId: 1406109769,
    collectionName: 'Scorpion',
    artistId: 271256,
    artistName: 'Drake',
    releaseDate: '2018-06-29T07:00:00Z',
    primaryGenreName: 'Hip-Hop/Rap',
    artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/y/100x100bb.jpg',
  },
  { wrapperType: 'artist', artistId: 271256, artistName: 'Drake', primaryGenreName: 'Hip-Hop/Rap' },
];

let results = DEFAULT;
let chart = [];
export const calls = { lookup: 0, chart: 0 };
export const __setItunesFixtures = ({ results: next, chart: nextChart } = {}) => {
  results = next || DEFAULT;
  chart = nextChart || [];
  calls.lookup = 0;
  calls.chart = 0;
};

const idOf = (r) => String(r.trackId || r.collectionId || r.artistId);

export const lookupMany = async (ids) => {
  calls.lookup += 1;
  const want = new Set(ids.map(String));
  return new Map(
    results
      .filter((r) => want.has(idOf(r)))
      .map(hitFromResult)
      .filter(Boolean)
      .map((h) => [h.providerId, h]),
  );
};

export const lookup = async (kind, id) => {
  const hit = (await lookupMany([id])).get(String(id));
  return hit && hit.kind === kind ? hit : null;
};

export const search = async () => [];

/** Admin "add by name" search (see itunes.js): title or artist contains the text. */
export const searchApple = async (kind, q, limit = 8) => {
  const needle = String(q).toLowerCase();
  return results
    .map(hitFromResult)
    .filter(
      (h) =>
        h &&
        h.kind === kind &&
        `${h.title} ${(h.creatorNames || []).join(' ')}`.toLowerCase().includes(needle),
    )
    .slice(0, limit);
};

// Core set building (see itunes.js): artists by name, and an artist's songs / albums / releases.
let artists = [];
let catalog = {};
export const __setItunesCatalog = ({ artists: a = [], catalog: c = {} } = {}) => {
  artists = a;
  catalog = c;
};
export const searchArtists = async (name) =>
  artists.filter((r) => String(r.artistName).toLowerCase().includes(String(name).toLowerCase()));
/** catalog[`${id}:${entity}`] → raw results (without the leading artist row). */
export const lookupRaw = async ({ id, entity }) => {
  const rows = catalog[`${id}:${entity || 'self'}`] || [];
  const artist = artists.find((a) => String(a.artistId) === String(id));
  return [artist || { wrapperType: 'artist', artistId: id }, ...rows];
};

export const mostPlayedInIndia = async (type = 'songs') => {
  calls.chart += 1;
  return chart.filter((h) => (type === 'albums' ? h.kind === 'album' : h.kind === 'song'));
};
