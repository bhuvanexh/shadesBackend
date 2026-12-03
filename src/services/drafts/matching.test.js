import { describe, expect, it } from 'vitest';
import { areaMatch, expandArea, venueFit } from './place.js';
import { draftMatches } from './duplicates.js';

describe('venueFit', () => {
  const flow = { name: 'Flow Brew & Dine', area: 'Saket', address: '' };
  it('is high for the same name in the same area', () => {
    expect(venueFit(flow, { venueName: 'Flow Brew & Dine', area: 'Saket' })).toBe('high');
    expect(venueFit(flow, { venueName: 'flow brew and dine', area: 'Saket, Delhi' })).toBe('high');
  });
  it('is medium without an area, and null in another area', () => {
    expect(venueFit(flow, { venueName: 'Flow Brew & Dine', area: '' })).toBe('medium');
    expect(venueFit(flow, { venueName: 'Flow Brew & Dine', area: 'Noida' })).toBeNull();
  });
  it('is null for a different place', () => {
    expect(venueFit(flow, { venueName: 'PCO', area: 'Saket' })).toBeNull();
  });
});

describe('expandArea', () => {
  it('spells out short forms organisers use', () => {
    expect(expandArea('GCR')).toBe('Golf Course Road');
    expect(expandArea('GCR, Gurgaon')).toBe('Golf Course Road, Gurgaon');
    expect(expandArea('HKV')).toBe('Hauz Khas Village');
    expect(expandArea('Saket')).toBe('Saket');
    expect(expandArea('')).toBe('');
  });
});

describe('areaMatch', () => {
  const list = [
    { key: 'saket', name: 'Saket', label: 'Saket' },
    { key: 'gcr', name: 'Golf Course Road', label: 'Golf Course Road, Gurugram' },
  ];
  it('finds by label, name, or a label that starts with it', () => {
    expect(areaMatch('Saket', list).key).toBe('saket');
    expect(areaMatch('golf course road', list).key).toBe('gcr');
    expect(areaMatch('Golf Course Road, Gurugram', list).key).toBe('gcr');
    expect(areaMatch('Timbuktu', list)).toBeNull();
    expect(areaMatch('', list)).toBeNull();
  });
});

describe('draftMatches', () => {
  const korea = {
    title: 'Korea Is Calling: K-Culture Night',
    date: '2026-12-06',
    start: '17:00',
    venueName: 'One8 Commune',
  };
  it('matches the same event posted twice (similar title, same day)', () => {
    const found = draftMatches(korea, [
      { id: 'a', title: 'Golden Hour Korea night', date: '2026-12-06', start: '17:00', venueName: 'One8 Commune GCR' },
      { id: 'b', title: 'Korea Is Calling', date: '2026-12-06', start: null, venueName: '' },
    ]);
    expect(found.map((f) => f.id)).toEqual(['b']);
  });
  it('matches the same venue at nearly the same time even with another title', () => {
    const found = draftMatches(korea, [
      { id: 'c', title: 'Golden Hour by ISLAND', date: '2026-12-06', start: '18:00', venueName: 'One8 Commune' },
    ]);
    expect(found[0]).toMatchObject({ id: 'c', sameVenue: true });
  });
  it('ignores other days, far-apart times and a draft with no date', () => {
    expect(draftMatches(korea, [{ ...korea, date: '2026-12-07' }])).toEqual([]);
    expect(draftMatches(korea, [{ ...korea, start: '09:00' }])).toEqual([]);
    expect(draftMatches({ ...korea, date: null }, [korea])).toEqual([]);
  });
  it('uses distance when both have a point', () => {
    const found = draftMatches(
      { ...korea, venueName: 'One 8', coordinates: [77.1, 28.45] },
      [{ id: 'd', title: 'Board games', date: '2026-12-06', start: '17:30', venueName: 'One8', coordinates: [77.1005, 28.4502] }],
    );
    expect(found[0]).toMatchObject({ id: 'd', sameVenue: true });
  });
});
