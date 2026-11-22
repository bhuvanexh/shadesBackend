// TMDb adapter: films and directors (spec §5.2).
// Terms: free for non-commercial use with attribution (TMDB logo + "This product uses the TMDB
// API but is not endorsed or certified by TMDB."); posters may be shown. TMDb also reserves
// ML/AI uses of its data, so TMDb data is never sent to Gemini (DECISIONS, Phase 2).
import ApiError from '../../utils/ApiError.js';
import { tmdb as tmdbConfig } from '../../config/env.js';
import { createPacer, getJson } from './http.js';
import { yearFrom } from './normalize.js';

const BASE = 'https://api.themoviedb.org/3';
const IMG = 'https://image.tmdb.org/t/p/w92';
const pace = createPacer({ name: 'TMDb', minIntervalMs: 60, maxQueue: 40 });
const PROVIDER = 'tmdb';
const LIMIT = 8;

const configured = () => tmdbConfig.accessToken && !/your_tmdb|_here$/.test(tmdbConfig.accessToken);

const get = (path, params) => {
  if (!configured()) {
    throw new ApiError(
      503,
      'Film search isn’t set up on this server (TMDB_ACCESS_TOKEN).',
      [],
      'CATALOG_UNAVAILABLE',
    );
  }
  return pace(() =>
    getJson('TMDb', `${BASE}${path}`, {
      params,
      headers: { Authorization: `Bearer ${tmdbConfig.accessToken}` },
    }),
  );
};

let genreNames = null;
const genres = async () => {
  if (genreNames) return genreNames;
  const data = await get('/genre/movie/list', { language: 'en-US' });
  genreNames = Object.fromEntries((data?.genres || []).map((g) => [g.id, g.name.toLowerCase()]));
  return genreNames;
};

const fromMovie = (m, names = {}) => {
  const directors = (m.credits?.crew || []).filter((c) => c.job === 'Director');
  return {
    kind: 'film',
    provider: PROVIDER,
    providerId: String(m.id),
    title: m.title,
    subtitle: [yearFrom(m.release_date), directors.map((d) => d.name).join(', ')]
      .filter(Boolean)
      .join(' · '),
    year: yearFrom(m.release_date),
    language: m.original_language || null,
    genres: (
      m.genres?.map((g) => g.name.toLowerCase()) || (m.genre_ids || []).map((id) => names[id])
    ).filter(Boolean),
    tags: [],
    creatorIds: directors.map((d) => `${PROVIDER}:director:${d.id}`),
    creatorNames: directors.map((d) => d.name),
    thumbUrl: m.poster_path ? `${IMG}${m.poster_path}` : null,
    matchKey: null,
  };
};

const fromPerson = (p) => ({
  kind: 'director',
  provider: PROVIDER,
  providerId: String(p.id),
  title: p.name,
  subtitle: (p.known_for || [])
    .map((k) => k.title || k.name)
    .filter(Boolean)
    .slice(0, 2)
    .join(', '),
  year: null,
  language: null,
  genres: [],
  tags: [],
  creatorIds: [],
  creatorNames: [],
  thumbUrl: null, // no face photos (spec §2 principle 1)
  matchKey: null,
});

export const kinds = ['film', 'director'];

export const search = async (kind, q) => {
  if (kind === 'film') {
    const [data, names] = await Promise.all([
      get('/search/movie', { query: q, include_adult: false, language: 'en-US', page: 1 }),
      genres(),
    ]);
    return (data?.results || []).slice(0, LIMIT).map((m) => fromMovie(m, names));
  }
  const data = await get('/search/person', { query: q, include_adult: false, page: 1 });
  const people = data?.results || [];
  // Directors first; people known mainly for other work after them.
  const ordered = [
    ...people.filter((p) => p.known_for_department === 'Directing'),
    ...people.filter((p) => p.known_for_department !== 'Directing'),
  ];
  return ordered.slice(0, LIMIT).map(fromPerson);
};

export const lookup = async (kind, id) => {
  if (!/^\d{1,10}$/.test(id)) return null;
  if (kind === 'film') {
    const m = await get(`/movie/${id}`, { append_to_response: 'credits', language: 'en-US' });
    return m ? fromMovie(m) : null;
  }
  const p = await get(`/person/${id}`, { language: 'en-US' });
  return p ? fromPerson(p) : null;
};
