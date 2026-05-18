import Joi from 'joi';

export default {
  id: 'music',
  name: 'Music',
  hasExternalLink: true,
  externalLinkType: 'spotify-playlist',
  aiMatchEnabled: true,

  schema: Joi.object({
    artists: Joi.array().items(Joi.string().max(100)).min(1).required(),
    songs: Joi.array().items(Joi.string().max(150)).max(20).optional(),
    genres: Joi.array().items(Joi.string().max(50)).min(1).required(),
    moodDescription: Joi.string().max(200).allow('').optional(),
  }),

  buildEmbeddingText(data) {
    return [
      ...(data.artists || []),
      ...(data.genres || []),
      data.moodDescription || '',
    ].filter(Boolean).join(' • ');
  },

  buildLabelPool(data) {
    return (data.artists || []).slice(0, 10);
  },
};
