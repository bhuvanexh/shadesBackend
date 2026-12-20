import Joi from 'joi';

// Shooting stars (Phase 43). Shape only; the light filter runs in the service.
export const STAR_LIMITS = Object.freeze({ title: 60, line: 140 });

export const starSendSchema = Joi.object({
  title: Joi.string().trim().min(1).max(STAR_LIMITS.title).required(),
  line: Joi.string().trim().allow('').max(STAR_LIMITS.line).default(''),
});

export const starIdParam = Joi.object({ id: Joi.string().hex().length(24).required() });

export const starHiddenSchema = Joi.object({ hidden: Joi.boolean().required() });
export const starAdminQuery = Joi.object({ hidden: Joi.boolean() });
