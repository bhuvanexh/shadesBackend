import { describe, expect, it } from 'vitest';
import { currentYear, highlightCards, isValidBorn, lifeYears } from './life.js';

const NOW = new Date('2026-12-20T10:00:00Z');

describe('lifeYears', () => {
  it('shows born, 10, 18, 21 and now', () => {
    expect(lifeYears(1998, NOW)).toEqual([
      { year: 1998, age: 0, label: 'born' },
      { year: 2008, age: 10, label: 'age' },
      { year: 2016, age: 18, label: 'age' },
      { year: 2019, age: 21, label: 'age' },
      { year: 2026, age: 28, label: 'now' },
    ]);
  });

  it('starts at 1995 for people born before it', () => {
    const years = lifeYears(1988, NOW);
    expect(years[0]).toEqual({ year: 1995, age: 7, label: 'start' });
    expect(years.map((y) => y.year)).toEqual([1995, 1998, 2006, 2009, 2026]);
  });

  it('drops future years and collapses duplicates', () => {
    expect(lifeYears(2010, NOW).map((y) => y.year)).toEqual([2010, 2020, 2026]);
    expect(lifeYears(2026, NOW)).toEqual([{ year: 2026, age: 0, label: 'born' }]);
  });

  it('refuses impossible years', () => {
    expect(lifeYears(2027, NOW)).toEqual([]);
    expect(lifeYears(1800, NOW)).toEqual([]);
    expect(isValidBorn(1998.5, NOW)).toBe(false);
  });

  it('uses the IST year', () => {
    // 31 Dec 2025, 20:00 UTC is already 1 Jan 2026 in India.
    expect(currentYear(new Date('2025-12-31T20:00:00Z'))).toBe(2026);
  });
});

describe('highlightCards', () => {
  const card = (type, id = type) => ({ id, type });

  it('takes the warm cards first, one per type', () => {
    const cards = [
      card('tragedy'),
      card('sport'),
      card('film'),
      card('film', 'film2'),
      card('launch'),
    ];
    expect(highlightCards(cards).map((c) => c.id)).toEqual(['film', 'launch', 'sport']);
  });

  it('never picks losses or tragedies', () => {
    expect(highlightCards([card('loss'), card('tragedy')])).toEqual([]);
  });
});
