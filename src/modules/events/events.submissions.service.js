import Event, { EVENT_ORIGIN, EVENT_STATUS } from '../../models/Event.js';
import User from '../../models/User.js';
import { NOTIFICATION_TYPES } from '../../models/Notification.js';
import ApiError from '../../utils/ApiError.js';
import { EMAIL_TYPES } from '../../services/email/templates.js';
import { addDays, dayKey, istMidnight } from '../../services/events/time.js';
import { notify } from '../notifications/notification.service.js';
import { buildEventFields } from './events.build.js';
import { TYPE_FIELDS } from './events.query.js';
import { suggestGroup } from '../groups/groups.service.js';

// Public event submissions (spec §13): any signed-in account (guests too, Phase 15), ≤ 5 per IST day,
// become drafts for review. A guest has no email, so they hear back in the app only.

export const DAILY_SUBMISSIONS = 5;

const toMine = (e) => ({
  _id: String(e._id),
  title: e.title,
  status: e.status,
  type: e.type,
  startsAt: e.startsAt,
  endsAt: e.endsAt,
  venueName: e.venueName,
  area: e.area,
  reason: e.status === EVENT_STATUS.REJECTED ? e.review?.reason || '' : '',
  createdAt: e.createdAt,
});

export const submit = async (user, body, now = new Date()) => {
  const today = dayKey(now);
  const used = await Event.countDocuments({
    submittedBy: user._id,
    createdAt: { $gte: istMidnight(today) },
  });
  if (used >= DAILY_SUBMISSIONS)
    throw new ApiError(
      429,
      `You can submit ${DAILY_SUBMISSIONS} events a day. Try again tomorrow.`,
      [],
      'SUBMISSION_LIMIT',
      { retryAfter: Math.ceil((istMidnight(addDays(today, 1)) - now) / 1000) },
    );

  const { note = '', newGroup, ...rest } = body;
  const fields = await buildEventFields(
    { ...rest, note },
    {
      userId: user._id,
      submission: true,
      now,
    },
  );
  // A new organising group goes in pending and is reviewed with this event (no separate wait).
  if (newGroup) fields.group = (await suggestGroup(newGroup, user._id))._id;
  const event = await Event.create({
    ...fields,
    status: EVENT_STATUS.DRAFT,
    origin: EVENT_ORIGIN.SUBMISSION,
    createdBy: user._id,
    submittedBy: user._id,
    submitterNote: note,
  });

  // Tell the admins (in-app and email; the email rules still apply).
  const admins = await User.find({ role: 'admin', isActive: true }).select('_id').lean();
  await Promise.all(
    admins.map((a) =>
      notify(a._id, NOTIFICATION_TYPES.SUBMISSION_NEW, {
        actorId: user._id,
        data: { eventId: String(event._id), title: event.title },
        email: {
          type: EMAIL_TYPES.SUBMISSION_NEW,
          data: { title: event.title, eventId: String(event._id) },
        },
      }),
    ),
  );
  return toMine(await Event.findById(event._id).populate('type', TYPE_FIELDS).lean());
};

export const mine = async (userId) => {
  const items = await Event.find({ submittedBy: userId })
    .sort({ createdAt: -1 })
    .limit(50)
    .populate('type', TYPE_FIELDS)
    .lean();
  return items.map(toMine);
};
