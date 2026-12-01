import 'dotenv/config';
import http from 'node:http';
import connectDB from './src/config/db.js';
import redis from './src/config/redis.js';
import app from './src/app.js';
import { initSocket } from './src/realtime/socket.js';
import { port } from './src/config/env.js';

// Eager imports so createIndexes() runs against every model on boot.
import User from './src/models/User.js';
import UserShade from './src/models/UserShade.js';
import FistBump from './src/models/FistBump.js';
import Notification from './src/models/Notification.js';
import Counter from './src/models/Counter.js';
import BaseMessage from './src/models/BaseMessage.js';
import Setting from './src/models/Setting.js';
import Conversation from './src/models/Conversation.js';
import Message from './src/models/Message.js';
import BlockList from './src/models/BlockList.js';
import Report from './src/models/Report.js';
import Event from './src/models/Event.js';
import EventType, { defaultShadeFor } from './src/models/EventType.js';
import EventGoing from './src/models/EventGoing.js';
import Venue from './src/models/Venue.js';
import Area from './src/models/Area.js';
import AdminAction from './src/models/AdminAction.js';

await connectDB();
console.log('DB connected');

if (process.env.NODE_ENV === 'production' || process.env.REDIS_REQUIRED === 'true') {
  await redis.ping();
  console.log('Redis connected');
} else {
  console.log('Redis optional in local development; continuing without a Redis health check');
}

// Idempotent — safe on every boot. Without this, Mongoose creates indexes
// lazily and queries may run unindexed until the first write to each collection.
await Promise.all([
  User.createIndexes(),
  UserShade.createIndexes(),
  FistBump.createIndexes(),
  Notification.createIndexes(),
  Counter.createIndexes(),
  BaseMessage.createIndexes(),
  Setting.createIndexes(),
  Conversation.createIndexes(),
  Message.createIndexes(),
  BlockList.createIndexes(),
  Report.createIndexes(),
  Event.createIndexes(),
  EventType.createIndexes(),
  EventGoing.createIndexes(),
  Venue.createIndexes(),
  Area.createIndexes(),
  AdminAction.createIndexes(),
]);
console.log('Indexes synced');

if ((await EventType.estimatedDocumentCount()) === 0) {
  await EventType.insertMany(
    [
      { name: 'Music', slug: 'music', emoji: '🎸', color: '#8b6bff', sortOrder: 10 },
      { name: 'Comedy', slug: 'comedy', emoji: '🎤', color: '#ff7a3d', sortOrder: 20 },
      { name: 'Film & Art', slug: 'film-art', emoji: '🎨', color: '#ff4fa3', sortOrder: 30 },
      { name: 'Books', slug: 'books', emoji: '📚', color: '#1fc7b0', sortOrder: 40 },
      { name: 'Food', slug: 'food', emoji: '🍜', color: '#ffcf1f', sortOrder: 50 },
      { name: 'Move', slug: 'move', emoji: '🏃', color: '#2fcf6a', sortOrder: 60 },
      { name: 'Tech', slug: 'tech', emoji: '💻', color: '#2fa8ff', sortOrder: 70 },
      { name: 'Walks', slug: 'walks', emoji: '🏛️', color: '#e0a060', sortOrder: 80 },
    ].map((type) => ({ ...type, shade: defaultShadeFor(type.slug) })),
  );
  console.log('Seeded initial event type master data');
}

// One HTTP server for the API and the socket server (notifications now, Base chat in Phase 7).
const server = http.createServer(app);
initSocket(server);
server.listen(port, () => {
  console.log(`Shades API listening on port ${port} (HTTP + socket)`);
});
