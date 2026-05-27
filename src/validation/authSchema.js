import Joi from 'joi';
import { email, password, username } from './commonRules.js';

const locationSchema = Joi.object({
  lng: Joi.number().min(-180).max(180).required(),
  lat: Joi.number().min(-90).max(90).required(),
  placeName: Joi.string().trim().max(300).optional().allow(''),
}).required();

export const registerSchema = Joi.object({
  email: email.required(),
  password: password.required(),
  username: username.required(),
  location: locationSchema,
});

export const loginSchema = Joi.object({
  email: email.required(),
  password: Joi.string().required(),
});

export const changePasswordSchema = Joi.object({
  oldPassword: Joi.string().required(),
  newPassword: password.required(),
});
