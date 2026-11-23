// Duplicate warning at approval (spec §13): two events are likely the same when all hold:
//   same shade · starts within ±90 min · venues within 300 m · similar titles
// "Similar" = Jaccard overlap ≥ 0.5 of the normalised title words (lower-cased, accents and
// punctuation removed, filler words dropped).

export const DUPLICATE_RULES = Object.freeze({
  startWindowMin: 90,
  venueMeters: 300,
  titleOverlap: 0.5,
});

// Words that describe nearly every listing and would make unrelated titles look alike.
const FILLER = new Set(
  `a an and the at in on of for with by to from x vs ft feat featuring presents present live
   night nights evening edition vol volume ep event events show session sessions special
   delhi ncr gurgaon gurugram noida new`
    .split(/\s+/)
    .filter(Boolean),
);

export const titleTokens = (title) =>
  new Set(
    String(title || '')
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .split(' ')
      .filter((w) => w.length > 1 && !FILLER.has(w)),
  );

/** Jaccard overlap of the normalised title words, 0–1. */
export const titleSimilarity = (a, b) => {
  const x = titleTokens(a);
  const y = titleTokens(b);
  if (!x.size || !y.size) return 0;
  let shared = 0;
  for (const w of x) if (y.has(w)) shared += 1;
  return shared / (x.size + y.size - shared);
};

/** Great-circle distance in metres between [lng, lat] pairs. */
export const metersBetween = ([lng1, lat1], [lng2, lat2]) => {
  const rad = (v) => (v * Math.PI) / 180;
  const h =
    Math.sin(rad(lat2 - lat1) / 2) ** 2 +
    Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(rad(lng2 - lng1) / 2) ** 2;
  return 6371000 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
};

/**
 * Compare two occurrences: { shade, title, startsAt, coordinates: [lng, lat] }.
 * → { duplicate, minutesApart, meters, similarity }
 */
export const compareEvents = (a, b, rules = DUPLICATE_RULES) => {
  const minutesApart = Math.abs(new Date(a.startsAt) - new Date(b.startsAt)) / 60000;
  const meters = metersBetween(a.coordinates, b.coordinates);
  const similarity = titleSimilarity(a.title, b.title);
  return {
    duplicate:
      a.shade === b.shade &&
      minutesApart <= rules.startWindowMin &&
      meters <= rules.venueMeters &&
      similarity >= rules.titleOverlap,
    minutesApart: Math.round(minutesApart),
    meters: Math.round(meters),
    similarity: Math.round(similarity * 100) / 100,
  };
};

/** The likely duplicates of `candidate` among `others`, closest title first. */
export const findDuplicates = (candidate, others, rules = DUPLICATE_RULES) =>
  others
    .map((other) => ({ other, match: compareEvents(candidate, other, rules) }))
    .filter(({ match }) => match.duplicate)
    .sort((x, y) => y.match.similarity - x.match.similarity || x.match.meters - y.match.meters);
