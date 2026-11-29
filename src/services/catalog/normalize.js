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

// ---------------------------------------------------------------------------------------------
// Phase 12: stronger cleaning for typed items and the local music index (spec §5.5).

// "Song ft. Someone" without brackets (SONG_NOISE only catches bracketed or dashed noise).
const FEAT_TAIL = /\s+(?:feat\.?|ft\.?|featuring)\s.*$/i;

const NOISE_WORDS =
  '(?:\\d{4}\\s+)?(?:remaster(?:ed)?|live|radio edit|single version|album version|mono|stereo|demo|acoustic|explicit|clean|feat\\.?|ft\\.?|with)\\b';
const BRACKET_NOISE = new RegExp(`\\s*[([]\\s*${NOISE_WORDS}[^)\\]]*[)\\]]`, 'gi');
const NOISE_ONLY = new RegExp(`^\\s*${NOISE_WORDS}`, 'i');

const stripNoise = (raw) =>
  String(raw ?? '')
    .replace(SONG_NOISE, '')
    .replace(FEAT_TAIL, '');

/**
 * normalizeText plus "&" → "and" and no leading "the". "The Local Train" → "local train".
 * A bare "The" stays "the".
 */
export const cleanText = (raw) =>
  normalizeText(String(raw ?? '').replace(/&/g, ' and ')).replace(/^the (?=\S)/, '');

const NOISY_KINDS = new Set(['song', 'album']);

/** A title as compared across catalogues: versions, "feat." and a leading "the" removed. */
export const cleanTitle = (kind, title) =>
  cleanText(NOISY_KINDS.has(kind) ? stripNoise(title) : title);

/**
 * Typed songs and albums often carry their artist: "Kasoor - Prateek Kuhad", "Kasoor by Prateek
 * Kuhad". Returns { title, artist } (both cleaned) or null when there's no separator.
 * A dash wins over " by " ("Stand by Me" stays whole unless written "Stand by Me - Ben E. King").
 */
export const splitTyped = (kind, text) => {
  if (!NOISY_KINDS.has(kind)) return null;
  // Bracketed noise can sit before the artist ("Kasoor (Live) - Prateek Kuhad"); drop it first.
  const raw = String(text ?? '').replace(BRACKET_NOISE, ' ');
  // A dash part that is itself noise ("Holocene - 2011 Remastered") is not an artist.
  let parts = raw.split(/\s+[-–—]\s+/).filter((part, i) => i === 0 || !NOISE_ONLY.test(part));
  if (parts.length < 2) {
    const at = raw.toLowerCase().lastIndexOf(' by ');
    parts = at > 0 ? [raw.slice(0, at), raw.slice(at + 4)] : [raw];
  }
  if (parts.length < 2) return null;
  const title = cleanTitle(kind, parts[0]);
  const artist = cleanText(stripNoise(parts.slice(1).join(' ')));
  return title && artist ? { title, artist } : null;
};

/**
 * The identity of a typed ("Add as text") item: same text → same item.
 * Songs and albums with an artist become "title|artist".
 */
export const typedKey = (kind, text) => {
  const split = splitTyped(kind, text);
  if (split) return `${split.title}|${split.artist}`;
  return cleanTitle(kind, text) || normalizeText(text);
};

// --- prefix search keys -----------------------------------------------------------------------

export const PREFIX_MAX = 10;
const MAX_WORDS = 16;

const prefixesOf = (word) => {
  const chars = Array.from(word);
  const out = [];
  for (let i = 1; i <= Math.min(chars.length, PREFIX_MAX); i += 1) {
    out.push(chars.slice(0, i).join(''));
  }
  return out;
};

const wordsOf = (texts) => {
  const words = [];
  for (const text of texts) {
    const raw = String(text ?? '');
    const variants = raw.includes('&') ? [raw, raw.replace(/&/g, ' and ')] : [raw];
    // "God's Plan" is also found by "gods plan": the apostrophe-free spelling is a word too.
    if (/['’‘`]/.test(raw)) variants.push(raw.replace(/['’‘`]/g, ''));
    for (const variant of variants) words.push(...normalizeText(variant).split(' '));
  }
  return [...new Set(words.filter(Boolean))].slice(0, MAX_WORDS);
};

/**
 * Word-prefix keys for one indexed field: "Radiohead" → r, ra, rad, … (up to 10 characters) for
 * every word of the title, the artists and any aliases.
 */
export const searchKeysFor = (texts) => [...new Set(wordsOf(texts).flatMap(prefixesOf))];

/** Query → prefix tokens, longest first (the most selective one drives the index lookup). */
export const queryTokens = (q) =>
  [
    ...new Set(
      normalizeText(q)
        .split(' ')
        .filter(Boolean)
        .slice(0, 6)
        .map((w) => Array.from(w).slice(0, PREFIX_MAX).join('')),
    ),
  ].sort((a, b) => Array.from(b).length - Array.from(a).length);

// --- near-duplicate typed items -----------------------------------------------------------------

/** Levenshtein distance, giving up (returns max + 1) once it exceeds `max`. */
export const editDistance = (a, b, max = 3) => {
  const s = Array.from(a);
  const t = Array.from(b);
  if (Math.abs(s.length - t.length) > max) return max + 1;
  let prev = Array.from({ length: t.length + 1 }, (_, i) => i);
  for (let i = 1; i <= s.length; i += 1) {
    const row = [i];
    let best = i;
    for (let j = 1; j <= t.length; j += 1) {
      const cost = s[i - 1] === t[j - 1] ? 0 : 1;
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + cost);
      best = Math.min(best, row[j]);
    }
    if (best > max) return max + 1;
    prev = row;
  }
  return prev[t.length];
};

/** Two cleaned typed texts that are probably one thing typed twice ("prateek kuhad" / "prateek kuhaad"). */
export const isNearDuplicate = (a, b) => {
  if (!a || !b || a === b) return false;
  const len = Math.max(Array.from(a).length, Array.from(b).length);
  if (len < 4) return false;
  return editDistance(a, b, 2) <= (len >= 10 ? 2 : 1);
};
