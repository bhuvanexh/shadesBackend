import Joi from 'joi';
import music from './music.js';
import cinema from './cinema.js';
import books from './books.js';
import hobbies from './hobbies.js';
import mood from './mood.js';

export const shadeDataSchemas = { music, cinema, books, hobbies, mood };

export const fillFromLinkSchema = Joi.object({
  url: Joi.string().trim().uri().required(),
});
