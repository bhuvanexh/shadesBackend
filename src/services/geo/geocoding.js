import axios from 'axios';
import redis from '../../config/redis.js';
import { maptiler } from '../../config/env.js';
import ApiError from '../../utils/ApiError.js';
import { mockReverse, mockSearch } from './mockPlaces.js';

// MapTiler Geocoding API. Replaces the prior Nominatim impl that was rate-
// limited by the OSM public server and required a User-Agent header. MapTiler's
// free tier covers 100K geocoding requests/month with no credit card.

const FORWARD_TTL_SEC = 24 * 60 * 60; // 1 day
const REVERSE_TTL_SEC = 30 * 24 * 60 * 60; // 30 days

const BASE = 'https://api.maptiler.com/geocoding';

// Provider (AGENT_RULES §7): GEOCODING_PROVIDER=maptiler|mock. Unset → MapTiler when a key is
// set; otherwise the mock in development and tests, and a clear 503 in production. The mock is
// never allowed in production.
export const geocodingProvider = () => {
  const isProd = process.env.NODE_ENV === 'production';
  const wanted = (process.env.GEOCODING_PROVIDER || '').trim().toLowerCase();
  if (wanted === 'mock') return isProd ? 'none' : 'mock';
  if (maptiler.apiKey) return 'maptiler';
  return isProd ? 'none' : 'mock';
};
let warned = false;
const useMock = () => {
  const provider = geocodingProvider();
  if (provider === 'none')
    throw new ApiError(503, 'Place search is unavailable right now', [], 'GEOCODING_UNAVAILABLE');
  if (provider === 'mock' && !warned && process.env.NODE_ENV !== 'test') {
    warned = true;
    console.warn(
      '[geocoding] no MAPTILER_API_KEY: using the development mock (a few Delhi venues)',
    );
  }
  return provider === 'mock';
};

/** Attribution MapTiler requires wherever its results are shown. */
export const GEOCODING_ATTRIBUTION = '© MapTiler © OpenStreetMap contributors';

// Pluck country / region / place / neighborhood text out of MapTiler's
// `context` array (each entry has an id like "country.123" + a `text`).
const extractContext = (feature) => {
  const ctx = {};
  for (const item of feature?.context || []) {
    const idType = String(item.id || '').split('.')[0];
    if (idType === 'country') ctx.country = item.text;
    else if (idType === 'region') ctx.region = item.text;
    else if (idType === 'place') ctx.place = item.text;
    else if (idType === 'neighborhood' || idType === 'locality') ctx.neighborhood = item.text;
  }
  return ctx;
};

const normaliseFeature = (f) => {
  const [lng, lat] = f.center || [];
  return {
    id: f.id,
    name: f.text || String(f.place_name || '').split(',')[0],
    placeName: f.place_name,
    coordinates: { lng, lat },
    context: extractContext(f),
  };
};

const wrap = (err) => {
  const status = err?.response?.status;
  if (status === 401 || status === 403) {
    return new Error('MapTiler key misconfigured');
  }
  if (status === 429) {
    return new Error('MapTiler rate limit hit');
  }
  return err;
};

// Forward search: `query` string → up to `limit` candidate places.
// `proximity` is an optional [lng, lat] hint that biases results.
export const searchPlaces = async (query, { limit = 5, proximity } = {}) => {
  const term = String(query || '').trim();
  if (term.length < 2) return [];
  if (useMock()) return mockSearch(term, limit);

  const cacheKey = `maptiler:search:${term.toLowerCase()}:l${limit}${proximity ? `:p${proximity[0].toFixed(2)},${proximity[1].toFixed(2)}` : ''}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached);

  const params = { key: maptiler.apiKey, limit };
  if (proximity && Array.isArray(proximity) && proximity.length === 2) {
    params.proximity = `${proximity[0]},${proximity[1]}`;
  }

  let data;
  try {
    ({ data } = await axios.get(`${BASE}/${encodeURIComponent(term)}.json`, { params }));
  } catch (err) {
    throw wrap(err);
  }

  const results = (data?.features || []).map(normaliseFeature);
  await redis.set(cacheKey, JSON.stringify(results), 'EX', FORWARD_TTL_SEC);
  return results;
};

// Reverse: coordinates → single best place name.
export const reverseGeocode = async (lng, lat) => {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;
  if (useMock()) return mockReverse(lng, lat);

  // 3 decimal places ≈ 100m precision — enough to cache neighborhood lookups
  // while still being permissive for shoulder-of-the-pin moves.
  const cacheKey = `maptiler:reverse:${lng.toFixed(3)}:${lat.toFixed(3)}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached);

  let data;
  try {
    ({ data } = await axios.get(`${BASE}/${lng},${lat}.json`, {
      params: { key: maptiler.apiKey },
    }));
  } catch (err) {
    throw wrap(err);
  }

  const first = (data?.features || [])[0];
  const result = first
    ? { placeName: first.place_name, coordinates: { lng, lat }, context: extractContext(first) }
    : null;

  await redis.set(cacheKey, JSON.stringify(result), 'EX', REVERSE_TTL_SEC);
  return result;
};
