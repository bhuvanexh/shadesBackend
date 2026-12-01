import Joi from 'joi';

// The profile collected by the sign-up sheet. Rules are enforced in prepareNewProfile().
const profileSchema = Joi.object({
  username: Joi.string().max(40).required(),
  pronouns: Joi.string().allow('', null).max(40),
  avatarId: Joi.string().max(10).required(),
  // Only a cell id; coordinates are never accepted (spec §4.5).
  h3Cell: Joi.string().hex().length(15).allow(null),
  // The area picked from our list (Phase 14), only to name the dot; never coordinates.
  areaKey: Joi.string().trim().lowercase().pattern(/^[a-z0-9-]+$/).max(120).allow(null, ''),
  ageConfirmed: Joi.boolean().valid(true).required(),
}).unknown(false);

export const googleSchema = Joi.object({
  idToken: Joi.string().max(4096).required(),
  profile: profileSchema.optional(),
}).unknown(false);

export const guestSchema = Joi.object({ profile: profileSchema.required() }).unknown(false);

export const upgradeSchema = Joi.object({
  idToken: Joi.string().max(4096).required(),
  confirmSwitch: Joi.boolean().default(false),
}).unknown(false);

export const devLoginSchema = Joi.object({ userId: Joi.string().hex().length(24).required() });
