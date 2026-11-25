import { describe, expect, it } from 'vitest';
import { USERNAME_REGEX } from '../../constants/profile.js';
import { loadUsernames } from './loadNames.js';

const seeded = (seed) => {
  let s = seed;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
};

describe('loadUsernames', () => {
  it('makes unique names that fit the username rules', () => {
    const names = loadUsernames(2000, seeded(7));
    expect(names).toHaveLength(2000);
    expect(new Set(names).size).toBe(2000);
    for (const name of names) expect(name, name).toMatch(USERNAME_REGEX);
  });

  it('never uses the old load_ prefix', () => {
    expect(loadUsernames(500, seeded(3)).some((n) => n.startsWith('load_'))).toBe(false);
  });

  it('is deterministic for the same random source', () => {
    expect(loadUsernames(50, seeded(11))).toEqual(loadUsernames(50, seeded(11)));
  });

  it('leaves taken names alone', () => {
    const first = loadUsernames(40, seeded(5));
    const taken = new Set(first.slice(0, 20));
    const again = loadUsernames(40, seeded(5), taken);
    expect(again.some((n) => taken.has(n))).toBe(false);
    expect(again).toHaveLength(40);
  });

  it('reads like people, not test data', () => {
    const names = loadUsernames(30, seeded(9));
    expect(names.every((n) => /^[a-z]/.test(n))).toBe(true);
  });
});
