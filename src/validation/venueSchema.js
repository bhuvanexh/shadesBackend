import Joi from 'joi';

const lng = Joi.number().min(-180).max(180);
const lat = Joi.number().min(-90).max(90);

export const venueSearchSchema = Joi.object({
  q: Joi.string().trim().min(2).max(80).required(),
});

export const venueReverseSchema = Joi.object({
  lng: lng.required(),
  lat: lat.required(),
});

export const venueListSchema = Joi.object({
  q: Joi.string().trim().max(80).allow(''),
  page: Joi.number().integer().min(1).max(500).default(1),
});

/** A place on the map, from venue search or a dropped pin (never typed coordinates in the UI). */
export const placeFields = {
  name: Joi.string().trim().min(2).max(150),
  area: Joi.string().trim().min(2).max(100),
  address: Joi.string().trim().max(300).allow(''),
  lng,
  lat,
  source: Joi.string().valid('search', 'pin'),
  providerId: Joi.string().max(200).allow(null, ''),
};

export const venueCreateSchema = Joi.object({
  ...placeFields,
  name: placeFields.name.required(),
  area: placeFields.area.required(),
  lng: lng.required(),
  lat: lat.required(),
});

export const venueUpdateSchema = Joi.object(placeFields).and('lng', 'lat').min(1);
