import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import ApiError from '../../utils/ApiError.js';
import * as GlobeService from './globe.service.js';

const parseBbox = (raw) => {
  if (raw === undefined || raw === null || raw === '') {
    throw new ApiError(400, 'bbox is required');
  }
  const value = Array.isArray(raw) ? raw.join(',') : String(raw);
  const parts = value.split(',').map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n))) {
    throw new ApiError(400, 'Invalid bbox — expected "minLng,minLat,maxLng,maxLat"');
  }
  const [minLng, minLat, maxLng, maxLat] = parts;
  if (minLng >= maxLng || minLat >= maxLat) {
    throw new ApiError(400, 'Invalid bbox — min must be strictly less than max');
  }
  if (minLat < -90 || maxLat > 90 || minLng < -180 || maxLng > 180) {
    throw new ApiError(400, 'Invalid bbox — coordinates out of range');
  }
  return parts;
};

const parseZoom = (raw) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 5) {
    throw new ApiError(400, 'Invalid zoom — expected integer 0..5');
  }
  return n;
};

export const getClusters = asyncWrapper(async (req, res) => {
  const zoom = parseZoom(req.query.zoom);
  const bbox = parseBbox(req.query.bbox);
  const data = await GlobeService.getClusters({
    shade: req.query.shade,
    zoom,
    bbox,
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
