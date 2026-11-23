import ApiError from '../utils/ApiError.js';

/** Full accounts only (spec §4.1): Google users and admins. Guests get 403 GOOGLE_REQUIRED. */
const requireGoogleUser = (req, _res, next) => {
  if (!['user', 'admin'].includes(req.user?.role))
    return next(new ApiError(403, 'Sign in with Google to do this', [], 'GOOGLE_REQUIRED'));
  return next();
};

export default requireGoogleUser;
