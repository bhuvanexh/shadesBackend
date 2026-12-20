import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import mongoose from 'mongoose';
import { mongoUri } from '../src/config/env.js';
import { checkVisualsFile, importVisuals } from '../src/services/rewind/visualImport.js';

// Import Rewind visuals (Phase 44, spec §11.5): which animated template each card uses, and its image.
// A DRY RUN unless --apply is passed. Import the year files first (npm run rewind:import).
//   npm run rewind:visuals                                   dry run of data/rewind/visuals/*.json
//   npm run rewind:visuals -- data/rewind/visuals/pilot.json one file
//   npm run rewind:visuals -- --apply                        write
//   add --no-resolve to skip checking images with Commons/GIPHY, --allow-remote for a database not
//   on this machine
// Cards whose visual an admin changed are kept as they are.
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
  const paths = (targets.length ? targets : ['data/rewind/visuals']).flatMap(listFiles);
  if (!paths.length) throw new Error('No .json files found.');
  const target = mongoUri.split('@').pop() || mongoUri;
  if (!LOOPBACK.test(mongoUri) && !flag('--allow-remote'))
    throw new Error(`Refusing to touch a non-local database (${target}) without --allow-remote.`);

  await mongoose.connect(mongoUri);
  const apply = flag('--apply');
  console.log(`${apply ? 'IMPORTING' : 'DRY RUN'} visuals into ${target}\n`);
  let failed = 0;
  for (const p of paths) {
    const name = path.basename(p);
    let data;
    try {
      data = JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (err) {
      console.log(`ERROR  ${name}: not valid JSON (${err.message})`);
      failed += 1;
      continue;
    }
    const check = checkVisualsFile(data);
    if (!check.ok) {
      failed += 1;
      console.log(`ERROR  ${name}`);
      for (const e of check.errors) console.log(`         ${e}`);
      continue;
    }
    const rep = await importVisuals(check.value, { apply, resolve: !flag('--no-resolve') });
    console.log(
      `OK     ${name}: ${rep.set} ${apply ? 'set' : 'to set'}, ${rep.kept.length} kept (edited in admin)`,
    );
    if (rep.missing.length)
      console.log(`         no such card (import the year first): ${rep.missing.join(', ')}`);
    for (const f of rep.failed) console.log(`         failed ${f.id}: ${f.error}`);
    for (const w of rep.warnings) console.log(`         note ${w.id}: ${w.warning}`);
    if (rep.failed.length) failed += 1;
  }
  if (!apply) console.log('\nNothing was written. Add --apply to write.');
  await mongoose.disconnect();
  process.exit(failed ? 1 : 0);
};

run().catch((err) => {
  console.error('Import failed:', err.message || err);
  process.exit(1);
});
