import { describe, expect, it } from 'vitest';
import { LIFE_DAYS, pickSky, weight } from './pick.js';

const DAY = 24 * 60 * 60 * 1000;
const now = Date.UTC(2026, 11, 20);
const star = (id, ageDays, catches = 0) => ({
  id,
  createdAt: new Date(now - ageDays * DAY),
  catches,
});

describe('star weight', () => {
  it('prefers new stars and stars few people caught', () => {
    expect(weight(star('a', 0), now)).toBeGreaterThan(weight(star('b', 44), now));
    expect(weight(star('a', 1, 0), now)).toBeGreaterThan(weight(star('b', 1, 30), now));
  });
  it('never drops to zero, so old stars still get seen', () => {
    expect(weight(star('a', LIFE_DAYS + 2, 500), now)).toBeGreaterThan(0.1);
  });
});

describe('pickSky', () => {
  it('returns at most `size` distinct stars', () => {
    const all = Array.from({ length: 50 }, (_, i) => star(String(i), i % 7, i));
    const picked = pickSky(all, { now, size: 20 });
    expect(picked).toHaveLength(20);
    expect(new Set(picked.map((s) => s.id)).size).toBe(20);
  });
  it('returns everything when there are fewer candidates than the size', () => {
    expect(pickSky([star('a', 0), star('b', 1)], { now })).toHaveLength(2);
    expect(pickSky([], { now })).toEqual([]);
  });
  it('with the same draw, the heavier star wins', () => {
    const picked = pickSky([star('old', 6, 40), star('new', 0, 0)], {
      now,
      size: 1,
      rand: () => 0.5,
    });
    expect(picked[0].id).toBe('new');
  });
});
