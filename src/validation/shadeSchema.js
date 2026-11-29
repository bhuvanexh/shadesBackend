import Joi from 'joi';
import { ITEM_KINDS, LIST_MAX } from '../constants/shades.js';

// Shape only; list names, kinds, counts and duplicates are checked in shade.service.js.
const entry = Joi.alternatives().try(
  Joi.object({
    provider: Joi.string().valid('musicbrainz', 'itunes', 'tmdb', 'openlibrary').required(),
    providerId: Joi.string().max(200).required(),
  }),
  Joi.object({ text: Joi.string().trim().min(1).max(120).required() }),
);

export const saveShadeSchema = Joi.object({
  lists: Joi.object()
    .pattern(/^[a-z]{2,20}$/, Joi.array().items(entry).max(LIST_MAX))
    .required(),
});

export const catalogSearchSchema = Joi.object({
  kind: Joi.string()
    .valid(...ITEM_KINDS)
    .required(),
  q: Joi.string().allow('').max(100).required(),
  // Omitted: combined results (local first, live below when local is thin). See spec §5.5.
  source: Joi.string().valid('local', 'live'),
});

export const catalogPopularSchema = Joi.object({
  kind: Joi.string()
    .valid(...ITEM_KINDS)
    .required(),
});
