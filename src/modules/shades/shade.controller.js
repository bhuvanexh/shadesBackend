import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as ShadeService from './shade.service.js';

export const listDefinitions = asyncWrapper(async (req, res) => {
  const data = ShadeService.listDefinitions();
  res.status(200).json(new ApiResponse(200, data));
});

export const getMyShades = asyncWrapper(async (req, res) => {
  const data = await ShadeService.getMyShades(req.user._id);
  res.status(200).json(new ApiResponse(200, data));
});

export const fillShade = asyncWrapper(async (req, res) => {
  const data = await ShadeService.fillShade(req.user._id, req.params.shadeId, req.body);
  res.status(201).json(new ApiResponse(201, data, 'Shade unlocked'));
});

export const fillFromLink = asyncWrapper(async (req, res) => {
  const data = await ShadeService.fillFromLink(req.user._id, req.params.shadeId, req.body.url);
  res.status(202).json(new ApiResponse(202, data, 'Analysis queued'));
});

export const getAnalysisStatus = asyncWrapper(async (req, res) => {
  const data = await ShadeService.getAnalysisStatus(req.user._id, req.params.shadeId);
  res.status(200).json(new ApiResponse(200, data));
});

export const updateShade = asyncWrapper(async (req, res) => {
  const data = await ShadeService.updateShade(req.user._id, req.params.shadeId, req.body);
  res.status(200).json(new ApiResponse(200, data, 'Shade updated'));
});

export const deleteShade = asyncWrapper(async (req, res) => {
  await ShadeService.deleteShade(req.user._id, req.params.shadeId);
  res.status(200).json(new ApiResponse(200, null, 'Shade removed'));
});

// Powers the Music fill form's "Top artists" autocomplete.
// q < 2 chars → empty array (no Spotify call, no cache hit).
export const searchArtists = asyncWrapper(async (req, res) => {
  const data = await ShadeService.searchArtists(req.query.q);
  res.status(200).json(new ApiResponse(200, data));
});
