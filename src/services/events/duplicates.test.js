import { describe, expect, it } from 'vitest';
import { compareEvents, findDuplicates, metersBetween, titleSimilarity } from './duplicates.js';

const HKV = [77.1947, 28.5535]; // Hauz Khas Village
const ist = (local) => new Date(`${local}+05:30`);
const base = {
  shade: 'music',
  title: 'Jazz Night at Piano Man',
  startsAt: ist('2026-11-28T21:00:00'),
  coordinates: HKV,
};
// ~111 m per 0.001° of latitude
const north = (m) => [HKV[0], HKV[1] + m / 111_000];

describe('title similarity', () => {
  it('ignores case, punctuation, accents and filler words', () => {
    expect(titleSimilarity('Jazz Night @ Piano Man!', 'jazz at the piano man')).toBe(1);
    expect(titleSimilarity('Café Sessions: Indie', 'Cafe indie')).toBe(1);
  });
  it('filler words alone do not make titles alike', () => {
    expect(titleSimilarity('Jazz Night', 'Comedy Night')).toBe(0);
    expect(titleSimilarity('Live at the venue', 'Live at the venue')).toBe(1);
    expect(titleSimilarity('Live night', 'The event')).toBe(0);
  });
  it('partial overlap', () => {
    expect(titleSimilarity('Open Mic Poetry', 'Open Mic Comedy')).toBe(0.5);
    expect(titleSimilarity('Open mic poetry slam', 'Open mic comedy')).toBe(0.4);
  });
});

describe('duplicate warning (spec §13)', () => {
  it('fires for near-identical events', () => {
    const other = {
      ...base,
      title: 'Jazz night — Piano Man',
      startsAt: ist('2026-11-28T22:15:00'),
      coordinates: north(150),
    };
    const r = compareEvents(base, other);
    expect(r.duplicate).toBe(true);
    expect(r.minutesApart).toBe(75);
    expect(r.meters).toBeGreaterThan(140);
    expect(r.meters).toBeLessThan(160);
  });
  it('edges are inclusive: 90 minutes and 300 m', () => {
    const other = { ...base, startsAt: ist('2026-11-28T22:30:00'), coordinates: north(299) };
    expect(compareEvents(base, other).duplicate).toBe(true);
  });
  it('does not fire for distinct events', () => {
    const cases = [
      { ...base, shade: 'film' }, // another shade
      { ...base, startsAt: ist('2026-11-28T22:31:00') }, // 91 minutes later
      { ...base, coordinates: north(320) }, // 320 m away
      { ...base, title: 'Blues jam' }, // different title
      { ...base, startsAt: ist('2026-11-29T21:00:00') }, // next day, same time
    ];
    for (const other of cases) expect(compareEvents(base, other).duplicate).toBe(false);
  });
  it('findDuplicates returns only matches, best first', () => {
    const exact = { ...base, id: 'exact' };
    const close = { ...base, id: 'close', title: 'Jazz at Piano Man with friends' };
    const far = { ...base, id: 'far', coordinates: north(2000) };
    const found = findDuplicates(base, [far, close, exact]).map((d) => d.other.id);
    expect(found).toEqual(['exact', 'close']);
  });
  it('metersBetween is sane', () => {
    expect(Math.round(metersBetween([77.2, 28.6], [77.2, 28.601]))).toBe(111);
  });
});
