// Give MusicBrainz albums and songs Apple's cover where Apple has the same one (Phase 12d).
// Cover Art Archive covers take about 3 s to load (two redirects to archive.org); Apple's take
// about 60 ms. Only the cover changes. Local database only.
//
//   node scripts/catalog-covers.js plan                      what would change, nothing is written
//   node scripts/catalog-covers.js apply --dir <folder>      change them; the old covers are saved
//   node scripts/catalog-covers.js restore --file <covers-….json>   put the old covers back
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
    'Usage: node scripts/catalog-covers.js <plan|apply|restore> [--dir folder|--file f.json]',
  );
  process.exit(1);
}
process.env.MONGO_URI = uri;
const log = (line) => console.log(`[covers] ${line}`);

const { default: mongoose } = await import('mongoose');
const { applyCoverUpgrades, planCoverUpgrades, restoreCovers } =
  await import('../src/services/catalog/coverUpgrade.js');
await mongoose.connect(uri);

if (mode === 'restore') {
  const file = flag('file');
  if (!file) {
    console.error('restore needs --file <covers-….json>');
    process.exit(1);
  }
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  log(`restored ${await restoreCovers(rows)} of ${rows.length} covers`);
  await mongoose.disconnect();
  process.exit(0);
}

log('looking each one up on Apple (about one call every 3.5 seconds)…');
const { total, plan, failed } = await planCoverUpgrades({
  search: true,
  onProgress: (done, all) => done % 10 === 0 && log(`  ${done} of ${all} checked`),
});
const kinds = plan.reduce((acc, p) => ({ ...acc, [p.kind]: (acc[p.kind] || 0) + 1 }), {});
log(`${total} MusicBrainz albums and songs have a missing or slow cover`);
log(
  `${plan.length} of them are on Apple under the same name and artist, and would get its cover ${JSON.stringify(kinds)}`,
);
log(`${plan.filter((p) => !p.from).length} of those had no cover at all`);
if (failed) log(`${failed} lookups failed (Apple busy); run again to retry those`);
for (const p of plan.slice(0, 15)) log(`  ${p.kind}: ${p.title} — ${p.artist}`);
if (plan.length > 15) log(`  … and ${plan.length - 15} more`);

if (mode === 'apply') {
  const dir = flag('dir');
  if (!dir) {
    console.error('apply needs --dir <folder> (outside the repository) for the saved old covers');
    process.exit(1);
  }
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `covers-${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(
    file,
    JSON.stringify(plan.map((p) => ({ id: String(p.id), from: p.from, to: p.to }))),
  );
  log(`old covers saved to ${file}`);
  log(`changed ${await applyCoverUpgrades(plan)} covers`);
}
await mongoose.disconnect();
