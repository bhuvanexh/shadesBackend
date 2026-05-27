import 'dotenv/config';
import mongoose from 'mongoose';
import { mongoUri } from '../../config/env.js';
import migration001 from './001-location-overhaul.js';

// Migration runner. Add new migrations to the array below in numeric order;
// each is idempotent so re-running is safe. We don't track a `migrations`
// collection yet — the project is pre-launch and the migrations themselves
// short-circuit on already-migrated docs.
const MIGRATIONS = [
  ['001-location-overhaul', migration001],
];

const run = async () => {
  console.log(`Connecting to ${mongoUri.split('@').pop() || mongoUri}…`);
  await mongoose.connect(mongoUri);
  console.log('Connected.');

  for (const [name, fn] of MIGRATIONS) {
    console.log(`> Running ${name}…`);
    await fn();
  }

  await mongoose.disconnect();
  console.log('Done.');
};

run().catch((err) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
