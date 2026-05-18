import Joi from 'joi';
import { LOCATION_GRANULARITY_VALUES } from '../constants/statuses.js';

const socialLink = Joi.string().trim().uri().max(300).allow('');

export const updateMeSchema = Joi.object({
  socialLinks: Joi.object({
    instagram: socialLink,
    twitter: socialLink,
    website: socialLink,
    other: socialLink,
  }).optional(),
  locationVisibleToAll: Joi.boolean().optional(),
}).min(1);

export const updateLocationSchema = Joi.object({
  locationQuery: Joi.string().trim().min(2).max(200).required(),
  locationGranularity: Joi.string().valid(...LOCATION_GRANULARITY_VALUES).required(),
});
