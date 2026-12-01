import mongoose from 'mongoose';
import Venue, { venueKey } from '../../models/Venue.js';
import Event, { EVENT_STATUS } from '../../models/Event.js';
import ApiError from '../../utils/ApiError.js';
import { isProfane } from '../../services/moderation/profanity.js';
import { pointInRing } from '../../services/geo/personCell.js';
import { areaByKey, nearestArea, normaliseText } from '../../services/geo/areas.js';
import { resolveMapsLink } from '../../services/geo/mapsLink.js';

// The places library and venue search (spec §13, §14; Phase 14). Everything comes from our own
// database: the seeded Delhi NCR places, venues admins added, and approved submissions. No
// geocoder. A venue that isn't listed is typed in (name, address, area) or given by a Google Maps
// link; without a link its point is the centre of the area they picked (optional), or none at all,
// and the event is marked approximate until an admin sets the exact spot (Phase 15).

const PAGE = 50;
const RESULTS = 8;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const PLACES_ATTRIBUTION = '© OpenStreetMap contributors, Overture Maps Foundation';

export const toPublicVenue = (v) => ({
  _id: String(v._id),
  name: v.name,
  area: v.area,
  areaKey: v.areaKey || null,
  city: v.city || null,
  kind: v.kind || 'other',
  address: v.address || '',
  lng: v.location.coordinates[0],
  lat: v.location.coordinates[1],
  source: v.source,
});

const toAdminVenue = (v) => ({
  ...toPublicVenue(v),
  hidden: Boolean(v.hidden),
  dataset: Boolean(v.datasetId),
  edited: Boolean(v.editedAt),
});

/** Events happen in Delhi NCR (spec §1, §19). */
export const assertInNcr = (lng, lat) => {
  if (!pointInRing(Number(lng), Number(lat)))
    throw new ApiError(400, 'Pick a place inside Delhi NCR', [], 'OUTSIDE_NCR');
};

// Search ranking (pure, unit-tested): the whole query at the start of the name first, then a word
// of the name starting with it, then venues people host events at, then shorter names.
const KIND_RANK = { venue: 3, theatre: 3, music: 3, hub: 2, mall: 2, cinema: 2, bar: 2, cafe: 2 };
export const rankVenues = (venues, q) => {
  const needle = normaliseText(q);
  const score = (v) => {
    const name = normaliseText(v.name);
    let s = 0;
    if (name.startsWith(needle)) s += 10;
    else if (` ${name}`.includes(` ${needle}`)) s += 6;
    else if (name.includes(needle)) s += 3;
    s += KIND_RANK[v.kind] || 0;
    return s - name.length / 100;
  };
  return [...venues].sort((a, b) => score(b) - score(a));
};

/** Our places matching every word typed (in the name or its area). */
export const search = async ({ q }) => {
  const words = normaliseText(q).split(' ').filter(Boolean).slice(0, 5);
  if (!words.length) return { venues: [], attribution: PLACES_ATTRIBUTION };
  const filter = {
    hidden: { $ne: true },
    $and: words.map((w) => {
      const re = new RegExp(escapeRegex(w), 'i');
      return { $or: [{ nameKey: re }, { area: re }] };
    }),
  };
  const found = await Venue.find(filter).limit(60).lean();
  return {
    venues: rankVenues(found, q).slice(0, RESULTS).map(toPublicVenue),
    attribution: PLACES_ATTRIBUTION,
  };
};

/** The area for a dropped pin (our areas list; no address lookup). */
export const reverse = async ({ lng, lat }) => {
  assertInNcr(lng, lat);
  const point = { lng: Number(lng), lat: Number(lat) };
  const area = await nearestArea(point, { maxKm: 4 });
  return {
    area: area?.label || 'Delhi NCR',
    areaKey: area?.key || null,
    address: '',
    lng: point.lng,
    lat: point.lat,
  };
};

/** A pasted Google Maps link → the point, its name when the link has one, and our area. */
export const fromMapsLink = async ({ url }) => {
  let found;
  try {
    found = await resolveMapsLink(url);
  } catch (err) {
    throw new ApiError(
      400,
      err?.code === 'NOT_MAPS_LINK'
        ? 'That isn’t a Google Maps link'
        : 'Couldn’t find a location in that link. Open the place in Google Maps and copy its link',
      [],
      'BAD_MAPS_LINK',
    );
  }
  const place = await reverse({ lng: found.lng, lat: found.lat });
  return { ...place, name: found.name };
};

// ── Admin library ────────────────────────────────────────────────────────

export const list = async ({ q = '', kind = null, page = 1 }) => {
  const filter = {};
  if (q) filter.nameKey = { $regex: escapeRegex(venueKey(q)) };
  if (kind) filter.kind = kind;
  const [items, total] = await Promise.all([
    Venue.find(filter)
      .sort({ name: 1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .lean(),
    Venue.countDocuments(filter),
  ]);
  const used = await Event.aggregate([
    { $match: { venue: { $in: items.map((v) => v._id) }, status: { $ne: 'rejected' } } },
    { $group: { _id: '$venue', n: { $sum: 1 } } },
  ]);
  const usedBy = new Map(used.map((u) => [String(u._id), u.n]));
  return {
    items: items.map((v) => ({ ...toAdminVenue(v), events: usedBy.get(String(v._id)) || 0 })),
    total,
    page,
    pageSize: PAGE,
  };
};

const checkName = (name) => {
  if (name && isProfane(name))
    throw new ApiError(400, 'Please choose a different name', [], 'PROFANE');
};

/** Area label and key for a place: the one picked, else the nearest of ours. */
const areaFor = async ({ areaKey, area, lng, lat }) => {
  const picked = areaKey ? await areaByKey(areaKey) : null;
  if (areaKey && !picked) throw new ApiError(400, 'Choose an area from the list', [], 'BAD_AREA');
  const found = picked || (await nearestArea({ lng: Number(lng), lat: Number(lat) }, { maxKm: 4 }));
  return {
    area: (found?.label || area || 'Delhi NCR').slice(0, 120),
    areaKey: found?.key || null,
    city: found?.city || null,
  };
};

/** Create (or reuse: same name within 50 m) a library venue. Needs a real point. */
export const create = async (body, userId) => {
  checkName(body.name);
  assertInNcr(body.lng, body.lat);
  const coordinates = [Number(body.lng), Number(body.lat)];
  const existing = await Venue.findOne({
    nameKey: venueKey(body.name),
    location: { $geoWithin: { $centerSphere: [coordinates, 50 / 6_378_100] } }, // 50 m, no index needed
  });
  if (existing) return toPublicVenue(existing);
  const where = await areaFor(body);
  const venue = await Venue.create({
    name: body.name,
    ...where,
    kind: body.kind || 'venue',
    address: body.address || '',
    location: { type: 'Point', coordinates },
    source: body.source === 'link' ? 'link' : 'pin',
    providerId: body.providerId || null,
    createdBy: userId,
  });
  return toPublicVenue(venue);
};

export const update = async (id, body) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Venue not found');
  checkName(body.name);
  const venue = await Venue.findById(id);
  if (!venue) throw new ApiError(404, 'Venue not found');
  for (const key of ['name', 'address', 'kind', 'hidden']) if (key in body) venue[key] = body[key];
  if ('lng' in body) {
    assertInNcr(body.lng, body.lat);
    venue.location = { type: 'Point', coordinates: [Number(body.lng), Number(body.lat)] };
  }
  if ('areaKey' in body || 'lng' in body) {
    const [lng, lat] = venue.location.coordinates;
    Object.assign(venue, await areaFor({ areaKey: body.areaKey, lng, lat }));
  }
  venue.editedAt = new Date(); // the seed leaves edited places alone
  await venue.save();
  // Events keep a copy of their venue for the map; keep upcoming ones in step.
  await Event.updateMany(
    { venue: venue._id, status: { $in: [EVENT_STATUS.DRAFT, EVENT_STATUS.PUBLISHED] } },
    {
      $set: {
        venueName: venue.name,
        area: venue.area,
        areaKey: venue.areaKey,
        address: venue.address,
        location: venue.location,
        approximate: false,
      },
    },
  );
  return toAdminVenue(venue);
};

/** Delete when unused. Seeded places are hidden instead, so the next seed doesn't bring them back. */
export const remove = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Venue not found');
  if (await Event.exists({ venue: id, status: { $in: ['draft', 'published'] } }))
    throw new ApiError(409, 'Events use this venue; change them first', [], 'VENUE_IN_USE');
  const venue = await Venue.findById(id);
  if (!venue) throw new ApiError(404, 'Venue not found');
  if (venue.datasetId) {
    venue.hidden = true;
    venue.editedAt = new Date();
    await venue.save();
    return { deleted: false, hidden: true };
  }
  await venue.deleteOne();
  return { deleted: true };
};

/**
 * An event's venue input → { venue, venueName, area, areaKey, address, location, approximate }.
 *   { venueId }                                   a library venue
 *   { place: { name, address, lng, lat, … } }     a point from a pin or a Google Maps link
 *   { place: { name, address, area, areaKey? } }  typed in without a point: the picked area's
 *                                                 centre, or no point at all; marked approximate
 *                                                 (an admin sets the exact spot before approving)
 */
// `strict` (public submissions): name, full address and area are all required. An admin (not strict)
// picks a listed place or sets the spot first; the address is only needed when there is no spot.
export const resolveVenueInput = async (
  { venueId, place },
  userId,
  { save = false, strict = true } = {},
) => {
  if (venueId) {
    if (!mongoose.isValidObjectId(venueId)) throw new ApiError(400, 'Choose a venue');
    const venue = await Venue.findById(venueId).lean();
    if (!venue) throw new ApiError(400, 'That venue no longer exists');
    const address = (place?.address?.trim() || venue.address || '').slice(0, 300);
    if (strict && !address)
      throw new ApiError(400, 'Add the venue’s full address', [], 'ADDRESS_REQUIRED');
    return {
      venue: venue._id,
      venueName: venue.name,
      area: venue.area,
      areaKey: venue.areaKey || null,
      address,
      location: venue.location,
      approximate: false,
    };
  }
  if (!place) throw new ApiError(400, 'Choose a venue');
  checkName(place.name);
  // Submissions: the name, full address and area are always typed in; our area list and a map spot
  // are extras. Admins: a spot (or a listed place) is enough; with no spot, the address is needed.
  const hasSpot = place.lng != null && place.lat != null;
  if (!place.address?.trim() && (strict || !hasSpot))
    throw new ApiError(400, 'Add the venue’s full address', [], 'ADDRESS_REQUIRED');
  const typedArea = (place.area || '').trim();
  if (!typedArea && strict)
    throw new ApiError(400, 'Add the area the venue is in', [], 'AREA_REQUIRED');
  checkName(typedArea);
  if (!hasSpot) {
    const picked = place.areaKey ? await areaByKey(place.areaKey) : null;
    if (place.areaKey && !picked)
      throw new ApiError(400, 'Choose an area from the list', [], 'BAD_AREA');
    return {
      venue: null,
      venueName: place.name,
      area: (typedArea || picked?.label || 'Delhi NCR').slice(0, 120),
      areaKey: picked?.key || null,
      address: place.address.trim().slice(0, 300),
      // The picked area's centre keeps it near the right place for the admin; otherwise no point.
      location: picked ? { type: 'Point', coordinates: [picked.lng, picked.lat] } : undefined,
      approximate: true,
    };
  }
  assertInNcr(place.lng, place.lat);
  const where = await areaFor(place);
  if (typedArea) where.area = typedArea.slice(0, 120);
  if (save) {
    const saved = await create({ ...place, ...where }, userId);
    return {
      venue: saved._id,
      venueName: saved.name,
      area: where.area,
      areaKey: saved.areaKey,
      address: (place.address || saved.address || '').slice(0, 300),
      location: { type: 'Point', coordinates: [saved.lng, saved.lat] },
      approximate: false,
    };
  }
  return {
    venue: null,
    venueName: place.name,
    area: where.area,
    areaKey: where.areaKey,
    address: (place.address || '').slice(0, 300),
    location: { type: 'Point', coordinates: [Number(place.lng), Number(place.lat)] },
    approximate: false,
  };
};
