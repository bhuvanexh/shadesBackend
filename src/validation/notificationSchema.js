import Joi from 'joi';
import { objectId } from './matchSchema.js';

export const listNotificationsSchema = Joi.object({
  before: Joi.date().iso(),
});

export const markReadSchema = Joi.object({
  ids: Joi.array().items(objectId).max(100),
  all: Joi.boolean(),
}).or('ids', 'all');
