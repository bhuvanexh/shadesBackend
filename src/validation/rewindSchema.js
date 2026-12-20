import Joi from 'joi';
import { cardFields, sourceSchema, STATUSES } from '../services/rewind/format.js';

// Rewind (Phase 40). The admin may edit any card field within the same limits as the files.

const objectId = Joi.string().hex().length(24);

export const rewindYearParam = Joi.object({ year: Joi.number().integer().required() });
export const rewindIdParam = Joi.object({ id: objectId.required() });
export const rewindLifeQuery = Joi.object({ born: Joi.number().integer().required() });

export const rewindAdminCardsQuery = Joi.object({
  year: Joi.number().integer(),
  status: Joi.string().valid(...STATUSES),
});

export const rewindCardUpdateSchema = Joi.object(cardFields).min(1);

export const rewindStatusSchema = Joi.object({
  status: Joi.string()
    .valid(...STATUSES)
    .required(),
});

export const rewindReorderSchema = Joi.object({
  year: Joi.number().integer().required(),
  ids: Joi.array().items(objectId).min(1).max(40).required(),
});

export const rewindMatchSchema = Joi.alternatives().try(
  Joi.object({
    provider: Joi.string().valid('musicbrainz', 'itunes', 'tmdb', 'openlibrary').required(),
    providerId: Joi.string().max(200).required(),
  }),
  Joi.object({ clear: Joi.boolean().valid(true).required() }),
);

export const rewindPriceUpdateSchema = Joi.object({
  value: Joi.number().positive().max(1e7),
  asOf: Joi.string()
    .pattern(/^\d{4}(-\d{2}(-\d{2})?)?$/)
    .allow(null),
  note: Joi.string().trim().allow('').max(600),
  source: sourceSchema,
}).min(1);
