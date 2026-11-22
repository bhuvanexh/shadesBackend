// Profile rules shared by the user model, validation and services (spec §4.4).

// Preset avatars. Ids are stable: the art in frontend/public/avatars.svg can change, the ids cannot.
export const AVATAR_IDS = Object.freeze(
  Array.from({ length: 24 }, (_, i) => `av${String(i + 1).padStart(2, '0')}`),
);

export const USERNAME_REGEX = /^[a-z0-9_.]{3,20}$/;
export const USERNAME_CHANGE_COOLDOWN_DAYS = 30;

// Names that could impersonate the product, staff or system routes.
export const RESERVED_USERNAMES = Object.freeze(
  new Set([
    'admin',
    'administrator',
    'root',
    'system',
    'support',
    'help',
    'staff',
    'mod',
    'moderator',
    'shades',
    'shade',
    'official',
    'team',
    'me',
    'you',
    'guest',
    'null',
    'undefined',
    'anonymous',
    'login',
    'logout',
    'signup',
    'settings',
    'api',
    'www',
    'base',
    'delhi',
    'founder',
  ]),
);

export const PRONOUN_PRESETS = Object.freeze(['she/her', 'he/him', 'they/them']);
export const PRONOUNS_MAX = 20;

export const SOCIAL_KEYS = Object.freeze([
  'instagram',
  'letterboxd',
  'spotify',
  'goodreads',
  'discord',
  'x',
  'other',
]);

// Handles are stored bare (no @, no URL); spotify, goodreads and other are full https URLs.
export const SOCIAL_PATTERNS = Object.freeze({
  instagram: /^[a-zA-Z0-9_.]{1,30}$/,
  letterboxd: /^[a-zA-Z0-9_]{2,15}$/,
  spotify:
    /^https:\/\/open\.spotify\.com\/(?:intl-[a-z]{2}\/)?(?:user|playlist)\/[A-Za-z0-9._-]+\/?(?:\?[^\s]*)?$/,
  goodreads:
    /^https:\/\/(?:www\.)?goodreads\.com\/(?:user\/show|author\/show)\/\d+[A-Za-z0-9._-]*\/?$/,
  discord: /^[a-z0-9_.]{2,32}$/,
  x: /^[A-Za-z0-9_]{1,15}$/,
  other: /^https?:\/\/[^\s]{3,190}$/,
});
