// Where a firefly is now (Phase 41, spec §7.6). Pure, and the same maths as the frontend's
// map/fireflies/drift.js: a firefly starts at `origin`, flies in a straight line at `speedKmh` along
// `heading` (degrees, 0 = north) and bounces off the edges of the NCR box, so it crosses the city over
// its 7 days without anything being stored as it moves.

export const NCR_BOX = Object.freeze({ west: 76.84, east: 77.56, south: 28.3, north: 28.88 });
export const LIFE_DAYS = 7;
export const SPEED_KMH = Object.freeze({ min: 0.6, max: 1.6 });

const KM_PER_DEG_LAT = 110.57;
const KM_PER_DEG_LNG = 111.32 * Math.cos((28.6 * Math.PI) / 180);

/** Fold a value into [lo, hi] as if it bounced off both walls (a triangle wave). */
export const bounce = (value, lo, hi) => {
  const span = hi - lo;
  if (span <= 0) return lo;
  const t = (((value - lo) % (2 * span)) + 2 * span) % (2 * span);
  return lo + (t <= span ? t : 2 * span - t);
};

/** Hours flown at `now` (0 before it starts, capped at its life). */
export const hoursFlown = (createdAt, now = Date.now()) => {
  const h = (new Date(now).getTime() - new Date(createdAt).getTime()) / 3_600_000;
  return Math.min(Math.max(h, 0), LIFE_DAYS * 24);
};

/** → [lng, lat] of a firefly at `now`. f: { origin: [lng, lat], heading, speedKmh, createdAt } */
export const positionAt = (f, now = Date.now()) => {
  const km = f.speedKmh * hoursFlown(f.createdAt, now);
  const rad = (f.heading * Math.PI) / 180;
  const lng = f.origin[0] + (km * Math.sin(rad)) / KM_PER_DEG_LNG;
  const lat = f.origin[1] + (km * Math.cos(rad)) / KM_PER_DEG_LAT;
  return [bounce(lng, NCR_BOX.west, NCR_BOX.east), bounce(lat, NCR_BOX.south, NCR_BOX.north)];
};

/** Kilometres flown so far, rounded. */
export const kmFlown = (f, now = Date.now()) =>
  Math.round(f.speedKmh * hoursFlown(f.createdAt, now));

/** A fresh heading and speed. `random` is injectable for tests. */
export const newFlight = (random = Math.random) => ({
  heading: Math.round(random() * 3600) / 10,
  speedKmh: Math.round((SPEED_KMH.min + random() * (SPEED_KMH.max - SPEED_KMH.min)) * 100) / 100,
});

export const insideNcr = ([lng, lat]) =>
  lng >= NCR_BOX.west && lng <= NCR_BOX.east && lat >= NCR_BOX.south && lat <= NCR_BOX.north;
