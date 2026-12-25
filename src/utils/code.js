import { randomBytes } from 'node:crypto';

// Short codes for links people send each other. No look-alikes (0/o, 1/l/i).
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';

export const randomCode = (n) =>
  [...randomBytes(n)].map((b) => ALPHABET[b % ALPHABET.length]).join('');
export const CODE_PATTERN = /^[a-hjkmnp-z2-9]{6,16}$/;
