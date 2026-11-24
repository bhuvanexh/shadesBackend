import { Server } from 'socket.io';
import { corsOrigin } from '../config/env.js';
import { isFeatureEnabled } from '../config/features.js';
import { userFromToken } from '../middlewares/auth.js';
import { blockedIdsFor } from '../modules/people/people.service.js';

// The socket server (spec §10, §12): notifications and the Base chat. A client connects with its
// JWT; each user joins a private room `user:<id>`. While their chat is open they also join `base`.
// Visitors don't connect: they read Base over REST (DECISIONS, Phase 7).
//
// NOTE: more than one API instance needs the Redis adapter (@socket.io/redis-adapter) so rooms
// span processes (NOTICED N43).

let io = null;

export const userRoom = (userId) => `user:${userId}`;
export const BASE_ROOM = 'base';

export const initSocket = (httpServer) => {
  io = new Server(httpServer, {
    cors: { origin: corsOrigin, credentials: true },
    serveClient: false,
  });
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (!token) throw new Error('Missing token');
      const user = await userFromToken(token);
      socket.data.userId = String(user._id);
      next();
    } catch {
      next(new Error('UNAUTHORIZED'));
    }
  });
  io.on('connection', (socket) => {
    socket.join(userRoom(socket.data.userId));
    // Base chat: join while the panel is open. Each socket remembers who it is blocked with, so a
    // blocked person's messages are never even sent to it (spec §18 rule 3).
    socket.on('base:join', async (ack) => {
      if (!isFeatureEnabled('baseChat')) return ack?.({ ok: false });
      socket.data.blocked = await blockedIdsFor(socket.data.userId);
      socket.join(BASE_ROOM);
      return ack?.({ ok: true });
    });
    socket.on('base:leave', () => socket.leave(BASE_ROOM));
  });
  return io;
};

/** Emit to one user's open tabs. A no-op when the socket server isn't running (scripts, tests). */
export const emitToUser = (userId, event, payload) => {
  io?.to(userRoom(String(userId))).emit(event, payload);
};

/** Emit to everyone in a room (e.g. a deleted Base message, slow mode changes). */
export const emitToRoom = (room, event, payload) => {
  io?.to(room).emit(event, payload);
};

/** A new Base message goes socket by socket, skipping anyone blocked with its author. */
export const emitBaseMessage = async (message, authorId) => {
  if (!io) return;
  const author = String(authorId);
  for (const s of await io.in(BASE_ROOM).fetchSockets()) {
    if (s.data.blocked?.has(author)) continue;
    s.emit('base:message', message);
  }
};

/** After a block or unblock, refresh the blocked sets of both people's open sockets. */
export const refreshBlocks = async (userIds) => {
  if (!io) return;
  for (const id of userIds.map(String)) {
    const blocked = await blockedIdsFor(id);
    for (const s of await io.in(userRoom(id)).fetchSockets()) s.data.blocked = blocked;
  }
};

/** Close every open socket of one user (after a ban). */
export const disconnectUser = (userId) => {
  io?.in(userRoom(String(userId))).disconnectSockets(true);
};

export const closeSocket = async () => {
  if (io) await new Promise((resolve) => io.close(resolve));
  io = null;
};
