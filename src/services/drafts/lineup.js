// A "line-up" post (Phase 34): one carousel announcing several events, often one per slide (ATF's
// weekly post had 16 slides, the events on slides 2–4). Such posts get more slides read than the
// usual AI_MAX_IMAGES; every other post keeps the usual number. Pure.

const WEEKDAYS = [
  ['mon', /\bmon(day)?s?\b/],
  ['tue', /\btue(s|sday)?s?\b/],
  ['wed', /\bwed(nesday)?s?\b/],
  ['thu', /\bthu(rs|rsday)?s?\b/],
  ['fri', /\bfri(day)?s?\b/],
  ['sat', /\bsat(urday)?s?\b/],
  ['sun', /\bsun(day)?s?\b/],
];
const WORDS =
  /\b(this week|next week|this weekend|line[- ]?up|schedule|calendar|weekly (plans|events)|what'?s on|swipe|all (our|the) (events|plans)|upcoming (events|plans)|happening every week)\b/;
const MONTHS = 'jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec';
const DATE = new RegExp(
  `\\b(\\d{1,2})(st|nd|rd|th)?\\s*(${MONTHS})[a-z]*\\b|\\b(${MONTHS})[a-z]*\\s*(\\d{1,2})(st|nd|rd|th)?\\b|\\b(\\d{1,2})[/.-](\\d{1,2})\\b`,
  'g',
);

/** Does the caption read like several events in one post? */
export const looksLikeLineup = (caption) => {
  const t = String(caption || '').toLowerCase();
  if (!t) return false;
  if (WORDS.test(t)) return true;
  const days = WEEKDAYS.filter(([, re]) => re.test(t)).length;
  if (days >= 2) return true;
  const dates = new Set((t.match(DATE) || []).map((d) => d.replace(/\s+/g, '')));
  return dates.size >= 2;
};

/**
 * How many images to send for a post: the usual `max`, or up to `lineupMax` when the post has more
 * image slides than `max` and its caption looks like a line-up.
 */
export const imageBudget = ({ caption, imageCount, max, lineupMax }) =>
  max > 0 && imageCount > max && looksLikeLineup(caption) ? Math.max(max, lineupMax) : max;
