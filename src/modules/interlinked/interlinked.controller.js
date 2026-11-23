import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as Interlinked from './interlinked.service.js';

const ok = (res, data, status = 200) => res.status(status).json(new ApiResponse(status, data));

export const create = asyncWrapper(async (req, res) => {
  const result = await Interlinked.getOrCreateTest(req.user);
  ok(res, result, result.created ? 201 : 200);
});
export const get = asyncWrapper(async (req, res) =>
  ok(res, await Interlinked.getTest(req.params.code, req.user)),
);
export const take = asyncWrapper(async (req, res) =>
  ok(res, await Interlinked.takeTest(req.params.code, req.user)),
);
export const result = asyncWrapper(async (req, res) =>
  ok(res, await Interlinked.getResult(req.params.slug)),
);
