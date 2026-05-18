import { Router } from 'express';
import authRoutes from '../modules/auth/auth.routes.js';
import userRoutes from '../modules/users/user.routes.js';

const router = Router();

router.use('/auth', authRoutes);
router.use('/users', userRoutes);

// TODO: mount remaining modules as they are built
// import shadeRoutes from '../modules/shades/shade.routes.js';
// router.use('/shades', shadeRoutes);
// router.use('/globe', ...);
// router.use('/feed', ...);
// router.use('/matching', ...);
// router.use('/connections', ...);
// router.use('/conversations', ...);
// router.use('/moderation', ...);

export default router;
