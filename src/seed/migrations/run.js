import 'dotenv/config';
import mongoose from 'mongoose';
import { mongoUri } from '../../config/env.js';
import migration001 from './001-location-overhaul.js';
import migration002 from './002-v3-accounts.js';
import migration003 from './003-v3-shades.js';
import migration004 from './004-founding.js';
import migration005 from './005-fist-bumps.js';
import migration006 from './006-v3-events.js';
import migration007 from './007-music-index.js';
import migration008 from './008-star-mark-ttl.js';

// Migration runner. Add new migrations to the array below in numeric order; each is
// idempotent so re-running is safe.
const MIGRATIONS = [
  ['001-location-overhaul', migration001],
  ['002-v3-accounts', migration002],
  ['003-v3-shades', migration003],
  ['004-founding', migration004],
  ['005-fist-bumps', migration005],
  ['006-v3-events', migration006],
  ['007-music-index', migration007],
  ['008-star-mark-ttl', migration008],
];

const LOOPBACK = /^mongodb:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\//;

const run = async () => {
  const target = mongoUri.split('@').pop() || mongoUri;
  // .env may point at a shared/remote cluster. Migrations rewrite data, so a remote target
  // needs an explicit flag.
  if (!LOOPBACK.test(mongoUri) && !process.argv.includes('--allow-remote')) {
    throw new Error(
      `Refusing to migrate a non-local database (${target}). Use "npm run migrate:local", ` +
        'or pass --allow-remote if you really mean it.',
    );
  }
  console.log(`Connecting to ${target}…`);
  await mongoose.connect(mongoUri);
  console.log('Connected.');

  for (const [name, fn] of MIGRATIONS) {
    console.log(`> Running ${name}…`);
    await fn();
  }

  await mongoose.disconnect();
  console.log('Done.');
  // Models open a Redis connection on import (real Redis in production), which would keep the
  // process alive forever; deploy.sh waits for this to exit.
  process.exit(0);
};

run().catch((err) => {
  console.error('Migration failed:', err.message || err);
  process.exit(1);
});
