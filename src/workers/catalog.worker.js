import { makeWorker } from '../config/bull.js';
import { CATALOG_QUEUE } from '../queues/catalog.queue.js';
import { runCatalogJob } from '../services/catalog/jobs.js';

// Catalogue upkeep (spec §5.5): import, nightly reconcile, trending, weekly refresh and releases.
makeWorker(CATALOG_QUEUE, async (job) => {
  try {
    const result = await runCatalogJob(job.name, job.data || {});
    console.log(`[${CATALOG_QUEUE}] ${job.name} ${job.id}: ${JSON.stringify(result)}`);
    return result;
  } catch (err) {
    // Another run (script, admin "run now") holds the lock: nothing to retry.
    if (err.code === 'JOB_BUSY') return { skipped: 'busy' };
    throw err;
  }
});
