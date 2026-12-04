import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as ShadeService from './shade.service.js';
import { welcomeFor } from './welcome.service.js';
import { popularCatalog, searchCatalog } from '../../services/catalog/index.js';

const ok = (res, data, message) => res.status(200).json(new ApiResponse(200, data, message));

export const listDefinitions = asyncWrapper(async (_req, res) =>
  ok(res, ShadeService.listDefinitions()),
);

export const getMyShades = asyncWrapper(async (req, res) =>
  ok(res, await ShadeService.getShadesFor(req.user._id)),
);

export const saveShade = asyncWrapper(async (req, res) =>
  ok(res, await ShadeService.saveShade(req.user._id, req.params.shade, req.body), 'Shade saved'),
);

export const getWelcome = asyncWrapper(async (req, res) =>
  ok(res, await welcomeFor(req.user, req.params.shade)),
);

export const deleteShade = asyncWrapper(async (req, res) => {
  await ShadeService.deleteShade(req.user._id, req.params.shade);
  ok(res, null, 'Shade removed');
});

export const searchCatalogItems = asyncWrapper(async (req, res) =>
  ok(res, await searchCatalog(req.query.kind, req.query.q, { source: req.query.source })),
);

export const popularCatalogItems = asyncWrapper(async (req, res) =>
  ok(res, await popularCatalog(req.query.kind)),
);
