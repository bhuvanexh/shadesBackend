import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as FistBumps from './fistbump.service.js';

const ok = (res, data, status = 200) => res.status(status).json(new ApiResponse(status, data));

export const send = asyncWrapper(async (req, res) => {
  const result = await FistBumps.send(req.user, req.body);
  ok(res, result, result.status === 'accepted' ? 200 : 201);
});
export const listIncoming = asyncWrapper(async (req, res) =>
  ok(res, await FistBumps.listIncoming(req.user)),
);
export const listOutgoing = asyncWrapper(async (req, res) =>
  ok(res, await FistBumps.listOutgoing(req.user)),
);
export const accept = asyncWrapper(async (req, res) =>
  ok(res, await FistBumps.accept(req.user, req.params.id)),
);
export const withdraw = asyncWrapper(async (req, res) =>
  ok(res, await FistBumps.withdraw(req.user, req.params.id)),
);
export const listConnections = asyncWrapper(async (req, res) =>
  ok(res, await FistBumps.listConnections(req.user)),
);
export const removeConnection = asyncWrapper(async (req, res) => {
  await FistBumps.removeConnection(req.user, req.params.userId);
  ok(res, null);
});
