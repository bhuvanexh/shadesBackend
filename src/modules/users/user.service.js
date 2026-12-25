import User from '../../models/User.js';
import { getShadesFor } from '../shades/shade.service.js';
import BlockList from '../../models/BlockList.js';
import ApiError from '../../utils/ApiError.js';
import { loadAreas } from '../../services/geo/areas.js';
import {
  isCellInsideNcr,
  isPersonCell,
  localityNameForCell,
} from '../../services/geo/personCell.js';
import {
  checkPronouns,
  checkSocials,
  checkUsername,
  normalizeUsername,
} from '../../services/users/profileRules.js';
import { deleteUserCompletely } from '../../services/users/accountDeletion.js';
import { invalidatePeople } from '../people/people.service.js';
import { areConnected, canBump, stateBetween } from '../fistbumps/fistbump.service.js';
import { viewerCanViewFullProfile } from '../../services/users/permissions.js';
import { EMAIL_TYPES } from '../../services/email/templates.js';
import { WEIGHTS } from '../../services/matching/score.js';
import { shadePopulation } from '../match/match.service.js';
import { AVATAR_IDS, ROOM_SKINS, USERNAME_CHANGE_COOLDOWN_DAYS } from '../../constants/profile.js';

// Fields other people may see in lists (connections, "who's going", blocks).
export const PUBLIC_USER_FIELDS = 'username pronouns avatarId location.localityName';

/** The signed-in user's own view of their account. Email only ever appears here. */
export const toSelf = (userDoc) => {
  const u = userDoc.toObject ? userDoc.toObject() : { ...userDoc };
  u.hasGoogle = Boolean(u.googleSub);
  // Guests see how many people tried to fist-bump them, not who (spec §9).
  u.bumpAttemptCount = u.bumpAttempts?.length || 0;
  delete u.bumpAttempts;
  delete u.foundingClaimAt;
  delete u.googleSub;
  delete u.__v;
  return u;
};

// ── Username ────────────────────────────────────────────────────────────────

/** → { available, username, reason? }. Rules first, then uniqueness. */
export const checkUsernameAvailability = async (raw, { excludeUserId } = {}) => {
  const rule = checkUsername(raw);
  if (!rule.ok) return { available: false, username: normalizeUsername(raw), reason: rule.reason };
  const taken = await User.exists({
    username: rule.username,
    ...(excludeUserId && { _id: { $ne: excludeUserId } }),
  });
  return taken
    ? { available: false, username: rule.username, reason: 'That username is taken.' }
    : { available: true, username: rule.username };
};

export const requireAvailableUsername = async (raw, opts) => {
  const result = await checkUsernameAvailability(raw, opts);
  if (!result.available) throw new ApiError(409, result.reason, [], 'USERNAME_UNAVAILABLE');
  return result.username;
};

// ── Location ────────────────────────────────────────────────────────────────

/**
 * Validate a resolution-7 cell inside NCR and name it. Never sees coordinates: `areaKey` is the
 * area the person picked from our list (or the one nearest their GPS fix, worked out on the device).
 */
export const resolveLocation = async (h3Cell, areaKey = null) => {
  if (!isPersonCell(h3Cell)) {
    throw new ApiError(400, 'Location must be a valid ~1 km area', [], 'INVALID_CELL');
  }
  if (!isCellInsideNcr(h3Cell)) {
    throw new ApiError(422, 'Shades is Delhi NCR only for now', [], 'OUTSIDE_NCR');
  }
  return {
    h3Cell,
    localityName: localityNameForCell(h3Cell, { areaKey, areas: await loadAreas() }),
    updatedAt: new Date(),
  };
};

// ── Profile input shared by guest and Google sign-up ──────────────────────

/**
 * Validates a complete new-account profile and returns the fields to store.
 * input: { username, pronouns?, avatarId, h3Cell?, ageConfirmed: true }
 */
export const prepareNewProfile = async (input = {}) => {
  if (input.ageConfirmed !== true) {
    throw new ApiError(400, 'Please confirm you are 18 or older', [], 'AGE_NOT_CONFIRMED');
  }
  if (!AVATAR_IDS.includes(input.avatarId)) {
    throw new ApiError(400, 'Pick one of the avatars', [], 'INVALID_AVATAR');
  }
  const pronouns = checkPronouns(input.pronouns);
  if (!pronouns.ok) throw new ApiError(400, pronouns.reason, [], 'INVALID_PRONOUNS');
  const username = await requireAvailableUsername(input.username);
  const fields = {
    username,
    pronouns: pronouns.pronouns,
    avatarId: input.avatarId,
    ageConfirmedAt: new Date(),
    lastActiveAt: new Date(),
  };
  if (input.h3Cell) fields.location = await resolveLocation(input.h3Cell, input.areaKey);
  return fields;
};

// ── Me ──────────────────────────────────────────────────────────────────────

export const getMe = async (userId) => {
  const user = await User.findById(userId).select('+email');
  if (!user) throw new ApiError(404, 'User not found');
  return toSelf(user);
};

export const updateMe = async (userId, patch) => {
  const user = await User.findById(userId).select('+email');
  if (!user) throw new ApiError(404, 'User not found');
  const $set = {};

  if (patch.username !== undefined && normalizeUsername(patch.username) !== user.username) {
    const cooldownMs = USERNAME_CHANGE_COOLDOWN_DAYS * 24 * 60 * 60 * 1000;
    if (user.usernameChangedAt && Date.now() - user.usernameChangedAt.getTime() < cooldownMs) {
      const next = new Date(user.usernameChangedAt.getTime() + cooldownMs);
      throw new ApiError(
        429,
        `You can change your username again on ${next.toDateString()}`,
        [],
        'USERNAME_COOLDOWN',
        { nextChangeAt: next.toISOString() },
      );
    }
    $set.username = await requireAvailableUsername(patch.username, { excludeUserId: userId });
    $set.usernameChangedAt = new Date();
  }
  if (patch.pronouns !== undefined) {
    const pronouns = checkPronouns(patch.pronouns);
    if (!pronouns.ok) throw new ApiError(400, pronouns.reason, [], 'INVALID_PRONOUNS');
    $set.pronouns = pronouns.pronouns;
  }
  if (patch.avatarId !== undefined) {
    if (!AVATAR_IDS.includes(patch.avatarId)) {
      throw new ApiError(400, 'Pick one of the avatars', [], 'INVALID_AVATAR');
    }
    $set.avatarId = patch.avatarId;
  }
  if (patch.socials !== undefined) {
    const socials = checkSocials(patch.socials);
    if (!socials.ok) {
      throw new ApiError(
        400,
        'Some socials need fixing',
        Object.values(socials.errors),
        'INVALID_SOCIALS',
        {
          fields: socials.errors,
        },
      );
    }
    for (const [key, value] of Object.entries(socials.socials)) $set[`socials.${key}`] = value;
  }

  if (patch.showPlans !== undefined) $set.showPlans = patch.showPlans;
  if (patch.openRoom !== undefined) $set.openRoom = patch.openRoom;
  if (patch.roomSkin !== undefined && ROOM_SKINS.includes(patch.roomSkin)) {
    $set.roomSkin = patch.roomSkin;
  }
  if (patch.emailOptOut !== undefined) {
    const valid = Object.values(EMAIL_TYPES);
    $set.emailOptOut = [...new Set(patch.emailOptOut)].filter((t) => valid.includes(t));
  }

  if (!Object.keys($set).length) return toSelf(user);
  try {
    const updated = await User.findByIdAndUpdate(
      userId,
      { $set },
      { new: true, runValidators: true },
    ).select('+email');
    // Username, pronouns and avatar are on the People globe.
    if ($set.username || $set.pronouns !== undefined || $set.avatarId) await invalidatePeople();
    return toSelf(updated);
  } catch (err) {
    if (err.code === 11000)
      throw new ApiError(409, 'That username is taken.', [], 'USERNAME_UNAVAILABLE');
    throw err;
  }
};

export const setLocation = async (userId, { h3Cell, areaKey }) => {
  const location = await resolveLocation(h3Cell, areaKey);
  const user = await User.findByIdAndUpdate(userId, { $set: { location } }, { new: true }).select(
    '+email',
  );
  if (!user) throw new ApiError(404, 'User not found');
  await invalidatePeople();
  return toSelf(user);
};

export const clearLocation = async (userId) => {
  const user = await User.findByIdAndUpdate(
    userId,
    { $unset: { location: 1 } },
    { new: true },
  ).select('+email');
  if (!user) throw new ApiError(404, 'User not found');
  await invalidatePeople();
  return toSelf(user);
};

export const deleteMe = async (userId) => {
  await deleteUserCompletely(userId);
  await invalidatePeople();
};

// ── Other people ────────────────────────────────────────────────────────────

/**
 * Each filled shade's #1 item (rank 1 of its first non-empty list), for previews. `fewCount` is set
 * when only a few people list it (the same rule as the match "Only N people" clause), for the gate hint.
 */
const previewItemShape = (item, extra = {}) =>
  item
    ? {
        title: item.title,
        subtitle: item.subtitle || '',
        kind: item.kind,
        thumbUrl: item.thumbUrl || null,
        provider: item.provider || null,
        providerId: item.providerId || null,
        ...(item.object && { object: item.object }), // what it brings into the 3D room (Phase 55)
        ...extra,
      }
    : null;

const topItems = (shades, population) =>
  Object.fromEntries(
    shades.map((s) => {
      const first = Object.values(s.lists).find((entries) => entries.length);
      const item = first?.[0]?.item;
      if (!item) return [s.shade, null];
      const n = item.userCount ?? null;
      const few =
        n !== null &&
        n <= WEIGHTS.onlyFewMax &&
        (population[s.shade] || 0) >= WEIGHTS.onlyFewMinPopulation;
      return [s.shade, previewItemShape(item, few ? { fewCount: n } : {})];
    }),
  );

/**
 * Phase 50: #1 cover / turntable track per wall so IG-bio visitors opening `/u/:username` see a
 * real poster, book cover and playable #1 song on the turntable while full ranked lists stay gated.
 */
const roomPreviewOf = (shades) => {
  const byShade = Object.fromEntries(shades.map((s) => [s.shade, s.lists || {}]));
  const firstIn = (lists, keys) => {
    for (const k of keys) {
      const item = lists?.[k]?.[0]?.item;
      if (item) return previewItemShape(item);
    }
    return null;
  };
  return {
    nowPlaying: firstIn(byShade.music, ['songs', 'albums']),
    film: firstIn(byShade.film, ['films']),
    book: firstIn(byShade.books, ['books']),
  };
};

/**
 * GET /users/:username (spec §8). The server enforces the gate:
 *   - everyone (even visitors) gets the PREVIEW: avatar, username, pronouns, locality, founding
 *     number, guest flag, #1 item per shade
 *   - the ranked lists come too when the room is open (`openRoom`, on unless the person turned it off:
 *     Phase 55), and always for viewers with an account and a filled shade and the person themself.
 *     `canViewFull` still means that second group: only they get the match (GET /match/:id)
 *   - socials only to the person themself and accepted fist-bump connections (spec §18 rule 2)
 *   - blocked either way → 404
 */
export const getPublicProfile = async (username, viewer) => {
  const user = await User.findOne({ username: normalizeUsername(username), isActive: true }).lean();
  if (!user) throw new ApiError(404, 'User not found');
  const viewerId = viewer?._id;
  const isSelf = Boolean(viewerId) && String(viewerId) === String(user._id);

  if (viewerId && !isSelf) {
    const blocked = await BlockList.findOne({
      $or: [
        { blockerId: user._id, blockedId: viewerId },
        { blockerId: viewerId, blockedId: user._id },
      ],
    }).lean();
    if (blocked) throw new ApiError(404, 'User not found');
  }

  const shades = await getShadesFor(user._id);
  const full = isSelf || (await viewerCanViewFullProfile(viewer));
  const connected = Boolean(viewerId) && !isSelf && (await areConnected(viewerId, user._id));

  const profile = {
    _id: user._id,
    username: user.username,
    pronouns: user.pronouns,
    avatarId: user.avatarId,
    localityName: user.location?.localityName || null,
    isGuest: user.role === 'guest',
    foundingNumber: user.foundingNumber || null,
    unlockedShades: user.unlockedShades,
    roomSkin: user.roomSkin || 'night',
    topItems: topItems(shades, await shadePopulation()),
    roomPreview: roomPreviewOf(shades),
    canViewFull: full,
    isSelf,
    isConnected: connected,
  };
  if (full || user.openRoom !== false) profile.shades = shades;
  if (viewerId && !isSelf) {
    profile.fistBump = {
      ...(await stateBetween(viewerId, user._id)),
      viewerCanBump: canBump(viewer),
      targetCanReceive: canBump(user),
    };
  }
  if (isSelf && user.role === 'guest') profile.bumpAttempts = user.bumpAttempts?.length || 0;
  if (isSelf || connected) profile.socials = user.socials;
  return profile;
};
