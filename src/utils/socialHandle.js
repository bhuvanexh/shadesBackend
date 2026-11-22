// Strip a leading @ (and any extra @s) so users can paste "@phoebe_bridgers"
// or just "phoebe_bridgers" — we store the bare slug. Called from the user
// service before validation. The frontend also strips defensively.
export const normalizeHandle = (value) => {
  if (!value) return '';
  return String(value).trim().replace(/^@+/, '');
};

const PLATFORM_KEYS = [
  'instagram',
  'twitter',
  'discord',
  'linkedin',
  'snapchat',
  'github',
  'website',
];

// Pass-through normaliser for a whole socialHandles object. Strips @ on every
// non-website field (website is a URL — leave alone). Drops empty strings so
// the Mongoose validators don't reject empty payloads as invalid.
export const normalizeSocialHandles = (handles) => {
  if (!handles || typeof handles !== 'object') return {};
  const out = {};
  for (const key of PLATFORM_KEYS) {
    if (!(key in handles)) continue;
    const raw = handles[key];
    if (raw === null || raw === undefined) {
      out[key] = '';
      continue;
    }
    out[key] = key === 'website' ? String(raw).trim() : normalizeHandle(raw);
  }
  return out;
};
