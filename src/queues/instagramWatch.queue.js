import { makeQueue } from '../config/bull.js';

// Instagram watching (Phase 32): checks at 09:00, 14:00 and 20:00 IST, group scans on demand, and a
// daily sweep of drafts whose date has passed.
export const INSTAGRAM_QUEUE = 'instagram-watch';

const instagramWatchQueue = makeQueue(INSTAGRAM_QUEUE);

export const scheduleInstagramWatch = async () => {
  await instagramWatchQueue.upsertJobScheduler(
    'instagram-checks',
    { pattern: '0 9,14,20 * * *', tz: 'Asia/Kolkata' },
    { name: 'check-all', data: {} },
  );
  await instagramWatchQueue.upsertJobScheduler(
    'drafts-expire',
    { pattern: '15 4 * * *', tz: 'Asia/Kolkata' },
    { name: 'expire-drafts', data: {} },
  );
};

export default instagramWatchQueue;
