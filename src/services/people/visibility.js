// Who has a dot on the People globe (spec §7.3, Phase 4):
//   - a location (H3 cell) AND at least one filled shade
//   - active account; guests inactive for more than 14 days are hidden (they come back on return)
//   - demo users never in production (spec §18 rule 7)
// Blocks are per viewer and applied after the shared cache (people.service.js).

export const GUEST_HIDE_DAYS = 14;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Mongo filter on users for the shared (viewer-independent) visibility rules. */
export const visibleUserFilter = ({ now = new Date(), production = false } = {}) => ({
  isActive: true,
  'location.h3Cell': { $type: 'string' },
  $or: [
    { role: { $ne: 'guest' } },
    { lastActiveAt: { $gte: new Date(now.getTime() - GUEST_HIDE_DAYS * DAY_MS) } },
  ],
  ...(production ? { isDemo: { $ne: true } } : {}),
});

/** Same rules as a predicate (used by tests and by callers holding a user document). */
export const isVisibleUser = (user, { now = new Date(), production = false, filledShades = 0 }) => {
  if (!user?.isActive || typeof user.location?.h3Cell !== 'string') return false;
  if (filledShades < 1) return false;
  if (production && user.isDemo) return false;
  if (user.role === 'guest') {
    const last = user.lastActiveAt ? new Date(user.lastActiveAt).getTime() : 0;
    if (now.getTime() - last > GUEST_HIDE_DAYS * DAY_MS) return false;
  }
  return true;
};

/** Milestones for the HUD line (spec §7.3): 50, 100, 250, 500, 1000, then every 1,000. */
export const MILESTONES = [50, 100, 250, 500, 1000];
export const nextMilestone = (n) =>
  MILESTONES.find((m) => m > n) ?? (Math.floor(n / 1000) + 1) * 1000;
