import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as Base from './base.service.js';

const ok = (res, data, status = 200) => res.status(status).json(new ApiResponse(status, data));

export const list = asyncWrapper(async (req, res) =>
  ok(res, await Base.listMessages(req.user, { before: req.query.before })),
);
export const latest = asyncWrapper(async (_req, res) => ok(res, await Base.latest()));
export const state = asyncWrapper(async (req, res) => ok(res, await Base.getState(req.user)));
export const post = asyncWrapper(async (req, res) =>
  ok(res, await Base.post(req.user, req.body.text), 201),
);
export const report = asyncWrapper(async (req, res) =>
  ok(res, await Base.report(req.user, req.params.id, req.body.reason)),
);
export const remove = asyncWrapper(async (req, res) => {
  await Base.remove(req.user, req.params.id);
  ok(res, null);
});
export const mute = asyncWrapper(async (req, res) =>
  ok(res, await Base.mute(req.user, req.params.userId, req.body.duration)),
);
export const settings = asyncWrapper(async (req, res) =>
  ok(res, await Base.setSettings(req.user, req.body)),
);
export const reported = asyncWrapper(async (_req, res) => ok(res, await Base.listReported()));
