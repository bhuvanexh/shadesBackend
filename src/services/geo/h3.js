import { latLngToCell, cellToLatLng, polygonToCells } from 'h3-js';
import { ALL_RESOLUTIONS } from '../../constants/h3Resolutions.js';

// Approximate H3 cell area at each resolution we use (square degrees).
// Used to refuse oversize polygonToCells calls before WASM runs out of memory.
// See backend §11.6.
const H3_CELL_AREA_DEG2 = {
  1: 32.0,
  3: 0.8,
  4: 0.12,
  5: 0.018,
  7: 0.00038,
  9: 0.0000077,
};

// Refuse any (bbox, resolution) pair that would emit more than this many cells.
// 50K is the practical sweet spot: H3 WASM + Mongo $in handle it comfortably,
// while still rejecting the catastrophic cases (zoom 5 with a continental
// bbox would otherwise be billions). The previous 20K cap was so tight it
// rejected the DEFAULT globe viewport at resolution 3 (~26K cells), leaving
// users with no pointers at all on first paint.
const MAX_CELLS = 50000;

export const computeAllCells = (lat, lng) => {
  const cells = {};
  ALL_RESOLUTIONS.forEach((res) => {
    cells[`res${res}`] = latLngToCell(lat, lng, res);
  });
  return cells;
};

// Defensive wrapper around polygonToCells. NEVER throws — returns [] on any
// failure mode (oversize input, h3 internal error). The caller is expected to
// treat [] as "no clusters in view at this resolution".
export const cellsInBoundingBox = (bbox, resolution) => {
  if (!Array.isArray(bbox) || bbox.length !== 4) return [];
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (![minLng, minLat, maxLng, maxLat].every((n) => Number.isFinite(n))) return [];
  if (minLng >= maxLng || minLat >= maxLat) return [];

  const area = (maxLng - minLng) * (maxLat - minLat);
  const cellArea = H3_CELL_AREA_DEG2[resolution];
  if (!cellArea) {
    console.warn(`[h3] unknown resolution ${resolution}, skipping`);
    return [];
  }
  const estimatedCells = area / cellArea;
  if (estimatedCells > MAX_CELLS) {
    console.warn(
      `[h3] bbox too large for resolution ${resolution} (~${Math.round(estimatedCells)} cells, cap ${MAX_CELLS}), bbox=${bbox.join(',')}`,
    );
    return [];
  }

  const polygon = [
    [
      [minLat, minLng],
      [minLat, maxLng],
      [maxLat, maxLng],
      [maxLat, minLng],
      [minLat, minLng],
    ],
  ];

  try {
    return polygonToCells(polygon, resolution);
  } catch (err) {
    console.warn(`[h3] polygonToCells failed for resolution ${resolution}:`, err?.message || err);
    return [];
  }
};

export const cellCentroid = (cellId) => {
  const [lat, lng] = cellToLatLng(cellId);
  return { lat, lng };
};
