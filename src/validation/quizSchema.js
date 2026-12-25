import Joi from 'joi';
import { PAIRS_ASKED } from '../services/quiz/build.js';
import { CODE_PATTERN } from '../utils/code.js';

// The friend quiz (Phase 55). Shape only; names go through the filters in the service.
export const quizCodeParam = Joi.object({ code: Joi.string().pattern(CODE_PATTERN).required() });
export const quizPlayParam = Joi.object({ id: Joi.string().hex().length(24).required() });

export const quizCreateSchema = Joi.object({
  pairs: Joi.object()
    .pattern(Joi.string().max(20), Joi.string().valid('a', 'b'))
    .length(PAIRS_ASKED)
    .required(),
});
export const quizAnswerSchema = Joi.object({
  name: Joi.string().max(80).required(),
  answers: Joi.array().items(Joi.number().integer().min(0).max(3)).min(1).max(20).required(),
});
