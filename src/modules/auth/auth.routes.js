import { Router } from 'express';
import authenticate from '../../middlewares/auth.js';
import validate from '../../middlewares/validate.js';
import * as ctrl from './auth.controller.js';
import {
  registerSchema,
  loginSchema,
  changePasswordSchema,
} from '../../validation/authSchema.js';

const router = Router();

router.post('/register', validate(registerSchema), ctrl.register);
router.post('/login', validate(loginSchema), ctrl.login);
router.post('/change-password', authenticate, validate(changePasswordSchema), ctrl.changePassword);
router.post('/logout', authenticate, ctrl.logout);

export default router;
