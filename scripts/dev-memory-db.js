// Development helper: run the API against a throwaway in-memory MongoDB (no Docker needed).
// Everything is lost when it stops. Useful for acceptance scripts and quick checks.
//   node scripts/dev-memory-db.js
import { MongoMemoryServer } from 'mongodb-memory-server';

if (process.env.NODE_ENV === 'production') throw new Error('Development only.');
const mongod = await MongoMemoryServer.create({ instance: { port: 27018 } });
process.env.MONGO_LOCAL_URI = `${mongod.getUri()}shades`;
console.log(`[dev-memory-db] in-memory MongoDB at ${process.env.MONGO_LOCAL_URI}`);
const stop = async () => {
  await mongod.stop();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
await import('../local-dev.js');
