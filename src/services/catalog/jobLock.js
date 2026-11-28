// One run at a time for long catalogue jobs (importer, reconcile, refresh), across the worker,
// scripts and admin "run now". The lock expires on its own if a run dies.
import Setting from '../../models/Setting.js';

export class JobBusyError extends Error {
  constructor(name) {
    super(`${name} is already running`);
    this.code = 'JOB_BUSY';
  }
}

export const withJobLock = async (name, ttlMs, fn) => {
  const _id = `lock:${name}`;
  const now = new Date();
  await Setting.updateOne({ _id }, { $setOnInsert: { value: {} } }, { upsert: true });
  const got = await Setting.findOneAndUpdate(
    {
      _id,
      $or: [{ 'value.until': { $exists: false } }, { 'value.until': { $lt: now } }],
    },
    { $set: { 'value.until': new Date(now.getTime() + ttlMs), 'value.startedAt': now } },
    { new: true },
  );
  if (!got) throw new JobBusyError(name);
  try {
    return await fn();
  } finally {
    await Setting.updateOne({ _id }, { $unset: { 'value.until': '' } });
  }
};

/** Small persistent state per job (cursor, last run summary). */
export const getJobState = async (name) =>
  (await Setting.findById(`state:${name}`).lean())?.value || {};

export const setJobState = (name, patch) =>
  Setting.updateOne(
    { _id: `state:${name}` },
    { $set: Object.fromEntries(Object.entries(patch).map(([k, v]) => [`value.${k}`, v])) },
    { upsert: true },
  );
