import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as NotificationService from './notification.service.js';

const ok = (res, data) => res.status(200).json(new ApiResponse(200, data));

export const list = asyncWrapper(async (req, res) =>
  ok(res, await NotificationService.list(req.user._id, { before: req.query.before })),
);

export const markRead = asyncWrapper(async (req, res) =>
  ok(res, await NotificationService.markRead(req.user._id, req.body)),
);
