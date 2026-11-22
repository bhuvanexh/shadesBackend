import Joi from 'joi';

export default {
  id: 'hobbies',
  name: 'Hobbies & Travel',
  hasExternalLink: false,
  externalLinkType: null,
  aiMatchEnabled: false,

  schema: Joi.object({
    hobbies: Joi.array().items(Joi.string().max(80)).min(1).required(),
    placesVisited: Joi.array().items(Joi.string().max(120)).max(100).optional(),
    bucketList: Joi.array().items(Joi.string().max(120)).max(100).optional(),
    oneLiner: Joi.string().max(200).allow('').optional(),
  }),

  buildEmbeddingText(data) {
    return [
      ...(data.hobbies || []),
      ...(data.placesVisited || []),
      ...(data.bucketList || []),
      data.oneLiner || '',
    ]
      .filter(Boolean)
      .join(' • ');
  },

  buildLabelPool(data) {
    return (data.hobbies || []).slice(0, 10);
  },
};
