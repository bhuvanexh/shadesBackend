/*
 * ESM module customization hook for the smoke harness. Substitutes:
 *   - ../src/config/redis.js                → ./mocks/redis.mjs
 *   - ../src/services/geo/geocoding.js      → ./mocks/geocoding.mjs
 *   - bare 'express-rate-limit'             → ./mocks/express-rate-limit.mjs
 *   - bare 'rate-limit-redis'               → ./mocks/rate-limit-redis.mjs
 *
 * Used only by scripts/smoke-auth.js; production code never loads this.
 */
import { pathToFileURL } from 'node:url';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const mockUrl = (rel) => pathToFileURL(join(__dirname, 'mocks', rel)).href;

const MOCKS = {
  'express-rate-limit': mockUrl('express-rate-limit.mjs'),
  'rate-limit-redis': mockUrl('rate-limit-redis.mjs'),
};

const PATH_MOCKS = [
  { suffix: '/src/config/redis.js', url: mockUrl('redis.mjs') },
  { suffix: '/src/services/geo/geocoding.js', url: mockUrl('geocoding.mjs') },
  { suffix: '/src/queues/index.js', url: mockUrl('queues.mjs') },
  { suffix: '/src/services/embedding/index.js', url: mockUrl('embedding.mjs') },
];

export async function resolve(specifier, context, next) {
  if (MOCKS[specifier]) {
    return { url: MOCKS[specifier], shortCircuit: true, format: 'module' };
  }
  const resolved = await next(specifier, context);
  const url = (resolved.url || '').replace(/\\/g, '/');
  for (const { suffix, url: mockedUrl } of PATH_MOCKS) {
    if (url.endsWith(suffix)) {
      return { url: mockedUrl, shortCircuit: true, format: 'module' };
    }
  }
  return resolved;
}
