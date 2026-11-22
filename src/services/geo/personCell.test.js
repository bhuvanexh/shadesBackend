import { describe, expect, it, vi } from 'vitest';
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

describe('locality naming', () => {
  const saket = cell(28.5245, 77.2066);

  it('prefers the geocoder neighbourhood', async () => {
    const reverse = vi.fn(async () => ({ context: { neighborhood: 'Saket', place: 'New Delhi' } }));
    expect(await localityNameForCell(saket, reverse)).toBe('Saket');
    // The geocoder only ever receives the cell centre, never a user's raw point.
    const [lng, lat] = reverse.mock.calls[0];
    expect(cell(lat, lng)).toBe(saket);
  });

  it('falls back to the nearest curated locality when the geocoder fails or has no key', async () => {
    const reverse = vi.fn(async () => {
      throw new Error('MAPTILER_API_KEY is not configured');
    });
    expect(await localityNameForCell(saket, reverse)).toBe('Saket');
    expect(await localityNameForCell(saket, undefined)).toBe('Saket');
  });

  it('uses "Delhi NCR" when nothing better is known', async () => {
    expect(nearestLocality({ lng: 0, lat: 0 })).toBe(null);
    expect(await localityNameForCell(cell(19.076, 72.8777), undefined)).toBe('Delhi NCR');
  });
});
