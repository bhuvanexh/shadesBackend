// Text normalisation shared by "add as text" items, song de-duplication and search caching.

/**
 * Lowercase, strip Latin accents, keep letters and digits in any script (Devanagari matras are
 * kept), collapse whitespace. "Pâris, Texas!" → "paris texas".
 */
export const normalizeText = (raw) =>
  String(raw ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim()
    .replace(/\s+/g, ' ');

// Version noise that makes one song look like many recordings.
const SONG_NOISE =
  /\s*[([-]\s*(?:\d{4}\s+)?(?:remaster(?:ed)?|live|radio edit|single version|album version|mono|stereo|demo|acoustic|explicit|clean|feat\.?|ft\.?|with)\b.*$/i;

export const songTitleKey = (title) => normalizeText(String(title ?? '').replace(SONG_NOISE, ''));

/** Same song = same cleaned title + same main artist. */
export const songMatchKey = (title, primaryArtistId) =>
  primaryArtistId ? `${songTitleKey(title)}|${primaryArtistId}` : null;

export const yearFrom = (date) => {
  const year = Number(String(date ?? '').slice(0, 4));
  return Number.isInteger(year) && year > 1000 && year < 3000 ? year : null;
};

/** Top genre/tag names by vote count, de-duplicated. */
export const topNames = (entries, limit = 8) =>
  [...(entries || [])]
    .filter((e) => e?.name)
    .sort((a, b) => (b.count || 0) - (a.count || 0))
    .map((e) => e.name.toLowerCase())
    .filter((name, i, all) => all.indexOf(name) === i)
    .slice(0, limit);
