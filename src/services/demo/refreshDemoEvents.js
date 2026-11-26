import User from '../../models/User.js';
import Event from '../../models/Event.js';
import EventType from '../../models/EventType.js';
import OrganizingGroup from '../../models/OrganizingGroup.js';
import {
  DEMO_ADMIN_ID,
  DEMO_TYPES,
  isLoopbackUri,
  writeDemoEvents,
  writeDemoGroups,
} from './demoEvents.js';

/**
 * Development only: re-date the local demo events around now, so Today / Tomorrow / This
 * weekend always have plans (the seed dates them for the day it ran). Runs on `npm run dev:local`
 * start. Does nothing in production, on a remote database, or before `npm run seed:demo`.
 */
export const refreshDemoEvents = async ({ uri, now = new Date() } = {}) => {
  if (process.env.NODE_ENV === 'production' || !isLoopbackUri(uri)) return { skipped: 'not local' };
  const admin = await User.findOne({ _id: DEMO_ADMIN_ID, isDemo: true }).select('_id').lean();
  if (!admin) return { skipped: 'no demo seed' };
  const types = await EventType.find({ slug: { $in: DEMO_TYPES.map((t) => t[1]) } })
    .select('slug active')
    .lean();
  if (types.length < DEMO_TYPES.length || types.some((t) => !t.active))
    return { skipped: 'demo event types missing or archived' };
  const typeIds = new Map(types.map((t) => [t.slug, t._id]));
  const groupIds = await writeDemoGroups(OrganizingGroup);
  return writeDemoEvents(Event, typeIds, now, groupIds);
};
