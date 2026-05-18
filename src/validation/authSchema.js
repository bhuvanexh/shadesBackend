import Joi from 'joi';
import { email, password, username } from './commonRules.js';
import { LOCATION_GRANULARITY_VALUES } from '../constants/statuses.js';

export const registerSchema = Joi.object({
  email: email.required(),
  password: password.required(),
  username: username.required(),
  locationQuery: Joi.string().trim().min(2).max(200).required(),
  locationGranularity: Joi.string().valid(...LOCATION_GRANULARITY_VALUES).required(),
});

export const loginSchema = Joi.object({
  email: email.required(),
  password: Joi.string().required(),
});

export const changePasswordSchema = Joi.object({
  oldPassword: Joi.string().required(),
  newPassword: password.required(),
});
