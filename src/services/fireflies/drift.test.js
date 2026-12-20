import { describe, expect, it } from 'vitest';
import { NCR_BOX, bounce, hoursFlown, insideNcr, kmFlown, newFlight, positionAt } from './drift.js';

const T0 = new Date('2026-12-20T10:00:00Z');
const later = (hours) => new Date(T0.getTime() + hours * 3_600_000);
const saket = [77.2167, 28.5245];

describe('drift', () => {
  it('bounces off both walls', () => {
    expect(bounce(5, 0, 10)).toBe(5);
    expect(bounce(12, 0, 10)).toBe(8);
    expect(bounce(-3, 0, 10)).toBe(3);
    expect(bounce(25, 0, 10)).toBe(5);
  });

  it('starts at the origin and moves along its heading', () => {
    const f = { origin: saket, heading: 0, speedKmh: 1, createdAt: T0 };
    expect(positionAt(f, T0)).toEqual(saket);
    const [lng, lat] = positionAt(f, later(11));
    expect(lng).toBeCloseTo(saket[0], 6);
    expect(lat).toBeCloseTo(saket[1] + 11 / 110.57, 6); // ~11 km north
  });

  it('never leaves NCR, even after a week', () => {
    for (let h = 0; h <= 7 * 24; h += 7) {
      const p = positionAt({ origin: saket, heading: 57, speedKmh: 1.6, createdAt: T0 }, later(h));
      expect(insideNcr(p)).toBe(true);
    }
  });

  it('stops counting after its life and before its start', () => {
    expect(hoursFlown(T0, later(500))).toBe(168);
    expect(hoursFlown(T0, later(-2))).toBe(0);
    expect(kmFlown({ speedKmh: 1.5, createdAt: T0 }, later(10))).toBe(15);
  });

  it('picks a heading and a slow speed', () => {
    expect(newFlight(() => 0.5)).toEqual({ heading: 180, speedKmh: 1.1 });
    expect(newFlight(() => 0).speedKmh).toBe(0.6);
    expect(NCR_BOX.west).toBeLessThan(NCR_BOX.east);
  });
});
