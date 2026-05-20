import { makeWorker } from '../config/bull.js';
import UserShade from '../models/UserShade.js';
import * as spotify from '../services/external/spotify.js';
import shadeDefinitions from '../modules/shades/definitions/index.js';
import { embeddingGenerateQueue } from '../queues/index.js';
import { ANALYSIS_STATUS } from '../constants/statuses.js';

const NAME = 'spotify-analysis';

// Mark failure on the UserShade record. MUST succeed before we rethrow,
// otherwise the frontend polls forever waiting for a status that never lands.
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

    const playlistId = spotify.parsePlaylistId(url); // throws on bad URL
    const tracks = await spotify.fetchPlaylistTracks(playlistId);

    const artistIds = [...new Set(tracks.flatMap((t) => t.artists.map((a) => a.id)).filter(Boolean))];
    const artists = artistIds.length ? await spotify.fetchArtists(artistIds) : [];

    const artistNames = artists.map((a) => a.name);
    const allGenres = artists.flatMap((a) => a.genres || []);
    const genreCounts = {};
    allGenres.forEach((g) => { genreCounts[g] = (genreCounts[g] || 0) + 1; });
    const topGenres = Object.entries(genreCounts)
      .sort(([, a], [, b]) => b - a)
      .slice(0, 8)
      .map(([g]) => g);

    const data = {
      artists: artistNames.slice(0, 20),
      genres: topGenres.length ? topGenres : ['unknown'],
    };
    const definition = shadeDefinitions.music;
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
    const message = err?.message || 'Spotify analysis failed';
    console.error(`[${NAME}] failure for ${userShadeId}:`, message);
    await markFailed(userShadeId, message);
    throw err;
  }
});

worker.on('ready',     ()         => console.log(`[${NAME}] ready — listening for jobs`));
worker.on('active',    (job)      => console.log(`[${NAME}] active: ${job.id}`));
worker.on('completed', (job)      => console.log(`[${NAME}] completed: ${job.id}`));
worker.on('failed',    (job, err) => console.error(`[${NAME}] failed: ${job?.id} ${err?.message || err}`));
worker.on('error',     (err)      => console.error(`[${NAME}] worker error:`, err));

export default worker;
