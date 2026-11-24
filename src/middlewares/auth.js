import ApiError from '../utils/ApiError.js';
import asyncWrapper from '../utils/asyncWrapper.js';
import { verifyToken } from '../utils/jwt.js';
import User from '../models/User.js';

// lastActiveAt drives guest cleanup (90 days) and the 14-day hide rule. Writing it on every
// request would be a write per request; once per 10 minutes is plenty.
export const ACTIVITY_WRITE_INTERVAL_MS = 10 * 60 * 1000;

export const shouldRecordActivity = (lastActiveAt, now = Date.now()) =>
  !lastActiveAt || now - new Date(lastActiveAt).getTime() >= ACTIVITY_WRITE_INTERVAL_MS;

const recordActivity = (user) => {
  if (!shouldRecordActivity(user.lastActiveAt)) return;
  const now = new Date();
  user.lastActiveAt = now;
  // Fire and forget: a failed activity stamp must never fail the request.
  User.updateOne({ _id: user._id }, { $set: { lastActiveAt: now } }).catch((err) =>
    console.warn(`[auth] could not record activity: ${err?.message || err}`),
  );
};

export const SUSPENDED_MESSAGE = 'This account is suspended';

export const userFromToken = async (token) => {
  let decoded;
  try {
    decoded = verifyToken(token);
  } catch {
    throw new ApiError(401, 'Session expired. Please sign in again.', [], 'INVALID_TOKEN');
  }
  const user = await User.findById(decoded.id);
  if (user && !user.isActive && user.ban?.at)
    throw new ApiError(401, SUSPENDED_MESSAGE, [], 'ACCOUNT_SUSPENDED');
  if (!user || !user.isActive) throw new ApiError(401, 'Unauthorised', [], 'INVALID_TOKEN');
  recordActivity(user);
  return user;
};

const authenticate = asyncWrapper(async (req, _res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (!token) throw new ApiError(401, 'No token provided');
  req.user = await userFromToken(token);
  next();
});

export default authenticate;

// Public routes that personalise when signed in. A bad token is treated as signed out.
export const optionalAuthenticate = asyncWrapper(async (req, _res, next) => {
  const token = req.headers.authorization?.split(' ')[1];
  if (token) {
    try {
      req.user = await userFromToken(token);
    } catch {
      req.user = undefined;
    }
  }
  next();
});
