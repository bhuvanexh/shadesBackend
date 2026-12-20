import Joi from 'joi';

// Rewind visuals (Phase 44, spec §11.5): every card gets one animated template (drawn by the app)
// and, where there is one, a legal image: a free-licensed Wikimedia Commons file, a GIPHY GIF, or an
// official YouTube video. Pure: no database, no network. The visuals file
// (backend/data/rewind/visuals/*.json) and the admin editor both use these rules.

const text = (max) => Joi.string().trim().max(max);
const dateText = Joi.string().pattern(/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/);

/** Each template and the parameters it takes. Losses and tragedies always use `remember`. */
export const TEMPLATES = Object.freeze({
  ticker: Joi.object({
    from: Joi.number().min(0).max(1e12).default(0),
    to: Joi.number().min(0).max(1e12).required(),
    unit: text(24).allow('').default(''),
    label: text(60).allow('').default(''),
  }),
  metro: Joi.object({
    line: Joi.string()
      .valid(
        'red',
        'yellow',
        'blue',
        'green',
        'violet',
        'pink',
        'magenta',
        'grey',
        'orange',
        'aqua',
      )
      .required(),
    stations: Joi.array().items(text(40).min(1)).min(2).max(5).required(),
  }),
  scoreboard: Joi.object({
    left: text(30).min(1).required(),
    right: text(30).allow('').default(''),
    score: text(30).min(1).required(),
    effect: Joi.string().valid('sandstorm', 'rain', 'confetti', 'none').default('none'),
  }),
  tv: Joi.object({
    channel: text(40).allow('').default(''),
    show: text(40).min(1).required(),
    date: dateText.allow(null, ''),
  }),
  headline: Joi.object({
    headline: text(60).min(1).required(),
    dateline: text(60).allow('').default(''),
  }),
  poster: Joi.object({ tagline: text(40).allow('').default('') }),
  record: Joi.object({}),
  book: Joi.object({ quote: text(80).allow('').default('') }),
  calendar: Joi.object({ date: dateText.required(), label: text(60).allow('').default('') }),
  launch: Joi.object({
    label: text(50).min(1).required(),
    effect: Joi.string().valid('countdown', 'unbox').default('unbox'),
  }),
  device: Joi.object({
    device: Joi.string().valid('nokia', 'desktop', 'videocall', 'smartphone').required(),
    text: text(60).min(1).required(),
  }),
  remember: Joi.object({}),
  sticker: Joi.object({ caption: text(40).allow('').default('') }),
});
export const TEMPLATE_IDS = Object.freeze(Object.keys(TEMPLATES));
export const QUIET_TYPES = Object.freeze(['loss', 'tragedy']);

// Licences we can show with a credit line. Anything else ("fair use", "non-free") is refused.
const FREE_LICENCE = /^(cc0|public domain|pd\b|pd-|no restrictions|cc[ -]by(-sa)?[ -]\d(\.\d)?)/i;
export const isFreeLicence = (licence) => FREE_LICENCE.test(String(licence || '').trim());

const commonsUrl = Joi.string()
  .trim()
  .uri({ scheme: ['https'] })
  .pattern(/^https:\/\/commons\.wikimedia\.org\/wiki\/File:/)
  .max(400);
const giphyUrl = Joi.string()
  .trim()
  .uri({ scheme: ['https'] })
  .pattern(/^https:\/\/(www\.)?giphy\.com\/(gifs|stickers)\//)
  .max(300);
const youtubeUrl = Joi.string()
  .trim()
  .uri({ scheme: ['https'] })
  .pattern(/^https:\/\/(www\.|m\.)?(youtube\.com\/watch\?|youtu\.be\/)/)
  .max(200);

/** One entry of a visuals file (as ChatGPT writes it). */
export const visualEntrySchema = Joi.object({
  id: Joi.string().trim().max(80).required(),
  template: Joi.string()
    .valid(...TEMPLATE_IDS)
    .required(),
  params: Joi.object().unknown(true).default({}),
  commons: Joi.object({
    url: commonsUrl.required(),
    author: text(200).allow(''),
    licence: text(60).allow(''),
  }).allow(null),
  giphy: Joi.object({ query: text(100).allow(''), url: giphyUrl.allow(null) }).allow(null),
  youtube: youtubeUrl.allow(null),
  confidence: Joi.string().valid('high', 'medium', 'low').default('medium'),
  note: text(600).allow('').default(''),
}).unknown(true);

export const visualsFileSchema = Joi.object({
  cards: Joi.array().items(visualEntrySchema).min(1).max(1200).required(),
}).unknown(true);

/** What an admin sends to change a card's visual. null clears a part; undefined leaves it. */
export const visualUpdateSchema = Joi.object({
  template: Joi.string()
    .valid(...TEMPLATE_IDS)
    .required(),
  params: Joi.object().unknown(true).default({}),
  commonsUrl: commonsUrl.allow(null),
  giphyUrl: giphyUrl.allow(null),
  giphyId: Joi.string()
    .pattern(/^[A-Za-z0-9]{4,40}$/)
    .allow(null),
  youtubeUrl: youtubeUrl.allow(null),
});

/** Check a template's parameters → { ok, value, error }. */
export const checkParams = (template, params) => {
  const schema = TEMPLATES[template];
  if (!schema) return { ok: false, error: `Unknown template “${template}”` };
  const { value, error } = schema.validate(params || {}, { stripUnknown: true });
  return error ? { ok: false, error: `${template}: ${error.message}` } : { ok: true, value };
};

/** "https://www.youtube.com/watch?v=ID" | "https://youtu.be/ID" → ID, else null. */
export const youtubeId = (url) => {
  try {
    const u = new URL(url);
    const id = u.hostname.endsWith('youtu.be') ? u.pathname.slice(1) : u.searchParams.get('v');
    return /^[A-Za-z0-9_-]{11}$/.test(id || '') ? id : null;
  } catch {
    return null;
  }
};

/** "https://giphy.com/gifs/some-words-AbCd123" → "AbCd123", else null. */
export const giphyIdFrom = (url) => {
  const m = /giphy\.com\/(?:gifs|stickers)\/(?:[^/?#]*-)?([A-Za-z0-9]{4,40})(?:[/?#]|$)/.exec(
    String(url || ''),
  );
  return m ? m[1] : null;
};

/** "File:Some name.jpg" from a Commons file page URL, else null. */
export const commonsTitle = (url) => {
  const m = /^https:\/\/commons\.wikimedia\.org\/wiki\/(File:[^?#]+)/.exec(String(url || ''));
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]).replace(/_/g, ' ');
  } catch {
    return null;
  }
};

/** The template a card ends up with: losses and tragedies are always `remember`. */
export const templateFor = (type, template) => (QUIET_TYPES.includes(type) ? 'remember' : template);
