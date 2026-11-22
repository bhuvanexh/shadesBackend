import Joi from 'joi';
import { SHADE_IDS } from '../constants/shades.js';

export const peopleShadeSchema = Joi.object({
  shade: Joi.string()
    .valid('all', ...SHADE_IDS)
    .default('all'),
});
