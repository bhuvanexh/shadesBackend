import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { mongoUri } from '../src/config/env.js';
import { importFiles } from '../src/services/rewind/importer.js';

// Import Rewind content (Phase 40, spec §11.5) as drafts. A DRY RUN unless --apply is passed.
//   npm run rewind:import                                  dry run of data/rewind/*.json, local database
//   npm run rewind:import -- data/rewind/rewind-2008.json  one file (or a folder)
//   npm run rewind:import -- --apply                       write
//   add --no-match to skip catalogue matching, --allow-remote for a database not on this machine
// Re-running is safe: cards and prices an admin approved, rejected or edited are kept as they are.
const LOOPBACK = /^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//;
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);

const listFiles = (target) =>
  fs.statSync(target).isDirectory()
    ? fs
        .readdirSync(target)
        .filter((f) => f.endsWith('.json'))
        .sort()
        .map((f) => path.join(target, f))
    : [target];

const run = async () => {
  const targets = args.filter((a) => !a.startsWith('--'));
  const paths = (targets.length ? targets : ['data/rewind']).flatMap(listFiles);
  if (!paths.length) throw new Error('No .json files found.');
  const target = mongoUri.split('@').pop() || mongoUri;
  if (!LOOPBACK.test(mongoUri) && !flag('--allow-remote'))
    throw new Error(`Refusing to touch a non-local database (${target}) without --allow-remote.`);

  const files = [];
  for (const p of paths) {
    try {
      files.push({ name: path.basename(p), data: JSON.parse(fs.readFileSync(p, 'utf8')) });
    } catch (err) {
      console.log(`ERROR  ${path.basename(p)}: not valid JSON (${err.message})`);
    }
  }

  await mongoose.connect(mongoUri);
  const apply = flag('--apply');
  console.log(`${apply ? 'IMPORTING' : 'DRY RUN'} ${files.length} files into ${target}\n`);
  const results = await importFiles(files, { apply, match: !flag('--no-match') });
  let failed = 0;
  for (const r of results) {
    if (!r.ok) {
      failed += 1;
      console.log(`ERROR  ${r.name}`);
      for (const e of r.errors) console.log(`         ${e}`);
      continue;
    }
    const rep = r.report;
    const verb = apply ? '' : 'to ';
    console.log(
      `OK     ${r.name}: ${rep.created} ${verb}create, ${rep.updated} ${verb}update, ${rep.kept.length} kept (reviewed)` +
        (r.kind === 'year' && apply ? `, ${rep.matched} matched to the catalogue` : ''),
    );
    if (rep.unmatched?.length)
      console.log(`         not in the catalogue: ${rep.unmatched.join(', ')}`);
    for (const w of r.warnings) console.log(`         warning: ${w}`);
  }
  if (!apply) console.log('\nNothing was written. Add --apply to write.');
  await mongoose.disconnect();
  process.exit(failed ? 1 : 0);
};

run().catch((err) => {
  console.error('Import failed:', err.message || err);
  process.exit(1);
});
