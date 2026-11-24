import { describe, expect, it } from 'vitest';
import { DEMO_PLANS, DEMO_SERIES, isLoopbackUri, planDemoDates } from './demoEvents.js';
import { addDays, dayKey, windowFor } from '../events/time.js';

const ist = (local) => new Date(`${local}+05:30`);
const typeOf = (index) => DEMO_PLANS[index][1];

describe('planDemoDates', () => {
  for (const [label, at] of [
    ['a Tuesday evening', '2026-11-24T19:00:00'],
    ['a Saturday morning', '2026-11-28T09:30:00'],
    ['a Sunday afternoon', '2026-11-29T15:00:00'],
    ['just before midnight', '2026-11-24T23:50:00'],
    ['just after midnight', '2026-11-25T00:05:00'],
  ]) {
    it(`keeps Today, Tomorrow and This weekend full on ${label}`, () => {
      const now = ist(at);
      const today = dayKey(now);
      const dates = planDemoDates(now);
      expect(dates).toHaveLength(24);
      const onToday = dates.filter((d) => dayKey(d.startsAt) === today);
      expect(onToday).toHaveLength(16);
      // Every type has plans today, and nothing today has ended.
      expect(new Set(onToday.map((d) => typeOf(d.index))).size).toBe(8);
      expect(onToday.every((d) => d.endsAt > now && d.endsAt > d.startsAt)).toBe(true);
      expect(onToday.filter((d) => d.startsAt <= now).length).toBe(8);
      // The rest are on later days: tomorrow and the weekend (or the day after tomorrow).
      const later = dates.filter((d) => dayKey(d.startsAt) !== today);
      expect(later).toHaveLength(8);
      expect(later.filter((d) => dayKey(d.startsAt) === addDays(today, 1))).toHaveLength(4);
      const weekend = windowFor('weekend', now).days;
      const afterTomorrow = later.filter((d) => dayKey(d.startsAt) !== addDays(today, 1));
      expect(
        afterTomorrow.every(
          (d) => weekend.includes(dayKey(d.startsAt)) || dayKey(d.startsAt) === addDays(today, 2),
        ),
      ).toBe(true);
    });
  }
});

describe('demo data', () => {
  it('every weekday has at least two weekly series', () => {
    for (let wd = 0; wd < 7; wd += 1)
      expect(DEMO_SERIES.filter((s) => s[5].includes(wd)).length).toBeGreaterThanOrEqual(2);
  });
  it('only ever touches a local database', () => {
    expect(isLoopbackUri('mongodb://127.0.0.1:27017/shades')).toBe(true);
    expect(isLoopbackUri('mongodb://localhost/shades')).toBe(true);
    expect(isLoopbackUri('mongodb+srv://user:pw@cluster0.mongodb.net/shades')).toBe(false);
    expect(isLoopbackUri('mongodb://user:pw@ac-1.mongodb.net:27017/?ssl=true')).toBe(false);
    expect(isLoopbackUri(undefined)).toBe(false);
  });
});
