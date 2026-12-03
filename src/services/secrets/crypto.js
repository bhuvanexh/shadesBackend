import crypto from 'node:crypto';

// Encrypts secrets kept in the database (Phase 31: AI provider keys) with AES-256-GCM under
// SECRETS_KEY (32 bytes, base64 or hex). Without SECRETS_KEY, saving a secret is refused with a
// clear message; nothing crashes.

const decodeKey = (raw) => {
  const text = String(raw || '').trim();
  if (!text) return null;
  const buf = /^[0-9a-f]{64}$/i.test(text) ? Buffer.from(text, 'hex') : Buffer.from(text, 'base64');
  return buf.length === 32 ? buf : null;
};

export const secretsKeyProblem = (raw = process.env.SECRETS_KEY) => {
  if (!String(raw || '').trim())
    return 'SECRETS_KEY is not set on the server, so API keys can’t be saved. Add it to the server .env (see .env.example).';
  if (!decodeKey(raw)) return 'SECRETS_KEY must be 32 bytes, as 64 hex characters or base64.';
  return null;
};

export const encryptSecret = (plain, raw = process.env.SECRETS_KEY) => {
  const key = decodeKey(raw);
  if (!key) throw new Error(secretsKeyProblem(raw));
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const data = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    data: data.toString('base64'),
  };
};

export const decryptSecret = (box, raw = process.env.SECRETS_KEY) => {
  const key = decodeKey(raw);
  if (!key) throw new Error(secretsKeyProblem(raw));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(box.tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(box.data, 'base64')),
    decipher.final(),
  ]).toString('utf8');
};
