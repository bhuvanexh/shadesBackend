import { nominatim } from '../../config/env.js';

// OpenStreetMap Nominatim, for a venue our places list doesn't have (Phase 31). Usage policy:
// at most 1 request a second, an identifying User-Agent, attribution shown where results appear.
// Results only suggest a pin; the admin confirms the spot before publishing.

export const OSM_ATTRIBUTION = '© OpenStreetMap contributors';
// Delhi NCR, roughly (west, north, east, south).
const VIEWBOX = '76.80,28.95,77.65,28.20';
const USER_AGENT = 'ShadesEventsMap/1.0 (admin event drafts)';

let last = Promise.resolve();
let lastAt = 0;
const throttle = () => {
  const turn = last.then(async () => {
    const wait = lastAt + 1100 - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastAt = Date.now();
  });
  last = turn.catch(() => {});
  return turn;
};

/** → [{ name, label, lng, lat }] (empty on any failure: a suggestion is never required). */
export const searchPlaces = async (query, { timeoutMs = 8000 } = {}) => {
  const q = String(query || '').trim();
  if (!q || nominatim.mock) return [];
  await throttle();
  const url = new URL('/search', nominatim.url);
  url.search = new URLSearchParams({
    q,
    format: 'jsonv2',
    limit: '3',
    countrycodes: 'in',
    viewbox: VIEWBOX,
    bounded: '1',
  }).toString();
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT, 'Accept-Language': 'en' },
      signal: ctrl.signal,
    });
    if (!res.ok) return [];
    const rows = await res.json();
    return (Array.isArray(rows) ? rows : [])
      .map((r) => ({
        name: r.name || String(r.display_name || '').split(',')[0],
        label: r.display_name || '',
        lng: Number(r.lon),
        lat: Number(r.lat),
      }))
      .filter((r) => Number.isFinite(r.lng) && Number.isFinite(r.lat));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
};
