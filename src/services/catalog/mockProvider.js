// Offline catalogue for tests and development without network (CATALOG_PROVIDER_MOCK=true).
// Serves scripts/fixtures/catalog.json, which scripts/build-catalog-fixtures.js fills from the
// real providers once, so mock items have real provider ids.
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { normalizeText } from './normalize.js';

const FIXTURES = join(
  dirname(fileURLToPath(import.meta.url)),
  '../../../scripts/fixtures/catalog.json',
);

let items = null;
const load = () => {
  if (items) return items;
  items = existsSync(FIXTURES) ? JSON.parse(readFileSync(FIXTURES, 'utf8')).items || [] : [];
  return items;
};

export const kinds = ['artist', 'album', 'song', 'film', 'director', 'book', 'author'];

export const search = async (kind, q) => {
  const needle = normalizeText(q);
  return load()
    .filter((item) => item.kind === kind)
    .filter((item) =>
      normalizeText(
        `${item.title} ${item.subtitle} ${(item.creatorNames || []).join(' ')}`,
      ).includes(needle),
    )
    .slice(0, 8);
};

export const lookup = async (kind, id) =>
  load().find((item) => item.kind === kind && item.providerId === id) || null;

/** Test hook: replace the fixture set. */
export const __setFixtures = (next) => {
  items = next;
};
