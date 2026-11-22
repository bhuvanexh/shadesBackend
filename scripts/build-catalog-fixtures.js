// Resolve the curated list in scripts/fixtures/catalog-queries.js through the REAL providers
// (MusicBrainz, TMDb, Open Library) once, and write scripts/fixtures/catalog.json. The demo seed
// and the tests read that file, so they never call external APIs (spec Phase 2).
//
// Needs network, TMDB_ACCESS_TOKEN and CATALOG_CONTACT. Paced to the providers' limits; takes a
// few minutes because MusicBrainz allows about one request per second.
//
// Run: node scripts/build-catalog-fixtures.js            (rebuild everything)
//      node scripts/build-catalog-fixtures.js --missing  (keep catalog.json, fetch only what's absent)
import 'dotenv/config';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import * as musicbrainz from '../src/services/catalog/musicbrainz.js';
import * as tmdb from '../src/services/catalog/tmdb.js';
import * as openlibrary from '../src/services/catalog/openlibrary.js';
import { normalizeText, songTitleKey } from '../src/services/catalog/normalize.js';
import {
  ALBUMS,
  ARTISTS,
  AUTHORS,
  BOOKS,
  DIRECTORS,
  FILMS,
  SONGS,
} from './fixtures/catalog-queries.js';

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'catalog.json');
const missing = [];
const onlyMissing = process.argv.includes('--missing');
const previous = onlyMissing && existsSync(OUT) ? JSON.parse(readFileSync(OUT, 'utf8')).items : [];
const have = (kind, title) =>
  previous.some((i) => i.kind === kind && normalizeText(i.title) === normalizeText(title));

const byMatches = (item, by) =>
  !by ||
  [...(item.creatorNames || []), item.subtitle]
    .map(normalizeText)
    .some((text) => text.includes(normalizeText(by)));

const pick = async (adapter, kind, query, { title, by, year } = {}) => {
  if (have(kind, title ?? query)) return null;
  const wanted = normalizeText(title ?? query);
  const results = await adapter.search(kind, query);
  const sameTitle = (r) =>
    kind === 'song'
      ? songTitleKey(r.title) === songTitleKey(title)
      : normalizeText(r.title) === wanted;
  const found =
    results.find((r) => sameTitle(r) && byMatches(r, by) && (!year || r.year === year)) ||
    results.find((r) => sameTitle(r) && byMatches(r, by));
  if (!found) {
    missing.push(`${kind}: ${query}`);
    return null;
  }
  // Search hits lack genres/credits for some providers; take the full record.
  const full = await adapter.lookup(kind, found.providerId);
  const item = {
    ...found,
    ...Object.fromEntries(Object.entries(full || {}).filter(([, v]) => v?.length || v)),
  };
  process.stdout.write(`  ${kind.padEnd(8)} ${item.title} — ${item.subtitle}\n`);
  return item;
};

const run = async (label, list, fn) => {
  console.log(`${label} (${list.length})`);
  const out = [];
  for (const entry of list) {
    try {
      const item = await fn(entry);
      if (item) out.push(item);
    } catch (err) {
      missing.push(`${label}: ${JSON.stringify(entry)} (${err.message})`);
    }
  }
  return out;
};

const items = [
  ...previous,
  ...(await run('artists', ARTISTS, (name) => pick(musicbrainz, 'artist', name, { title: name }))),
  ...(await run('albums', ALBUMS, (a) => pick(musicbrainz, 'album', `${a.title} ${a.by}`, a))),
  ...(await run('songs', SONGS, (s) => pick(musicbrainz, 'song', `${s.title} ${s.by}`, s))),
  ...(await run('films', FILMS, (f) => pick(tmdb, 'film', f.title, f))),
  ...(await run('directors', DIRECTORS, (name) => pick(tmdb, 'director', name, { title: name }))),
  ...(await run('books', BOOKS, (b) => pick(openlibrary, 'book', `${b.title} ${b.by}`, b))),
  ...(await run('authors', AUTHORS, (name) => pick(openlibrary, 'author', name, { title: name }))),
];

writeFileSync(
  OUT,
  `${JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      note:
        'Development fixtures resolved from MusicBrainz (CC0 core data; genres/tags CC BY-NC-SA), ' +
        'TMDb (not endorsed or certified by TMDB) and Open Library. Regenerate with ' +
        'node scripts/build-catalog-fixtures.js.',
      items,
    },
    null,
    2,
  )}\n`,
);
console.log(`\nwrote ${items.length} items to ${OUT}`);
if (missing.length) console.log(`not found (${missing.length}):\n  ${missing.join('\n  ')}`);
