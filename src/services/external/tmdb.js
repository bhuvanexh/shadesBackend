import axios from 'axios';
import redis from '../../config/redis.js';
import { tmdb } from '../../config/env.js';

// TMDb is free for non-commercial use, ~40 req/sec per IP. Caching covers the
// fact that a single Letterboxd fetch can fan out into 50+ /search/movie hits.

const GENRE_MAP_TTL_SEC = 30 * 24 * 60 * 60; // 30d — TMDb's genre list barely changes
const HIT_TTL_SEC = 30 * 24 * 60 * 60;       // 30d for hits
const MISS_TTL_SEC = 24 * 60 * 60;           // 1d for misses (so typos get retried)

let httpClient = null;
const client = () => {
  if (httpClient) return httpClient;
  httpClient = axios.create({
    baseURL: 'https://api.themoviedb.org/3',
    headers: { Authorization: `Bearer ${tmdb.accessToken}` },
    timeout: 8000,
  });
  return httpClient;
};

let genreMapCache = null;

// TMDb returns genre IDs on /search/movie; we map them to names via this
// dictionary. Cached in Redis + in-process so the bulk-enrich path doesn't
// fan out one round-trip per film.
const getGenreMap = async () => {
  if (genreMapCache) return genreMapCache;
  const cached = await redis.get('tmdb:genre-map');
  if (cached) {
    genreMapCache = JSON.parse(cached);
    return genreMapCache;
  }
  const { data } = await client().get('/genre/movie/list');
  const map = {};
  for (const g of data.genres || []) map[g.id] = g.name;
  genreMapCache = map;
  await redis.set('tmdb:genre-map', JSON.stringify(map), 'EX', GENRE_MAP_TTL_SEC);
  return map;
};

// Search for a film by title (+ optional year). Returns { found, genres, ... }.
export const searchFilm = async (title, year) => {
  const term = String(title || '').trim();
  if (!term) return { found: false };

  const cacheKey = `tmdb:film:${term.toLowerCase()}${year ? `:${year}` : ''}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached);

  const params = { query: term };
  if (year) params.year = year;
  const { data } = await client().get('/search/movie', { params });

  const first = data.results?.[0];
  if (!first) {
    const empty = { found: false };
    await redis.set(cacheKey, JSON.stringify(empty), 'EX', MISS_TTL_SEC);
    return empty;
  }

  const genreMap = await getGenreMap();
  const result = {
    found: true,
    tmdbId: first.id,
    title: first.title,
    year: first.release_date?.slice(0, 4),
    genres: (first.genre_ids || []).map((id) => genreMap[id]).filter(Boolean),
    posterPath: first.poster_path,
  };
  await redis.set(cacheKey, JSON.stringify(result), 'EX', HIT_TTL_SEC);
  return result;
};

// Bulk: parallel lookups for a user's diary. Returns the per-film enrichment
// plus the unioned genre set across all films. Errors on individual films
// degrade to `{ found: false }` — never throw out the whole user.
export const enrichFilmsWithGenres = async (films) => {
  if (!Array.isArray(films) || !films.length) return { enriched: [], genres: [] };
  const results = await Promise.all(
    films.map((f) =>
      searchFilm(f.title, f.year).catch((err) => {
        console.warn(`[tmdb] enrich failed for "${f.title}" (${f.year || '?'}): ${err?.message}`);
        return { found: false };
      }),
    ),
  );
  const allGenres = new Set();
  const enriched = results.map((r, i) => {
    if (r.found) r.genres.forEach((g) => allGenres.add(g));
    return { ...films[i], tmdb: r.found ? r : null };
  });
  return { enriched, genres: [...allGenres] };
};
