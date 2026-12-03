import { metersBetween, titleSimilarity } from '../events/duplicates.js';
import { normaliseText } from '../geo/areas.js';

// Possible duplicates of a draft (Phase 31). Looser than the approval check in
// services/events/duplicates.js: a draft often has no pin, no type and sometimes no time.
// Same IST date, and either a similar title or the same venue (by name or within 300 m); when
// both have a start time they must be within 3 hours.

export const DRAFT_DUP_RULES = Object.freeze({ titleOverlap: 0.4, venueMeters: 300, hours: 3 });

const minutes = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * Pure. candidate / others: { title, date, start, venueName, coordinates?: [lng, lat], ...ref }.
 * → the matching others, each with { similarity, sameVenue }.
 */
export const draftMatches = (candidate, others, rules = DRAFT_DUP_RULES) => {
  if (!candidate.date) return [];
  const venue = normaliseText(candidate.venueName);
  const start = minutes(candidate.start);
  return others
    .filter((o) => o.date === candidate.date)
    .map((o) => {
      const similarity = titleSimilarity(candidate.title, o.title);
      const sameName = Boolean(venue) && normaliseText(o.venueName) === venue;
      const near =
        candidate.coordinates && o.coordinates
          ? metersBetween(candidate.coordinates, o.coordinates) <= rules.venueMeters
          : false;
      const os = minutes(o.start);
      const timeOk = start == null || os == null || Math.abs(start - os) <= rules.hours * 60;
      return { o, similarity, sameVenue: sameName || near, timeOk };
    })
    .filter((x) => x.timeOk && (x.similarity >= rules.titleOverlap || x.sameVenue))
    .sort((a, b) => b.similarity - a.similarity)
    .map(({ o, similarity, sameVenue }) => ({
      ...o,
      similarity: Math.round(similarity * 100) / 100,
      sameVenue,
    }));
};
