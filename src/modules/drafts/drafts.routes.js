import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import {
  draftListSchema,
  draftPublishSchema,
  draftRejectSchema,
  draftUpdateSchema,
  fromPostSchema,
  postListSchema,
  rerunSchema,
} from '../../validation/draftSchema.js';
import * as drafts from './drafts.service.js';

// Admin → Drafts (Phase 31): events the AI found in organisers' posts. Admin role only.
const router = Router();
const ok = (fn) => asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));
// Each read is a paid-or-limited AI call: keep a runaway client from burning the quota.
const aiLimit = rateLimit({ keyFn: (req) => `ai-drafts:${req.user._id}`, limit: 30, windowSec: 600 });

router.use(authenticate, requireAdmin);

router.get('/counts', ok(() => drafts.counts()));
router.get('/', validate(draftListSchema, 'query'), ok((req) => drafts.list(req.query)));
router.get('/posts', validate(postListSchema, 'query'), ok((req) => drafts.posts(req.query)));
router.post(
  '/from-post',
  aiLimit,
  validate(fromPostSchema),
  ok((req) => drafts.fromPost(req.user, req.body)),
);
router.post(
  '/posts/:id/rerun',
  aiLimit,
  validate(rerunSchema),
  ok((req) => drafts.rerun(req.params.id, req.body)),
);
router.post('/posts/:id/refresh-media', ok((req) => drafts.refreshPostMedia(req.params.id)));
router.get('/:id', ok((req) => drafts.get(req.params.id)));
router.patch('/:id', validate(draftUpdateSchema), ok((req) => drafts.update(req.params.id, req.body)));
router.post('/:id/reject', validate(draftRejectSchema), ok((req) => drafts.reject(req.params.id, req.body)));
router.post('/:id/restore', ok((req) => drafts.restore(req.params.id)));
router.post(
  '/:id/publish',
  validate(draftPublishSchema),
  ok((req) => drafts.publish(req.params.id, req.body, req.user._id)),
);

export default router;
