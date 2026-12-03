import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import {
  providerCreateSchema,
  providerOrderSchema,
  providerUpdateSchema,
  usageSchema,
} from '../../validation/draftSchema.js';
import * as ai from './ai.service.js';

// Admin → AI providers (Phase 31). Admin role only; keys never come back in full.
const router = Router();
const ok = (fn) => asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));

router.use(authenticate, requireAdmin);

router.get('/status', ok(() => ai.status()));
router.get('/providers', ok(() => ai.list()));
router.post('/providers', validate(providerCreateSchema), ok((req) => ai.create(req.body)));
router.post('/providers/order', validate(providerOrderSchema), ok((req) => ai.reorder(req.body)));
router.patch(
  '/providers/:id',
  validate(providerUpdateSchema),
  ok((req) => ai.update(req.params.id, req.body)),
);
router.delete('/providers/:id', ok((req) => ai.remove(req.params.id)));
router.post('/providers/:id/test', ok((req) => ai.test(req.params.id)));
router.get('/usage', validate(usageSchema, 'query'), ok((req) => ai.usage(req.query)));

export default router;
