// The small form of an organising group carried on every event (Phase 11): only while the group
// is live. A pending (suggested) or hidden group isn't shown. Kept apart from groups.service so
// the event queries can use it without an import cycle.

export const GROUP_POPULATE = 'name slug emoji color status';

export const groupSummary = (g) =>
  g && typeof g === 'object' && g.status === 'active'
    ? { slug: g.slug, name: g.name, emoji: g.emoji, color: g.color }
    : null;
