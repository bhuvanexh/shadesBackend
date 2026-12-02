import EventType from '../../models/EventType.js';
import ApiError from '../../utils/ApiError.js';
import { isProfane } from '../../services/moderation/profanity.js';
import { DAY_MS, dayKey } from '../../services/events/time.js';
import { resolveVenueInput } from '../venues/venues.service.js';
import OrganizingGroup from '../../models/OrganizingGroup.js';

// Turns validated admin or submission input into Event fields, with the checks both share.

const HOUR = 60 * 60 * 1000;
export const LIMITS = Object.freeze({
  adminMaxDays: 14, // a one-off admin event (a festival) can run up to two weeks
  recurringMaxHours: 24, // each occurrence of a weekly event
  submissionMaxHours: 24,
  submissionAheadDays: 180,
});

export const assertClean = (...texts) => {
  if (texts.some((t) => t && isProfane(t)))
    throw new ApiError(400, 'Please keep it clean: some words aren’t allowed', [], 'PROFANE');
};

const checkTimes = (startsAt, endsAt, { recurring, submission, now }) => {
  const start = new Date(startsAt);
  const end = new Date(endsAt);
  if (end <= start) throw new ApiError(400, 'The end must be after the start', [], 'BAD_TIMES');
  const length = end - start;
  const max = submission
    ? LIMITS.submissionMaxHours * HOUR
    : recurring
      ? LIMITS.recurringMaxHours * HOUR
      : LIMITS.adminMaxDays * DAY_MS;
  if (length > max)
    throw new ApiError(
      400,
      submission || recurring
        ? 'An event can last up to 24 hours'
        : 'An event can last up to 14 days',
      [],
      'TOO_LONG',
    );
  if (submission) {
    if (end <= now) throw new ApiError(400, 'That event has already ended', [], 'IN_PAST');
    if (start - now > LIMITS.submissionAheadDays * DAY_MS)
      throw new ApiError(400, 'Submit events up to six months ahead', [], 'TOO_FAR');
  }
};

/**
 * Validated body (possibly partial, for updates) → Event fields.
 *   existing   the event being edited (for partial updates)
 *   submission true for public submissions (stricter times, venue never saved to the library)
 */
export const buildEventFields = async (
  body,
  { existing = null, userId = null, submission = false, saveVenue = false, now = new Date() } = {},
) => {
  const out = {};
  for (const key of ['title', 'description', 'sourceUrl', 'price'])
    if (key in body) out[key] = body[key];
  if (out.price)
    out.price = {
      kind: out.price.kind,
      amountInr: out.price.kind === 'paid' ? (out.price.amountInr ?? null) : null,
      note: (out.price.note || '').trim().slice(0, 80),
    };
  assertClean(body.title, body.description, body.note, body.place?.name, body.price?.note);

  if ('type' in body) {
    if (!(await EventType.exists({ _id: body.type, active: true })))
      throw new ApiError(400, 'Choose an active event type');
    out.type = body.type;
  }
  if ('recurrence' in body && !submission) out.recurrence = body.recurrence || null;
  if ('group' in body) {
    // Only a live group can be picked (a submitter's own suggestion is attached in submit()).
    if (body.group && !(await OrganizingGroup.exists({ _id: body.group, status: 'active' })))
      throw new ApiError(400, 'Choose an organising group from the list', [], 'BAD_GROUP');
    out.group = body.group || null;
  }

  const startsAt = body.startsAt ?? existing?.startsAt;
  const endsAt = body.endsAt ?? existing?.endsAt;
  const recurrence = 'recurrence' in out ? out.recurrence : existing?.recurrence;
  if ('startsAt' in body || 'endsAt' in body || 'recurrence' in body) {
    checkTimes(startsAt, endsAt, {
      recurring: Boolean(recurrence?.weekdays?.length),
      submission,
      now,
    });
    if ('startsAt' in body) out.startsAt = new Date(startsAt);
    if ('endsAt' in body) out.endsAt = new Date(endsAt);
  }
  if (recurrence?.until && recurrence.until < dayKey(startsAt))
    throw new ApiError(400, 'The repeat end date is before the first date', [], 'BAD_REPEAT');

  if (body.venueId || body.place)
    Object.assign(
      out,
      await resolveVenueInput(body, userId, {
        save: !submission && saveVenue && Boolean(body.place),
        strict: submission,
      }),
    );
  return out;
};
