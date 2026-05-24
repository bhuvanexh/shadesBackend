import Joi from 'joi';

export default {
  id: 'music',
  name: 'Music',
  // Manual fill only. The Spotify playlist URL flow was retired in 2026
  // because /v1/playlists/* is restricted for new Client Credentials apps.
  // See docs/PRODUCT.md §5.1 + §6.1. The Music fill form still uses Spotify
  // (search-artists endpoint) for autocomplete — that path stays open.
  hasExternalLink: false,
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
