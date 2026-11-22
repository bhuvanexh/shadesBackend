import { Server } from 'socket.io';
import { corsOrigin } from '../config/env.js';
import { userFromToken } from '../middlewares/auth.js';

// The socket server (spec §10), shared with Base chat in Phase 7. A client connects with its JWT;
// each user joins a private room `user:<id>` that notifications are emitted to.
//
// NOTE: more than one API instance needs the Redis adapter (@socket.io/redis-adapter) so rooms
// span processes (NOTICED, Phase 5).

let io = null;

export const userRoom = (userId) => `user:${userId}`;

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
  });
  return io;
};

/** Emit to one user's open tabs. A no-op when the socket server isn't running (scripts, tests). */
export const emitToUser = (userId, event, payload) => {
  io?.to(userRoom(String(userId))).emit(event, payload);
};

export const closeSocket = async () => {
  if (io) await new Promise((resolve) => io.close(resolve));
  io = null;
};
