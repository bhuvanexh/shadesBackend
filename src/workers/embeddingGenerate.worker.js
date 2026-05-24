import { makeWorker } from '../config/bull.js';
import UserShade from '../models/UserShade.js';
import shadeDefinitions from '../modules/shades/definitions/index.js';
import embeddingService from '../services/embedding/index.js';

const NAME = 'embedding-generate';

const worker = makeWorker(NAME, async (job) => {
  console.log(`[${NAME}] processing job ${job.id}`, job.data);
  const { userShadeId } = job.data;
  try {
    const shade = await UserShade.findById(userShadeId);
    if (!shade) throw new Error(`UserShade ${userShadeId} not found`);

    const definition = shadeDefinitions[shade.shade];
    if (!definition) throw new Error(`Unknown shade: ${shade.shade}`);

    const text = definition.buildEmbeddingText(shade.data);
    const embedding = await embeddingService.embed(text);

    await UserShade.updateOne({ _id: userShadeId }, { embedding });
    console.log(`[${NAME}] done ${job.id}`);
  } catch (err) {
    const status = err?.response?.status;
    const detail = err?.message || 'embedding generation failed';
    const message = status
      ? `Embedding generation failed (HTTP ${status}): ${detail}`
      : `Embedding generation failed: ${detail}`;
    console.error(`[${NAME}] failure for ${userShadeId}: ${message}`);
    // Don't overwrite the shade's data — only record the error. The user's
    // filled data is already saved; AI Match just won't have a vector for
    // them until this re-runs.
    try {
      await UserShade.updateOne({ _id: userShadeId }, { analysisError: message });
    } catch (writeErr) {
      console.error(`[${NAME}] could not persist analysisError for ${userShadeId}:`, writeErr);
    }
    throw err;
  }
});

worker.on('ready',     ()         => console.log(`[${NAME}] ready — listening for jobs`));
worker.on('active',    (job)      => console.log(`[${NAME}] active: ${job.id}`));
worker.on('completed', (job)      => console.log(`[${NAME}] completed: ${job.id}`));
worker.on('failed',    (job, err) => console.error(`[${NAME}] failed: ${job?.id} ${err?.message || err}`));
worker.on('error',     (err)      => console.error(`[${NAME}] worker error:`, err));

export default worker;
