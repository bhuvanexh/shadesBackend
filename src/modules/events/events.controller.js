import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as service from './events.service.js';

const send = (res, data, message) => res.json(new ApiResponse(200, data, message));
export const listTypes = asyncWrapper(async (_req, res) => send(res, await service.listTypes()));
export const listEvents = asyncWrapper(async (req, res) =>
  send(res, await service.listEvents(req.query, req.user)),
);
export const getEvent = asyncWrapper(async (req, res) =>
  send(res, await service.getEvent(req.params.id, req.user)),
);
export const toggleInterest = asyncWrapper(async (req, res) =>
  send(res, await service.toggleInterest(req.params.id, req.user._id)),
);
export const toggleSave = asyncWrapper(async (req, res) =>
  send(res, await service.toggleSave(req.params.id, req.user._id)),
);
export const listSaved = asyncWrapper(async (req, res) =>
  send(res, await service.listSaved(req.user._id)),
);
export const listInterested = asyncWrapper(async (req, res) =>
  send(res, await service.listInterested(req.params.id, req.user._id)),
);
export const createType = asyncWrapper(async (req, res) =>
  res
    .status(201)
    .json(new ApiResponse(201, await service.createType(req.body), 'Event type created')),
);
export const updateType = asyncWrapper(async (req, res) =>
  send(res, await service.updateType(req.params.id, req.body)),
);
export const deleteType = asyncWrapper(async (req, res) =>
  send(res, await service.deleteType(req.params.id)),
);
export const createEvent = asyncWrapper(async (req, res) =>
  res
    .status(201)
    .json(new ApiResponse(201, await service.createEvent(req.body, req.user._id), 'Event created')),
);
export const updateEvent = asyncWrapper(async (req, res) =>
  send(res, await service.updateEvent(req.params.id, req.body)),
);
export const deleteEvent = asyncWrapper(async (req, res) =>
  send(res, await service.deleteEvent(req.params.id)),
);
