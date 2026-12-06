import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as PeopleService from './people.service.js';

const ok = (res, data) => res.status(200).json(new ApiResponse(200, data));

export const getDots = asyncWrapper(async (req, res) =>
  ok(res, await PeopleService.getDots(req.query.shade, req.user?._id)),
);

export const getAreas = asyncWrapper(async (req, res) =>
  ok(res, await PeopleService.getAreas(req.query.shade, req.user?._id)),
);

export const getStats = asyncWrapper(async (_req, res) => ok(res, await PeopleService.getStats()));

export const getPicks = asyncWrapper(async (req, res) =>
  ok(
    res,
    await PeopleService.getPicks(req.query.shade, req.query.ids.split(','), req.user?._id, {
      covers: req.query.covers,
    }),
  ),
);

export const getTopPicks = asyncWrapper(async (req, res) =>
  ok(res, await PeopleService.getTopPicks(req.query.shade, req.query.period)),
);

export const getByItem = asyncWrapper(async (req, res) =>
  ok(res, await PeopleService.getByItem(req.params.itemId, req.user?._id)),
);
