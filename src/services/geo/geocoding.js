import axios from 'axios';
import redis from '../../config/redis.js';
import { maptiler } from '../../config/env.js';

// MapTiler Geocoding API. Replaces the prior Nominatim impl that was rate-
// limited by the OSM public server and required a User-Agent header. MapTiler's
// free tier covers 100K geocoding requests/month with no credit card.

const FORWARD_TTL_SEC = 24 * 60 * 60;        // 1 day
const REVERSE_TTL_SEC = 30 * 24 * 60 * 60;   // 30 days

const BASE = 'https://api.maptiler.com/geocoding';

const requireKey = () => {
  if (!maptiler.apiKey) {
    throw new Error('MAPTILER_API_KEY is not configured');
  }
};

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
  requireKey();
  const term = String(query || '').trim();
  if (term.length < 2) return [];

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
  requireKey();
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return null;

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
