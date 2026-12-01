// A person's location is an H3 resolution-7 cell chosen on their device (spec §4.5).
// The server never receives, stores or logs raw coordinates for people. Everything here works
// from the cell id alone.
import { cellToLatLng, getResolution, isValidCell } from 'h3-js';
import { H3_PERSON_RESOLUTION, NCR_LOCALITIES, NCR_RING } from '../../constants/ncr.js';

export const isPersonCell = (cell) =>
  typeof cell === 'string' &&
  /^[0-9a-f]{15}$/i.test(cell) &&
  isValidCell(cell) &&
  getResolution(cell) === H3_PERSON_RESOLUTION;

export const cellCentre = (cell) => {
  const [lat, lng] = cellToLatLng(cell);
  return { lng, lat };
};

/** Ray casting on a closed [lng, lat] ring. */
export const pointInRing = (lng, lat, ring = NCR_RING) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    const crosses = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (crosses) inside = !inside;
  }
  return inside;
};

export const isCellInsideNcr = (cell) => {
  const { lng, lat } = cellCentre(cell);
  return pointInRing(lng, lat);
};

const distanceKm = (a, b) => {
  const rad = (d) => (d * Math.PI) / 180;
  const h =
    Math.sin(rad(b.lat - a.lat) / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lng - a.lng) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
};

export const nearestLocality = (point, maxKm = 6) => {
  let best = null;
  for (const [name, lng, lat] of NCR_LOCALITIES) {
    const km = distanceKm(point, { lng, lat });
    if (km <= maxKm && (!best || km < best.km)) best = { name, km };
  }
  return best?.name || null;
};

/**
 * Human-readable area for a cell (Phase 14: our own areas list, no geocoder). `areas` is
 * { list, byKey } from services/geo/areas.js, injected so this stays pure and testable.
 *   1. the area the person picked, if the cell is near it (≤ 3 km)
 *   2. else the nearest top-level area within 4 km of the cell centre
 *   3. else the nearest curated locality, else "Delhi NCR"
 * Sub-areas are named by their parent area (a sub-area can be a single housing society).
 */
export const localityNameForCell = (cell, { areaKey = null, areas = null } = {}) => {
  const centre = cellCentre(cell);
  if (areas) {
    const picked = areaKey ? areas.byKey.get(areaKey) : null;
    if (picked && distanceKm(centre, picked) <= 3) {
      const top = picked.parentKey ? areas.byKey.get(picked.parentKey) || picked : picked;
      return top.label.slice(0, 80);
    }
    let best = null;
    for (const a of areas.list) {
      if (a.parentKey) continue;
      const km = distanceKm(centre, a);
      if (km <= 4 && (!best || km < best.km)) best = { a, km };
    }
    if (best) return best.a.label.slice(0, 80);
  }
  return (nearestLocality(centre) || 'Delhi NCR').slice(0, 80);
};
