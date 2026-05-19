import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import * as ctrl from './globe.controller.js';

const router = Router();

router.get('/', authenticate, ctrl.getClusters);
router.get('/user/:userId', authenticate, ctrl.getUserShade);

export default router;
