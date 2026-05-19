import { makeWorker } from '../config/bull.js';
import UserShade from '../models/UserShade.js';
import * as letterboxd from '../services/external/letterboxd.js';
import shadeDefinitions from '../modules/shades/definitions/index.js';
import { embeddingGenerateQueue } from '../queues/index.js';
import { ANALYSIS_STATUS } from '../constants/statuses.js';

makeWorker('letterboxd-fetch', async (job) => {
  const { userShadeId, url } = job.data;
  const shade = await UserShade.findById(userShadeId);
  if (!shade) throw new Error('UserShade not found');

  await UserShade.updateOne({ _id: userShadeId }, { analysisStatus: ANALYSIS_STATUS.ANALYZING });

  try {
    const username = letterboxd.parseUsername(url);
    const diary = await letterboxd.fetchUserDiary(username);
    const favorites = letterboxd.extractFavorites(diary);

    const data = {
      films: favorites.slice(0, 20),
      genres: ['unknown'],
    };
    const definition = shadeDefinitions.cinema;
    const labelPool = definition.buildLabelPool(data);

    await UserShade.updateOne({ _id: userShadeId }, {
      data,
      labelPool,
      'externalSource.lastFetchedAt': new Date(),
      analysisStatus: ANALYSIS_STATUS.READY,
      analysisError: null,
    });

    await embeddingGenerateQueue.add('embed', { userShadeId });
  } catch (err) {
    await UserShade.updateOne({ _id: userShadeId }, {
      analysisStatus: ANALYSIS_STATUS.FAILED,
      analysisError: err.message,
    });
    throw err;
  }
});
