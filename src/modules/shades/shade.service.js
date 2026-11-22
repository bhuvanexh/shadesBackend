import UserShade from '../../models/UserShade.js';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import redis from '../../config/redis.js';
import shadeDefinitions from './definitions/index.js';
import {
  letterboxdFetchQueue,
  goodreadsFetchQueue,
  embeddingGenerateQueue,
} from '../../queues/index.js';
import embeddingService from '../../services/embedding/index.js';
import * as spotifyService from '../../services/external/spotify.js';
import { ANALYSIS_STATUS } from '../../constants/statuses.js';

// No spotify-playlist entry — Music is manual-fill only since Spotify's
// Nov 2024 / Feb 2026 Web API restrictions blocked /v1/playlists/* for new
// Client Credentials apps. See definitions/music.js.
const queueByLink = {
  letterboxd: letterboxdFetchQueue,
  goodreads: goodreadsFetchQueue,
};

const ARTIST_SEARCH_CACHE_TTL_SEC = 60 * 60; // 1 hour

const stripEmbedding = (doc) => {
  const obj = doc.toObject ? doc.toObject() : { ...doc };
  delete obj.embedding;
  return obj;
};

const definitionSummary = (def) => ({
  id: def.id,
  name: def.name,
  hasExternalLink: def.hasExternalLink,
  externalLinkType: def.externalLinkType,
  linkInputField: def.linkInputField,
  aiMatchEnabled: def.aiMatchEnabled,
});

export const listDefinitions = () => Object.values(shadeDefinitions).map(definitionSummary);

export const getMyShades = async (userId) => {
  const shades = await UserShade.find({ userId }).select('-embedding').lean();
  return shades;
};

export const fillShade = async (userId, shadeId, data) => {
  const definition = shadeDefinitions[shadeId];
  if (!definition) throw new ApiError(400, 'Unknown shade');

  const { error, value } = definition.schema.validate(data, {
    abortEarly: false,
    stripUnknown: true,
  });
  if (error)
    throw new ApiError(
      400,
      'Validation failed',
      error.details.map((d) => d.message),
    );

  const labelPool = definition.buildLabelPool(value);
  const embeddingText = definition.buildEmbeddingText(value);
  const embedding = await embeddingService.embed(embeddingText);

  const shade = await UserShade.findOneAndUpdate(
    { userId, shade: shadeId },
    {
      data: value,
      labelPool,
      embedding,
      analysisStatus: ANALYSIS_STATUS.READY,
      analysisError: null,
    },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );

  await User.updateOne({ _id: userId }, { $addToSet: { unlockedShades: shadeId } });

  return stripEmbedding(shade);
};

// fillFromLink accepts the controller's normalized `{ field, value }` —
// `field` matches the shade definition's `linkInputField` (e.g. 'username'
// for cinema, 'url' for books). We persist a canonical `externalSource.url`
// (the full RSS feed URL) so the model stays consistent across shades; for
// cinema we also stash the raw `handle` for re-fetch convenience.
export const fillFromLink = async (userId, shadeId, { field, value }) => {
  const definition = shadeDefinitions[shadeId];
  if (!definition) throw new ApiError(400, 'Unknown shade');
  if (!definition.hasExternalLink) {
    const msg =
      shadeId === 'music'
        ? 'Music no longer supports playlist links. Fill it manually — the artist field has Spotify autocomplete.'
        : 'This shade does not support link analysis. Fill it manually.';
    throw new ApiError(400, msg);
  }

  const queue = queueByLink[definition.externalLinkType];
  if (!queue) throw new ApiError(500, 'No queue registered for this external source');

  // Build canonical externalSource + per-shade worker payload.
  let externalSource;
  let jobPayload;
  if (shadeId === 'cinema') {
    const username = String(value || '').trim();
    externalSource = {
      type: definition.externalLinkType,
      url: `https://letterboxd.com/${username}/rss/`,
      handle: username,
    };
    jobPayload = { username };
  } else {
    // Default: store the URL as-is, forward as `{ url }` to the worker.
    externalSource = { type: definition.externalLinkType, url: value };
    jobPayload = { url: value };
  }

  const shade = await UserShade.findOneAndUpdate(
    { userId, shade: shadeId },
    {
      externalSource,
      analysisStatus: ANALYSIS_STATUS.PENDING,
      analysisError: null,
      $setOnInsert: { data: {}, labelPool: [] },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );

  await User.updateOne({ _id: userId }, { $addToSet: { unlockedShades: shadeId } });

  const job = await queue.add('analyze', { userShadeId: shade._id.toString(), ...jobPayload });
  console.log(
    `[${queue.name}] enqueued job ${job.id} for UserShade ${shade._id} (next line should appear on the worker terminal)`,
  );

  return { jobId: shade._id.toString(), status: ANALYSIS_STATUS.PENDING };
};

export const getAnalysisStatus = async (userId, shadeId) => {
  const shade = await UserShade.findOne({ userId, shade: shadeId })
    .select('analysisStatus analysisError externalSource.lastFetchedAt updatedAt')
    .lean();
  if (!shade) throw new ApiError(404, 'Shade not found');
  return {
    shade: shadeId,
    analysisStatus: shade.analysisStatus,
    analysisError: shade.analysisError || null,
    lastFetchedAt: shade.externalSource?.lastFetchedAt || null,
    updatedAt: shade.updatedAt,
  };
};

export const updateShade = async (userId, shadeId, data) => {
  const definition = shadeDefinitions[shadeId];
  if (!definition) throw new ApiError(400, 'Unknown shade');
  const existing = await UserShade.findOne({ userId, shade: shadeId });
  if (!existing) throw new ApiError(404, 'Shade not found');

  const { error, value } = definition.schema.validate(data, {
    abortEarly: false,
    stripUnknown: true,
  });
  if (error)
    throw new ApiError(
      400,
      'Validation failed',
      error.details.map((d) => d.message),
    );

  existing.data = value;
  existing.labelPool = definition.buildLabelPool(value);
  existing.analysisStatus = ANALYSIS_STATUS.READY;
  existing.analysisError = null;
  await existing.save();

  // Re-embed asynchronously
  await embeddingGenerateQueue.add('embed', { userShadeId: existing._id.toString() });

  return stripEmbedding(existing);
};

export const deleteShade = async (userId, shadeId) => {
  const result = await UserShade.deleteOne({ userId, shade: shadeId });
  if (!result.deletedCount) throw new ApiError(404, 'Shade not found');
  await User.updateOne({ _id: userId }, { $pull: { unlockedShades: shadeId } });
};

// Powers the Music shade's "Top artists" autocomplete. Strips Spotify's
// verbose artist object down to what the frontend renders. Cached in Redis
// for an hour per query — the same handful of popular searches account for
// most traffic, and Spotify rate-limits us shared across the platform.
export const searchArtists = async (q) => {
  const term = String(q || '').trim();
  if (term.length < 2) return [];

  const cacheKey = `spotify:artist-search:${term.toLowerCase()}`;
  const cached = await redis.get(cacheKey);
  if (cached) return JSON.parse(cached);

  const items = await spotifyService.searchArtists(term);
  const stripped = items.map((a) => ({
    id: a.id,
    name: a.name,
    genres: a.genres || [],
    image: a.images?.[2]?.url || a.images?.[1]?.url || a.images?.[0]?.url || null,
  }));

  await redis.set(cacheKey, JSON.stringify(stripped), 'EX', ARTIST_SEARCH_CACHE_TTL_SEC);
  return stripped;
};
