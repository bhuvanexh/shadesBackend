import ApiError from '../utils/ApiError.js';
import { auditOnFinish } from '../services/admin/audit.js';

// Admin-only routes. Every admin action that changes something is written to the audit log
// (spec §14) once it succeeds.
export default (req, res, next) => {
  if (req.user?.role !== 'admin') return next(new ApiError(403, 'Admin access required'));
  auditOnFinish(req, res);
  return next();
};
