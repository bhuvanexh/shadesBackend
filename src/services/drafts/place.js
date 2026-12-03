import { search as searchVenues } from '../../modules/venues/venues.service.js';
import { loadAreas, nearestIn, normaliseText } from '../geo/areas.js';
import { pointInRing } from '../geo/personCell.js';
import { OSM_ATTRIBUTION, searchPlaces } from './nominatim.js';

// Where a draft's venue probably is (Phase 31): one of our places first, then OpenStreetMap, then
// the centre of the area the post names. Only ever a suggestion with a confidence; the admin sets
// the exact spot before publishing (the existing rule).

// '&' and 'and' are the same in a venue name.
const norm = (s) => normaliseText(String(s || '').replace(/&/g, ' and '));
const words = (s) => norm(s).split(' ').filter((w) => w.length > 1);
const CITY_WORDS = new Set(['delhi', 'new', 'ncr', 'gurgaon', 'gurugram', 'noida', 'india', 'faridabad', 'ghaziabad', 'haryana', 'up']);

/** Pure: how well a listed venue fits what the post said. 'high' | 'medium' | null. */
export const venueFit = (venue, { venueName, area }) => {
  const want = norm(venueName);
  const name = norm(venue.name);
  if (!want || !name) return null;
  const nameOk = name === want || name.startsWith(`${want} `) || want.startsWith(`${name} `);
  const allWords = words(venueName).every((w) => ` ${name} `.includes(` ${w} `));
  // City words would match half the library ("Saket, Delhi" → just "saket").
  const local = words(area).filter((w) => !CITY_WORDS.has(w));
  const areaWords = local.length ? local : words(area).filter((w) => !['new', 'india'].includes(w));
  const areaOk =
    !areaWords.length ||
    areaWords.some((w) => ` ${normaliseText(`${venue.area} ${venue.address || ''}`)} `.includes(` ${w} `));
  if (nameOk && areaWords.length && areaOk) return 'high';
  if ((nameOk || allWords) && areaOk) return 'medium';
  return null;
};

// Short forms organisers use for Delhi NCR areas (Phase 31: "One8 Commune, GCR").
const AREA_SHORT = {
  gcr: 'Golf Course Road',
  gcer: 'Golf Course Extension Road',
  'golf course ext': 'Golf Course Extension Road',
  cp: 'Connaught Place',
  hkv: 'Hauz Khas Village',
  gk: 'Greater Kailash',
  'gk 1': 'Greater Kailash 1',
  'gk 2': 'Greater Kailash 2',
  'gk i': 'Greater Kailash 1',
  'gk ii': 'Greater Kailash 2',
  ssr: 'Sohna Road',
  'cyber hub': 'Cyberhub',
  ncr: '',
};

/** Pure: "GCR" → "Golf Course Road"; "GCR, Gurgaon" → "Golf Course Road, Gurgaon". */
export const expandArea = (text) =>
  String(text || '')
    .split(',')
    .map((part) => {
      const key = normaliseText(part);
      return key in AREA_SHORT ? AREA_SHORT[key] : part.trim();
    })
    .filter(Boolean)
    .join(', ');

/** Pure: our area matching the area text in a post (by name or label). */
export const areaMatch = (text, list) => {
  const t = normaliseText(text);
  if (!t) return null;
  return (
    list.find((a) => normaliseText(a.label) === t || normaliseText(a.name) === t) ||
    list.find((a) => normaliseText(a.label).startsWith(`${t} `) || normaliseText(a.name) === t.split(' ')[0]) ||
    null
  );
};

/**
 * → { source: 'library'|'osm'|'area', confidence: 'high'|'medium'|'low', name, area, areaKey,
 *     address, lng, lat, venueId?, label?, attribution? } or null.
 */
export const suggestPlace = async ({ venueName = '', area: rawArea = '', city = '' }) => {
  const area = expandArea(rawArea);
  const { list } = await loadAreas();
  const areaHit = areaMatch(area, list) || areaMatch(area.split(',')[0], list);

  if (venueName) {
    for (const q of [venueName, `${venueName} ${area}`.trim()]) {
      const { venues } = await searchVenues({ q });
      const ranked = venues
        .map((v) => ({ v, fit: venueFit(v, { venueName, area }) }))
        .filter((x) => x.fit)
        .sort((a, b) => (a.fit === 'high' ? -1 : 0) - (b.fit === 'high' ? -1 : 0));
      if (ranked.length) {
        const { v, fit } = ranked[0];
        return {
          source: 'library',
          confidence: fit,
          venueId: v._id,
          name: v.name,
          area: v.area,
          areaKey: v.areaKey,
          address: v.address || '',
          lng: v.lng,
          lat: v.lat,
        };
      }
    }

    const where = [venueName, area, city || (areaHit ? '' : 'Delhi')].filter(Boolean).join(', ');
    const found = (await searchPlaces(where)).filter((r) => pointInRing(r.lng, r.lat));
    if (found.length) {
      const best =
        found.find((r) => words(venueName).some((w) => normaliseText(r.name).includes(w))) || found[0];
      const nameish = words(venueName).some((w) => normaliseText(best.name).includes(w));
      const near = nearestIn(list, best, { maxKm: 4 });
      return {
        source: 'osm',
        confidence: nameish ? 'medium' : 'low',
        name: venueName,
        label: best.label,
        area: area || near?.label || '',
        areaKey: near?.key || null,
        address: best.label,
        lng: best.lng,
        lat: best.lat,
        attribution: OSM_ATTRIBUTION,
      };
    }
  }

  if (areaHit)
    return {
      source: 'area',
      confidence: 'low',
      name: venueName,
      area: areaHit.label,
      areaKey: areaHit.key,
      address: '',
      lng: areaHit.lng,
      lat: areaHit.lat,
    };
  return null;
};
