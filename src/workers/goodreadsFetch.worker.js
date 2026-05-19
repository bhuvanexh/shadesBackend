import { makeWorker } from '../config/bull.js';
import UserShade from '../models/UserShade.js';
import * as goodreads from '../services/external/goodreads.js';
import shadeDefinitions from '../modules/shades/definitions/index.js';
import { embeddingGenerateQueue } from '../queues/index.js';
import { ANALYSIS_STATUS } from '../constants/statuses.js';

makeWorker('goodreads-fetch', async (job) => {
  const { userShadeId, url } = job.data;
  const shade = await UserShade.findById(userShadeId);
  if (!shade) throw new Error('UserShade not found');

  await UserShade.updateOne({ _id: userShadeId }, { analysisStatus: ANALYSIS_STATUS.ANALYZING });

  try {
    const goodreadsUserId = goodreads.parseUserId(url);
    const items = await goodreads.fetchUserShelf(goodreadsUserId, 'read');
    const books = goodreads.extractTopBooks(items, 20);
    const authors = goodreads.extractTopAuthors(items, 10);

    if (!books.length) {
      throw new Error("Couldn't find any books in that Goodreads feed — try filling manually.");
    }

    const data = {
      books,
      authors,
      genres: ['unknown'],
    };
    const definition = shadeDefinitions.books;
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
    // Best-effort: PRODUCT.md §6.3 — graceful fallback is the default.
    await UserShade.updateOne({ _id: userShadeId }, {
      analysisStatus: ANALYSIS_STATUS.FAILED,
      analysisError: err.message,
    });
    throw err;
  }
});
