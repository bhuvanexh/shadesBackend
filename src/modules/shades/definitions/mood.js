import Joi from 'joi';

export default {
  id: 'mood',
  name: 'Mood',
  hasExternalLink: false,
  externalLinkType: null,
  aiMatchEnabled: false,

  schema: Joi.object({
    mood: Joi.string().trim().min(1).max(50).required(),
    description: Joi.string().max(200).allow('').optional(),
  }),

  buildEmbeddingText(data) {
    return [data.mood || '', data.description || ''].filter(Boolean).join(' • ');
  },

  buildLabelPool(data) {
    return data.mood ? [data.mood] : [];
  },
};
