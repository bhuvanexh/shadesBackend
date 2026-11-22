import Joi from 'joi';

export const email = Joi.string().email().lowercase().trim();
export const password = Joi.string().min(8).max(128);
export const username = Joi.string()
  .trim()
  .pattern(/^[a-zA-Z0-9_]{3,20}$/);

export const requiredString = (max = 255) => Joi.string().trim().min(1).max(max).required();
export const optionalString = (max = 255) => Joi.string().trim().max(max).allow('').optional();
