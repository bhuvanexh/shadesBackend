// Thin façade in front of services/geo/geocoding.js so the HTTP layer doesn't
// import the external service directly — keeps the seams clean if we ever
// swap providers.
import * as geocoding from '../../services/geo/geocoding.js';

const parseProximity = (raw) => {
  if (!raw) return undefined;
  const parts = String(raw)
    .split(',')
    .map((s) => Number(s.trim()));
  if (parts.length !== 2 || !parts.every(Number.isFinite)) return undefined;
  return parts;
};

export const search = async ({ q, proximity }) =>
  geocoding.searchPlaces(q, { limit: 5, proximity: parseProximity(proximity) });

export const reverse = async ({ lng, lat }) => {
  const lngN = Number(lng);
  const latN = Number(lat);
  if (!Number.isFinite(lngN) || !Number.isFinite(latN)) return null;
  return geocoding.reverseGeocode(lngN, latN);
};
