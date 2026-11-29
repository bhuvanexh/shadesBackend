// How well known are the global artists in the music index? (spec §5.5, one-off cleanup)
//
//   node scripts/catalog-signals.js --sample 300 --out report.json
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

// A spread over listener counts, plus a few names worth looking at on purpose.
const BUCKETS = [
  [0, 100, 0.2],
  [100, 1000, 0.25],
  [1000, 10_000, 0.2],
  [10_000, 100_000, 0.2],
  [100_000, 1e12, 0.15],
];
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
console.log(
  `wikidata: ${[...wd.values()].filter((v) => v.youtubeId).length} with a YouTube channel`,
);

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

const report = [];
for (const r of rows) {
  const found = refs.get(r.mbid);
  const yt = found ? stats.get(signals.refKey(found.ref)) || null : null;
  const picks = await CatalogItem.aggregate([
    { $match: { source: 'import', creatorIds: `musicbrainz:artist:${r.mbid}` } },
    { $group: { _id: null, items: { $sum: 1 }, picked: { $sum: '$userCount' } } },
  ]);
  report.push({
    mbid: r.mbid,
    name: r.name,
    listeners: r.popularity,
    items: picks[0]?.items || 0,
    picked: picks[0]?.picked || 0,
    wikis: wd.get(r.mbid)?.wikis || 0,
    via: found?.via || null,
    yt,
  });
}
fs.writeFileSync(out, JSON.stringify(report, null, 1));

// Summary
const n = report.length;
const withYt = report.filter((x) => x.yt);
const hidden = withYt.filter((x) => x.yt.subs == null);
const pct = (a, b) => `${a} (${Math.round((a / Math.max(b, 1)) * 100)}%)`;
console.log(`\nartists: ${n}`);
console.log(
  `channel found: ${pct(withYt.length, n)} (wikidata ${report.filter((x) => x.via === 'wikidata').length}, musicbrainz ${report.filter((x) => x.via === 'musicbrainz').length})`,
);
console.log(
  `subscribers hidden: ${pct(hidden.length, withYt.length)} of found; views still given: ${hidden.filter((x) => x.yt.views > 0).length}`,
);
console.log(`has Wikipedia page: ${pct(report.filter((x) => x.wikis > 0).length, n)}`);
console.log(`YouTube quota units used: ${signals.youtubeUsage.units}`);
console.log(
  '\nby ListenBrainz listeners  |  artists | channel | subs>=100k | subs>=10k | wiki | all three weak',
);
for (const [lo, hi] of BUCKETS) {
  const g = report.filter((x) => x.listeners >= lo && x.listeners < hi);
  const subs = (x) => x.yt?.subs ?? 0;
  const weak = g.filter((x) => subs(x) < 10_000 && x.wikis === 0).length;
  console.log(
    `${String(lo).padStart(7)}-${hi >= 1e12 ? 'inf' : hi}`.padEnd(20) +
      `| ${g.length} | ${g.filter((x) => x.yt).length} | ${g.filter((x) => subs(x) >= 100_000).length} | ${g.filter((x) => subs(x) >= 10_000).length} | ${g.filter((x) => x.wikis > 0).length} | ${weak}`,
  );
}
console.log(`\nreport written to ${out}`);
await mongoose.disconnect();
