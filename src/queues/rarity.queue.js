import { makeQueue } from '../config/bull.js';

export const RARITY_QUEUE = 'rarity-recompute';
export const RARITY_SCHEDULER_ID = 'rarity-hourly';

const rarityQueue = makeQueue(RARITY_QUEUE);

/** Hourly (spec §6.3). Development computes on demand with a 1-hour cache instead. */
export const scheduleRarity = () =>
  rarityQueue.upsertJobScheduler(
    RARITY_SCHEDULER_ID,
    { pattern: '5 * * * *', tz: 'Asia/Kolkata' },
    { name: 'recompute', data: {} },
  );

export default rarityQueue;
