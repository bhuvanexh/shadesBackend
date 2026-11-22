import Joi from 'joi';
import { REPORT_TARGET_TYPE_VALUES } from '../constants/statuses.js';

export const sendMessageSchema = Joi.object({
  body: Joi.string().trim().min(1).max(500).required(),
});

export const fileReportSchema = Joi.object({
  targetType: Joi.string()
    .valid(...REPORT_TARGET_TYPE_VALUES)
    .required(),
  targetId: Joi.string().trim().hex().length(24).required(),
  reason: Joi.string().trim().min(3).max(1000).required(),
});
