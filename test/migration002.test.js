import { describe, expect, it } from 'vitest';
import { ObjectId } from 'mongodb';
import { migrateUserDoc } from '../src/seed/migrations/002-v3-accounts.js';
import { AVATAR_IDS } from '../src/constants/profile.js';

const v2Doc = (overrides = {}) => ({
  _id: new ObjectId(),
  email: 'demo.person.01@shades.dev',
  username: 'Sana_Sketches',
  passwordHash: 'hash',
  role: 'user',
  location: { type: 'Point', coordinates: [77.1943, 28.5535] },
  locationPlaceName: 'Hauz Khas, Delhi NCR (demo)',
  h3Cells: { res7: 'x' },
  avatar: { url: 'https://s3/x.png', key: 'x' },
  socialHandles: {
    instagram: 'sana',
    twitter: 'sana_x',
    website: 'https://sana.dev',
    github: 'sana',
  },
  lastSeenAt: new Date('2026-10-01'),
  createdAt: new Date('2026-06-01'),
  ...overrides,
});

describe('migration 002: v2 accounts → v3', () => {
  it('converts a demo account: cell from the old pin, no coordinates, no password', () => {
    const { $set, $unset } = migrateUserDoc(v2Doc());
    expect($set).toMatchObject({
      isDemo: true,
      role: 'user',
      username: 'sana_sketches',
      location: { localityName: 'Hauz Khas' },
      socials: { instagram: 'sana', x: 'sana_x', other: 'https://sana.dev', letterboxd: '' },
      lastActiveAt: new Date('2026-10-01'),
    });
    expect($set.location.h3Cell).toMatch(/^87/);
    expect(AVATAR_IDS).toContain($set.avatarId);
    expect(Object.keys($unset)).toEqual(
      expect.arrayContaining([
        'passwordHash',
        'email',
        'locationPlaceName',
        'h3Cells',
        'avatar',
        'socialHandles',
      ]),
    );
    expect(JSON.stringify($set)).not.toMatch(/coordinates|github/);
  });

  it('drops a location outside NCR and marks non-seeded accounts as not demo', () => {
    const { $set, $unset } = migrateUserDoc(
      v2Doc({
        email: 'alice@example.com',
        location: { type: 'Point', coordinates: [72.8777, 19.076] },
      }),
    );
    expect($set.isDemo).toBe(false);
    expect($set.location).toBeUndefined();
    expect($unset).toHaveProperty('location');
  });

  it('skips documents already on v3', () => {
    expect(
      migrateUserDoc({ _id: new ObjectId(), username: 'x', avatarId: 'av01', role: 'guest' }),
    ).toBeNull();
  });
});
