// Which stars cross one person's sky (Phase 43, spec §7.6). Pure.
//
// Candidates are live stars this phone didn't send and hasn't caught. New stars and stars few people
// have caught come first, with some chance mixed in so two people opening the sky at once don't see
// the same twenty.

export const LIFE_DAYS = 7;
export const SKY_SIZE = 20;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Higher is more likely to be shown. Fresh: 1 → 0 over the 7 days; uncaught: 1 → 0 with catches. */
export const weight = (star, now = Date.now()) => {
  const ageDays = Math.max(0, (now - new Date(star.createdAt).getTime()) / DAY_MS);
  const fresh = Math.max(0, 1 - ageDays / LIFE_DAYS);
  const rare = 1 / (1 + (star.catches || 0) / 3);
  return 0.15 + 0.5 * fresh + 0.35 * rare;
};

/**
 * Weighted sample without replacement (Efraimidis–Spirakis): each star draws u^(1/w) and the top
 * `size` keys win. `rand` is injectable for tests.
 */
export const pickSky = (
  candidates,
  { now = Date.now(), size = SKY_SIZE, rand = Math.random } = {},
) =>
  candidates
    .map((star) => ({ star, key: Math.pow(rand() || Number.MIN_VALUE, 1 / weight(star, now)) }))
    .sort((a, b) => b.key - a.key)
    .slice(0, size)
    .map((x) => x.star);
