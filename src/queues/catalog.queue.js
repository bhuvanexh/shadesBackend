import { makeQueue } from '../config/bull.js';

// Catalogue upkeep (spec §5.5). One queue, one job name per task. Times are IST.
export const CATALOG_QUEUE = 'catalog-maintenance';

export const CATALOG_SCHEDULES = Object.freeze({
  charts: '45 2 * * *', // daily 02:45: Apple's India chart, before trending
  trending: '5 3 * * *', // daily 03:05
  reconcile: '15 3 * * *', // nightly 03:15
  releases: '0 2 * * 6', // Saturdays 02:00
  refresh: '30 4 * * 0', // Sundays 04:30
  'core-refresh': '30 5 * * 0', // Sundays 05:30: new releases by the core artists
  import: '*/30 * * * *', // every 30 min until the target is reached (only when enabled)
});

const catalogQueue = makeQueue(CATALOG_QUEUE);

export const scheduleCatalog = async ({ importEnabled = false } = {}) => {
  for (const [name, pattern] of Object.entries(CATALOG_SCHEDULES)) {
    const id = `catalog-${name}`;
    if (name === 'import' && !importEnabled) {
      await catalogQueue.removeJobScheduler(id);
      continue;
    }
    await catalogQueue.upsertJobScheduler(id, { pattern, tz: 'Asia/Kolkata' }, { name, data: {} });
  }
};

export default catalogQueue;
