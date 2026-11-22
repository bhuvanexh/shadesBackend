import redis from '../config/redis.js';
import ApiError from '../utils/ApiError.js';

const rateLimit =
  ({ keyFn, limit, windowSec }) =>
  async (req, res, next) => {
    try {
      const key = keyFn(req);
      const now = Date.now();
      const windowStart = now - windowSec * 1000;

      await redis.zremrangebyscore(key, 0, windowStart);
      const count = await redis.zcard(key);

      if (count >= limit) {
        throw new ApiError(429, 'Rate limit exceeded');
      }

      await redis.zadd(key, now, `${now}-${Math.random()}`);
      await redis.expire(key, windowSec);
      next();
    } catch (err) {
      next(err);
    }
  };

export default rateLimit;
