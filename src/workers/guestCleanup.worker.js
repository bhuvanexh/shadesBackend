import { makeWorker } from '../config/bull.js';
import { cleanupInactiveGuests } from '../services/users/accountDeletion.js';
import { GUEST_CLEANUP_QUEUE } from '../queues/guestCleanup.queue.js';

// Deletes guests inactive for 90 days (spec §4.2). The logic lives in accountDeletion.js so it
// is tested without Redis.
makeWorker(GUEST_CLEANUP_QUEUE, async (job) => {
  const removed = await cleanupInactiveGuests();
  console.log(`[${GUEST_CLEANUP_QUEUE}] job ${job.id}: removed ${removed} inactive guest(s)`);
  return { removed };
});
