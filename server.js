import 'dotenv/config';
import connectDB from './src/config/db.js';
import redis from './src/config/redis.js';
import app from './src/app.js';
import { port } from './src/config/env.js';

// Eager imports so createIndexes() runs against every model on boot.
import User from './src/models/User.js';
import UserShade from './src/models/UserShade.js';
import ConnectionRequest from './src/models/ConnectionRequest.js';
import Conversation from './src/models/Conversation.js';
import Message from './src/models/Message.js';
import BlockList from './src/models/BlockList.js';
import Report from './src/models/Report.js';

await connectDB();
console.log('DB connected');

await redis.ping();
console.log('Redis connected');

// Idempotent — safe on every boot. Without this, Mongoose creates indexes
// lazily and queries may run unindexed until the first write to each collection.
await Promise.all([
  User.createIndexes(),
  UserShade.createIndexes(),
  ConnectionRequest.createIndexes(),
  Conversation.createIndexes(),
  Message.createIndexes(),
  BlockList.createIndexes(),
  Report.createIndexes(),
]);
console.log('Indexes synced');

app.listen(port, () => {
  console.log(`Shades API listening on port ${port}`);
});
