import Joi from 'joi';

// Chaar, the daily puzzle (Phase 55).
export const chaarNumberParam = Joi.object({
  n: Joi.number().integer().min(1).max(100000).required(),
});
export const chaarGuessSchema = Joi.object({
  words: Joi.array().items(Joi.string().max(40)).length(4).unique().required(),
});
