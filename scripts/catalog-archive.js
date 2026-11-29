// Move the old ListenBrainz-imported index out of the database into a file (spec §5.5, Phase 12b).
// Search now answers from Apple's India catalogue plus a core set, so the 150k imported items are
// dead weight (about 300 MB). They are written to an archive file first, one EJSON document per
// line, so they can be restored (`restore`) or deleted for good later. Local database only.
//
//   node scripts/catalog-archive.js plan                          what would move, nothing changes
//   node scripts/catalog-archive.js apply --dir <folder>          archive, then delete from the DB
//   node scripts/catalog-archive.js restore --file <items.ndjson> put them back
//
// Never moved: anything a person picked (userCount), boosted, typed, on India's chart, from the
// core set, or named in a pending review or merge. The import work list is archived whole.
import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const mode = args[0];
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i > 0 ? args[i + 1] : undefined;
};
const uri = flag('uri') || process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
if (!/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//.test(uri)) {
  console.error('Local database only.');
  process.exit(1);
}
if (!['plan', 'apply', 'restore'].includes(mode)) {
  console.error(
    'Usage: node scripts/catalog-archive.js <plan|apply|restore> [--dir folder|--file items.ndjson]',
  );
  process.exit(1);
}
process.env.MONGO_URI = uri;
const log = (line) => console.log(`[archive] ${line}`);

const { default: mongoose } = await import('mongoose');
const { EJSON } = await import('bson');
const { default: CatalogItem } = await import('../src/models/CatalogItem.js');
const { default: CatalogImportArtist } = await import('../src/models/CatalogImportArtist.js');
const { default: CatalogMatchReview } = await import('../src/models/CatalogMatchReview.js');
const { default: UserShade } = await import('../src/models/UserShade.js');
await mongoose.connect(uri);

if (mode === 'restore') {
  const file = flag('file');
  if (!file) {
    console.error('restore needs --file <items.ndjson>');
    process.exit(1);
  }
  const docs = fs
    .readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => EJSON.parse(l));
  let restored = 0;
  for (let i = 0; i < docs.length; i += 1000) {
    try {
      restored += (
        await CatalogItem.collection.insertMany(docs.slice(i, i + 1000), { ordered: false })
      ).insertedCount;
    } catch (err) {
      restored += err.result?.insertedCount ?? err.insertedCount ?? 0;
    }
  }
  log(
    `restored ${restored} of ${docs.length} items (the import work list restores from its own file)`,
  );
  await mongoose.disconnect();
  process.exit(0);
}

// What may move: imported items nobody has any use for.
const referenced = new Set(
  (await CatalogMatchReview.find({}).select('candidates.itemId itemId mergedTo').lean()).flatMap(
    (r) =>
      [r.itemId, r.mergedTo, ...(r.candidates || []).map((c) => c.itemId)]
        .filter(Boolean)
        .map(String),
  ),
);
const mergedTargets = new Set(
  (await CatalogItem.distinct('mergedInto')).filter(Boolean).map(String),
);
const filter = {
  source: 'import',
  provider: { $ne: 'text' },
  userCount: 0,
  boost: 0,
  chartRank: null,
};
const total = await CatalogItem.countDocuments(filter);
log(
  `${total} imported items are candidates (of ${await CatalogItem.estimatedDocumentCount()} in all)`,
);

if (mode === 'plan') {
  const byKind = await CatalogItem.aggregate([
    { $match: filter },
    { $group: { _id: '$kind', n: { $sum: 1 } } },
  ]);
  log(`by kind: ${JSON.stringify(Object.fromEntries(byKind.map((k) => [k._id, k.n])))}`);
  log(`import work list rows: ${await CatalogImportArtist.estimatedDocumentCount()}`);
  await mongoose.disconnect();
  process.exit(0);
}

const dir = flag('dir');
if (!dir) {
  console.error('apply needs --dir <folder> (outside the repository)');
  process.exit(1);
}
fs.mkdirSync(dir, { recursive: true });
const stamp = new Date().toISOString().slice(0, 10);
const itemsFile = path.join(dir, `catalog-items-${stamp}.ndjson`);
const rowsFile = path.join(dir, `catalog-import-artists-${stamp}.ndjson`);
fs.writeFileSync(itemsFile, '');

let moved = 0;
let kept = 0;
let batch = [];
const flush = async () => {
  if (!batch.length) return;
  // Re-check picks at the moment of deletion (UserShade is the truth, userCount a cache).
  const live = new Set(
    (await UserShade.distinct('itemIds', { itemIds: { $in: batch.map((d) => d._id) } })).map(
      String,
    ),
  );
  const doomed = batch.filter(
    (d) =>
      !live.has(String(d._id)) &&
      !referenced.has(String(d._id)) &&
      !mergedTargets.has(String(d._id)),
  );
  kept += batch.length - doomed.length;
  if (doomed.length) {
    fs.appendFileSync(itemsFile, `${doomed.map((d) => EJSON.stringify(d)).join('\n')}\n`);
    await CatalogItem.deleteMany({ _id: { $in: doomed.map((d) => d._id) } });
    moved += doomed.length;
  }
  batch = [];
  log(`${moved} moved so far`);
};
for await (const doc of CatalogItem.find(filter).lean().cursor()) {
  batch.push(doc);
  if (batch.length >= 2000) await flush();
}
await flush();

// The importer's work list: archived whole, then cleared.
const rows = await CatalogImportArtist.find({}).lean();
fs.writeFileSync(rowsFile, rows.map((r) => EJSON.stringify(r)).join('\n') + '\n');
await CatalogImportArtist.deleteMany({});
log(
  `done: ${moved} items moved to ${itemsFile} (${kept} kept because someone uses them); ${rows.length} work-list rows to ${rowsFile}`,
);
await mongoose.disconnect();
