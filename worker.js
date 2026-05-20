import 'dotenv/config';
import connectDB from './src/config/db.js';
import redis from './src/config/redis.js';

console.log('Workers initializing...');
await connectDB();
console.log('DB connected');
await redis.ping();
console.log('Redis connected');

await import('./src/workers/index.js');
console.log('Workers registered: spotify-analysis, letterboxd-fetch, goodreads-fetch, embedding-generate');

if (!process.env.SPOTIFY_CLIENT_ID || !process.env.SPOTIFY_CLIENT_SECRET) {
  console.warn('SPOTIFY credentials missing — playlist analysis will fail');
}
if (!process.env.GEMINI_API_KEY) {
  console.warn('GEMINI_API_KEY missing — embedding generation will fail');
}
