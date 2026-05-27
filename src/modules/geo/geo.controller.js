import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as GeoService from './geo.service.js';

export const search = asyncWrapper(async (req, res) => {
  const data = await GeoService.search({ q: req.query.q, proximity: req.query.proximity });
  res.status(200).json(new ApiResponse(200, data));
});

export const reverse = asyncWrapper(async (req, res) => {
  const data = await GeoService.reverse({ lng: req.query.lng, lat: req.query.lat });
  res.status(200).json(new ApiResponse(200, data));
});
