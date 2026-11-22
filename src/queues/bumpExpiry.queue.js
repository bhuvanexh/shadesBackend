import { makeQueue } from '../config/bull.js';

export const BUMP_EXPIRY_QUEUE = 'bump-expiry';
export const BUMP_EXPIRY_SCHEDULER_ID = 'bump-expiry-daily';

const bumpExpiryQueue = makeQueue(BUMP_EXPIRY_QUEUE);

/** Daily at 03:45 IST. Reads also treat bumps older than 30 days as expired, so this is tidy-up. */
export const scheduleBumpExpiry = () =>
  bumpExpiryQueue.upsertJobScheduler(
    BUMP_EXPIRY_SCHEDULER_ID,
    { pattern: '45 3 * * *', tz: 'Asia/Kolkata' },
    { name: 'expire', data: {} },
  );

export default bumpExpiryQueue;
