// How well known are the global artists in the music index? (spec §5.5, one-off cleanup)
//
//   node scripts/catalog-signals.js --sample 300 --out report.json
//   node scripts/catalog-signals.js --reuse report.json --out report2.json   (same artists, new
//   Wikipedia numbers; YouTube data is taken from the first report)
//
// Takes a spread of imported global artists, finds their YouTube channel (Wikidata, then
// MusicBrainz), reads subscribers/views, and writes a report so cut-offs can be chosen by looking
// at real numbers. Read-only: it changes nothing in the database. Local database only.
import 'dotenv/config';
import fs from 'node:fs';

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};
const sample = Number(flag('sample') || 300);
const out = flag('out') || 'catalog-signals-report.json';
const reuse = flag('reuse');
const uri = flag('uri') || process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
if (!/^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//.test(uri)) {
  console.error('Local database only.');
  process.exit(1);
}
process.env.MONGO_URI = uri;

const { default: mongoose } = await import('mongoose');
const { default: CatalogImportArtist } = await import('../src/models/CatalogImportArtist.js');
const { default: CatalogItem } = await import('../src/models/CatalogItem.js');
const signals = await import('../src/services/catalog/signals.js');

await mongoose.connect(uri);

const BUCKETS = [
  [0, 100, 0.2],
  [100, 1000, 0.25],
  [1000, 10_000, 0.2],
  [10_000, 100_000, 0.2],
  [100_000, 1e12, 0.15],
];

let report;
if (reuse) {
  // Same artists, fresh Wikipedia numbers. YouTube data comes from the earlier report.
  report = JSON.parse(fs.readFileSync(reuse, 'utf8'));
  console.log(`reusing ${report.length} artists from ${reuse}`);
} else {
  // A spread over listener counts, plus a few names worth looking at on purpose.
  const picked = new Map();
  for (const [lo, hi, share] of BUCKETS) {
    const rows = await CatalogImportArtist.aggregate([
      { $match: { status: 'done', region: null, popularity: { $gte: lo, $lt: hi } } },
      { $sample: { size: Math.round(sample * share) } },
    ]);
    for (const r of rows) picked.set(r.mbid, r);
  }
  for (const name of ['wifiskeleton', 'Frank Ocean', 'Bad Bunny', 'Karol G', 'BTS', 'Peso Pluma']) {
    const r = await CatalogImportArtist.findOne({ name }).lean();
    if (r) picked.set(r.mbid, r);
  }
  const rows = [...picked.values()];
  console.log(`sampled ${rows.length} global artists`);
  const wd = await signals.wikidataFor(rows.map((r) => r.mbid));

  // Channel reference per artist: Wikidata first, MusicBrainz for the rest.
  const refs = new Map();
  let mbDone = 0;
  for (const r of rows) {
    const w = wd.get(r.mbid);
    if (w?.youtubeId) refs.set(r.mbid, { ref: { id: w.youtubeId }, via: 'wikidata' });
  }
  for (const r of rows) {
    if (refs.has(r.mbid)) continue;
    try {
      const ref = await signals.musicbrainzYoutube(r.mbid);
      if (ref) refs.set(r.mbid, { ref, via: 'musicbrainz' });
    } catch (err) {
      console.warn(`musicbrainz ${r.mbid}: ${err.message}`);
    }
    mbDone += 1;
    if (mbDone % 50 === 0) console.log(`musicbrainz lookups: ${mbDone}`);
  }
  const stats = await signals.youtubeStats([...refs.values()].map((v) => v.ref));
  report = [];
  for (const r of rows) {
    const found = refs.get(r.mbid);
    report.push({
      mbid: r.mbid,
      name: r.name,
      listeners: r.popularity,
      via: found?.via || null,
      yt: found ? stats.get(signals.refKey(found.ref)) || null : null,
    });
  }
}

// Wikipedia: language editions and English page views over the last 12 months.
const wd = await signals.wikidataFor(report.map((x) => x.mbid));
let done = 0;
for (const x of report) {
  const w = wd.get(x.mbid);
  x.wikis = w?.wikis || 0;
  x.enTitle = w?.enTitle || null;
  x.wikiViews = await signals.wikipediaViews(x.enTitle);
  done += 1;
  if (done % 100 === 0) console.log(`page views: ${done}`);
}
for (const x of report) {
  const agg = await CatalogItem.aggregate([
    { $match: { source: 'import', creatorIds: `musicbrainz:artist:${x.mbid}` } },
    { $group: { _id: null, items: { $sum: 1 }, picked: { $sum: '$userCount' } } },
  ]);
  x.items = agg[0]?.items || 0;
  x.picked = agg[0]?.picked || 0;
}
fs.writeFileSync(out, JSON.stringify(report, null, 1));

// Summary
const n = report.length;
const withYt = report.filter((x) => x.yt);
const pct = (a, b) => `${a} (${Math.round((a / Math.max(b, 1)) * 100)}%)`;
console.log(`\nartists: ${n}`);
console.log(`channel found: ${pct(withYt.length, n)}`);
console.log(`has an English Wikipedia article: ${pct(report.filter((x) => x.enTitle).length, n)}`);
console.log(`YouTube quota units used: ${signals.youtubeUsage.units}`);
console.log(`\nreport written to ${out}`);
await mongoose.disconnect();
