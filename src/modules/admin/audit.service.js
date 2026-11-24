import AdminAction from '../../models/AdminAction.js';
import User from '../../models/User.js';

const PAGE = 50;
const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** GET /admin/audit?q= — newest first; q matches the action or the target id. */
export const list = async ({ q = '', page = 1 }) => {
  const query = q
    ? { $or: [{ action: { $regex: escapeRegex(q), $options: 'i' } }, { targetId: q }] }
    : {};
  const [docs, total] = await Promise.all([
    AdminAction.find(query)
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * PAGE)
      .limit(PAGE)
      .lean(),
    AdminAction.countDocuments(query),
  ]);
  const actors = new Map(
    (
      await User.find({ _id: { $in: docs.map((d) => d.actorId).filter(Boolean) } })
        .select('username')
        .lean()
    ).map((u) => [String(u._id), u.username]),
  );
  return {
    items: docs.map((d) => ({
      _id: String(d._id),
      at: d.createdAt,
      via: d.via,
      actor: d.actorId ? actors.get(String(d.actorId)) || '(deleted)' : null,
      action: d.action,
      targetId: d.targetId,
      summary: d.summary || {},
      status: d.status,
    })),
    total,
    page,
    pageSize: PAGE,
  };
};
