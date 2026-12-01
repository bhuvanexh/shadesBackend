import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import supertest from 'supertest';
import { latLngToCell } from 'h3-js';

// Phase 14: our own Delhi NCR areas and places replace the geocoder. Seeded from small fixtures here.
const flags = vi.hoisted(() => ({ eventSubmissions: true }));
vi.mock('../src/config/features.js', async (importOriginal) => {
  const real = await importOriginal();
  return { ...real, isFeatureEnabled: (f) => (f in flags ? flags[f] : real.isFeatureEnabled(f)) };
});

const { default: app } = await import('../src/app.js');
const { default: User } = await import('../src/models/User.js');
const { default: Event } = await import('../src/models/Event.js');
const { default: EventType } = await import('../src/models/EventType.js');
const { default: Venue } = await import('../src/models/Venue.js');
const { default: Area } = await import('../src/models/Area.js');
const { seedPlaces } = await import('../src/seed/places.js');
const { invalidateAreas } = await import('../src/services/geo/areas.js');
const { signToken } = await import('../src/utils/jwt.js');
const { useTestDb } = await import('./helpers.js');

useTestDb();
const request = supertest(app);
const as = (u) =>
  u
    ? { Authorization: `Bearer ${signToken({ id: String(u._id) }, { guest: u.role === 'guest' })}` }
    : {};
const ist = (local) => new Date(`${local}+05:30`);

const CITIES = [
  { key: 'delhi', name: 'Delhi' },
  { key: 'noida', name: 'Noida' },
];
const AREAS = {
  cities: CITIES,
  areas: [
    {
      key: 'delhi--saket',
      name: 'Saket',
      label: 'Saket',
      parentKey: null,
      city: 'delhi',
      lng: 77.2066,
      lat: 28.5245,
    },
    {
      key: 'delhi--press-enclave-saket',
      name: 'Press Enclave',
      label: 'Press Enclave, Saket',
      parentKey: 'delhi--saket',
      city: 'delhi',
      lng: 77.21,
      lat: 28.528,
    },
    {
      key: 'delhi--hauz-khas',
      name: 'Hauz Khas',
      label: 'Hauz Khas',
      parentKey: null,
      city: 'delhi',
      lng: 77.2001,
      lat: 28.5494,
    },
    {
      key: 'delhi--vasant-vihar',
      name: 'Vasant Vihar',
      label: 'Vasant Vihar',
      parentKey: null,
      city: 'delhi',
      lng: 77.1617,
      lat: 28.5603,
    },
    {
      key: 'noida--sector-18',
      name: 'Sector 18',
      label: 'Sector 18, Noida',
      parentKey: null,
      city: 'noida',
      lng: 77.3243,
      lat: 28.5707,
    },
  ],
};
const PLACES = {
  cities: CITIES,
  places: [
    {
      datasetId: 'delhi--cinema--pvr-priya',
      name: 'PVR Priya, Vasant Vihar',
      kind: 'cinema',
      city: 'delhi',
      areaKey: 'delhi--vasant-vihar',
      area: 'Vasant Vihar',
      address: '',
      lng: 77.1643,
      lat: 28.5574,
    },
    {
      datasetId: 'delhi--music--depot48',
      name: 'Depot48',
      kind: 'music',
      city: 'delhi',
      areaKey: 'delhi--saket',
      area: 'Saket',
      address: 'Saket',
      lng: 77.243,
      lat: 28.5341,
    },
    {
      datasetId: 'delhi--music--piano-man',
      name: 'The Piano Man Jazz Club',
      kind: 'music',
      city: 'delhi',
      areaKey: 'delhi--hauz-khas',
      area: 'Hauz Khas',
      address: '',
      lng: 77.1965,
      lat: 28.5588,
    },
    {
      datasetId: 'noida--mall--dlf-mall-of-india',
      name: 'DLF Mall of India',
      kind: 'mall',
      city: 'noida',
      areaKey: 'noida--sector-18',
      area: 'Sector 18, Noida',
      address: '',
      lng: 77.3211,
      lat: 28.5673,
    },
  ],
};

let n = 0;
const person = (over = {}) => {
  n += 1;
  return User.create({
    role: 'user',
    googleSub: `gp-${n}`,
    email: `pl${n}@example.com`,
    username: `placer_${n}`,
    avatarId: 'av03',
    ageConfirmedAt: new Date(),
    ...over,
  });
};
let music;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(ist('2026-11-24T20:00:00'));
  invalidateAreas();
  await seedPlaces({ areas: AREAS, places: PLACES });
  music = await EventType.create({ name: 'Music', slug: 'music', shade: 'music' });
});
afterEach(() => vi.useRealTimers());

describe('seeding areas and places', () => {
  it('is idempotent and leaves admin edits and hidden places alone', async () => {
    expect(await Area.countDocuments()).toBe(5);
    expect(await Venue.countDocuments()).toBe(4);
    await Venue.updateOne(
      { datasetId: 'delhi--music--depot48' },
      { name: 'Depot 48', editedAt: new Date() },
    );
    await Venue.updateOne(
      { datasetId: 'delhi--music--piano-man' },
      { hidden: true, editedAt: new Date() },
    );
    const again = await seedPlaces({ areas: AREAS, places: PLACES });
    expect(again.places).toMatchObject({ inserted: 0, skippedEdited: 2 });
    expect(await Venue.countDocuments()).toBe(4);
    expect((await Venue.findOne({ datasetId: 'delhi--music--depot48' })).name).toBe('Depot 48');
    expect((await Venue.findOne({ datasetId: 'delhi--music--piano-man' })).hidden).toBe(true);
  });

  it('GET /areas is public and compact', async () => {
    const r = await request.get('/api/v1/areas');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-cache'); // browsers revalidate (a long max-age once pinned an empty list)
    expect(r.body.data.areas).toContainEqual([
      'delhi--saket',
      'Saket',
      null,
      'delhi',
      77.2066,
      28.5245,
    ]);
    expect(r.body.data.cities.map((c) => c.key)).toContain('greater-noida');
  });
});

describe("a person's area (spec §4.5, Phase 14)", () => {
  const SAKET_CELL = latLngToCell(28.5245, 77.2066, 7);

  it('names the dot from the area picked, by its top-level area', async () => {
    const u = await person();
    // The device snaps the picked area's point to a cell, so a pick arrives with its own cell.
    const HAUZ_KHAS_CELL = latLngToCell(28.5494, 77.2001, 7);
    const set = (areaKey, h3Cell = SAKET_CELL) =>
      request.put('/api/v1/users/me/location').set(as(u)).send({ h3Cell, areaKey });
    expect((await set('delhi--hauz-khas', HAUZ_KHAS_CELL)).body.data.location.localityName).toBe(
      'Hauz Khas',
    );
    expect((await set('delhi--press-enclave-saket')).body.data.location.localityName).toBe('Saket');
    // An area far from the cell is ignored: the nearest one names it instead.
    expect((await set('noida--sector-18')).body.data.location.localityName).toBe('Saket');
    // Coordinates are still refused.
    const bad = await request
      .put('/api/v1/users/me/location')
      .set(as(u))
      .send({ h3Cell: SAKET_CELL, lat: 28.5, lng: 77.2 });
    expect(bad.status).toBe(400);
  });
});

describe('venues from our places list (spec §13, Phase 14)', () => {
  it('search matches every word in the name or the area, hidden ones excluded, no geocoder', async () => {
    const u = await person();
    const search = (q) =>
      request
        .get('/api/v1/venues/search')
        .query({ q })
        .set(as(u))
        .then((r) => r.body.data);
    expect((await search('priya')).venues.map((v) => v.name)).toEqual(['PVR Priya, Vasant Vihar']);
    expect((await search('piano man')).venues[0]).toMatchObject({
      name: 'The Piano Man Jazz Club',
      area: 'Hauz Khas',
      kind: 'music',
    });
    expect((await search('saket')).venues.map((v) => v.name)).toEqual(['Depot48']);
    expect((await search('piano')).attribution).toContain('OpenStreetMap');
    await Venue.updateOne({ datasetId: 'delhi--music--piano-man' }, { hidden: true });
    expect((await search('piano')).venues).toEqual([]);
    const guest = await person({ role: 'guest', googleSub: undefined, email: undefined });
    expect((await request.get('/api/v1/venues/search?q=priya').set(as(guest))).status).toBe(200);
    expect((await request.get('/api/v1/venues/search?q=priya')).status).toBe(401);
  });

  it('a dropped pin is named by our nearest area', async () => {
    const u = await person();
    const pin = await request
      .get('/api/v1/venues/reverse')
      .query({ lng: 77.2071, lat: 28.5251 })
      .set(as(u));
    expect(pin.body.data).toMatchObject({ area: 'Saket', areaKey: 'delhi--saket' });
    const far = await request
      .get('/api/v1/venues/reverse')
      .query({ lng: 72.87, lat: 19.07 })
      .set(as(u));
    expect(far.body.code).toBe('OUTSIDE_NCR');
  });

  it('a Google Maps link gives the point, the name and our area', async () => {
    const u = await person();
    const url =
      'https://www.google.com/maps/place/Depot48/@28.534,77.24,17z/data=!3m1!4b1!4m6!3m5!8m2!3d28.5341!4d77.243';
    const r = await request.post('/api/v1/venues/link').set(as(u)).send({ url });
    expect(r.body.data).toMatchObject({
      name: 'Depot48',
      lat: 28.5341,
      lng: 77.243,
    });
    expect(r.body.data.area).toContain('Saket');
    const bad = await request
      .post('/api/v1/venues/link')
      .set(as(u))
      .send({ url: 'https://example.com/x' });
    expect(bad.body.code).toBe('BAD_MAPS_LINK');
  });

  it('removing a seeded place hides it (the next seed must not bring it back)', async () => {
    const adm = await person({ role: 'admin' });
    const v = await Venue.findOne({ datasetId: 'delhi--cinema--pvr-priya' });
    const r = await request.delete(`/api/v1/venues/${v._id}`).set(as(adm));
    expect(r.body.data).toEqual({ deleted: false, hidden: true });
    await seedPlaces({ areas: AREAS, places: PLACES });
    expect((await Venue.findById(v._id)).hidden).toBe(true);
  });
});

describe('event venues: listed, linked or typed in (Phase 14)', () => {
  const base = () => ({
    title: 'Listening party',
    type: String(music._id),
    startsAt: ist('2026-11-28T20:00:00').toISOString(),
    endsAt: ist('2026-11-28T23:00:00').toISOString(),
    price: { kind: 'free' },
    sourceUrl: 'https://instagram.com/p/abc',
  });
  const submit = (u, body) => request.post('/api/v1/events/submissions').set(as(u)).send(body);

  it('a venue from the list keeps its point; an address can be added', async () => {
    const u = await person();
    const v = await Venue.findOne({ datasetId: 'delhi--music--depot48' });
    const r = await submit(u, { ...base(), venueId: String(v._id), place: undefined });
    expect(r.status).toBe(201);
    const e = await Event.findById(r.body.data._id);
    expect(e).toMatchObject({
      venueName: 'Depot48',
      area: 'Saket',
      areaKey: 'delhi--saket',
      approximate: false,
    });
  });

  it('a listed venue with no address on file still needs one typed by a submitter', async () => {
    const u = await person();
    const v = await Venue.findOne({ datasetId: 'delhi--music--depot48' });
    await Venue.updateOne({ _id: v._id }, { address: '' });
    const bare = await submit(u, { ...base(), venueId: String(v._id) });
    expect(bare.status).toBe(400);
    expect(bare.body.code).toBe('ADDRESS_REQUIRED');
    const typed = await submit(u, {
      ...base(),
      venueId: String(v._id),
      place: { name: 'Depot48', address: 'Mira Corporate Suites, Saket', area: 'Saket' },
    });
    expect(typed.status).toBe(201);
    expect((await Event.findById(typed.body.data._id)).address).toBe(
      'Mira Corporate Suites, Saket',
    );
  });

  it('a typed-in venue needs a name, a full address and an area; our area list and a map spot are optional', async () => {
    const u = await person();
    const place = {
      name: 'Rooftop at Lado Sarai',
      address: '12 Lado Sarai Main Rd, New Delhi',
      area: 'Lado Sarai, New Delhi',
      source: 'manual',
    };
    // Nothing but the three typed fields: accepted, with no point on the map yet.
    const bare = await submit(u, { ...base(), place });
    expect(bare.status).toBe(201);
    const e = await Event.findById(bare.body.data._id).lean();
    expect(e).toMatchObject({
      venueName: place.name,
      address: place.address,
      area: 'Lado Sarai, New Delhi',
      areaKey: null,
      approximate: true,
      status: 'draft',
    });
    expect(e.location).toBeUndefined();

    // One of our areas picked as well: it sits at that area's centre, still approximate.
    const picked = await submit(u, { ...base(), place: { ...place, areaKey: 'delhi--saket' } });
    expect(picked.status).toBe(201);
    const p = await Event.findById(picked.body.data._id).lean();
    expect(p).toMatchObject({
      area: 'Lado Sarai, New Delhi',
      areaKey: 'delhi--saket',
      approximate: true,
    });
    expect(p.location.coordinates).toEqual([77.2066, 28.5245]);

    // The address and the area are mandatory.
    expect((await submit(u, { ...base(), place: { ...place, address: '' } })).status).toBe(400);
    expect((await submit(u, { ...base(), place: { ...place, area: undefined } })).status).toBe(400);
    expect(
      (await submit(u, { ...base(), place: { ...place, areaKey: 'delhi--nowhere' } })).body.code,
    ).toBe('BAD_AREA');
  });

  it('an event with no exact map spot can’t be approved until an admin sets one', async () => {
    const u = await person();
    const adm = await person({ role: 'admin' });
    const place = {
      name: 'Basement Bar',
      address: '4 Some Lane, Sector 18',
      area: 'Sector 18, Noida',
    };
    const { body } = await submit(u, { ...base(), place });
    const id = body.data._id;
    const approve = (edits) =>
      request
        .post(`/api/v1/events/admin/events/${id}/approve`)
        .set(as(adm))
        .send(edits ? { edits } : {});
    // No point at all, and only an area centre: both refused, the draft stays a draft.
    const none = await approve();
    expect(none.status).toBe(409);
    expect(none.body.code).toBe('LOCATION_REQUIRED');
    // The admin sets the spot (a pin or Google Maps link) in the same call: approved, on the map.
    const ok = await approve({ place: { ...place, lng: 77.3219, lat: 28.5707, source: 'link' } });
    expect(ok.status).toBe(200);
    const e = await Event.findById(id).lean();
    expect(e).toMatchObject({ status: 'published', approximate: false });
    expect(e.location.coordinates).toEqual([77.3219, 28.5707]);
  });

  it('for an admin the spot comes first: the address is only needed when there is none', async () => {
    const adm = await person({ role: 'admin' });
    const create = (place, status = 'published') =>
      request
        .post('/api/v1/events/admin/events')
        .set(as(adm))
        .send({ ...base(), sourceUrl: '', place, status });
    // A spot alone is enough: no address, no typed area (named by our nearest area).
    const spot = await create({ name: 'Pop-up', lng: 77.2005, lat: 28.5497, source: 'link' });
    expect(spot.status).toBe(201);
    expect(await Event.findById(spot.body.data._id)).toMatchObject({
      area: 'Hauz Khas',
      address: '',
      approximate: false,
    });
    // No spot and no address: asked for the address.
    const bare = await create({ name: 'Pop-up' }, 'draft');
    expect(bare.status).toBe(400);
    expect(bare.body.code).toBe('ADDRESS_REQUIRED');
    // The address as the fallback: fine as a draft, but it can't be published without a spot.
    const place = { name: 'Pop-up', address: '3 Some Lane, Sector 18, Noida' };
    const draft = await create(place, 'draft');
    expect(draft.status).toBe(201);
    expect((await Event.findById(draft.body.data._id).lean()).location).toBeUndefined();
    const pub = await create(place, 'published');
    expect(pub.status).toBe(409);
    expect(pub.body.code).toBe('LOCATION_REQUIRED');
    // Submitters still need the address and the area.
    const u = await person();
    expect(
      (await submit(u, { ...base(), place: { name: 'Pop-up', lng: 77.2, lat: 28.55 } })).status,
    ).toBe(400);
  });

  it('for an admin the spot comes first: the address is only needed when there is none', async () => {
    const adm = await person({ role: 'admin' });
    const create = (place, status = 'published') =>
      request
        .post('/api/v1/events/admin/events')
        .set(as(adm))
        .send({ ...base(), sourceUrl: '', place, status });
    // A spot alone is enough: no address, no typed area (named by our nearest area).
    const spot = await create({ name: 'Pop-up', lng: 77.2005, lat: 28.5497, source: 'link' });
    expect(spot.status).toBe(201);
    expect(await Event.findById(spot.body.data._id)).toMatchObject({
      area: 'Hauz Khas',
      address: '',
      approximate: false,
    });
    // No spot and no address: asked for the address.
    const bare = await create({ name: 'Pop-up' }, 'draft');
    expect(bare.status).toBe(400);
    expect(bare.body.code).toBe('ADDRESS_REQUIRED');
    // The address as the fallback: fine as a draft, but it can't be published without a spot.
    const place = { name: 'Pop-up', address: '3 Some Lane, Sector 18, Noida' };
    const draft = await create(place, 'draft');
    expect(draft.status).toBe(201);
    expect((await Event.findById(draft.body.data._id).lean()).location).toBeUndefined();
    const pub = await create(place, 'published');
    expect(pub.status).toBe(409);
    expect(pub.body.code).toBe('LOCATION_REQUIRED');
    // Submitters still need the address and the area.
    const u = await person();
    expect(
      (await submit(u, { ...base(), place: { name: 'Pop-up', lng: 77.2, lat: 28.55 } })).status,
    ).toBe(400);
  });

  it('a point from a pin or link is exact and named by our area; the public event carries the address', async () => {
    const adm = await person({ role: 'admin' });
    const place = {
      name: 'New Studio',
      address: 'B-12, Hauz Khas',
      area: 'Hauz Khas',
      lng: 77.2005,
      lat: 28.5497,
      source: 'link',
    };
    const r = await request
      .post('/api/v1/events/admin/events')
      .set(as(adm))
      .send({ ...base(), sourceUrl: '', place, saveVenue: true });
    expect(r.status).toBe(201);
    const pub = (await request.get('/api/v1/events').query({ window: 'upcoming' })).body.data[0];
    expect(pub).toMatchObject({
      venueName: 'New Studio',
      area: 'Hauz Khas',
      address: 'B-12, Hauz Khas',
      approximate: false,
    });
    expect(await Venue.findOne({ name: 'New Studio' })).toMatchObject({
      areaKey: 'delhi--hauz-khas',
      source: 'link',
    });
  });
});
