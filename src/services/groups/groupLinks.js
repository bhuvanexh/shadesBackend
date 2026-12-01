// Organising-group links (Phase 11). Pure; unit-tested. Inputs come from admins and from event
// submitters, so every link is checked against the one site it claims to be.

const IG_HANDLE = /^[a-zA-Z0-9._]{1,30}$/;

/**
 * "@delhi.runners", "delhi.runners", "https://instagram.com/delhi.runners/?hl=en" → "delhi.runners".
 * '' stays ''. Anything else → null (invalid).
 */
export const normalizeInstagram = (raw) => {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  let handle = value.replace(/^@/, '');
  const m = value.match(/^(?:https?:\/\/)?(?:www\.)?instagram\.com\/([^/?#]+)/i);
  if (m) handle = m[1];
  return IG_HANDLE.test(handle) && !/^\.|\.$|\.\./.test(handle) ? handle.toLowerCase() : null;
};

/**
 * The group's chat link. Any http(s) link is fine (WhatsApp, Telegram, Discord…); other schemes
 * such as javascript: are refused because the link is rendered as an href. '' stays ''. Otherwise null.
 */
export const normalizeWhatsapp = (raw) => {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  try {
    const u = new URL(value);
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.')
      ? u.toString()
      : null;
  } catch {
    return null;
  }
};

/** An https website. '' stays ''. Otherwise null. */
export const normalizeWebsite = (raw) => {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  try {
    const u = new URL(value);
    return u.protocol === 'https:' && u.hostname.includes('.') ? u.toString() : null;
  } catch {
    return null;
  }
};

/** "Delhi Run Club!" → "delhi-run-club". */
export const slugify = (name) =>
  String(name ?? '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 50) || 'group';
