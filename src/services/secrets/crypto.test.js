import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { decryptSecret, encryptSecret, secretsKeyProblem } from './crypto.js';

const KEY = crypto.randomBytes(32).toString('base64');
const HEX = crypto.randomBytes(32).toString('hex');

describe('secrets crypto', () => {
  it('round-trips with a base64 and a hex key', () => {
    for (const k of [KEY, HEX]) {
      const box = encryptSecret('gsk_secret_123', k);
      expect(box.data).not.toContain('gsk_secret_123');
      expect(decryptSecret(box, k)).toBe('gsk_secret_123');
    }
  });

  it('uses a fresh IV every time', () => {
    expect(encryptSecret('x', KEY).iv).not.toBe(encryptSecret('x', KEY).iv);
  });

  it('refuses a wrong key or a tampered box', () => {
    const box = encryptSecret('abc', KEY);
    expect(() => decryptSecret(box, crypto.randomBytes(32).toString('base64'))).toThrow();
    expect(() => decryptSecret({ ...box, data: Buffer.from('zzz').toString('base64') }, KEY)).toThrow();
  });

  it('explains a missing or malformed SECRETS_KEY', () => {
    expect(secretsKeyProblem('')).toMatch(/not set/);
    expect(secretsKeyProblem('short')).toMatch(/32 bytes/);
    expect(secretsKeyProblem(KEY)).toBeNull();
    expect(() => encryptSecret('x', '')).toThrow(/not set/);
  });
});
