import 'dotenv/config';
import fs from 'node:fs';
import mongoose from 'mongoose';
import { mongoUri } from '../src/config/env.js';
import User from '../src/models/User.js';
import { importEvents } from '../src/services/events/importEvents.js';

// Bulk-create events from a JSON file (Phase 17). A DRY RUN unless --apply is passed.
//   npm run events:import -- <file.json> --as <admin username>                 dry run, local database
//   npm run events:import -- <file.json> --as <admin username> --apply         write
//   add --allow-remote for any database that isn't on this machine (the server's)
// Re-running is safe: an event with the same title, start and venue is skipped.
const LOOPBACK = /^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//;
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const value = (name) => args[args.indexOf(name) + 1];

const run = async () => {
  const file = args.find((a) => a.endsWith('.json'));
  const asUser = flag('--as') ? value('--as') : null;
  if (!file || !asUser)
    throw new Error(
      'Usage: events:import -- <file.json> --as <admin username> [--apply] [--allow-remote]',
    );
  const target = mongoUri.split('@').pop() || mongoUri;
  if (!LOOPBACK.test(mongoUri) && !flag('--allow-remote'))
    throw new Error(`Refusing to touch a non-local database (${target}) without --allow-remote.`);
  const rows = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(rows)) throw new Error('The file must be a JSON array of events.');

  await mongoose.connect(mongoUri);
  const admin = await User.findOne({ username: asUser, role: 'admin' }).select('_id').lean();
  if (!admin) throw new Error(`No admin named "${asUser}" in ${target}.`);
  const apply = flag('--apply');
  console.log(
    `${apply ? 'IMPORTING' : 'DRY RUN'} ${rows.length} events into ${target} as ${asUser}\n`,
  );
  const results = await importEvents(rows, { adminId: admin._id, apply });
  for (const r of results) {
    console.log(`${r.action.toUpperCase().padEnd(6)} ${r.date}  ${r.title}  @ ${r.venue}`);
    if (r.note) console.log(`         ${r.note}`);
    if (r.inferred?.length) console.log(`         inferred: ${r.inferred.join('; ')}`);
  }
  const count = (a) => results.filter((r) => r.action === a).length;
  console.log(
    `\n${count('create')} ${apply ? 'created' : 'to create'}, ${count('skip')} skipped, ${count('error')} errors.`,
  );
  if (!apply) console.log('Nothing was written. Add --apply to write.');
  await mongoose.disconnect();
  process.exit(count('error') ? 1 : 0);
};

run().catch((err) => {
  console.error('Import failed:', err.message || err);
  process.exit(1);
});
