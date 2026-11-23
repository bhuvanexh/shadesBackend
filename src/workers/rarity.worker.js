import { makeWorker } from '../config/bull.js';
import { recomputeRarity } from '../services/rarity/index.js';
import { RARITY_QUEUE } from '../queues/rarity.queue.js';

// Shade-card rarity percentiles, recomputed hourly (spec §6.3).
makeWorker(RARITY_QUEUE, async (job) => {
  const result = await recomputeRarity();
  const summary = Object.entries(result)
    .map(([shade, r]) => `${shade}:${r.N}`)
    .join(' ');
  console.log(`[${RARITY_QUEUE}] job ${job.id}: ${summary}`);
  return { shades: Object.keys(result).length };
});
