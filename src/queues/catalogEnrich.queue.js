import { makeQueue } from '../config/bull.js';

export const CATALOG_ENRICH_QUEUE = 'catalog-enrich';

export default makeQueue(CATALOG_ENRICH_QUEUE);
