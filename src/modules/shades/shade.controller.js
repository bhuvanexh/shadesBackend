import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import ApiError from '../../utils/ApiError.js';
import * as ShadeService from './shade.service.js';
import shadeDefinitions from './definitions/index.js';
import { linkInputSchemas } from '../../validation/shadeSchemas/index.js';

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

// Each shade declares its own link-input field name on its definition
// (`linkInputField: 'username' | 'url'`). The controller picks the matching
// Joi schema, validates, then hands the resolved input string to the service.
export const fillFromLink = asyncWrapper(async (req, res) => {
  const shadeId = req.params.shadeId;
  const definition = shadeDefinitions[shadeId];
  if (!definition) throw new ApiError(400, 'Unknown shade');
  if (!definition.hasExternalLink) {
    const msg =
      shadeId === 'music'
        ? 'Music no longer supports playlist links. Fill it manually — the artist field has Spotify autocomplete.'
        : 'This shade does not support link analysis. Fill it manually.';
    throw new ApiError(400, msg);
  }

  const schema = linkInputSchemas[shadeId];
  if (!schema) throw new ApiError(500, `No link input schema registered for ${shadeId}`);

  const { error, value } = schema.validate(req.body, { abortEarly: false, stripUnknown: true });
  if (error)
    throw new ApiError(
      400,
      'Validation failed',
      error.details.map((d) => d.message),
    );

  const inputField = definition.linkInputField || 'url';
  const data = await ShadeService.fillFromLink(req.user._id, shadeId, {
    field: inputField,
    value: value[inputField],
  });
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

export const searchArtists = asyncWrapper(async (req, res) => {
  const data = await ShadeService.searchArtists(req.query.q);
  res.status(200).json(new ApiResponse(200, data));
});
