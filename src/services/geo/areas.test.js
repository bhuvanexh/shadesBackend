import { describe, expect, it } from 'vitest';
import { nearestIn, normaliseText, personAreaLabel } from './areas.js';
import { rankVenues } from '../../modules/venues/venues.service.js';

const mk = (key, label, lat, lng, parentKey = null) => ({ key, label, lat, lng, parentKey });
const list = [
  mk('delhi--saket', 'Saket', 28.5245, 77.2066),
  mk('delhi--press-enclave-saket', 'Press Enclave, Saket', 28.528, 77.21, 'delhi--saket'),
  mk('delhi--hauz-khas', 'Hauz Khas', 28.5494, 77.2001),
];
const byKey = new Map(list.map((a) => [a.key, a]));

describe('areas (Phase 14)', () => {
  it('normalises text for matching', () => {
    expect(normaliseText("  Humayun's Tomb – Nizamuddin ")).toBe('humayun s tomb nizamuddin');
  });

  it('finds the nearest area within range, optionally top-level only', () => {
    const p = { lat: 28.5279, lng: 77.2099 };
    expect(nearestIn(list, p).key).toBe('delhi--press-enclave-saket');
    expect(nearestIn(list, p, { topLevel: true }).key).toBe('delhi--saket');
    expect(nearestIn(list, { lat: 19.07, lng: 72.87 })).toBe(null);
  });

  it("names a person's area by the top level", () => {
    expect(personAreaLabel(byKey.get('delhi--press-enclave-saket'), byKey)).toBe('Saket');
    expect(personAreaLabel(byKey.get('delhi--hauz-khas'), byKey)).toBe('Hauz Khas');
    expect(personAreaLabel(null, byKey)).toBe(null);
  });
});

describe('venue search ranking', () => {
  it('puts names starting with the query first, then word starts, then event venues', () => {
    const venues = [
      { name: 'Café Piano', kind: 'cafe' },
      { name: 'The Piano Man Jazz Club', kind: 'music' },
      { name: 'Piano Man', kind: 'music' },
      { name: 'Pianoforte Store', kind: 'other' },
    ];
    expect(rankVenues(venues, 'piano').map((v) => v.name)).toEqual([
      'Piano Man',
      'Pianoforte Store',
      'The Piano Man Jazz Club',
      'Café Piano',
    ]);
  });
});
