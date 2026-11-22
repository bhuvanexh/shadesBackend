import Joi from 'joi';
import { objectId } from './matchSchema.js';
import { BUMP_NOTE_MAX } from '../models/FistBump.js';

export const sendFistBumpSchema = Joi.object({
  toUserId: objectId.required(),
  // Length and the profanity filter are checked in the service, with friendly messages.
  note: Joi.string()
    .allow('')
    .max(BUMP_NOTE_MAX * 2),
});
