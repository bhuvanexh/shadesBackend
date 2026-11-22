import Joi from 'joi';

// Per-platform handle validators. The leading `@` is stripped server-side via
// normalizeSocialHandles BEFORE this schema runs (validate middleware sees the
// raw body, but the service re-normalises before save — we keep these patterns
// permissive of the bare-slug shape that the normaliser produces).
const handle = (pattern) => Joi.string().trim().pattern(pattern).allow('').max(120);

const handles = {
  instagram: handle(/^[a-zA-Z0-9_.-]{1,30}$/),
  twitter: handle(/^[a-zA-Z0-9_.-]{1,30}$/),
  discord: handle(/^[a-z0-9_.]{2,32}$/),
  linkedin: handle(/^[a-zA-Z0-9-]{3,100}$/),
  snapchat: handle(/^[a-zA-Z0-9_.-]{1,30}$/),
  github: handle(/^[a-zA-Z0-9-]{1,40}$/),
  website: Joi.string()
    .trim()
    .uri({ scheme: ['http', 'https'] })
    .max(200)
    .allow(''),
};

export const updateMeSchema = Joi.object({
  socialHandles: Joi.object(handles).optional(),
}).min(1);

export const updateLocationSchema = Joi.object({
  lng: Joi.number().min(-180).max(180).required(),
  lat: Joi.number().min(-90).max(90).required(),
  placeName: Joi.string().trim().max(300).optional().allow(''),
});
