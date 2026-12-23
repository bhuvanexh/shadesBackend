import Joi from 'joi';

// Rewind (Phase 40): the shape of the content files drafted outside the app
// (backend/data/rewind/rewind-YYYY.json and rewind-prices.json, see docs/v3/GPT_REWIND_CONTENT_PROMPT.md).
// Pure: no database. The importer and the admin editor both use these rules.

export const FIRST_YEAR = 1995;
export const LAST_YEAR = 2026;

export const CARD_TYPES = Object.freeze([
  'film',
  'song',
  'album',
  'book',
  'launch',
  'sport',
  'politics',
  'delhi',
  'loss',
  'tragedy',
  'world',
  'vibe',
]);
export const TONES = Object.freeze(['positive', 'negative', 'neutral']);
export const SCOPES = Object.freeze(['india', 'delhi', 'world']);
export const CONFIDENCE = Object.freeze(['high', 'medium', 'low']);
export const ITEM_KINDS = Object.freeze(['film', 'song', 'album', 'book', 'artist']);
export const STATUSES = Object.freeze(['draft', 'approved', 'rejected']);

export const LIMITS = Object.freeze({ title: 60, line: 140, detail: 280, note: 600 });

export const SERIES = Object.freeze({
  petrol_delhi: { label: 'Petrol in Delhi', unit: '₹ per litre', prefix: '₹', decimals: 2 },
  momos_plate: { label: 'Delhi street momos', unit: '₹ per full plate', prefix: '₹', decimals: 0 },
  maggi_pack: { label: 'Maggi Masala pack', unit: '₹ per single pack', prefix: '₹', decimals: 0 },
  usd_inr: { label: 'One US dollar', unit: '₹ per dollar', prefix: '₹', decimals: 2 },
  gold_10g: { label: 'Gold, 10 grams', unit: '₹ per 10 g, 24-carat', prefix: '₹', decimals: 0 },
});
export const SERIES_IDS = Object.freeze(Object.keys(SERIES));

const year = Joi.number().integer().min(FIRST_YEAR).max(LAST_YEAR);
// YYYY, YYYY-MM or YYYY-MM-DD; the year part is checked against the card's year separately.
const dateText = Joi.string().pattern(/^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01]))?)?$/);
const url = Joi.string()
  .trim()
  .uri({ scheme: ['http', 'https'] })
  .max(600);

export const sourceSchema = Joi.object({
  title: Joi.string().trim().allow('').max(200).default(''),
  url: url.required(),
});

export const itemSchema = Joi.object({
  kind: Joi.string()
    .valid(...ITEM_KINDS)
    .required(),
  title: Joi.string().trim().min(1).max(200).required(),
  creator: Joi.string().trim().allow('').max(200).default(''),
  film: Joi.string().trim().allow('').max(200),
  year: Joi.number().integer().min(1900).max(LAST_YEAR).allow(null),
});

/** Fields an admin may edit (all optional) — the same limits as the files. */
export const cardFields = {
  type: Joi.string().valid(...CARD_TYPES),
  tone: Joi.string().valid(...TONES),
  scope: Joi.string().valid(...SCOPES),
  title: Joi.string().trim().min(1).max(LIMITS.title),
  line: Joi.string().trim().min(1).max(LIMITS.line),
  detail: Joi.string().trim().allow('').max(LIMITS.detail),
  date: dateText.allow(null),
  item: itemSchema.allow(null),
  sources: Joi.array().items(sourceSchema).min(1).max(8),
  confidence: Joi.string().valid(...CONFIDENCE),
  reviewer_note: Joi.string().trim().allow('').max(LIMITS.note),
};

const cardSchema = Joi.object({
  id: Joi.string()
    .trim()
    .pattern(/^\d{4}-[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .max(80)
    .required(),
  ...cardFields,
  type: cardFields.type.required(),
  tone: cardFields.tone.required(),
  scope: cardFields.scope.required(),
  title: cardFields.title.required(),
  line: cardFields.line.required(),
  detail: cardFields.detail.default(''),
  date: cardFields.date.default(null),
  item: cardFields.item.default(null),
  sources: cardFields.sources.required(),
  confidence: cardFields.confidence.required(),
  reviewer_note: cardFields.reviewer_note.default(''),
});

const yearFileSchema = Joi.object({
  year: year.required(),
  cards: Joi.array().items(cardSchema).min(1).max(30).required(),
});

const pointSchema = Joi.object({
  year: year.required(),
  value: Joi.number().positive().max(1e7).required(),
  as_of: dateText.allow(null).default(null),
  source: sourceSchema.required(),
  confidence: Joi.string()
    .valid(...CONFIDENCE)
    .required(),
  note: Joi.string().trim().allow('').max(LIMITS.note).default(''),
});

const pricesFileSchema = Joi.object({
  series: Joi.object(
    Object.fromEntries(
      SERIES_IDS.map((id) => [
        id,
        Joi.object({
          unit: Joi.string().trim().allow('').max(120),
          method: Joi.string().trim().allow('').max(400).default(''),
          points: Joi.array()
            .items(pointSchema)
            .max(LAST_YEAR - FIRST_YEAR + 1)
            .required(),
        }),
      ]),
    ),
  )
    .min(1)
    .required(),
});

const joiErrors = (error) => (error ? error.details.map((d) => d.message) : []);

/** Item types that should carry an `item` (a loss card may, if it's about an artist or author). */
const NEEDS_ITEM = new Set(['film', 'song', 'album', 'book']);

/**
 * Check one rewind-YYYY.json file.
 * → { ok, value, errors: [string], warnings: [string] }. Errors stop the import of that file;
 *   warnings are shown in the report and the card still imports (the owner reviews it).
 */
export const checkYearFile = (raw) => {
  const { error, value } = yearFileSchema.validate(raw, { abortEarly: false, stripUnknown: true });
  const errors = joiErrors(error);
  const warnings = [];
  if (errors.length) return { ok: false, value: null, errors, warnings };

  const seen = new Set();
  for (const card of value.cards) {
    const where = `card ${card.id}`;
    if (!card.id.startsWith(`${value.year}-`))
      errors.push(`${where}: id must start with "${value.year}-"`);
    if (seen.has(card.id)) errors.push(`${where}: duplicate id`);
    seen.add(card.id);
    if (card.date && !card.date.startsWith(String(value.year)))
      errors.push(`${where}: date ${card.date} is not in ${value.year}`);
    if (NEEDS_ITEM.has(card.type) && !card.item)
      warnings.push(`${where}: a ${card.type} card without an item can't link to the catalogue`);
    if (card.confidence === 'low') warnings.push(`${where}: low confidence`);
  }
  const count = value.cards.length;
  if (count < 10 || count > 14) warnings.push(`${count} cards (10–14 expected)`);
  const tones = new Set(value.cards.map((c) => c.tone));
  if (!tones.has('negative')) warnings.push('no negative card this year');
  if (!tones.has('positive')) warnings.push('no positive card this year');
  return { ok: errors.length === 0, value, errors, warnings };
};

/** Check rewind-prices.json. → { ok, value, errors, warnings } */
export const checkPricesFile = (raw) => {
  const { error, value } = pricesFileSchema.validate(raw, {
    abortEarly: false,
    stripUnknown: true,
  });
  const errors = joiErrors(error);
  const warnings = [];
  if (errors.length) return { ok: false, value: null, errors, warnings };
  for (const [id, series] of Object.entries(value.series)) {
    const years = series.points.map((p) => p.year);
    const dupes = years.filter((y, i) => years.indexOf(y) !== i);
    if (dupes.length) errors.push(`${id}: duplicate years ${[...new Set(dupes)].join(', ')}`);
    const missing = [];
    for (let y = FIRST_YEAR; y <= LAST_YEAR; y += 1) if (!years.includes(y)) missing.push(y);
    if (missing.length) warnings.push(`${id}: no value for ${missing.join(', ')}`);
  }
  return { ok: errors.length === 0, value, errors, warnings };
};
