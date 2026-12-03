import { isProfane } from '../moderation/profanity.js';
import { normalizeWebsite, normalizeWhatsapp } from './groupLinks.js';

// Drafting a group from its Instagram account (Phase 33): the prompt, the answer's shape, our own
// checks (pure), and the tagged handles found in captions ("Groups you might add").

const S = (type, extra = {}) => ({ type, nullable: true, ...extra });

export const GROUP_SCHEMA = Object.freeze({
  gemini: {
    type: 'object',
    properties: {
      is_organiser: { type: 'boolean' },
      name: S('string'),
      description: S('string'),
      emoji: S('string'),
      color: S('string'),
      kind: S('string'),
      whatsapp_link: S('string'),
      website: S('string'),
      sessions: { type: 'array', items: { type: 'string' } },
      areas: { type: 'array', items: { type: 'string' } },
      evidence: S('string'),
    },
    required: ['is_organiser', 'name', 'description', 'sessions'],
  },
});

/**
 * profile: { username, name, biography, website, followers_count }
 * posts:   [{ caption, pinned, postedAt }] (pinned first)
 */
export const buildGroupPrompt = ({ profile = {}, posts = [], imageCount = 0, kinds = [] }) => {
  const list = posts
    .map(
      (p, i) =>
        `POST ${i + 1}${p.pinned ? ' (PINNED)' : ''}${p.postedAt ? `, ${new Date(p.postedAt).toISOString().slice(0, 10)}` : ''}:\n${(p.caption || '(no caption)').slice(0, 1500)}`,
    )
    .join('\n\n');
  return `You describe a community or event organiser in Delhi NCR, India, for a page on an events map, from their Instagram account.

ACCOUNT
- Handle: @${profile.username || ''}
- Name: ${profile.name || ''}
- Bio: ${profile.biography || '(none)'}
- Website: ${profile.website || '(none)'}
- Followers: ${profile.followers_count ?? 'unknown'}
${imageCount ? `- ${imageCount} image(s) from its pinned or latest posts follow this text.\n` : ''}
RULES
1. Use only what the account says. Never invent links, places or schedules.
2. is_organiser: true if it runs events, meetups or a community people can join; false for a brand, venue-only page, influencer or media page.
3. name: the group's own name as it presents itself, plain, no emojis, at most 60 characters.
4. description: 1 to 3 plain sentences on what they do and who it's for, at most 500 characters, friendly, no hashtags, no emojis, no claims you can't see.
5. emoji: one emoji that fits what they do. color: one hex colour like "#4f9dff" that fits their look or theme.
6. kind: one or two words (e.g. "book club", "board games", "running", "comedy", "social"). Prefer one of: ${kinds.length ? kinds.join(', ') : 'any'}.
7. whatsapp_link: a WhatsApp group or channel link, or a Telegram link, only if one is written in the bio or posts. website: their own site or booking page only if written.
8. sessions: their regular sessions, each as a short line ("Every Sunday 10:30 am to 1:30 pm, Lodhi Garden"). Pinned posts often describe these. Empty if none.
9. areas: the localities they usually meet in, as written. evidence: where the key facts came from (bio, post 2, image 1).

Answer with JSON only:
{"is_organiser": true, "name": "", "description": "", "emoji": "", "color": "", "kind": "", "whatsapp_link": null, "website": null, "sessions": [], "areas": [], "evidence": ""}

${list || 'No posts.'}`;
};

export const assertGroupShape = (d) => {
  if (!d || typeof d !== 'object' || Array.isArray(d)) throw new Error('not an object');
  if (typeof d.name !== 'string' && d.name !== null) throw new Error('name missing');
  if (!Array.isArray(d.sessions)) throw new Error('sessions missing');
};

const text = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const EMOJI = /^\p{Extended_Pictographic}(‍\p{Extended_Pictographic}|️|\p{Emoji_Modifier})*$/u;
const PALETTE = ['#ffb547', '#4f9dff', '#ff7a9c', '#2fcf6a', '#9b7bff', '#ffcf1f', '#ff8a3d'];

/** Pure: the AI's answer → { fields, meta }. */
export const normalizeGroup = (ai = {}, { handle, profile = {} } = {}) => {
  const warnings = [];
  const name = text(ai.name, 80) || text(profile.name, 80) || handle;
  const description = text(ai.description, 600);
  const emoji = EMOJI.test(text(ai.emoji, 16)) ? text(ai.emoji, 16) : '✨';
  const color = /^#[0-9a-f]{6}$/i.test(text(ai.color, 7))
    ? text(ai.color, 7).toLowerCase()
    : PALETTE[[...String(handle)].reduce((n, c) => n + c.charCodeAt(0), 0) % PALETTE.length];
  const whatsapp = normalizeWhatsapp(text(ai.whatsapp_link, 300)) || '';
  const website =
    normalizeWebsite(text(ai.website, 300)) || normalizeWebsite(text(profile.website, 300)) || '';
  if (ai.is_organiser === false)
    warnings.push('The AI thinks this account doesn’t run events or a community (a brand or media page?)');
  if ([name, description].some((t) => t && isProfane(t)))
    warnings.push('Some words fail the word filter: edit them before creating');
  if (!description) warnings.push('No description was written');
  return {
    fields: { name, description, emoji, color, links: { instagram: handle, whatsapp, website } },
    meta: {
      kind: text(ai.kind, 40),
      sessions: (Array.isArray(ai.sessions) ? ai.sessions : []).map((s) => text(s, 160)).filter(Boolean).slice(0, 8),
      areas: (Array.isArray(ai.areas) ? ai.areas : []).map((s) => text(s, 80)).filter(Boolean).slice(0, 6),
      evidence: text(ai.evidence, 300),
      warnings,
    },
  };
};

/**
 * Pure: Instagram handles tagged in a caption (@name), minus the poster's own and any in `skip`.
 * Handles are lower-cased; e-mail addresses are not handles.
 */
export const taggedHandles = (caption, { own = '', skip = [] } = {}) => {
  const out = new Set();
  const re = /(^|[^\w.@])@([A-Za-z0-9._]{2,30})/g;
  let m;
  while ((m = re.exec(String(caption || '')))) {
    const h = m[2].replace(/\.+$/, '').toLowerCase();
    if (h.length >= 2) out.add(h);
  }
  const ignore = new Set([String(own).toLowerCase(), ...skip.map((s) => String(s).toLowerCase())]);
  return [...out].filter((h) => !ignore.has(h));
};
