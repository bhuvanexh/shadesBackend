// Remove obscure global artists from the music index (spec §5.5). Local database only.
//
//   node scripts/catalog-prune.js plan    --out plan.json [--cache lookups.json]   judge artists, change nothing
//   node scripts/catalog-prune.js apply   --plan plan.json --backup removed.ndjson
//   node scripts/catalog-prune.js restore --backup removed.ndjson     undo an apply
//
// `plan` needs YT_API_KEY (YouTube) and takes about half an hour (Wikidata, Wikipedia page views).
import 'dotenv/config';
import fs from 'node:fs';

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
  console.error('Usage: node scripts/catalog-prune.js <plan|apply|restore> [options]');
  process.exit(1);
}
process.env.MONGO_URI = uri;
const log = (line) => console.log(`[prune] ${line}`);

const { default: mongoose } = await import('mongoose');
const prune = await import('../src/services/catalog/prune.js');
await mongoose.connect(uri);
log(`connected to ${uri.split('@').pop()}`);

if (mode === 'plan') {
  const out = flag('out') || 'prune-plan.json';
  // --cache <file> remembers lookups, so stopping and rerunning resumes where it left off.
  const cacheFile = flag('cache');
  const options = { log };
  if (cacheFile) {
    const cache = fs.existsSync(cacheFile)
      ? JSON.parse(fs.readFileSync(cacheFile, 'utf8'))
      : { wd: {}, views: {} };
    const real = await import('../src/services/catalog/signals.js');
    const save = () => fs.writeFileSync(cacheFile, JSON.stringify(cache));
    options.signals = prune.cachedSignals(real, cache, save);
    options.onDone = save;
    log(
      `lookup cache: ${Object.keys(cache.wd).length} artists, ${Object.keys(cache.views).length} pages`,
    );
  }
  const plan = await prune.buildPlan(options);
  options.onDone?.();
  fs.writeFileSync(out, JSON.stringify(plan, null, 1));
  const by = {};
  for (const a of plan.remove) by[a.reason] = (by[a.reason] || 0) + 1;
  log(`artists judged: ${plan.artists}`);
  log(`to remove: ${plan.remove.length} artists, ${plan.removeItems} items ${JSON.stringify(by)}`);
  log(
    `tail trim: ${plan.trim.length} artists, ${plan.trimItems} albums/songs past their best ones`,
  );
  log(`kept, by reason: ${JSON.stringify(plan.kept)}`);
  log(`plan written to ${out}`);
} else if (mode === 'apply') {
  const planFile = flag('plan');
  const backup = flag('backup');
  if (!planFile || !backup) {
    console.error('apply needs --plan <file> and --backup <file>');
    process.exit(1);
  }
  const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
  const res = await prune.applyPlan(plan, { backupFile: backup, log });
  log(`done: ${JSON.stringify(res)}; backup in ${backup}`);
} else {
  const res = await prune.restoreBackup(flag('backup'));
  log(`restored: ${JSON.stringify(res)}`);
}
await mongoose.disconnect();
