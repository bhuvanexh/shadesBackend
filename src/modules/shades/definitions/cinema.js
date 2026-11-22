import Joi from 'joi';

export default {
  id: 'cinema',
  name: 'Cinema',
  hasExternalLink: true,
  externalLinkType: 'letterboxd',
  // The link drop endpoint accepts `{ username }` for cinema (not a URL).
  // The controller looks at this field name to know what to validate.
  linkInputField: 'username',
  aiMatchEnabled: true,

  schema: Joi.object({
    films: Joi.array().items(Joi.string().max(200)).min(1).required(),
    directors: Joi.array().items(Joi.string().max(150)).max(20).optional(),
    genres: Joi.array().items(Joi.string().max(50)).min(1).required(),
    line: Joi.string().max(200).allow('').optional(),
  }),

  buildEmbeddingText(data) {
    return [
      ...(data.films || []),
      ...(data.directors || []),
      ...(data.genres || []),
      data.line || '',
    ]
      .filter(Boolean)
      .join(' • ');
  },

  buildLabelPool(data) {
    return (data.films || []).slice(0, 10);
  },
};
