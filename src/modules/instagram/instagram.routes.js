import { Router } from 'express';
import Joi from 'joi';
import authenticate from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import * as ig from './instagram.service.js';

// Admin → Instagram (Phase 32). Admin role only; the app secret and token never come back.
const router = Router();
const ok = (fn) => asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));

const connectSchema = Joi.object({
  appId: Joi.string().trim().pattern(/^\d{5,30}$/).required(),
  appSecret: Joi.string().trim().min(16).max(100).required(),
  token: Joi.string().trim().min(20).max(1000).required(),
});

router.use(authenticate, requireAdmin);

router.get('/status', ok(() => ig.status()));
router.put('/connection', validate(connectSchema), ok((req) => ig.connect(req.body)));
router.delete('/connection', ok(() => ig.disconnect()));
router.post('/test', ok(() => ig.test()));
router.post('/check-all', ok(() => ig.checkAll()));
router.post('/groups/:id/scan', ok((req) => ig.scan(req.params.id)));

export default router;
