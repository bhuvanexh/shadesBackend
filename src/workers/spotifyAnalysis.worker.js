import { makeWorker } from '../config/bull.js';
import UserShade from '../models/UserShade.js';
import * as spotify from '../services/external/spotify.js';
import shadeDefinitions from '../modules/shades/definitions/index.js';
import { embeddingGenerateQueue } from '../queues/index.js';
import { ANALYSIS_STATUS } from '../constants/statuses.js';

makeWorker('spotify-analysis', async (job) => {
  const { userShadeId, url } = job.data;
  const shade = await UserShade.findById(userShadeId);
  if (!shade) throw new Error('UserShade not found');

  await UserShade.updateOne({ _id: userShadeId }, { analysisStatus: ANALYSIS_STATUS.ANALYZING });

  try {
    const playlistId = spotify.parsePlaylistId(url);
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
  } catch (err) {
    await UserShade.updateOne({ _id: userShadeId }, {
      analysisStatus: ANALYSIS_STATUS.FAILED,
      analysisError: err.message,
    });
    throw err;
  }
});
