import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import rateLimit from '../../middlewares/rateLimit.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import {
  auditListSchema,
  banSchema,
  boardSchema,
  catalogAddByNameSchema,
  catalogAddSchema,
  catalogLookupSchema,
  catalogBoostSchema,
  catalogItemListSchema,
  catalogMergeSchema,
  catalogReviewListSchema,
  chartSchema,
  renameSchema,
  reportListSchema,
  reportUpdateSchema,
  userListSchema,
} from '../../validation/adminSchema.js';
import { board } from './board.service.js';
import * as users from './users.admin.service.js';
import * as audit from './audit.service.js';
import * as charts from './charts.service.js';
import * as catalogAdmin from './catalog.admin.service.js';

// The admin console's own API (spec §14): launch board, moderation, charts and the audit log.
// Event, venue and Base admin routes live with their modules. requireAdmin audit-logs every change.
const router = Router();
const ok = (fn) => asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));
// Chart images take ~0.3 s of CPU each.
const chartLimit = rateLimit({
  keyFn: (req) => `admin-charts:${req.user._id}`,
  limit: 60,
  windowSec: 60,
});

router.use(authenticate, requireAdmin);

router.get(
  '/board',
  validate(boardSchema, 'query'),
  ok((req) => board({ includeDemo: req.query.demo })),
);

router.get(
  '/users',
  validate(userListSchema, 'query'),
  ok((req) => users.listUsers(req.query)),
);
router.post(
  '/users/:id/ban',
  validate(banSchema),
  ok((req) => users.ban(req.user, req.params.id, req.body)),
);
router.delete(
  '/users/:id/ban',
  ok((req) => users.unban(req.user, req.params.id)),
);
router.post(
  '/users/:id/rename',
  validate(renameSchema),
  ok((req) => users.rename(req.user, req.params.id, req.body)),
);

router.get(
  '/reports',
  validate(reportListSchema, 'query'),
  ok((req) => users.listReports(req.query)),
);
router.patch(
  '/reports/:id',
  validate(reportUpdateSchema),
  ok((req) => users.setReportStatus(req.params.id, req.body)),
);

router.get(
  '/audit',
  validate(auditListSchema, 'query'),
  ok((req) => audit.list(req.query)),
);

router.get(
  '/charts',
  ok(() => charts.options()),
);
router.get(
  '/charts/:kind.png',
  chartLimit,
  validate(chartSchema, 'query'),
  asyncWrapper(async (req, res) => {
    const png = await charts.renderChart({ kind: req.params.kind, ...req.query });
    res.set('Cache-Control', 'private, no-store').type('png').send(png);
  }),
);

// Catalogue: the music index, the "possible matches" list, boosts and jobs (spec §5.5).
router.get(
  '/catalog/status',
  ok(() => catalogAdmin.status()),
);
router.get(
  '/catalog/reviews',
  validate(catalogReviewListSchema, 'query'),
  ok((req) => catalogAdmin.listReviews(req.query)),
);
router.post(
  '/catalog/reviews/:id/merge',
  validate(catalogMergeSchema),
  ok((req) => catalogAdmin.mergeReview(req.user, req.params.id, req.body)),
);
router.post(
  '/catalog/reviews/:id/dismiss',
  ok((req) => catalogAdmin.dismissReview(req.user, req.params.id)),
);
router.post(
  '/catalog/reviews/:id/undo',
  ok((req) => catalogAdmin.undoReview(req.user, req.params.id)),
);
router.get(
  '/catalog/items',
  validate(catalogItemListSchema, 'query'),
  ok((req) => catalogAdmin.listItems(req.query)),
);
router.patch(
  '/catalog/items/:id',
  validate(catalogBoostSchema),
  ok((req) => catalogAdmin.setBoost(req.params.id, req.body)),
);
router.post(
  '/catalog/index',
  validate(catalogAddSchema),
  ok((req) => catalogAdmin.addToIndex(req.body)),
);
router.get(
  '/catalog/lookup',
  validate(catalogLookupSchema, 'query'),
  ok((req) => catalogAdmin.lookupByName(req.query)),
);
router.post(
  '/catalog/add-by-name',
  validate(catalogAddByNameSchema),
  ok((req) => catalogAdmin.addByName(req.body)),
);
router.post(
  '/catalog/jobs/:job',
  ok((req) => catalogAdmin.runJob(req.params.job)),
);

export default router;
