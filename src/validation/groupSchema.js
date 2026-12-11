import Joi from 'joi';

// Organising groups (Phase 11). Links are checked again (and normalised) in the service.

const links = Joi.object({
  instagram: Joi.string().trim().allow('').max(120),
  whatsapp: Joi.string().trim().allow('').max(200),
  website: Joi.string().trim().allow('').max(300),
});

export const groupFields = {
  name: Joi.string().trim().min(2).max(80),
  description: Joi.string().trim().allow('').max(600),
  emoji: Joi.string().trim().max(8),
  color: Joi.string().pattern(/^#[0-9a-fA-F]{6}$/),
  links,
};

export const groupCreateSchema = Joi.object({
  ...groupFields,
  name: groupFields.name.required(),
});

export const groupUpdateSchema = Joi.object({
  ...groupFields,
  status: Joi.string().valid('active', 'hidden'),
  // Instagram watching on or off (Phase 32)
  watch: Joi.object({ enabled: Joi.boolean().required() }),
}).min(1);

/** What a submitter may send to suggest a group with their event. */
export const suggestedGroupSchema = Joi.object({
  name: groupFields.name.required(),
  description: groupFields.description,
  links,
});

export const groupSlugSchema = Joi.object({
  slug: Joi.string()
    .trim()
    .lowercase()
    .pattern(/^[a-z0-9-]{2,60}$/)
    .required(),
});

// PUT /groups/admin/:id/logo (Phase 39): the image as a data URL or base64 (the browser shrinks it
// to a 256 px WebP first). Checked by its bytes and size in services/groups/groupLogo.js.
export const groupLogoSchema = Joi.object({
  image: Joi.string().min(20).max(260_000).required(),
});

// Creating a group from an AI draft may also take its Instagram picture as the logo.
export const groupDraftCreateSchema = groupCreateSchema.keys({ useLogo: Joi.boolean() });
