import { describe, expect, it } from 'vitest';
import { existsSync } from 'node:fs';
import { AVATAR_IDS, AVATAR_SET_VERSION } from '../../constants/profile.js';
import { avatarDataUri } from './render.js';

describe('preset avatars (spec §4.4)', () => {
  it('loads the generated manifest with every id existing users may hold', () => {
    expect(AVATAR_SET_VERSION).toMatch(/^[0-9a-f]{8}$/);
    for (let i = 1; i <= 24; i += 1)
      expect(AVATAR_IDS).toContain(`av${String(i).padStart(2, '0')}`);
    expect(Object.isFrozen(AVATAR_IDS)).toBe(true);
  });

  it('has a card JPEG for every id', () => {
    for (const id of AVATAR_IDS) {
      expect(existsSync(new URL(`../../assets/avatars/${id}.jpg`, import.meta.url))).toBe(true);
    }
  });

  it('embeds the JPEG as a data URI and falls back for unknown or unsafe ids', () => {
    const uri = avatarDataUri('av07');
    expect(uri.startsWith('data:image/jpeg;base64,/9j/')).toBe(true);
    expect(avatarDataUri('av07')).toBe(uri);
    for (const bad of ['av99', '../../config/env', undefined]) {
      expect(avatarDataUri(bad).startsWith('data:image/svg+xml;base64,')).toBe(true);
    }
  });
});
