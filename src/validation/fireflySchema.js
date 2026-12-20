import Joi from 'joi';
import { ITEM_KINDS } from '../constants/shades.js';

// Fireflies (Phase 41). Shape only; the light filter runs in the service.

const kind = Joi.string()
  .valid(...ITEM_KINDS)
  .required();

export const fireflyReleaseSchema = Joi.object({
  item: Joi.alternatives()
    .try(
      Joi.object({
        kind,
        provider: Joi.string().valid('musicbrainz', 'itunes', 'tmdb', 'openlibrary').required(),
        providerId: Joi.string().max(200).required(),
      }),
      Joi.object({ kind, text: Joi.string().trim().min(1).max(120).required() }),
    )
    .required(),
  note: Joi.string().trim().allow('').max(100).default(''),
  sign: Joi.string().valid('anon', 'user', 'nickname').default('anon'),
  nickname: Joi.string().trim().allow('').max(24),
  areaKey: Joi.string().trim().max(120),
});

export const fireflyIdParam = Joi.object({ id: Joi.string().hex().length(24).required() });

export const fireflyHiddenSchema = Joi.object({ hidden: Joi.boolean().required() });
export const fireflyAdminQuery = Joi.object({ hidden: Joi.boolean() });
