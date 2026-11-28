// Local search benchmark (spec §5.5): fills a throwaway in-memory MongoDB with synthetic index
// items and measures query latency and storage. Never touches a real database.
//
//   node scripts/bench-catalog-search.js [items=100000]
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';

// Placeholders only: the benchmark uses an in-memory MongoDB and the in-memory Redis mock.
process.env.NODE_ENV = 'development';
process.env.MONGO_URI = 'mongodb://127.0.0.1:1/unused-by-bench';
process.env.REDIS_URL = 'redis://127.0.0.1:1';
process.env.JWT_SECRET = `bench-${'x'.repeat(60)}-${Date.now()}`;
const { default: CatalogItem } = await import('../src/models/CatalogItem.js');
const { fieldsFromHit } = await import('../src/services/catalog/index.js');
const { searchLocal } = await import('../src/services/catalog/search.js');
const { default: redis } = await import('../src/config/redis.js');

const TOTAL = Number(process.argv[2]) || 100_000;

// Deterministic pseudo-random words with a skewed (Zipf-like) frequency, like real titles.
let seed = 42;
const rand = () => {
  seed = (seed * 1103515245 + 12345) % 2 ** 31;
  return seed / 2 ** 31;
};
const SYL = [
  'ra',
  'di',
  'o',
  'ka',
  'ma',
  'po',
  'li',
  'ce',
  'son',
  'tar',
  'mi',
  'lo',
  'van',
  'shi',
  'ne',
  'ku',
  'ha',
  'dil',
  'ish',
  'q',
  'pre',
  'tee',
  'an',
  'ar',
  'jit',
  'sin',
  'gh',
  'be',
  'at',
  'les',
  'mo',
  'on',
];
const word = () =>
  Array.from(
    { length: 1 + Math.floor(rand() * 3) },
    () => SYL[Math.floor(rand() * SYL.length)],
  ).join('');
const VOCAB = Array.from({ length: 6000 }, word);
const pick = () => VOCAB[Math.floor(VOCAB.length * rand() ** 2.2)];
const phrase = (min, max) =>
  Array.from({ length: min + Math.floor(rand() * (max - min + 1)) }, pick).join(' ');
const uuid = (i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

const mongod = await MongoMemoryServer.create();
await mongoose.connect(mongod.getUri());
await CatalogItem.syncIndexes();

console.log(`Inserting ${TOTAL} items…`);
const artists = Array.from({ length: Math.ceil(TOTAL / 30) }, () => phrase(1, 2));
const BATCH = 5000;
for (let i = 0; i < TOTAL; i += BATCH) {
  const docs = [];
  for (let j = i; j < Math.min(TOTAL, i + BATCH); j += 1) {
    const kind = j % 30 === 0 ? 'artist' : j % 3 === 0 ? 'album' : 'song';
    const artist = artists[Math.floor(j / 30)];
    docs.push(
      fieldsFromHit(
        {
          kind,
          provider: 'musicbrainz',
          providerId: uuid(j),
          title: kind === 'artist' ? artist : phrase(1, 4),
          subtitle: kind === 'artist' ? 'India' : `${artist} · 2019`,
          creatorNames: kind === 'artist' ? [] : [artist],
          creatorIds: [],
          genres: ['indie', 'pop'],
          tags: ['delhi'],
          thumbUrl:
            kind === 'artist'
              ? null
              : `https://coverartarchive.org/release/${uuid(j)}/12345678901-250.jpg`,
          popularity: Math.floor(1e6 * rand() ** 6),
        },
        { source: 'import' },
      ),
    );
  }
  await CatalogItem.insertMany(docs, { ordered: false });
}

const stats = await mongoose.connection.db.command({
  collStats: 'catalogitems',
  scale: 1,
});
const mb = (bytes) => (bytes / 1024 / 1024).toFixed(1);
console.log(
  `Storage: data ${mb(stats.size)} MB (on disk ${mb(stats.storageSize)} MB), ` +
    `indexes ${mb(stats.totalIndexSize)} MB`,
);
for (const [name, bytes] of Object.entries(stats.indexSizes))
  console.log(`  ${name}: ${mb(bytes)} MB`);

// Queries a person types, letter by letter: frequent words (worst case), rare words, two words.
const queries = [];
for (let i = 0; i < 60; i += 1) {
  const w = i % 3 === 0 ? VOCAB[i] : pick();
  queries.push(w.slice(0, 2), w.slice(0, 3), w);
  if (i % 4 === 0) queries.push(`${w} ${pick().slice(0, 2)}`);
}
const timings = [];
for (const q of queries) {
  await redis.flushall(); // measure Mongo, not the cache
  for (const kind of ['artist', 'album', 'song']) {
    const t = process.hrtime.bigint();
    await searchLocal(kind, q);
    timings.push(Number(process.hrtime.bigint() - t) / 1e6);
  }
}
timings.sort((a, b) => a - b);
const at = (p) => timings[Math.min(timings.length - 1, Math.floor(timings.length * p))].toFixed(1);
console.log(
  `Search over ${timings.length} queries: p50 ${at(0.5)} ms, p95 ${at(0.95)} ms, max ${at(1)} ms`,
);

await mongoose.disconnect();
await mongod.stop();
process.exit(0);
