import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as ModerationService from './moderation.service.js';

export const blockUser = asyncWrapper(async (req, res) => {
  const data = await ModerationService.blockUser(req.user._id, req.params.userId);
  res.status(201).json(new ApiResponse(201, data, 'User blocked'));
});

export const unblockUser = asyncWrapper(async (req, res) => {
  await ModerationService.unblockUser(req.user._id, req.params.userId);
  res.status(200).json(new ApiResponse(200, null, 'User unblocked'));
});

export const listBlocked = asyncWrapper(async (req, res) => {
  const data = await ModerationService.listBlocked(req.user._id);
  res.status(200).json(new ApiResponse(200, data));
});

export const fileReport = asyncWrapper(async (req, res) => {
  const data = await ModerationService.fileReport(req.user._id, req.body);
  res.status(201).json(new ApiResponse(201, data, 'Report filed'));
});
