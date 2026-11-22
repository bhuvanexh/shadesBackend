import RedisMock from 'ioredis-mock';

const r = new RedisMock();

// ioredis-mock doesn't ship a .call() method; rate-limit-redis needs one.
if (typeof r.call !== 'function') {
  r.call = function call(cmd, ...args) {
    const fn = this[String(cmd).toLowerCase()];
    if (typeof fn !== 'function') return Promise.resolve(null);
    return fn.apply(this, args);
  };
}

export default r;

// The smoke harness always runs on the in-memory mock, so background jobs run inline.
export const isRedisMock = true;
