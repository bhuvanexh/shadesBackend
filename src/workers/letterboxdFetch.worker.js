import { UnrecoverableError } from 'bullmq';
import { makeWorker } from '../config/bull.js';
import UserShade from '../models/UserShade.js';
import * as letterboxd from '../services/external/letterboxd.js';
import * as tmdb from '../services/external/tmdb.js';
import shadeDefinitions from '../modules/shades/definitions/index.js';
import { embeddingGenerateQueue } from '../queues/index.js';
import { ANALYSIS_STATUS } from '../constants/statuses.js';

const NAME = 'letterboxd-fetch';
const FILM_DISPLAY_CAP = 20;

const markFailed = async (userShadeId, message) => {
  if (!userShadeId) return;
  try {
    await UserShade.updateOne(
      { _id: userShadeId },
      { analysisStatus: ANALYSIS_STATUS.FAILED, analysisError: message },
    );
  } catch (writeErr) {
    console.error(
      `[${NAME}] CRITICAL: could not write failure state for ${userShadeId}:`,
      writeErr,
    );
  }
};

const worker = makeWorker(NAME, async (job) => {
  console.log(`[${NAME}] processing job ${job.id}`, job.data);
  // The service layer passes the username explicitly. Older queued jobs may
  // still hold `url` — fall back to parseUsername which strips the
  // `letterboxd.com/<user>/` shell.
  const { userShadeId, username: rawUsername, url } = job.data;
  const username = letterboxd.parseUsername(rawUsername || url || '');

  try {
    const shade = await UserShade.findById(userShadeId);
    if (!shade) throw new Error(`UserShade ${userShadeId} not found`);

    await UserShade.updateOne({ _id: userShadeId }, { analysisStatus: ANALYSIS_STATUS.ANALYZING });

    const diary = await letterboxd.fetchUserDiary(username);
    const favorites = letterboxd.extractFavorites(diary).slice(0, FILM_DISPLAY_CAP);

    // TMDb genre enrichment. Letterboxd RSS doesn't expose genre, so we look
    // each film up by title+year and union the genres. If TMDb is misconfig'd
    // or rate-limited, we degrade gracefully to an empty array — the user
    // can fill genres manually in the review step rather than the whole
    // shade failing.
    let genres = [];
    try {
      const enrichment = await tmdb.enrichFilmsWithGenres(favorites);
      genres = enrichment.genres;
    } catch (enrichErr) {
      console.warn(
        `[${NAME}] TMDb enrichment failed, continuing with empty genres: ${enrichErr?.message}`,
      );
    }

    const filmStrings = favorites.map((f) => (f.year ? `${f.title} (${f.year})` : f.title));

    const data = {
      films: filmStrings,
      genres: genres.length ? genres : [],
    };
    const definition = shadeDefinitions.cinema;
    const labelPool = definition.buildLabelPool(data);

    await UserShade.updateOne(
      { _id: userShadeId },
      {
        data,
        labelPool,
        'externalSource.lastFetchedAt': new Date(),
        analysisStatus: ANALYSIS_STATUS.READY,
        analysisError: null,
      },
    );

    await embeddingGenerateQueue.add('embed', { userShadeId });
    console.log(`[${NAME}] done ${job.id}`);
  } catch (err) {
    const status = err?.response?.status;
    const isClientError = typeof status === 'number' && status >= 400 && status < 500;
    let detail = err?.message || 'fetch failed';
    if (status === 404) detail = 'user not found — check the Letterboxd username.';
    const message = status
      ? `Letterboxd fetch failed (HTTP ${status}): ${detail}`
      : `Letterboxd fetch failed: ${detail}`;
    console.error(`[${NAME}] failure for ${userShadeId}: ${message}`);
    await markFailed(userShadeId, message);
    if (isClientError) throw new UnrecoverableError(message);
    throw err;
  }
});

worker.on('ready', () => console.log(`[${NAME}] ready — listening for jobs`));
worker.on('active', (job) => console.log(`[${NAME}] active: ${job.id}`));
worker.on('completed', (job) => console.log(`[${NAME}] completed: ${job.id}`));
worker.on('failed', (job, err) =>
  console.error(`[${NAME}] failed: ${job?.id} ${err?.message || err}`),
);
worker.on('error', (err) => console.error(`[${NAME}] worker error:`, err));

export default worker;
