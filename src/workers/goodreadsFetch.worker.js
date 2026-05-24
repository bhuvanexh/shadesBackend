import { UnrecoverableError } from 'bullmq';
import { makeWorker } from '../config/bull.js';
import UserShade from '../models/UserShade.js';
import * as goodreads from '../services/external/goodreads.js';
import shadeDefinitions from '../modules/shades/definitions/index.js';
import { embeddingGenerateQueue } from '../queues/index.js';
import { ANALYSIS_STATUS } from '../constants/statuses.js';

const NAME = 'goodreads-fetch';

const markFailed = async (userShadeId, message) => {
  if (!userShadeId) return;
  try {
    await UserShade.updateOne(
      { _id: userShadeId },
      { analysisStatus: ANALYSIS_STATUS.FAILED, analysisError: message },
    );
  } catch (writeErr) {
    console.error(`[${NAME}] CRITICAL: could not write failure state for ${userShadeId}:`, writeErr);
  }
};

const worker = makeWorker(NAME, async (job) => {
  console.log(`[${NAME}] processing job ${job.id}`, job.data);
  const { userShadeId, url } = job.data;

  try {
    const shade = await UserShade.findById(userShadeId);
    if (!shade) throw new Error(`UserShade ${userShadeId} not found`);

    await UserShade.updateOne(
      { _id: userShadeId },
      { analysisStatus: ANALYSIS_STATUS.ANALYZING },
    );

    const goodreadsUserId = goodreads.parseUserId(url);
    const items = await goodreads.fetchUserShelf(goodreadsUserId, 'read');
    const books = goodreads.extractTopBooks(items, 20);
    const authors = goodreads.extractTopAuthors(items, 10);

    if (!books.length) {
      throw new Error("Couldn't find any books in that Goodreads feed — try filling manually.");
    }

    const data = { books, authors, genres: ['unknown'] };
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
    console.log(`[${NAME}] done ${job.id}`);
  } catch (err) {
    // Best-effort: PRODUCT.md §6.3 — graceful fallback is the default.
    const status = err?.response?.status;
    const isClientError = typeof status === 'number' && status >= 400 && status < 500;
    let detail = err?.message || 'fetch failed';
    if (status === 404) detail = 'feed not found — check the Goodreads user id.';
    const message = status
      ? `Goodreads fetch failed (HTTP ${status}): ${detail}`
      : `Goodreads fetch failed: ${detail}`;
    console.error(`[${NAME}] failure for ${userShadeId}: ${message}`);
    await markFailed(userShadeId, message);
    if (isClientError) throw new UnrecoverableError(message);
    throw err;
  }
});

worker.on('ready',     ()         => console.log(`[${NAME}] ready — listening for jobs`));
worker.on('active',    (job)      => console.log(`[${NAME}] active: ${job.id}`));
worker.on('completed', (job)      => console.log(`[${NAME}] completed: ${job.id}`));
worker.on('failed',    (job, err) => console.error(`[${NAME}] failed: ${job?.id} ${err?.message || err}`));
worker.on('error',     (err)      => console.error(`[${NAME}] worker error:`, err));

export default worker;
