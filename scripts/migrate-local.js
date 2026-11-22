import 'dotenv/config';

// Same idea as local-dev.js: run migrations against the local Compose database regardless of
// the MONGO_URI in .env (which may point at a shared cluster).
process.env.MONGO_URI = process.env.MONGO_LOCAL_URI || 'mongodb://127.0.0.1:27017/shades';
await import('../src/seed/migrations/run.js');
