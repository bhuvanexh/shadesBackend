import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as MatchService from './match.service.js';

const ok = (res, data) => res.status(200).json(new ApiResponse(200, data));

export const getMatch = asyncWrapper(async (req, res) =>
  ok(res, await MatchService.getMatch(req.user, req.params.userId)),
);

export const getPriorities = asyncWrapper(async (req, res) =>
  ok(res, await MatchService.getPriorities(req.user, req.body.ids)),
);
