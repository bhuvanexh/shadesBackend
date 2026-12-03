import 'dotenv/config';
import connectDB from './src/config/db.js';
import redis from './src/config/redis.js';

console.log('Workers initializing...');
await connectDB();
console.log('DB connected');
await redis.ping();
console.log('Redis connected');

await import('./src/workers/index.js');
const { scheduleGuestCleanup } = await import('./src/queues/guestCleanup.queue.js');
await scheduleGuestCleanup();
const { scheduleBumpExpiry } = await import('./src/queues/bumpExpiry.queue.js');
await scheduleBumpExpiry();
const { scheduleRarity } = await import('./src/queues/rarity.queue.js');
await scheduleRarity();
const { scheduleCatalog } = await import('./src/queues/catalog.queue.js');
const { catalog: catalogConfig } = await import('./src/config/env.js');
await scheduleCatalog({ importEnabled: catalogConfig.importEnabled });
const { scheduleInstagramWatch } = await import('./src/queues/instagramWatch.queue.js');
await scheduleInstagramWatch();
console.log(
  'Workers registered: letterboxd-fetch, goodreads-fetch, embedding-generate, guest-cleanup (daily 03:30 IST), bump-expiry (daily 03:45 IST), rarity-recompute (hourly), instagram-watch (09:00, 14:00, 20:00 IST; draft expiry 04:15), ' +
    `catalog-maintenance (India chart 02:45, trending 03:05, reconcile 03:15, releases Sat 02:00, refresh Sun 04:30, import ${catalogConfig.importEnabled ? 'every 30 min' : 'off'})`,
);

// One-line diagnostic per credential. Prints length and last 4 chars so you
// can compare against the dashboard without exposing the full secret in logs.
const credLine = (name, val) => {
  if (!val) return `  ${name}: MISSING`;
  const v = String(val).trim();
  return `  ${name}: present (len=${v.length}, ends ...${v.slice(-4)})`;
};
console.log('Worker env check:');
console.log(credLine('SPOTIFY_CLIENT_ID', process.env.SPOTIFY_CLIENT_ID));
console.log(credLine('SPOTIFY_CLIENT_SECRET', process.env.SPOTIFY_CLIENT_SECRET));
console.log(credLine('GEMINI_API_KEY', process.env.GEMINI_API_KEY));
console.log(credLine('MONGO_URI', process.env.MONGO_URI));
console.log(credLine('REDIS_URL', process.env.REDIS_URL));
