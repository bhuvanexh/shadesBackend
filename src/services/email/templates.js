// Email templates (spec §10). Plain, short, no tracking pixels. Every email carries a one-click
// unsubscribe link for its type.

export const EMAIL_TYPES = Object.freeze({
  BUMP_RECEIVED: 'bump_received',
  BUMP_ACCEPTED: 'bump_accepted',
  INTERLINKED_RESULT: 'interlinked_result', // used from Phase 6
  SUBMISSION_DECISION: 'submission_decision', // used from Phase 8
  SUBMISSION_NEW: 'submission_new', // admins: a new event waits for review (Phase 8)
});

export const EMAIL_TYPE_LABELS = Object.freeze({
  bump_received: 'Someone fist-bumped you',
  bump_accepted: 'Your fist bump was accepted',
  interlinked_result: 'Someone took your Interlinked test',
  submission_decision: 'Your event submission was reviewed',
  submission_new: 'New event submissions (admins)',
});

const escape = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );

const layout = ({ title, lines, cta, unsubscribeUrl, typeLabel }) => {
  const text = [
    title,
    '',
    ...lines,
    '',
    cta ? `${cta.label}: ${cta.url}` : '',
    '',
    `You get this because of "${typeLabel}" emails. Unsubscribe: ${unsubscribeUrl}`,
  ].join('\n');
  const html = `<!doctype html><html><body style="margin:0;padding:24px;background:#07090e;color:#eef1f6;font-family:Inter,Arial,sans-serif">
<div style="max-width:480px;margin:0 auto">
<p style="font:700 13px monospace;letter-spacing:.12em;color:#3de8ff;text-transform:uppercase">Shades</p>
<h1 style="font-size:22px;margin:8px 0 16px">${escape(title)}</h1>
${lines.map((l) => `<p style="font-size:15px;line-height:1.5;color:#cdd4df">${escape(l)}</p>`).join('\n')}
${cta ? `<p style="margin:24px 0"><a href="${escape(cta.url)}" style="background:#3de8ff;color:#061217;padding:12px 18px;border-radius:999px;text-decoration:none;font-weight:700">${escape(cta.label)}</a></p>` : ''}
<p style="font-size:12px;color:#8f98a8;margin-top:32px">You get this because of “${escape(typeLabel)}” emails. <a href="${escape(unsubscribeUrl)}" style="color:#8f98a8">Unsubscribe</a></p>
</div></body></html>`;
  return { text, html };
};

/** → { subject, text, html } */
export const renderEmail = (type, data, { appUrl, unsubscribeUrl }) => {
  const typeLabel = EMAIL_TYPE_LABELS[type];
  const who = data.actorUsername ? `@${data.actorUsername}` : 'Someone';
  switch (type) {
    case EMAIL_TYPES.BUMP_RECEIVED:
      return {
        subject: `${who} fist-bumped you on Shades`,
        ...layout({
          title: `${who} fist-bumped you`,
          lines: [
            data.note ? `“${data.note}”` : 'Your taste caught their eye.',
            'Fist their bump to see each other’s socials. Ignoring is silent.',
          ],
          cta: { label: 'Open Shades', url: `${appUrl}/connections` },
          unsubscribeUrl,
          typeLabel,
        }),
      };
    case EMAIL_TYPES.BUMP_ACCEPTED:
      return {
        subject: `${who} fisted your bump`,
        ...layout({
          title: `${who} fisted your bump`,
          lines: ['You’re connected. Your socials are now visible to each other.'],
          cta: {
            label: `See @${data.actorUsername || 'them'}`,
            url: `${appUrl}/u/${data.actorUsername || ''}`,
          },
          unsubscribeUrl,
          typeLabel,
        }),
      };
    case EMAIL_TYPES.INTERLINKED_RESULT:
      return {
        subject: `${who} took your Interlinked test`,
        ...layout({
          title: `${who} took your Interlinked test`,
          lines: [data.score !== undefined ? `They scored ${data.score}.` : 'See how they did.'],
          cta: { label: 'See the result', url: `${appUrl}${data.path || '/'}` },
          unsubscribeUrl,
          typeLabel,
        }),
      };
    case EMAIL_TYPES.SUBMISSION_DECISION:
      return {
        subject: data.approved ? 'Your event is on the map' : 'About your event submission',
        ...layout({
          title: data.approved
            ? `“${data.title}” is on the map`
            : `“${data.title}” wasn’t approved`,
          lines: [
            data.approved
              ? 'Thanks for adding to Delhi’s nights.'
              : data.reason || 'It didn’t meet the event guidelines.',
          ],
          cta:
            data.approved && data.eventId
              ? { label: 'See it on the map', url: `${appUrl}/e/${data.eventId}` }
              : { label: 'Open Shades', url: `${appUrl}/?mode=events` },
          unsubscribeUrl,
          typeLabel,
        }),
      };
    case EMAIL_TYPES.SUBMISSION_NEW:
      return {
        subject: 'A new event is waiting for review',
        ...layout({
          title: `${who} submitted “${data.title}”`,
          lines: ['Check it for duplicates, then approve, edit or reject it.'],
          cta: { label: 'Open the queue', url: `${appUrl}/admin?tab=queue` },
          unsubscribeUrl,
          typeLabel,
        }),
      };
    default:
      throw new Error(`Unknown email type: ${type}`);
  }
};
