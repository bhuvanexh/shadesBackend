import Joi from 'joi';
import music from './music.js';
import cinema from './cinema.js';
import books from './books.js';
import hobbies from './hobbies.js';
import mood from './mood.js';

export const shadeDataSchemas = { music, cinema, books, hobbies, mood };

// Per-shade link-input body schemas. Cinema accepts a Letterboxd username
// (no URL); Books still accepts a Goodreads RSS URL. Music has no entry —
// its link flow was retired with Spotify's playlist-API restrictions.
export const linkInputSchemas = {
  cinema: Joi.object({
    username: Joi.string()
      .trim()
      .pattern(/^[a-zA-Z0-9_-]{1,30}$/)
      .required(),
  }),
  books: Joi.object({
    url: Joi.string().trim().uri().required(),
  }),
};

// Legacy export — fillFromLinkSchema was a single schema for everyone when
// every shade took `{ url }`. The controller now picks the right per-shade
// schema dynamically; this remains so any external callers don't crash on
// import. Treat as deprecated.
export const fillFromLinkSchema = Joi.object({
  url: Joi.string().trim().uri().required(),
});
