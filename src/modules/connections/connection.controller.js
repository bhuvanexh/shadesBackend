import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as ConnectionService from './connection.service.js';

export const sendRequest = asyncWrapper(async (req, res) => {
  const data = await ConnectionService.sendRequest(req.user._id, req.body);
  res.status(201).json(new ApiResponse(201, data, 'Connection request sent'));
});

export const listIncoming = asyncWrapper(async (req, res) => {
  const data = await ConnectionService.listIncoming(req.user._id);
  res.status(200).json(new ApiResponse(200, data));
});

export const listOutgoing = asyncWrapper(async (req, res) => {
  const data = await ConnectionService.listOutgoing(req.user._id);
  res.status(200).json(new ApiResponse(200, data));
});

export const accept = asyncWrapper(async (req, res) => {
  const data = await ConnectionService.accept(req.user._id, req.params.id);
  res.status(200).json(new ApiResponse(200, data, 'Connected'));
});

export const decline = asyncWrapper(async (req, res) => {
  const data = await ConnectionService.decline(req.user._id, req.params.id);
  res.status(200).json(new ApiResponse(200, data, 'Declined'));
});

export const revokeOrEnd = asyncWrapper(async (req, res) => {
  await ConnectionService.revokeOrEnd(req.user._id, req.params.id);
  res.status(200).json(new ApiResponse(200, null, 'Removed'));
});
