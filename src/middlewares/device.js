import { createHash } from 'node:crypto';
import ApiError from '../utils/ApiError.js';

// "This phone", for things that need no account (Phase 55: the friend quiz and the group vote). The
// browser sends a random id it made up (X-Shades-Device); only a hash is kept, and each feature has
// its own scope, so the same phone can't be matched across features.
const DEVICE = /^[A-Za-z0-9-]{16,64}$/;

/** Sets req.deviceHash. `required` refuses requests without a device id. */
const device =
  (scope, { required = true } = {}) =>
  (req, _res, next) => {
    const id = req.get('X-Shades-Device');
    if (id && DEVICE.test(id))
      req.deviceHash = createHash('sha256').update(`${scope}:${id}`).digest('hex');
    else if (required) return next(new ApiError(400, 'Missing device id', [], 'DEVICE_ID'));
    return next();
  };

export default device;
