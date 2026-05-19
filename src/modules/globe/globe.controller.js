import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as GlobeService from './globe.service.js';

export const getClusters = asyncWrapper(async (req, res) => {
  const data = await GlobeService.getClusters({
    shade: req.query.shade,
    zoom: req.query.zoom,
    bbox: req.query.bbox,
    requesterId: req.user._id,
  });
  res.status(200).json(new ApiResponse(200, data));
});

export const getUserShade = asyncWrapper(async (req, res) => {
  const data = await GlobeService.getUserShadeAtPoint(
    req.params.userId,
    req.query.shade,
    req.user._id,
  );
  res.status(200).json(new ApiResponse(200, data));
});
