import { describe, expect, it } from 'vitest';
import { addDays, dayKey, isDayKey, istMidnight, msIntoDay, weekdayOf, windowFor } from './time.js';

// Fixed clocks. 2026-11-24 is a Tuesday; 2026-11-28 Saturday; 2026-11-29 Sunday.
const ist = (local) => new Date(`${local}+05:30`);

describe('IST day keys', () => {
  it('uses the IST date, not UTC, around midnight', () => {
    expect(dayKey(ist('2026-11-24T23:59:59'))).toBe('2026-11-24');
    expect(dayKey(ist('2026-11-25T00:00:00'))).toBe('2026-11-25');
    // 18:30 UTC is IST midnight
    expect(dayKey(new Date('2026-11-24T18:29:59Z'))).toBe('2026-11-24');
    expect(dayKey(new Date('2026-11-24T18:30:00Z'))).toBe('2026-11-25');
  });
  it('istMidnight, addDays, weekdayOf, msIntoDay', () => {
    expect(istMidnight('2026-11-25').toISOString()).toBe('2026-11-24T18:30:00.000Z');
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(weekdayOf('2026-11-24')).toBe(2);
    expect(weekdayOf('2026-11-29')).toBe(0);
    expect(msIntoDay(ist('2026-11-24T21:30:00'))).toBe(21.5 * 3600000);
  });
  it('validates day keys', () => {
    expect(isDayKey('2026-11-24')).toBe(true);
    expect(isDayKey('2026-02-30')).toBe(false);
    expect(isDayKey('24-11-2026')).toBe(false);
  });
});

describe('windows (spec §7.4)', () => {
  const span = (w) => [w.from.toISOString(), w.to.toISOString(), w.days];
  it('today and tomorrow are whole IST dates', () => {
    const now = ist('2026-11-24T23:50:00');
    expect(span(windowFor('today', now))).toEqual([
      '2026-11-23T18:30:00.000Z',
      '2026-11-24T18:30:00.000Z',
      ['2026-11-24'],
    ]);
    expect(windowFor('tomorrow', now).days).toEqual(['2026-11-25']);
    // Next 7 days (Phase 11): today and the six after it.
    expect(windowFor('week', now).days).toEqual([
      '2026-11-24',
      '2026-11-25',
      '2026-11-26',
      '2026-11-27',
      '2026-11-28',
      '2026-11-29',
      '2026-11-30',
    ]);
  });
  it('upcoming: today and the next 89 days (every present and future plan)', () => {
    const now = ist('2026-11-24T10:00:00');
    const w = windowFor('upcoming', now);
    expect(w.days).toHaveLength(90);
    expect(w.days[0]).toBe('2026-11-24');
    expect(w.days[89]).toBe('2027-02-21');
    expect(w.from.toISOString()).toBe('2026-11-23T18:30:00.000Z');
    expect(w.to.toISOString()).toBe('2027-02-21T18:30:00.000Z');
  });
  it('flips at IST midnight, not UTC midnight', () => {
    expect(windowFor('today', ist('2026-11-25T00:05:00')).days).toEqual(['2026-11-25']);
    // 05:00 IST is still the previous UTC date
    expect(windowFor('today', ist('2026-11-25T05:00:00')).days).toEqual(['2026-11-25']);
  });
  it('this weekend: the coming Saturday–Sunday on weekdays', () => {
    expect(windowFor('weekend', ist('2026-11-24T10:00:00')).days).toEqual([
      '2026-11-28',
      '2026-11-29',
    ]);
    // Friday just before midnight → still the coming weekend
    expect(windowFor('weekend', ist('2026-11-27T23:59:00')).days).toEqual([
      '2026-11-28',
      '2026-11-29',
    ]);
  });
  it('on Saturday it is Saturday and Sunday; on Sunday it is just today', () => {
    expect(windowFor('weekend', ist('2026-11-28T00:00:00')).days).toEqual([
      '2026-11-28',
      '2026-11-29',
    ]);
    expect(windowFor('weekend', ist('2026-11-29T23:59:00')).days).toEqual(['2026-11-29']);
    // Sunday → Monday at IST midnight: the next weekend
    expect(windowFor('weekend', ist('2026-11-30T00:00:00')).days).toEqual([
      '2026-12-05',
      '2026-12-06',
    ]);
  });
  it('rejects unknown windows', () => {
    expect(() => windowFor('someday')).toThrow();
  });
});
