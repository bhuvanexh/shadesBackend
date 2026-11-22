import 'dotenv/config';
process.env.REDIS_REQUIRED = 'true';
await import('./worker.js');
