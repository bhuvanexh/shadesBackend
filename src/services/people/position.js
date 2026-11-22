import { createHash } from 'node:crypto';
import { cellToBoundary, cellToLatLng, cellToParent } from 'h3-js';

// Where a person's dot is drawn (spec §4.5): a deterministic point inside their ~1 km H3 cell,
// derived ONLY from the cell and a hash of their user id. Stable between visits, different per
// person, and never closer to the person than the cell already says.

export const DOT_RADIUS_SHARE = 0.6; // of the cell's inner radius
export const AREA_RESOLUTION = 6; // tier-1 taste-label groups (spec §7.2)

const M_PER_DEG_LAT = 110_540;
const mPerDegLng = (lat) => 111_320 * Math.cos((lat * Math.PI) / 180);
const round5 = (n) => Math.round(n * 1e5) / 1e5;

/** Distance from point p to segment ab, all in a local metric plane. */
const pointToSegment = ([px, py], [ax, ay], [bx, by]) => {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

/** Inner radius of a cell in metres: centre to the nearest edge, from the cell's real boundary. */
export const innerRadiusM = (cell) => {
  const [lat, lng] = cellToLatLng(cell);
  const kx = mPerDegLng(lat);
  const toPlane = ([la, ln]) => [(ln - lng) * kx, (la - lat) * M_PER_DEG_LAT];
  const ring = cellToBoundary(cell).map(toPlane);
  let min = Infinity;
  ring.forEach((a, i) => {
    min = Math.min(min, pointToSegment([0, 0], a, ring[(i + 1) % ring.length]));
  });
  return min;
};

/** Two uniform numbers in [0, 1) from the user id. */
const unitPair = (userId) => {
  const h = createHash('sha256')
    .update(`shades-dot:${String(userId)}`)
    .digest();
  return [h.readUInt32BE(0) / 2 ** 32, h.readUInt32BE(4) / 2 ** 32];
};

/**
 * [lng, lat] of a person's dot, rounded to 5 decimals (~1 m). Uniform over a disc of
 * 60% of the cell's inner radius around the cell centre.
 */
export const dotPosition = (userId, cell) => {
  const [lat, lng] = cellToLatLng(cell);
  const [u, v] = unitPair(userId);
  const r = DOT_RADIUS_SHARE * innerRadiusM(cell) * Math.sqrt(u);
  const theta = 2 * Math.PI * v;
  return [
    round5(lng + (r * Math.cos(theta)) / mPerDegLng(lat)),
    round5(lat + (r * Math.sin(theta)) / M_PER_DEG_LAT),
  ];
};

/** The res-6 group a person's cell belongs to. */
export const areaOf = (cell) => cellToParent(cell, AREA_RESOLUTION);
