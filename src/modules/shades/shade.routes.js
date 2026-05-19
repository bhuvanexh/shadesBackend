import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './shade.controller.js';
import { fillFromLinkSchema } from '../../validation/shadeSchemas/index.js';

const router = Router();

router.get('/', authenticate, ctrl.listDefinitions);
router.get('/me', authenticate, ctrl.getMyShades);
router.post('/:shadeId/fill', authenticate, ctrl.fillShade);
router.post('/:shadeId/fill-from-link', authenticate, validate(fillFromLinkSchema), ctrl.fillFromLink);
router.get('/:shadeId/analysis-status', authenticate, ctrl.getAnalysisStatus);
router.patch('/:shadeId', authenticate, ctrl.updateShade);
router.delete('/:shadeId', authenticate, ctrl.deleteShade);

export default router;
