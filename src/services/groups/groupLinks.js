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

/** A WhatsApp group invite or channel link, https only. '' stays ''. Otherwise null. */
export const normalizeWhatsapp = (raw) => {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  const invite = value.match(/^https:\/\/chat\.whatsapp\.com\/([A-Za-z0-9]{10,40})\/?$/);
  if (invite) return `https://chat.whatsapp.com/${invite[1]}`;
  const channel = value.match(
    /^https:\/\/(?:www\.)?whatsapp\.com\/channel\/([A-Za-z0-9]{10,40})\/?$/,
  );
  if (channel) return `https://whatsapp.com/channel/${channel[1]}`;
  return null;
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
