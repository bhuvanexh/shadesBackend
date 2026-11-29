// One entry point for every catalogue job (spec §5.5), used by the worker, the admin "run now"
// and `npm run catalog:*`.
import { runImport } from './importer.js';
import { runReconcile } from './reconcile.js';
import { checkNewReleases, recountTrending, refreshPopularity } from './freshness.js';
import { refreshIndiaCharts } from './charts.js';
import { refreshCore, runCore } from './core.js';

export const CATALOG_JOBS = [
  'import',
  'reconcile',
  'trending',
  'refresh',
  'releases',
  'charts',
  'core',
  'core-refresh',
];

export const runCatalogJob = (name, options = {}) => {
  switch (name) {
    case 'import':
      return runImport(options);
    case 'reconcile':
      return runReconcile(options);
    case 'trending':
      return recountTrending(options);
    case 'refresh':
      return refreshPopularity(options);
    case 'releases':
      return checkNewReleases(options);
    case 'charts':
      return refreshIndiaCharts(options);
    case 'core':
      return runCore(options);
    case 'core-refresh':
      return refreshCore(options);
    default:
      throw new Error(`Unknown catalogue job: ${name}`);
  }
};
