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
console.log(
  'Workers registered: letterboxd-fetch, goodreads-fetch, embedding-generate, guest-cleanup (daily 03:30 IST), bump-expiry (daily 03:45 IST), rarity-recompute (hourly)',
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
