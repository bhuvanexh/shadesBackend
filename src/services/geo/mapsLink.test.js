import { describe, expect, it, vi } from 'vitest';
import { isMapsUrl, parseMapsUrl, resolveMapsLink } from './mapsLink.js';

const PLACE =
  'https://www.google.com/maps/place/PVR+Priya,+Vasant+Vihar/@28.5576,77.1621,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x1!8m2!3d28.5574!4d77.1643!16s';

describe('Google Maps links (Phase 14)', () => {
  it('accepts Google Maps hosts only', () => {
    expect(isMapsUrl(PLACE)).toBe(true);
    expect(isMapsUrl('https://maps.app.goo.gl/AbCdEf123')).toBe(true);
    expect(isMapsUrl('https://maps.google.co.in/?q=28.5,77.2')).toBe(true);
    expect(isMapsUrl('https://evil.example/maps/@28.5,77.2')).toBe(false);
    expect(isMapsUrl('https://google.com.evil.example/maps')).toBe(false);
    expect(isMapsUrl('not a url')).toBe(false);
  });

  it("prefers the place's own pin over the map centre, and reads its name", () => {
    expect(parseMapsUrl(PLACE)).toEqual({
      lat: 28.5574,
      lng: 77.1643,
      name: 'PVR Priya, Vasant Vihar',
    });
  });

  it('reads ?q=, ll= and @lat,lng forms', () => {
    expect(parseMapsUrl('https://maps.google.com/?q=28.6315,77.2167')).toMatchObject({
      lat: 28.6315,
      lng: 77.2167,
    });
    expect(parseMapsUrl('https://www.google.com/maps?ll=28.55,77.25&z=15')).toMatchObject({
      lat: 28.55,
      lng: 77.25,
    });
    expect(parseMapsUrl('https://www.google.com/maps/@28.5245,77.2066,15z')).toMatchObject({
      lat: 28.5245,
      lng: 77.2066,
    });
    expect(parseMapsUrl('https://www.google.com/maps/search/depot48')).toBe(null);
  });

  it('follows a short link through Google hosts only', async () => {
    const fetchImpl = vi.fn(async () => ({ headers: new Map([['location', PLACE]]) }));
    await expect(
      resolveMapsLink('https://maps.app.goo.gl/AbCdEf123', { fetchImpl }),
    ).resolves.toMatchObject({
      lat: 28.5574,
      lng: 77.1643,
    });
    const offsite = vi.fn(async () => ({
      headers: new Map([['location', 'https://evil.example/@28.5,77.2']]),
    }));
    await expect(
      resolveMapsLink('https://maps.app.goo.gl/x', { fetchImpl: offsite }),
    ).rejects.toMatchObject({
      code: 'NO_LOCATION',
    });
    await expect(resolveMapsLink('https://example.com/x')).rejects.toMatchObject({
      code: 'NOT_MAPS_LINK',
    });
  });
});
