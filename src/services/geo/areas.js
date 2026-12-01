import Area from '../../models/Area.js';

// Our Delhi NCR areas (Phase 14), kept in memory: ~1,500 small records, read on every location
// change and venue lookup. Refreshed every few minutes (admin edits and seeds show up soon after).

const TTL_MS = 5 * 60 * 1000;
let cache = null;
let loadedAt = 0;
let loading = null;

export const normaliseText = (s) =>
  String(s || '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

const toItem = (a) => ({
  key: a.key,
  name: a.name,
  label: a.label,
  parentKey: a.parentKey || null,
  city: a.city,
  lng: a.location.coordinates[0],
  lat: a.location.coordinates[1],
});

export const loadAreas = async ({ force = false } = {}) => {
  if (!force && cache && Date.now() - loadedAt < TTL_MS) return cache;
  if (!loading) {
    loading = Area.find({ hidden: { $ne: true } })
      .select('key name label parentKey city location')
      .lean()
      .then((rows) => {
        const list = rows.map(toItem);
        cache = { list, byKey: new Map(list.map((a) => [a.key, a])) };
        loadedAt = Date.now();
        return cache;
      })
      .finally(() => {
        loading = null;
      });
  }
  return loading;
};

export const invalidateAreas = () => {
  cache = null;
  loadedAt = 0;
};

export const distanceKm = (a, b) => {
  const rad = (d) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
};

/** Pure: the closest area within maxKm (optionally top-level areas only). */
export const nearestIn = (list, point, { maxKm = 4, topLevel = false } = {}) => {
  let best = null;
  for (const a of list) {
    if (topLevel && a.parentKey) continue;
    const km = distanceKm(point, a);
    if (km <= maxKm && (!best || km < best.km)) best = { area: a, km };
  }
  return best?.area || null;
};

export const areaByKey = async (key) => (key ? (await loadAreas()).byKey.get(key) || null : null);

export const nearestArea = async (point, options) =>
  nearestIn((await loadAreas()).list, point, options);

/**
 * The name shown for a person's dot (spec §4.5): a top-level area only (a sub-area can be a single
 * housing society, which says more than "within about a kilometre"). Pure.
 */
export const personAreaLabel = (area, byKey) => {
  if (!area) return null;
  const top = area.parentKey ? byKey.get(area.parentKey) || null : area;
  return top?.label || null;
};
