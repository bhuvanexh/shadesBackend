import UserShade from '../../models/UserShade.js';
import User from '../../models/User.js';
import ApiError from '../../utils/ApiError.js';
import shadeDefinitions from './definitions/index.js';
import {
  spotifyAnalysisQueue,
  letterboxdFetchQueue,
  goodreadsFetchQueue,
  embeddingGenerateQueue,
} from '../../queues/index.js';
import embeddingService from '../../services/embedding/index.js';
import { ANALYSIS_STATUS } from '../../constants/statuses.js';

const queueByLink = {
  'spotify-playlist': spotifyAnalysisQueue,
  'letterboxd': letterboxdFetchQueue,
  'goodreads': goodreadsFetchQueue,
};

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
  aiMatchEnabled: def.aiMatchEnabled,
});

export const listDefinitions = () =>
  Object.values(shadeDefinitions).map(definitionSummary);

export const getMyShades = async (userId) => {
  const shades = await UserShade.find({ userId }).select('-embedding').lean();
  return shades;
};

export const fillShade = async (userId, shadeId, data) => {
  const definition = shadeDefinitions[shadeId];
  if (!definition) throw new ApiError(400, 'Unknown shade');

  const { error, value } = definition.schema.validate(data, { abortEarly: false, stripUnknown: true });
  if (error) throw new ApiError(400, 'Validation failed', error.details.map((d) => d.message));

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

export const fillFromLink = async (userId, shadeId, url) => {
  const definition = shadeDefinitions[shadeId];
  if (!definition) throw new ApiError(400, 'Unknown shade');
  if (!definition.hasExternalLink) {
    throw new ApiError(400, 'Shade does not support external links');
  }

  const queue = queueByLink[definition.externalLinkType];
  if (!queue) throw new ApiError(500, 'No queue registered for this external source');

  const shade = await UserShade.findOneAndUpdate(
    { userId, shade: shadeId },
    {
      externalSource: { type: definition.externalLinkType, url },
      analysisStatus: ANALYSIS_STATUS.PENDING,
      analysisError: null,
      $setOnInsert: { data: {}, labelPool: [] },
    },
    { new: true, upsert: true, setDefaultsOnInsert: true },
  );

  await User.updateOne({ _id: userId }, { $addToSet: { unlockedShades: shadeId } });

  const job = await queue.add('analyze', { userShadeId: shade._id.toString(), url });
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

  const { error, value } = definition.schema.validate(data, { abortEarly: false, stripUnknown: true });
  if (error) throw new ApiError(400, 'Validation failed', error.details.map((d) => d.message));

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
