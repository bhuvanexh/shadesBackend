import { Router } from 'express';
import User from '../../models/User.js';
import asyncWrapper from '../../utils/asyncWrapper.js';
import { readUnsubscribeToken } from '../../services/email/tokens.js';
import { EMAIL_TYPE_LABELS } from '../../services/email/templates.js';
import { appPublicUrl } from '../../config/env.js';

// One-click unsubscribe (spec §10). GET for the link in the email body; POST for mail clients
// that honour List-Unsubscribe-Post. The signed token says who and which email type.
const router = Router();

const page = (title, body) => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title></head>
<body style="margin:0;padding:32px 16px;background:#07090e;color:#eef1f6;font-family:Inter,Arial,sans-serif">
<div style="max-width:440px;margin:0 auto"><p style="font:700 13px monospace;letter-spacing:.12em;color:#3de8ff">SHADES</p>
<h1 style="font-size:22px">${title}</h1><p style="color:#cdd4df;line-height:1.5">${body}</p>
<p><a href="${appPublicUrl}/me/settings" style="color:#3de8ff">Email settings</a></p></div></body></html>`;

const unsubscribe = asyncWrapper(async (req, res) => {
  const parsed = readUnsubscribeToken(req.query.token || req.body?.token);
  if (!parsed || !EMAIL_TYPE_LABELS[parsed.type]) {
    res
      .status(400)
      .type('html')
      .send(
        page(
          'That link didn’t work',
          'It may be incomplete. You can change email settings in the app.',
        ),
      );
    return;
  }
  await User.updateOne({ _id: parsed.userId }, { $addToSet: { emailOptOut: parsed.type } });
  res
    .status(200)
    .type('html')
    .send(
      page(
        'Unsubscribed',
        `You won’t get “${EMAIL_TYPE_LABELS[parsed.type]}” emails any more. You can turn them back on in settings.`,
      ),
    );
});

router.get('/unsubscribe', unsubscribe);
router.post('/unsubscribe', unsubscribe);

export default router;
