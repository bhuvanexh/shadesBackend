import 'dotenv/config';
import mongoose from 'mongoose';
import { mongoUri } from '../src/config/env.js';
import { seedPlaces } from '../src/seed/places.js';

// Load our Delhi NCR areas and places (Phase 14). Safe to re-run: it upserts, skips anything an
// admin edited or hid, and never deletes.
//   npm run places:seed                    the local database
//   npm run places:seed -- --allow-remote  any other database (deploy.sh passes this)
const LOOPBACK = /^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//;

const run = async () => {
  const target = mongoUri.split('@').pop() || mongoUri;
  if (!LOOPBACK.test(mongoUri) && !process.argv.includes('--allow-remote')) {
    throw new Error(`Refusing to seed a non-local database (${target}) without --allow-remote.`);
  }
  console.log(`Seeding areas and places into ${target}…`);
  await mongoose.connect(mongoUri);
  const result = await seedPlaces();
  console.log(JSON.stringify(result));
  await mongoose.disconnect();
  // Models open a Redis connection on import; exit so deploy.sh can move on.
  process.exit(0);
};

run().catch((err) => {
  console.error('Seeding places failed:', err.message || err);
  process.exit(1);
});
