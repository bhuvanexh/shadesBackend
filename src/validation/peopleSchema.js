import Joi from 'joi';
import { SHADE_IDS } from '../constants/shades.js';

export const peopleShadeSchema = Joi.object({
  shade: Joi.string()
    .valid('all', ...SHADE_IDS)
    .default('all'),
});

// GET /people/picks: one shade (not "all") and up to 100 comma-separated user ids.
export const peoplePicksSchema = Joi.object({
  shade: Joi.string()
    .valid(...SHADE_IDS)
    .required(),
  ids: Joi.string()
    .pattern(/^[a-f0-9]{24}(,[a-f0-9]{24}){0,99}$/)
    .required()
    .messages({ 'string.pattern.base': 'ids must be up to 100 comma-separated user ids' }),
  // The person preview asks for cover image URLs too; the long list never does (payload size).
  covers: Joi.boolean().truthy('1').falsy('0').default(false),
});
