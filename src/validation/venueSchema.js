import Joi from 'joi';
import { VENUE_KINDS } from '../models/Venue.js';

const lng = Joi.number().min(-180).max(180);
const lat = Joi.number().min(-90).max(90);
const areaKey = Joi.string()
  .trim()
  .lowercase()
  .pattern(/^[a-z0-9-]+$/)
  .max(120);

export const venueSearchSchema = Joi.object({
  q: Joi.string().trim().min(2).max(80).required(),
});

export const venueReverseSchema = Joi.object({
  lng: lng.required(),
  lat: lat.required(),
});

export const venueLinkSchema = Joi.object({
  url: Joi.string()
    .trim()
    .max(2000)
    .uri({ scheme: ['http', 'https'] })
    .required(),
});

export const venueListSchema = Joi.object({
  q: Joi.string().trim().max(80).allow(''),
  kind: Joi.string().valid(...VENUE_KINDS),
  page: Joi.number().integer().min(1).max(500).default(1),
});

/**
 * A place for an event (Phase 14): from a pin or a Google Maps link (with a point), or typed in
 * (name, address and one of our areas; no point → placed at the area, marked approximate).
 * Never typed coordinates in the UI.
 */
export const placeFields = {
  name: Joi.string().trim().min(2).max(150),
  area: Joi.string().trim().min(2).max(120),
  areaKey,
  address: Joi.string().trim().max(300).allow(''),
  lng,
  lat,
  kind: Joi.string().valid(...VENUE_KINDS),
  source: Joi.string().valid('search', 'pin', 'link', 'manual', 'saved'),
  providerId: Joi.string().max(200).allow(null, ''),
};

export const venueCreateSchema = Joi.object({
  ...placeFields,
  name: placeFields.name.required(),
  lng: lng.required(),
  lat: lat.required(),
});

export const venueUpdateSchema = Joi.object({
  ...placeFields,
  hidden: Joi.boolean(),
})
  .and('lng', 'lat')
  .min(1);
