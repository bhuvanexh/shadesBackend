// Shared permission rules. Enforced server-side by the phases that use them (spec §18).
import UserShade from '../../models/UserShade.js';

const ACCOUNT_ROLES = new Set(['guest', 'user', 'admin']);

/**
 * Opening someone's FULL profile needs an account (guest or Google) AND at least one filled shade
 * (spec §5.1 "profile gate"). Pure: the caller supplies how many shades the viewer has filled.
 */
export const canViewFullProfile = (viewer, { filledShades = 0 } = {}) =>
  Boolean(viewer) &&
  ACCOUNT_ROLES.has(viewer.role) &&
  viewer.isActive !== false &&
  filledShades >= 1;

export const countFilledShades = (userId) =>
  UserShade.countDocuments({ userId, 'itemIds.0': { $exists: true } });

/** Same rule, looking up the viewer's filled shades. Visitors (no viewer) are always false. */
export const viewerCanViewFullProfile = async (viewer) =>
  viewer
    ? canViewFullProfile(viewer, { filledShades: await countFilledShades(viewer._id) })
    : false;
