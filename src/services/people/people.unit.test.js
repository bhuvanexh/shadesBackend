import { describe, expect, it } from 'vitest';
import { cellToLatLng, latLngToCell } from 'h3-js';
import { DOT_RADIUS_SHARE, areaOf, dotPosition, innerRadiusM } from './position.js';
import { MIN_SUPPORT, SMALL_GROUP, groupAreas, rankGroupItems, itemCounts } from './areas.js';
import { GUEST_HIDE_DAYS, isVisibleUser, nextMilestone, visibleUserFilter } from './visibility.js';
import { NCR_LOCALITIES } from '../../constants/ncr.js';

const CELLS = NCR_LOCALITIES.map(([, lng, lat]) => latLngToCell(lat, lng, 7));
const id = (n) => `6a00000000000000000000${String(n).padStart(2, '0')}`;
const metres = ([lng1, lat1], [lng2, lat2]) =>
  Math.hypot((lng2 - lng1) * 111_320 * Math.cos((lat1 * Math.PI) / 180), (lat2 - lat1) * 110_540);

describe('dotPosition (spec §4.5)', () => {
  it('is deterministic: the same user and cell always give the same point', () => {
    for (const cell of CELLS) expect(dotPosition(id(1), cell)).toEqual(dotPosition(id(1), cell));
  });

  it('differs per person in the same cell', () => {
    const points = new Set(
      Array.from({ length: 50 }, (_, i) => dotPosition(id(i), CELLS[0]).join()),
    );
    expect(points.size).toBe(50);
  });

  it('stays inside the cell, within 60% of its inner radius (plus ~1 m rounding)', () => {
    for (const cell of CELLS) {
      const [lat, lng] = cellToLatLng(cell);
      const limit = DOT_RADIUS_SHARE * innerRadiusM(cell) + 1.5;
      for (let i = 0; i < 200; i += 1) {
        const pos = dotPosition(`${cell}:${i}`, cell);
        expect(latLngToCell(pos[1], pos[0], 7)).toBe(cell);
        expect(metres([lng, lat], pos)).toBeLessThanOrEqual(limit);
      }
    }
  });

  it('rounds to 5 decimals and uses nothing but the id and the cell', () => {
    const [lng, lat] = dotPosition(id(7), CELLS[3]);
    expect(Math.round(lng * 1e5) / 1e5).toBe(lng);
    expect(Math.round(lat * 1e5) / 1e5).toBe(lat);
    expect(dotPosition.length).toBe(2);
  });

  it('groups a cell under its res-6 parent', () => {
    expect(areaOf(CELLS[0])).toHaveLength(15);
    expect(areaOf(CELLS[0])).toBe(areaOf(CELLS[0]));
  });
});

describe('area items: distinctiveness (spec §7.2)', () => {
  // 6 people in this area; NCR has 100 people in total.
  const members = [
    { items: ['popular', 'local', 'rare'] },
    { items: ['popular', 'local'] },
    { items: ['popular', 'local'] },
    { items: ['popular', 'mid'] },
    { items: ['popular', 'mid'] },
    { items: ['popular'] },
  ];
  const ncr = new Map([
    ['popular', 60], // everywhere
    ['local', 4], // three of its four fans live here
    ['mid', 10],
    ['rare', 1], // only one person in NCR, and they live here
  ]);

  it('ranks items distinctive to the area above the most popular ones', () => {
    const ranked = rankGroupItems(members, ncr, 100);
    expect(ranked[0]).toBe('local'); // 3/6 here ÷ 4/100 NCR = 12.5
    expect(ranked.indexOf('mid')).toBeLessThan(ranked.indexOf('popular')); // 2/6÷0.1 > 6/6÷0.6
  });

  it(`needs ${MIN_SUPPORT}+ people in a group of ${SMALL_GROUP}+, so one person's rare pick can't top it`, () => {
    const ranked = rankGroupItems(members, ncr, 100);
    expect(ranked.indexOf('rare')).toBe(ranked.length - 1); // only as a filler
  });

  it(`rotates through all items of a group under ${SMALL_GROUP} people, most shared first`, () => {
    const small = [{ items: ['a', 'b'] }, { items: ['b', 'c'] }];
    expect(rankGroupItems(small, itemCounts(small), 2)).toEqual(['b', 'a', 'c']);
  });

  it('counts a person once per item', () => {
    expect(itemCounts([{ items: ['x', 'x'] }]).get('x')).toBe(1);
  });
});

describe('groupAreas', () => {
  const person = (n, area, pos, locality, items) => ({ id: id(n), area, pos, locality, items });
  const people = [
    person(1, 'A', [77.1, 28.5], 'Saket', ['x']),
    person(2, 'A', [77.3, 28.7], 'Saket', ['x', 'y']),
    person(3, 'A', [77.2, 28.6], 'Hauz Khas', ['y']),
    person(4, 'B', [77.0, 28.4], 'Noida', ['z']),
  ];

  it('groups by area with a count, the members’ centre and the most common locality', () => {
    const [a, b] = groupAreas(people);
    expect(a).toMatchObject({ id: 'A', count: 3, locality: 'Saket', center: [77.2, 28.6] });
    expect(b).toMatchObject({ id: 'B', count: 1, locality: 'Noida', items: ['z'] });
  });

  it('is sorted by size and labels every group with its own items only', () => {
    const groups = groupAreas(people);
    expect(groups.map((g) => g.count)).toEqual([3, 1]);
    expect(groups[0].items.sort()).toEqual(['x', 'y']);
  });
});

describe('visibility rules (spec §7.3)', () => {
  const now = new Date('2026-11-22T12:00:00Z');
  const daysAgo = (d) => new Date(now.getTime() - d * 86_400_000);
  const base = {
    isActive: true,
    role: 'user',
    location: { h3Cell: CELLS[0] },
    lastActiveAt: daysAgo(100),
  };
  const visible = (over, opts = {}) =>
    isVisibleUser({ ...base, ...over }, { now, filledShades: 1, ...opts });

  it('needs a location and a filled shade', () => {
    expect(visible({})).toBe(true);
    expect(visible({ location: undefined })).toBe(false);
    expect(visible({}, { filledShades: 0 })).toBe(false);
  });

  it(`hides guests inactive for more than ${GUEST_HIDE_DAYS} days, not Google users`, () => {
    expect(visible({ role: 'guest', lastActiveAt: daysAgo(13) })).toBe(true);
    expect(visible({ role: 'guest', lastActiveAt: daysAgo(15) })).toBe(false);
    expect(visible({ role: 'user', lastActiveAt: daysAgo(300) })).toBe(true);
  });

  it('hides disabled accounts, and demo users in production only', () => {
    expect(visible({ isActive: false })).toBe(false);
    expect(visible({ isDemo: true })).toBe(true);
    expect(visible({ isDemo: true }, { production: true })).toBe(false);
  });

  it('builds the matching Mongo filter', () => {
    expect(visibleUserFilter({ now, production: true })).toMatchObject({
      isActive: true,
      isDemo: { $ne: true },
    });
    expect(visibleUserFilter({ now })).not.toHaveProperty('isDemo');
  });

  it('milestones: 50, 100, 250, 500, 1000, then every 1,000', () => {
    expect([0, 49, 50, 120, 400, 999, 1000, 2500].map(nextMilestone)).toEqual([
      50, 50, 100, 250, 500, 1000, 2000, 3000,
    ]);
  });
});
