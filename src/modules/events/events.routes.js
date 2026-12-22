import { Router } from 'express';
import authenticate, { optionalAuthenticate } from '../../middlewares/auth.js';
import requireAdmin from '../../middlewares/admin.js';
import requireFeature from '../../middlewares/feature.js';
import validate from '../../middlewares/validate.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import ApiResponse from '../../utils/ApiResponse.js';
import {
  adminEventCreateSchema,
  adminEventListSchema,
  adminEventUpdateSchema,
  approveSchema,
  eventListSchema,
  eventTypeCreateSchema,
  eventTypeUpdateSchema,
  exceptionSchema,
  rejectSchema,
  submissionSchema,
} from '../../validation/eventSchema.js';
import * as events from './events.service.js';
import * as admin from './events.admin.service.js';
import * as submissions from './events.submissions.service.js';

// Events (spec §7.4, §13, §14). Browsing never needs an account; I'm in / Save / people need one;
// submissions need a Google account and the eventSubmissions flag; /admin/* needs the admin role.
const router = Router();
const ok = (fn) => asyncWrapper(async (req, res) => res.json(new ApiResponse(200, await fn(req))));
const created = (fn) =>
  asyncWrapper(async (req, res) => res.status(201).json(new ApiResponse(201, await fn(req))));
const isAdmin = [authenticate, requireAdmin];

// Public
router.get(
  '/types',
  ok(() => events.listTypes()),
);
router.get(
  '/',
  optionalAuthenticate,
  validate(eventListSchema, 'query'),
  ok((req) => events.listEvents(req.query, req.user)),
);

// Admin: types
router.get(
  '/admin/types',
  isAdmin,
  ok(() => admin.listAllTypes()),
);
router.post(
  '/admin/types',
  isAdmin,
  validate(eventTypeCreateSchema),
  created((req) => admin.createType(req.body)),
);
router.patch(
  '/admin/types/:id',
  isAdmin,
  validate(eventTypeUpdateSchema),
  ok((req) => admin.updateType(req.params.id, req.body)),
);
router.delete(
  '/admin/types/:id',
  isAdmin,
  ok((req) => admin.deleteType(req.params.id)),
);

// Admin: events
router.get(
  '/admin/events',
  isAdmin,
  validate(adminEventListSchema, 'query'),
  ok((req) => admin.listEvents(req.query)),
);
router.post(
  '/admin/events',
  isAdmin,
  validate(adminEventCreateSchema),
  created((req) => admin.createEvent(req.body, req.user._id)),
);
router.get(
  '/admin/events/:id',
  isAdmin,
  ok((req) => admin.getEvent(req.params.id)),
);
router.patch(
  '/admin/events/:id',
  isAdmin,
  validate(adminEventUpdateSchema),
  ok((req) => admin.updateEvent(req.params.id, req.body, req.user._id)),
);
router.post(
  '/admin/events/:id/publish',
  isAdmin,
  ok((req) => admin.publishEvent(req.params.id)),
);
router.post(
  '/admin/events/:id/cancel',
  isAdmin,
  ok((req) => admin.cancelEvent(req.params.id)),
);
router.delete(
  '/admin/events/:id',
  isAdmin,
  ok((req) => admin.cancelEvent(req.params.id)),
);
router.post(
  '/admin/events/:id/exceptions',
  isAdmin,
  validate(exceptionSchema),
  ok((req) => admin.cancelDate(req.params.id, req.body.date)),
);
router.delete(
  '/admin/events/:id/exceptions/:date',
  isAdmin,
  ok((req) => admin.restoreDate(req.params.id, req.params.date)),
);
router.get(
  '/admin/events/:id/duplicates',
  isAdmin,
  ok(async (req) => admin.duplicatesFor(await admin.getEvent(req.params.id))),
);

// Admin: submissions queue
router.get(
  '/admin/queue',
  isAdmin,
  ok(() => admin.queue()),
);
router.post(
  '/admin/events/:id/approve',
  isAdmin,
  validate(approveSchema),
  ok((req) => admin.approve(req.params.id, req.body, req.user._id)),
);
router.post(
  '/admin/events/:id/reject',
  isAdmin,
  validate(rejectSchema),
  ok((req) => admin.reject(req.params.id, req.body, req.user._id)),
);

// Submissions (any signed-in account, guests included; behind the flag; every one is reviewed)
const submitter = [requireFeature('eventSubmissions'), authenticate];
router.post(
  '/submissions',
  submitter,
  validate(submissionSchema),
  created((req) => submissions.submit(req.user, req.body)),
);
router.get(
  '/submissions/mine',
  submitter,
  ok((req) => submissions.mine(req.user._id)),
);

// Signed in
router.get(
  '/saved/mine',
  authenticate,
  ok((req) => events.listSaved(req.user._id)),
);
router.post(
  '/:key/interest',
  authenticate,
  ok((req) => events.toggleInterest(req.params.key, req.user._id)),
);
router.post(
  '/:key/save',
  authenticate,
  ok((req) => events.toggleSave(req.params.key, req.user._id)),
);
router.get(
  '/:key/people',
  authenticate,
  ok((req) => events.listInterested(req.params.key, req.user._id)),
);
router.post(
  '/:key/solo',
  authenticate,
  ok((req) => events.toggleSolo(req.params.key, req.user._id)),
);
router.get(
  '/:key/solo',
  authenticate,
  ok((req) => events.listSoloCrew(req.params.key, req.user._id)),
);

// Deep links (spec §13): '<id>' or '<id>_<YYYYMMDD>'
router.get(
  '/:key',
  optionalAuthenticate,
  ok((req) => events.getEvent(req.params.key, req.user)),
);

export default router;
