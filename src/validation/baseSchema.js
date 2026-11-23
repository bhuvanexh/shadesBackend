import Joi from 'joi';

export const baseListSchema = Joi.object({ before: Joi.date().iso() });
// Length, emptiness and profanity are checked in the service with friendly messages.
export const basePostSchema = Joi.object({ text: Joi.string().allow('').max(2000).required() });
export const baseReportSchema = Joi.object({ reason: Joi.string().allow('').max(1000) });
export const baseMuteSchema = Joi.object({
  duration: Joi.string().valid('24h', 'permanent', 'off').required(),
});
export const baseSettingsSchema = Joi.object({ slowMode: Joi.boolean().required() });
