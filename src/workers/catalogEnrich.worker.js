import { makeWorker } from '../config/bull.js';
import { enrichItems } from '../services/catalog/index.js';
import { CATALOG_ENRICH_QUEUE } from '../queues/catalogEnrich.queue.js';

// Fills genres/tags, year, language and creators for newly picked catalogue items (spec §5.3).
makeWorker(CATALOG_ENRICH_QUEUE, async (job) => {
  const enriched = await enrichItems(job.data.itemIds || []);
  return { enriched };
});
