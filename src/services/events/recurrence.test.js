import { describe, expect, it } from 'vitest';
import {
  expand,
  nextOccurrence,
  occurrenceKey,
  occursOn,
  parseOccurrenceKey,
} from './recurrence.js';
import { windowFor } from './time.js';

const ist = (local) => new Date(`${local}+05:30`);
const dates = (list) => list.map((o) => o.date);

// Every Tuesday and Saturday 21:00–23:00 IST from Tue 2026-11-24, until 2026-12-19.
const series = (over = {}) => ({
  startsAt: ist('2026-11-24T21:00:00'),
  endsAt: ist('2026-11-24T23:00:00'),
  recurrence: { weekdays: [2, 6], until: '2026-12-19' },
  exceptions: [],
  ...over,
});

describe('occurrence keys', () => {
  it('round-trips', () => {
    expect(occurrenceKey('abc', '2026-11-28')).toBe('abc_20261128');
    expect(parseOccurrenceKey('abc_20261128')).toEqual({ id: 'abc', date: '2026-11-28' });
    expect(parseOccurrenceKey('abc')).toEqual({ id: 'abc', date: null });
    expect(parseOccurrenceKey('abc_2026')).toEqual({ id: '', date: null });
    expect(parseOccurrenceKey('a_b_c').id).toBe('');
  });
});

describe('weekly expansion (spec §13)', () => {
  it('lists the chosen weekdays inside the window, at the series time of day', () => {
    const out = expand(series(), ist('2026-11-23T00:00:00'), ist('2026-12-07T00:00:00'));
    expect(dates(out)).toEqual(['2026-11-24', '2026-11-28', '2026-12-01', '2026-12-05']);
    expect(out[1].startsAt.toISOString()).toBe(ist('2026-11-28T21:00:00').toISOString());
    expect(out[1].endsAt.toISOString()).toBe(ist('2026-11-28T23:00:00').toISOString());
  });
  it('never before the first date or after the end date', () => {
    const out = expand(series(), ist('2026-11-01T00:00:00'), ist('2027-01-31T00:00:00'));
    expect(out[0].date).toBe('2026-11-24');
    expect(out.at(-1).date).toBe('2026-12-19');
    expect(out).toHaveLength(8);
  });
  it('skips cancelled dates', () => {
    const out = expand(
      series({ exceptions: ['2026-11-28'] }),
      ist('2026-11-23T00:00:00'),
      ist('2026-12-02T00:00:00'),
    );
    expect(dates(out)).toEqual(['2026-11-24', '2026-12-01']);
    expect(occursOn(series({ exceptions: ['2026-11-28'] }), '2026-11-28')).toBe(false);
  });
  it('without an end date it keeps going', () => {
    const open = series({ recurrence: { weekdays: [2], until: null } });
    expect(dates(expand(open, ist('2027-03-01T00:00:00'), ist('2027-03-08T00:00:00')))).toEqual([
      '2027-03-02',
    ]);
  });

  describe('around IST midnight (fixed clocks)', () => {
    // A late set: Saturdays 23:30 → 02:00 Sunday.
    const late = series({
      startsAt: ist('2026-11-28T23:30:00'),
      endsAt: ist('2026-11-29T02:00:00'),
      recurrence: { weekdays: [6], until: null },
    });
    it('belongs to the IST date it starts on', () => {
      const sat = windowFor('today', ist('2026-11-28T12:00:00'));
      expect(dates(expand(late, sat.from, sat.to))).toEqual(['2026-11-28']);
    });
    it('still shows on Sunday morning while it runs past midnight', () => {
      const sun = windowFor('today', ist('2026-11-29T01:00:00'));
      expect(dates(expand(late, sun.from, sun.to))).toEqual(['2026-11-28']);
    });
    it('the weekend window seen on Sunday includes Saturday night’s set only while it runs', () => {
      const w = windowFor('weekend', ist('2026-11-29T01:00:00'));
      expect(w.days).toEqual(['2026-11-29']);
      expect(dates(expand(late, w.from, w.to))).toEqual(['2026-11-28']);
    });
    it('a 00:15 IST start is the next IST day, even though UTC says otherwise', () => {
      const early = series({
        startsAt: ist('2026-11-25T00:15:00'), // Wednesday IST, Tuesday 18:45 UTC
        endsAt: ist('2026-11-25T01:00:00'),
        recurrence: { weekdays: [3], until: null },
      });
      const tue = windowFor('today', ist('2026-11-24T20:00:00'));
      const wed = windowFor('tomorrow', ist('2026-11-24T20:00:00'));
      expect(expand(early, tue.from, tue.to)).toEqual([]);
      expect(dates(expand(early, wed.from, wed.to))).toEqual(['2026-11-25']);
    });
  });

  it('one-off events are their own single occurrence', () => {
    const once = { startsAt: ist('2026-11-24T19:00:00'), endsAt: ist('2026-11-24T22:00:00') };
    const w = windowFor('today', ist('2026-11-24T08:00:00'));
    expect(dates(expand(once, w.from, w.to))).toEqual(['2026-11-24']);
    const t = windowFor('tomorrow', ist('2026-11-24T08:00:00'));
    expect(expand(once, t.from, t.to)).toEqual([]);
  });

  it('nextOccurrence skips ended and cancelled dates', () => {
    const s = series({ exceptions: ['2026-11-28'] });
    expect(nextOccurrence(s, ist('2026-11-24T23:30:00')).date).toBe('2026-12-01');
    expect(nextOccurrence(s, ist('2026-11-24T22:00:00')).date).toBe('2026-11-24');
    expect(nextOccurrence(s, ist('2026-12-20T00:00:00'))).toBeNull();
  });
});
