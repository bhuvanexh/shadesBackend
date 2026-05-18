import { Router } from 'express';
import multer from 'multer';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './user.controller.js';
import { updateMeSchema, updateLocationSchema } from '../../validation/userSchema.js';

const router = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 2 * 1024 * 1024 },
});

router.get('/me', authenticate, ctrl.getMe);
router.patch('/me', authenticate, validate(updateMeSchema), ctrl.updateMe);
router.patch('/me/location', authenticate, validate(updateLocationSchema), ctrl.updateLocation);
router.post('/me/avatar', authenticate, upload.single('avatar'), ctrl.uploadAvatar);
router.delete('/me', authenticate, ctrl.deleteMe);
router.get('/:username', authenticate, ctrl.getPublicProfile);

export default router;
