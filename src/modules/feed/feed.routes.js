import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import * as ctrl from './feed.controller.js';

const router = Router();

router.get('/', authenticate, ctrl.listFeed);

export default router;
