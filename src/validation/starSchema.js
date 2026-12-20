import Joi from 'joi';
import { catalogSearchSchema } from './shadeSchema.js';

// Shooting stars (Phase 43). Shape only; the light filter runs in the service.
export const STAR_LIMITS = Object.freeze({ title: 60, line: 140 });

export const starSendSchema = Joi.object({
  kind: Joi.string().valid('say', 'recommend').default('say'),
  title: Joi.when('kind', {
    is: 'recommend',
    then: Joi.forbidden(),
    otherwise: Joi.string().trim().min(1).max(STAR_LIMITS.title).required(),
  }),
  // Recommend: a catalogue id, or a provider hit from /stars/search (resolved on the server).
  catalogItemId: Joi.when('kind', {
    is: 'recommend',
    then: Joi.string().hex().length(24),
    otherwise: Joi.forbidden(),
  }),
  itemKind: Joi.when('kind', {
    is: 'recommend',
    then: Joi.string().valid('film', 'song', 'album', 'book'),
    otherwise: Joi.forbidden(),
  }),
  provider: Joi.when('kind', {
    is: 'recommend',
    then: Joi.string().max(40),
    otherwise: Joi.forbidden(),
  }),
  providerId: Joi.when('kind', {
    is: 'recommend',
    then: Joi.string().max(200),
    otherwise: Joi.forbidden(),
  }),
  line: Joi.string().trim().allow('').max(STAR_LIMITS.line).default(''),
});
export const starSearchSchema = catalogSearchSchema.keys({
  kind: Joi.string().valid('film', 'song', 'album', 'book').required(),
  source: Joi.string().valid('local', 'live'),
});

export const starIdParam = Joi.object({ id: Joi.string().hex().length(24).required() });

export const starHiddenSchema = Joi.object({ hidden: Joi.boolean().required() });
export const starAdminQuery = Joi.object({ hidden: Joi.boolean() });
