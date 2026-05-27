import Joi from 'joi';

export default {
  id: 'books',
  name: 'Books',
  hasExternalLink: true,
  externalLinkType: 'goodreads',
  // Books still accepts a Goodreads RSS URL (the path includes a numeric
  // user id that can't be inferred from a handle alone).
  linkInputField: 'url',
  aiMatchEnabled: true,

  schema: Joi.object({
    books: Joi.array().items(Joi.string().max(200)).min(1).required(),
    authors: Joi.array().items(Joi.string().max(150)).max(20).optional(),
    genres: Joi.array().items(Joi.string().max(50)).min(1).required(),
    currentlyReading: Joi.string().max(200).allow('').optional(),
  }),

  buildEmbeddingText(data) {
    return [
      ...(data.books || []),
      ...(data.authors || []),
      ...(data.genres || []),
    ].filter(Boolean).join(' • ');
  },

  buildLabelPool(data) {
    return (data.books || []).slice(0, 10);
  },
};
