import ApiError from '../utils/ApiError.js';
import asyncWrapper from '../utils/asyncWrapper.js';
import { verifyToken } from '../utils/jwt.js';
import User from '../models/User.js';

const authenticate = asyncWrapper(async (req, res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) throw new ApiError(401, 'No token provided');

  const decoded = verifyToken(token);
  const user = await User.findById(decoded.id).select('-passwordHash');
  if (!user || !user.isActive) throw new ApiError(401, 'Unauthorised');

  req.user = user;
  next();
});

export default authenticate;

export const optionalAuthenticate = asyncWrapper(async (req, _res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (token) {
    const decoded = verifyToken(token);
    const user = await User.findById(decoded.id).select('-passwordHash');
    if (user?.isActive) req.user = user;
  }
  next();
});
