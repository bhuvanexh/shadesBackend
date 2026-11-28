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

// Test hooks for the live fallback (spec §5.5): how often search ran, and making it fail or lag.
export const searchStats = { calls: 0 };
let behaviour = { fail: false, delayMs: 0, busyTimes: 0 };
export const __setSearchBehaviour = (next = {}) => {
  behaviour = { fail: false, delayMs: 0, busyTimes: 0, ...next };
  searchStats.calls = 0;
};

export const search = async (kind, q) => {
  searchStats.calls += 1;
  if (behaviour.delayMs) await new Promise((resolve) => setTimeout(resolve, behaviour.delayMs));
  if (behaviour.fail) throw new Error('mock provider down');
  if (behaviour.busyTimes > 0) {
    behaviour.busyTimes -= 1;
    throw Object.assign(new Error('MusicBrainz is busy'), { code: 'CATALOG_BUSY' });
  }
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

// Weekly new-release check (spec §5.5): { [artistMbid]: [album hits] } set by tests.
let recent = {};
export const __setRecentReleases = (next = {}) => {
  recent = next;
};
export const recentReleaseGroups = async (artistMbid) => recent[artistMbid] || [];

export const searchTitleArtist = async (kind, title, artist) =>
  (await search(kind, title)).filter((item) =>
    normalizeText((item.creatorNames || []).join(' ')).includes(normalizeText(artist)),
  );
