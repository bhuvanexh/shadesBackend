import { makeQueue } from '../config/bull.js';

export const GUEST_CLEANUP_QUEUE = 'guest-cleanup';
export const GUEST_CLEANUP_SCHEDULER_ID = 'guest-cleanup-daily';

const guestCleanupQueue = makeQueue(GUEST_CLEANUP_QUEUE);

/** Daily at 03:30 IST. Idempotent: re-running on every worker boot updates the same scheduler. */
export const scheduleGuestCleanup = () =>
  guestCleanupQueue.upsertJobScheduler(
    GUEST_CLEANUP_SCHEDULER_ID,
    { pattern: '30 3 * * *', tz: 'Asia/Kolkata' },
    { name: 'cleanup', data: {} },
  );

export default guestCleanupQueue;
