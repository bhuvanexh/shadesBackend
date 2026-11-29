// Catalogue jobs from the command line (spec §5.5). Local development has no BullMQ worker, so
// this is how the importer and the nightly jobs run on `npm run dev:local`.
//
//   npm run catalog:import    -- [--limit 50] [--minutes 30] [--target 50000]
//   npm run catalog:reconcile -- [--budget 300]
//   npm run catalog:trending
//   npm run catalog:refresh
//   npm run catalog:releases  -- [--limit 200]
//   npm run catalog:charts      (Apple's India most-played chart into the hot set)
//   npm run catalog:core        -- [--minutes 180] [--limit 20] [--only "Drake"]   build the core set
//   npm run catalog:core-refresh -- [--minutes 120]   new releases by the core artists
//
// Like the migrations, it targets the local database (MONGO_LOCAL_URI, default the Compose
// Mongo) and refuses a remote one unless --allow-remote is passed with --uri.
import 'dotenv/config';

const args = process.argv.slice(2);
const job = args[0];
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i > 0 ? args[i + 1] : undefined;
};
const num = (name) => (flag(name) !== undefined ? Number(flag(name)) : undefined);

const uri = flag('uri') || process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
const LOOPBACK = /^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//;
if (!LOOPBACK.test(uri) && !args.includes('--allow-remote')) {
  console.error(
    `Refusing to run against a non-local database (${uri.split('@').pop()}). ` +
      'Pass --allow-remote if you really mean it.',
  );
  process.exit(1);
}
process.env.MONGO_URI = uri;

const { CATALOG_JOBS, runCatalogJob } = await import('../src/services/catalog/jobs.js');
if (!CATALOG_JOBS.includes(job)) {
  console.error(`Usage: node scripts/catalog.js <${CATALOG_JOBS.join('|')}> [options]`);
  process.exit(1);
}

const { default: mongoose } = await import('mongoose');
const { catalog } = await import('../src/config/env.js');
if (!catalog.contact && !catalog.mock) {
  console.warn(
    'CATALOG_CONTACT is not set: ListenBrainz/MusicBrainz ask for a contact in the User-Agent.',
  );
}

const options = { log: (line) => console.log(`[${job}] ${line}`) };
const minutes = num('minutes');
if (minutes) options.deadlineMs = minutes * 60 * 1000;
if (job === 'import') {
  if (num('limit')) options.maxArtists = num('limit');
  if (num('target')) options.target = num('target');
  if (!minutes) options.deadlineMs = 24 * 3600 * 1000; // a script run goes until done or Ctrl-C
}
if (job === 'reconcile' && num('budget') !== undefined) options.mbBudget = num('budget');
if (job === 'releases' && num('limit')) options.maxArtists = num('limit');
if (job === 'core' || job === 'core-refresh') {
  options.deadlineMs = (minutes || 12 * 60) * 60 * 1000;
  if (num('limit')) options.maxArtists = num('limit');
  if (flag('only')) options.only = flag('only');
}

await mongoose.connect(uri);
console.log(`[${job}] connected to ${uri.split('@').pop()}`);
const { default: Setting } = await import('../src/models/Setting.js');
const releaseLock = () =>
  Setting.updateOne({ _id: `lock:catalog-${job}` }, { $unset: { 'value.until': '' } });
// After a crash the lock would block runs until it expires; --unlock clears it.
if (args.includes('--unlock')) {
  await releaseLock();
  console.log(`[${job}] lock cleared`);
}
// Ctrl-C: release the lock and exit; the work list keeps the place for the next run.
process.on('SIGINT', async () => {
  console.log(`\n[${job}] stopping; run it again to carry on.`);
  await releaseLock().catch(() => {});
  await mongoose.disconnect().catch(() => {});
  process.exit(130);
});
try {
  const result = await runCatalogJob(job, options);
  console.log(`[${job}] done: ${JSON.stringify(result)}`);
} catch (err) {
  console.error(`[${job}] failed: ${err.message}`);
  process.exitCode = 1;
} finally {
  await mongoose.disconnect();
}
process.exit();
