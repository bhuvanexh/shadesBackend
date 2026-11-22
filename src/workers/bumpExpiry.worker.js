import { makeWorker } from '../config/bull.js';
import { expireStale } from '../modules/fistbumps/fistbump.service.js';
import { BUMP_EXPIRY_QUEUE } from '../queues/bumpExpiry.queue.js';

// Pending fist bumps expire after 30 days (spec §9). Logic in fistbump.service.js, tested without Redis.
makeWorker(BUMP_EXPIRY_QUEUE, async (job) => {
  const expired = await expireStale();
  console.log(`[${BUMP_EXPIRY_QUEUE}] job ${job.id}: expired ${expired} fist bump(s)`);
  return { expired };
});
