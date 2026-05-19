import Joi from 'joi';

export const sendConnectionSchema = Joi.object({
  toUserId: Joi.string().trim().hex().length(24).required(),
  note: Joi.string().trim().max(280).allow('').optional(),
});
