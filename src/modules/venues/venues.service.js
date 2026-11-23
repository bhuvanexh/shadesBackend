import mongoose from 'mongoose';
import Venue, { venueKey } from '../../models/Venue.js';
import Event, { EVENT_STATUS } from '../../models/Event.js';
import ApiError from '../../utils/ApiError.js';
import { isProfane } from '../../services/moderation/profanity.js';
import { nearestLocality, pointInRing } from '../../services/geo/personCell.js';
import {
  GEOCODING_ATTRIBUTION,
  reverseGeocode,
  searchPlaces,
} from '../../services/geo/geocoding.js';

// Venue search and the saved venues library (spec §13, §14).

const DELHI = [77.209, 28.6139];
const PAGE = 50;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export const toPublicVenue = (v) => ({
  _id: String(v._id),
  name: v.name,
  area: v.area,
  address: v.address || '',
  lng: v.location.coordinates[0],
  lat: v.location.coordinates[1],
  source: v.source,
});

/** Events happen in Delhi NCR (spec §1, §19). */
export const assertInNcr = (lng, lat) => {
  if (!pointInRing(Number(lng), Number(lat)))
    throw new ApiError(400, 'Pick a place inside Delhi NCR', [], 'OUTSIDE_NCR');
};

const areaFrom = (place) =>
  place?.context?.neighborhood ||
  nearestLocality({ lng: place.coordinates.lng, lat: place.coordinates.lat }) ||
  place?.context?.place ||
  'Delhi NCR';

/** Saved venues first, then places from the geocoder (inside NCR only). */
export const search = async ({ q }) => {
  const saved = await Venue.find({ nameKey: { $regex: escapeRegex(venueKey(q)) } })
    .sort({ updatedAt: -1 })
    .limit(5)
    .lean();
  let places = [];
  let placesError = null;
  try {
    places = (await searchPlaces(q, { limit: 6, proximity: DELHI }))
      .filter((p) => pointInRing(p.coordinates.lng, p.coordinates.lat))
      .map((p) => ({
        providerId: p.id,
        name: p.name || p.placeName.split(',')[0],
        address: p.placeName,
        area: areaFrom(p).slice(0, 100),
        lng: p.coordinates.lng,
        lat: p.coordinates.lat,
        source: 'search',
      }));
  } catch (err) {
    // Saved venues still work when the geocoder is down; the client shows a note.
    if (process.env.NODE_ENV !== 'test')
      console.warn(`[venues] place search failed: ${err?.message || err}`);
    placesError = err?.code === 'GEOCODING_UNAVAILABLE' ? err.message : 'Place search failed';
  }
  return {
    saved: saved.map(toPublicVenue),
    places,
    placesError,
    attribution: GEOCODING_ATTRIBUTION,
  };
};

/** Area and address for a dropped pin. */
export const reverse = async ({ lng, lat }) => {
  assertInNcr(lng, lat);
  let place = null;
  try {
    place = await reverseGeocode(Number(lng), Number(lat));
  } catch {
    place = null;
  }
  const point = { lng: Number(lng), lat: Number(lat) };
  return {
    area: (
      place?.context?.neighborhood ||
      nearestLocality(point) ||
      place?.context?.place ||
      'Delhi NCR'
    ).slice(0, 100),
    address: (place?.placeName || '').slice(0, 300),
    lng: point.lng,
    lat: point.lat,
  };
};

// ── Admin library ────────────────────────────────────────────────────────

export const list = async ({ q = '', page = 1 }) => {
  const filter = q ? { nameKey: { $regex: escapeRegex(venueKey(q)) } } : {};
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
    items: items.map((v) => ({ ...toPublicVenue(v), events: usedBy.get(String(v._id)) || 0 })),
    total,
    page,
    pageSize: PAGE,
  };
};

const checkName = (name) => {
  if (name && isProfane(name))
    throw new ApiError(400, 'Please choose a different name', [], 'PROFANE');
};

/** Create (or reuse: same name within 50 m) a saved venue. */
export const create = async (body, userId) => {
  checkName(body.name);
  assertInNcr(body.lng, body.lat);
  const coordinates = [Number(body.lng), Number(body.lat)];
  const existing = await Venue.findOne({
    nameKey: venueKey(body.name),
    location: { $geoWithin: { $centerSphere: [coordinates, 50 / 6_378_100] } }, // 50 m, no index needed
  });
  if (existing) return toPublicVenue(existing);
  const venue = await Venue.create({
    name: body.name,
    area: body.area,
    address: body.address || '',
    location: { type: 'Point', coordinates },
    source: body.source || 'pin',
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
  for (const key of ['name', 'area', 'address']) if (key in body) venue[key] = body[key];
  if ('lng' in body) {
    assertInNcr(body.lng, body.lat);
    venue.location = { type: 'Point', coordinates: [Number(body.lng), Number(body.lat)] };
  }
  await venue.save();
  // Events keep a copy of their venue for the map; keep upcoming ones in step.
  await Event.updateMany(
    { venue: venue._id, status: { $in: [EVENT_STATUS.DRAFT, EVENT_STATUS.PUBLISHED] } },
    { $set: { venueName: venue.name, area: venue.area, location: venue.location } },
  );
  return toPublicVenue(venue);
};

export const remove = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Venue not found');
  if (await Event.exists({ venue: id, status: { $in: ['draft', 'published'] } }))
    throw new ApiError(409, 'Events use this venue; change them first', [], 'VENUE_IN_USE');
  const gone = await Venue.findByIdAndDelete(id);
  if (!gone) throw new ApiError(404, 'Venue not found');
  return { deleted: true };
};

/** Resolve an event's venue input → { venue, venueName, area, location }. */
export const resolveVenueInput = async ({ venueId, place }, userId, { save = false } = {}) => {
  if (venueId) {
    if (!mongoose.isValidObjectId(venueId)) throw new ApiError(400, 'Choose a venue');
    const venue = await Venue.findById(venueId).lean();
    if (!venue) throw new ApiError(400, 'That saved venue no longer exists');
    return {
      venue: venue._id,
      venueName: venue.name,
      area: venue.area,
      location: venue.location,
    };
  }
  if (!place) throw new ApiError(400, 'Choose a venue');
  checkName(place.name);
  assertInNcr(place.lng, place.lat);
  const location = { type: 'Point', coordinates: [Number(place.lng), Number(place.lat)] };
  if (save) {
    const saved = await create(place, userId);
    return {
      venue: saved._id,
      venueName: saved.name,
      area: saved.area,
      location: { type: 'Point', coordinates: [saved.lng, saved.lat] },
    };
  }
  return { venue: null, venueName: place.name, area: place.area, location };
};
