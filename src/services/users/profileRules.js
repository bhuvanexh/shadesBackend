// Pure profile rules (spec §4.4). No database access, so they are unit-tested directly and
// shared by sign-up, PATCH /me and the username availability check.
import { isProfane } from '../moderation/profanity.js';
import {
  PRONOUNS_MAX,
  PRONOUN_PRESETS,
  RESERVED_USERNAMES,
  SOCIAL_ERRORS,
  SOCIAL_KEYS,
  SOCIAL_PATTERNS,
  USERNAME_REGEX,
} from '../../constants/profile.js';

export const normalizeUsername = (raw) =>
  String(raw ?? '')
    .trim()
    .toLowerCase();

// bad-words matches whole words, so "fuck_99" or "shit.lord" would slip past a plain check.
// Also test the name split on separators and digits.
const looksProfane = (text) =>
  isProfane(text) ||
  isProfane(
    String(text)
      .replace(/[_.\d]+/g, ' ')
      .trim(),
  );

/** → { ok: true, username } or { ok: false, reason } */
export const checkUsername = (raw) => {
  const username = normalizeUsername(raw);
  if (!USERNAME_REGEX.test(username)) {
    return {
      ok: false,
      reason: 'Use 3–20 characters: lowercase letters, numbers, underscores and dots.',
    };
  }
  if (/^[_.]|[_.]$/.test(username) || /[_.]{2}/.test(username)) {
    return { ok: false, reason: 'Dots and underscores can’t start, end or repeat.' };
  }
  if (RESERVED_USERNAMES.has(username) || RESERVED_USERNAMES.has(username.replace(/[_.]/g, ''))) {
    return { ok: false, reason: 'That username is reserved.' };
  }
  if (looksProfane(username)) return { ok: false, reason: 'Pick a different username.' };
  return { ok: true, username };
};

/** → { ok: true, pronouns } (null when cleared) or { ok: false, reason } */
export const checkPronouns = (raw) => {
  if (raw === null || raw === undefined) return { ok: true, pronouns: null };
  const pronouns = String(raw).trim().replace(/\s+/g, ' ');
  if (!pronouns) return { ok: true, pronouns: null };
  if (PRONOUN_PRESETS.includes(pronouns.toLowerCase())) {
    return { ok: true, pronouns: pronouns.toLowerCase() };
  }
  if (pronouns.length > PRONOUNS_MAX) {
    return { ok: false, reason: `Pronouns can be up to ${PRONOUNS_MAX} characters.` };
  }
  if (!/^[\p{L}\p{M} /'-]+$/u.test(pronouns)) {
    return { ok: false, reason: 'Pronouns can use letters, spaces, / and -.' };
  }
  if (looksProfane(pronouns)) return { ok: false, reason: 'Please use different pronouns.' };
  return { ok: true, pronouns };
};

// Users paste profile URLs as often as handles; keep only the handle for handle platforms.
const HANDLE_HOSTS = {
  instagram: /^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([^/?#]+)/i,
  letterboxd: /^(?:https?:\/\/)?(?:www\.)?letterboxd\.com\/([^/?#]+)/i,
  x: /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/([^/?#]+)/i,
};

const normalizeSocialValue = (key, raw) => {
  let value = String(raw ?? '').trim();
  if (!value) return '';
  const hostMatch = HANDLE_HOSTS[key]?.exec(value);
  if (hostMatch) value = hostMatch[1];
  if (['instagram', 'letterboxd', 'x', 'discord'].includes(key)) value = value.replace(/^@+/, '');
  if (key === 'discord') value = value.toLowerCase();
  return value;
};

/**
 * Validate a partial socials object. Empty strings clear a field.
 * → { ok: true, socials } or { ok: false, errors: { key: message } }
 */
export const checkSocials = (input) => {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { ok: false, errors: { socials: 'Socials must be an object.' } };
  }
  const socials = {};
  const errors = {};
  for (const [key, raw] of Object.entries(input)) {
    if (!SOCIAL_KEYS.includes(key)) {
      errors[key] = 'Unknown social.';
      continue;
    }
    const value = normalizeSocialValue(key, raw);
    if (value && !SOCIAL_PATTERNS[key].test(value)) {
      errors[key] = SOCIAL_ERRORS[key] || `That ${key} link or handle doesn’t look right.`;
      continue;
    }
    socials[key] = value;
  }
  return Object.keys(errors).length ? { ok: false, errors } : { ok: true, socials };
};
