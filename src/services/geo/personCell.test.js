import { describe, expect, it } from 'vitest';
import { latLngToCell } from 'h3-js';
import {
  isCellInsideNcr,
  isPersonCell,
  localityNameForCell,
  nearestLocality,
  pointInRing,
} from './personCell.js';

const cell = (lat, lng, res = 7) => latLngToCell(lat, lng, res);

describe('isPersonCell', () => {
  it('accepts only valid resolution-7 cells', () => {
    expect(isPersonCell(cell(28.5245, 77.2066))).toBe(true);
    expect(isPersonCell(cell(28.5245, 77.2066, 9))).toBe(false);
    expect(isPersonCell(cell(28.5245, 77.2066, 6))).toBe(false);
    expect(isPersonCell('872830828ffffff0')).toBe(false);
    expect(isPersonCell('not-a-cell')).toBe(false);
    expect(isPersonCell({ lat: 28.5, lng: 77.2 })).toBe(false);
  });
});

describe('NCR check', () => {
  it.each([
    ['Saket', 28.5245, 77.2066],
    ['Gurugram', 28.4687, 77.065],
    ['Noida', 28.57, 77.326],
    ['Greater Noida', 28.4744, 77.504],
    ['Ghaziabad', 28.6692, 77.4538],
    ['Faridabad', 28.4089, 77.3178],
  ])('%s is inside', (_name, lat, lng) => {
    expect(isCellInsideNcr(cell(lat, lng))).toBe(true);
  });

  it.each([
    ['Mumbai', 19.076, 72.8777],
    ['Jaipur', 26.9124, 75.7873],
    ['Meerut', 28.9845, 77.7064],
  ])('%s is outside', (_name, lat, lng) => {
    expect(isCellInsideNcr(cell(lat, lng))).toBe(false);
  });

  it('pointInRing handles a simple square', () => {
    const square = [
      [0, 0],
      [1, 0],
      [1, 1],
      [0, 1],
      [0, 0],
    ];
    expect(pointInRing(0.5, 0.5, square)).toBe(true);
    expect(pointInRing(1.5, 0.5, square)).toBe(false);
  });
});

describe('locality naming (Phase 14: our areas list)', () => {
  const saket = cell(28.5245, 77.2066);
  const mk = (key, label, lat, lng, parentKey = null) => ({
    key,
    label,
    lat,
    lng,
    parentKey,
    city: 'delhi',
  });
  const list = [
    mk('delhi--saket', 'Saket', 28.5245, 77.2066),
    mk('delhi--press-enclave-saket', 'Press Enclave, Saket', 28.528, 77.21, 'delhi--saket'),
    mk('delhi--malviya-nagar', 'Malviya Nagar', 28.5355, 77.2106),
  ];
  const areas = { list, byKey: new Map(list.map((a) => [a.key, a])) };

  it('uses the area the person picked when the cell is near it', () => {
    expect(localityNameForCell(saket, { areaKey: 'delhi--malviya-nagar', areas })).toBe(
      'Malviya Nagar',
    );
  });

  it('names a sub-area by its parent (a sub-area can be one housing society)', () => {
    expect(localityNameForCell(saket, { areaKey: 'delhi--press-enclave-saket', areas })).toBe(
      'Saket',
    );
  });

  it('ignores a picked area far from the cell and uses the nearest top-level area', () => {
    const far = { ...areas, byKey: new Map([...areas.byKey, ['x', mk('x', 'Far', 28.9, 77.5)]]) };
    expect(localityNameForCell(saket, { areaKey: 'x', areas: far })).toBe('Saket');
    expect(localityNameForCell(saket, { areas })).toBe('Saket');
  });

  it('falls back to the curated localities, then "Delhi NCR"', () => {
    expect(localityNameForCell(saket)).toBe('Saket');
    expect(nearestLocality({ lng: 0, lat: 0 })).toBe(null);
    expect(localityNameForCell(cell(19.076, 72.8777))).toBe('Delhi NCR');
  });
});
