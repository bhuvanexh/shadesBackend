import AdminAction from '../../models/AdminAction.js';

// What an audit row keeps of a request body: short, and never secrets or contact details.
const SECRET = /email|token|password|secret|key$/i;
const MAX_TEXT = 120;
const MAX_KEYS = 20;
const MAX_ITEMS = 10;

const shorten = (value, depth) => {
  if (value == null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string')
    return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((v) => shorten(v, depth + 1));
    return value.length > MAX_ITEMS ? [...items, `…${value.length - MAX_ITEMS} more`] : items;
  }
  if (typeof value === 'object') {
    if (depth >= 2) return '{…}';
    const out = {};
    for (const [k, v] of Object.entries(value).slice(0, MAX_KEYS)) {
      out[k] = SECRET.test(k) ? '[hidden]' : shorten(v, depth + 1);
    }
    return out;
  }
  return String(value);
};

/** A small, safe copy of a request body for the audit log. */
export const summarize = (body) =>
  body && typeof body === 'object' && Object.keys(body).length ? shorten(body, 0) : {};

const TARGET_PARAMS = ['id', 'userId', 'key', 'date', 'shadeId'];

/** The record an action is about: the first id-like route param. */
export const targetOf = (params = {}) => {
  const parts = TARGET_PARAMS.filter((p) => params[p]).map((p) => String(params[p]));
  return parts.length ? parts.join(' ') : null;
};

/** Write one audit row. Never throws: a failed audit write is logged, not surfaced. */
export const recordAdminAction = async ({
  actorId = null,
  via = 'api',
  action,
  targetId = null,
  summary = {},
  status = null,
}) => {
  try {
    await AdminAction.create({ actorId, via, action, targetId, summary, status });
  } catch (err) {
    console.error(`[audit] could not record ${action}: ${err?.message || err}`);
  }
};

const READ_ONLY = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Express hook: once a changing admin request has finished successfully, write its audit row.
 * Called from requireAdmin, so every admin route is covered without listing them.
 */
export const auditOnFinish = (req, res) => {
  if (READ_ONLY.has(req.method)) return;
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    const pattern = req.route?.path
      ? `${req.baseUrl}${req.route.path}`
      : req.originalUrl.split('?')[0];
    recordAdminAction({
      actorId: req.user?._id ?? null,
      action: `${req.method} ${pattern.replace(/^\/api\/v\d+/, '')}`,
      targetId: targetOf(req.params),
      summary: summarize(req.body),
      status: res.statusCode,
    });
  });
};
