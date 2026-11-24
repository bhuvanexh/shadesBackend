import Joi from 'joi';
import { REPORT_STATUS_VALUES, REPORT_TARGET_TYPE_VALUES } from '../constants/statuses.js';
import { SHADE_IDS, ITEM_KINDS } from '../constants/shades.js';

const page = Joi.number().integer().min(1).max(1000).default(1);

export const boardSchema = Joi.object({
  demo: Joi.boolean().truthy('1').falsy('0').default(false),
});

export const userListSchema = Joi.object({
  q: Joi.string().trim().max(30).allow(''),
  filter: Joi.string().valid('', 'banned', 'muted').default(''),
  page,
});

export const banSchema = Joi.object({
  reason: Joi.string().trim().max(300).allow('').default(''),
});

export const renameSchema = Joi.object({
  username: Joi.string().trim().min(1).max(40).required(),
});

export const reportListSchema = Joi.object({
  status: Joi.string()
    .valid('', ...REPORT_STATUS_VALUES)
    .default('pending'),
  type: Joi.string()
    .valid('', ...REPORT_TARGET_TYPE_VALUES)
    .default(''),
  page,
});

export const reportUpdateSchema = Joi.object({
  status: Joi.string()
    .valid(...REPORT_STATUS_VALUES)
    .required(),
});

export const auditListSchema = Joi.object({
  q: Joi.string().trim().max(80).allow(''),
  page,
});

export const chartSchema = Joi.object({
  shade: Joi.string().valid(...SHADE_IDS),
  area: Joi.string().trim().max(80).allow(''),
  list: Joi.string()
    .valid('', ...ITEM_KINDS)
    .default(''),
});
