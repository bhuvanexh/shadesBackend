import { Router } from 'express';
import * as ctrl from './config.controller.js';

const router = Router();
router.get('/', ctrl.getConfig);
export default router;
