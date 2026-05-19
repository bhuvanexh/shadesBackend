import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as MatchingService from './matching.service.js';

export const getUsage = asyncWrapper(async (req, res) => {
  const data = await MatchingService.getUsage(req.user._id);
  res.status(200).json(new ApiResponse(200, data));
});

export const runMatch = asyncWrapper(async (req, res) => {
  const data = await MatchingService.runMatch(req.user._id, req.params.shadeId);
  res.status(200).json(new ApiResponse(200, data));
});
