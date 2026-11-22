import User from '../../models/User.js';
import redis from '../../config/redis.js';
import { apiPublicUrl, appPublicUrl, email as emailConfig } from '../../config/env.js';
import { EMAIL_TYPES, renderEmail } from './templates.js';
import { unsubscribeToken } from './tokens.js';

// Email adapter (spec §10). Transports:
//   console — development and tests: printed to the log and kept in `outbox` (tests read it)
//   resend  — production: POST https://api.resend.com/emails (Bearer key)
// Rules: Google users only (role user/admin with an email), per-type opt-out, at most 5 emails per
// person per Delhi day.

export const DAILY_EMAIL_CAP = 5;
export const outbox = []; // console transport only

const istDay = (now = new Date()) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);

const transports = {
  console: async (message) => {
    outbox.push(message);
    if (process.env.NODE_ENV !== 'test') {
      console.log(
        `[email:console] to=${message.to} subject="${message.subject}"\n${message.text}\n`,
      );
    }
    return { id: `console-${outbox.length}` };
  },
  resend: async (message) => {
    if (!emailConfig.resendApiKey) {
      console.warn('[email] RESEND_API_KEY is not set; email skipped:', message.subject);
      return null;
    }
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${emailConfig.resendApiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: emailConfig.from,
        to: message.to,
        subject: message.subject,
        html: message.html,
        text: message.text,
        headers: message.headers,
      }),
    });
    if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`);
    return res.json();
  },
};

/** Reserve one of today's 5 email slots for this person. False when the cap is reached. */
const takeDailySlot = async (userId) => {
  const key = `email:count:${userId}:${istDay()}`;
  try {
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, 2 * 24 * 60 * 60);
    return n <= DAILY_EMAIL_CAP;
  } catch {
    return true; // a cache failure must not silence notifications
  }
};

/**
 * Send one email of `type` to a user if the rules allow it. Never throws: email is best-effort.
 * → 'sent' | 'not_google' | 'no_email' | 'opted_out' | 'capped' | 'failed'
 */
export const sendTypedEmail = async (userId, type, data = {}) => {
  try {
    if (!Object.values(EMAIL_TYPES).includes(type)) throw new Error(`Unknown email type ${type}`);
    const user = await User.findById(userId).select('+email role emailOptOut isActive').lean();
    if (!user?.isActive || !['user', 'admin'].includes(user.role)) return 'not_google';
    if (!user.email) return 'no_email';
    if ((user.emailOptOut || []).includes(type)) return 'opted_out';
    if (!(await takeDailySlot(user._id))) return 'capped';

    const unsubscribeUrl = `${apiPublicUrl}/api/v1/email/unsubscribe?token=${unsubscribeToken(user._id, type)}`;
    const rendered = renderEmail(type, data, { appUrl: appPublicUrl, unsubscribeUrl });
    const transport = transports[emailConfig.transport] || transports.console;
    await transport({
      to: user.email,
      type,
      ...rendered,
      headers: {
        'List-Unsubscribe': `<${unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
    return 'sent';
  } catch (err) {
    console.warn(`[email] ${type} to ${userId} failed: ${err?.message || err}`);
    return 'failed';
  }
};
