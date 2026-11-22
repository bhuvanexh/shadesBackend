import { createHmac, timingSafeEqual } from 'node:crypto';
import { email as emailConfig } from '../../config/env.js';

// Per-type unsubscribe links (spec §10): `<base64url(userId.type)>.<hmac>`. No expiry: an old
// email's link should keep working.

const b64 = (s) => Buffer.from(s).toString('base64url');
const sign = (payload) =>
  createHmac('sha256', emailConfig.tokenSecret).update(payload).digest('base64url').slice(0, 32);

export const unsubscribeToken = (userId, type) => {
  const payload = b64(`${userId}.${type}`);
  return `${payload}.${sign(payload)}`;
};

/** → { userId, type } or null when the token is malformed or forged. */
export const readUnsubscribeToken = (token) => {
  const [payload, mac] = String(token || '').split('.');
  if (!payload || !mac) return null;
  const expected = Buffer.from(sign(payload));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  const [userId, type] = Buffer.from(payload, 'base64url').toString().split('.');
  return userId && type ? { userId, type } : null;
};
