import Joi from 'joi';

export const objectId = Joi.string().hex().length(24);

export const prioritiesSchema = Joi.object({
  ids: Joi.array().items(objectId).max(200).required(),
});
