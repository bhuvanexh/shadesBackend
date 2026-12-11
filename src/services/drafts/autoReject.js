// Drafts the system rejects by itself (Phase 39, owner). Pure: no database, unit-tested.
//
// Only what is certain is rejected; anything less stays in the inbox with its warning for the admin
// to judge. Every automatic rejection is restorable from the Rejected tab and says why.
//
//   past       a one-off whose date is before today (IST), or a weekly series whose end date
//              passed. An event happening today is never rejected, even if it already started.
//   duplicate  the same event as one already listed: same IST date, the same venue (name or within
//              300 m), a title at least 70% alike, and start times within 90 minutes. It is
//              compared with published events and with older open drafts (the newest copy goes,
//              the first stays). A match with no start time on either side is not certain enough.

export const AUTO_DUP_RULES = Object.freeze({ similarity: 0.7, minutes: 90 });

const minutesOf = (hhmm) => {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/** → true when the draft's event is over: a one-off dated before `today`, or a series that ended. */
export const isPastDraft = (fields, today) => {
  if (!fields?.date) return false;
  const series = (fields.recurrence?.weekdays?.length || 0) > 0;
  if (series) return Boolean(fields.recurrence.until) && fields.recurrence.until < today;
  return fields.date < today;
};

/**
 * The draft's matches (from draftMatches: { kind, status, title, start, similarity, sameVenue, … })
 * → the one it is a certain duplicate of, or null.
 */
export const certainDuplicate = (fields, matches, rules = AUTO_DUP_RULES) => {
  const mine = minutesOf(fields?.start);
  if (mine == null) return null;
  return (
    (matches || []).find((m) => {
      if (m.kind === 'event' && m.status !== 'published') return false;
      if (!m.sameVenue || m.similarity < rules.similarity) return false;
      const theirs = minutesOf(m.start);
      return theirs != null && Math.abs(mine - theirs) <= rules.minutes;
    }) || null
  );
};

/**
 * → { reason: 'past' | 'duplicate', note } when the draft should be rejected at once, else null.
 * `today` is the IST date key ('YYYY-MM-DD'); `matches` are the draft's possible duplicates.
 */
export const autoReject = (fields, matches, today) => {
  if (isPastDraft(fields, today))
    return { reason: 'past', note: 'Its date had passed (automatic)' };
  const dup = certainDuplicate(fields, matches);
  if (dup) {
    const title = String(dup.title || '').slice(0, 80);
    return {
      reason: 'duplicate',
      note: `Automatic: the same as “${title}” (${dup.kind === 'event' ? 'listed' : 'an earlier draft'})`,
    };
  }
  return null;
};
