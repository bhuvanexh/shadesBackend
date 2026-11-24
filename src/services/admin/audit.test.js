import { describe, expect, it } from 'vitest';
import { summarize, targetOf } from './audit.js';
import { chartRows, eligibleAreas } from '../../modules/admin/charts.service.js';

describe('audit summarize', () => {
  it('keeps a short copy and hides secrets', () => {
    const long = 'x'.repeat(300);
    const out = summarize({
      reason: long,
      email: 'a@b.c',
      token: 'abc',
      nested: { apiKey: 'k', deep: { deeper: { x: 1 } } },
      list: Array.from({ length: 15 }, (_, i) => i),
    });
    expect(out.reason).toHaveLength(121);
    expect(out.email).toBe('[hidden]');
    expect(out.token).toBe('[hidden]');
    expect(out.nested.apiKey).toBe('[hidden]');
    expect(out.nested.deep).toBe('{…}');
    expect(out.list).toHaveLength(11);
    expect(out.list.at(-1)).toBe('…5 more');
  });

  it('is empty for no body', () => {
    expect(summarize(undefined)).toEqual({});
    expect(summarize({})).toEqual({});
  });

  it('finds the target in route params', () => {
    expect(targetOf({ id: 'abc' })).toBe('abc');
    expect(targetOf({ id: 'abc', date: '2026-11-24' })).toBe('abc 2026-11-24');
    expect(targetOf({})).toBeNull();
  });
});

describe('chart rules (≥ 3 people)', () => {
  const counts = [
    { itemId: 'a', people: 10 },
    { itemId: 'b', people: 3 },
    { itemId: 'c', people: 2 },
    { itemId: 'd', people: 5 },
    { itemId: 'e', people: 1 },
  ];
  it('top: most people first, nothing under 3', () => {
    expect(chartRows(counts).map((r) => r.itemId)).toEqual(['a', 'd', 'b']);
  });
  it('rare: fewest people first, still nothing under 3', () => {
    expect(chartRows(counts, { order: 'rare' }).map((r) => r.itemId)).toEqual(['b', 'd', 'a']);
  });
  it('limits rows', () => {
    expect(chartRows(counts, { limit: 1 })).toHaveLength(1);
  });
  it('areas need 3 people and a name', () => {
    expect(
      eligibleAreas([
        { area: 'Saket', people: 3 },
        { area: 'Dwarka', people: 2 },
        { area: null, people: 9 },
        { area: 'Hauz Khas', people: 7 },
      ]),
    ).toEqual([
      { area: 'Hauz Khas', people: 7 },
      { area: 'Saket', people: 3 },
    ]);
  });
});
