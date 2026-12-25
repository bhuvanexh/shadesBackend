import Joi from 'joi';
import { CODE_PATTERN } from '../utils/code.js';

// The group vote (Phase 55). Shape only; names go through the filters in the service.
const eventKey = Joi.string().pattern(/^[a-f0-9]{24}(_\d{8})?$/);

export const voteCodeParam = Joi.object({ code: Joi.string().pattern(CODE_PATTERN).required() });
export const voteCreateSchema = Joi.object({
  events: Joi.array().items(eventKey).min(2).max(4).unique().required(),
});
export const voteCastSchema = Joi.object({
  name: Joi.string().max(80).required(),
  choice: Joi.number().integer().min(0).max(3).required(),
});
