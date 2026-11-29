import Joi from 'joi';
import { REPORT_STATUS_VALUES, REPORT_TARGET_TYPE_VALUES } from '../constants/statuses.js';
import { SHADE_IDS, ITEM_KINDS } from '../constants/shades.js';

const page = Joi.number().integer().min(1).max(1000).default(1);

export const boardSchema = Joi.object({
  demo: Joi.boolean().truthy('1').falsy('0').default(false),
});

export const userListSchema = Joi.object({
  q: Joi.string().trim().max(30).allow(''),
  filter: Joi.string().valid('', 'banned', 'muted').default(''),
  page,
});

export const banSchema = Joi.object({
  reason: Joi.string().trim().max(300).allow('').default(''),
});

export const renameSchema = Joi.object({
  username: Joi.string().trim().min(1).max(40).required(),
});

export const reportListSchema = Joi.object({
  status: Joi.string()
    .valid('', ...REPORT_STATUS_VALUES)
    .default('pending'),
  type: Joi.string()
    .valid('', ...REPORT_TARGET_TYPE_VALUES)
    .default(''),
  page,
});

export const reportUpdateSchema = Joi.object({
  status: Joi.string()
    .valid(...REPORT_STATUS_VALUES)
    .required(),
});

export const auditListSchema = Joi.object({
  q: Joi.string().trim().max(80).allow(''),
  page,
});

export const chartSchema = Joi.object({
  shade: Joi.string().valid(...SHADE_IDS),
  area: Joi.string().trim().max(80).allow(''),
  list: Joi.string()
    .valid('', ...ITEM_KINDS)
    .default(''),
});

// --- Catalogue (spec §5.5) ---
const MUSIC_KINDS = ['artist', 'album', 'song'];

export const catalogReviewListSchema = Joi.object({
  status: Joi.string()
    .valid('', 'pending', 'merged', 'dismissed', 'auto-merged', 'undone')
    .default('pending'),
  type: Joi.string().valid('', 'match', 'duplicate').default(''),
  kind: Joi.string()
    .valid('', ...ITEM_KINDS)
    .default(''),
  page,
});

export const catalogMergeSchema = Joi.object({
  candidateId: Joi.string().hex().length(24).required(),
});

export const catalogItemListSchema = Joi.object({
  kind: Joi.string()
    .valid(...ITEM_KINDS)
    .required(),
  q: Joi.string().trim().max(100).allow('').default(''),
});

export const catalogBoostSchema = Joi.object({
  boost: Joi.number().integer().min(0).max(3).required(),
});

// Add by name (Phase 12d): search a name, then add the chosen result.
export const catalogLookupSchema = Joi.object({
  kind: Joi.string()
    .valid(...ITEM_KINDS)
    .required(),
  q: Joi.string().trim().min(1).max(100).required(),
});

export const catalogAddByNameSchema = Joi.object({
  kind: Joi.string()
    .valid(...ITEM_KINDS)
    .required(),
  provider: Joi.string().valid('itunes', 'musicbrainz', 'tmdb', 'openlibrary').required(),
  providerId: Joi.string().trim().max(200).required(),
  // How deep an artist's catalogue goes: focus 120 songs, standard 60, limited 20.
  tier: Joi.string().valid('focus', 'standard', 'limited').default('standard'),
});

export const catalogAddSchema = Joi.object({
  // A MusicBrainz artist / release-group / recording link, or a bare id with its kind.
  ref: Joi.string().trim().max(300).required(),
  kind: Joi.string().valid(...MUSIC_KINDS),
});
