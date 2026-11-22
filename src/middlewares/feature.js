import { isFeatureEnabled } from '../config/features.js';

/** Hide a route group behind a feature flag: while the flag is off it answers 404. */
const requireFeature = (flag) => (req, res, next) => {
  if (!isFeatureEnabled(flag)) {
    res.status(404).json({ success: false, message: 'Route not found' });
    return;
  }
  next();
};

export default requireFeature;
