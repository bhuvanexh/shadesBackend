import mongoose from 'mongoose';
import OrganizingGroup, { GROUP_STATUS } from '../../models/OrganizingGroup.js';
import Event, { EVENT_STATUS } from '../../models/Event.js';
import EventType from '../../models/EventType.js';
import ApiError from '../../utils/ApiError.js';
import { DAY_MS } from '../../services/events/time.js';
import {
  normalizeInstagram,
  normalizeWebsite,
  normalizeWhatsapp,
  slugify,
} from '../../services/groups/groupLinks.js';
import { assertClean } from '../events/events.build.js';
import { GROUP_POPULATE, groupSummary } from '../../services/groups/groupSummary.js';
import {
  capSeries,
  goingFor,
  occurrencesBetween,
  toPublicOccurrence,
} from '../events/events.query.js';

// Organising groups (spec §13, Phase 11): public pages for the communities behind events.

export { GROUP_POPULATE, groupSummary };
// One definition of "upcoming" for the groups list and the group page, so their counts agree: the
// plans that haven't ended, in the next 60 days.
export const UPCOMING_DAYS = 60;
const PAST_DAYS = 90;
const LIST_MAX = 200; // groups in the browse list (the Catalogue's Groups panel lists them all)
const UPCOMING_MAX = 100; // plans listed on one group page

const LINK_ERRORS = {
  instagram: 'That Instagram handle or link doesn’t look right',
  whatsapp: 'Use a full link starting with https://',
  website: 'Use a full https:// website link',
};
const NORMALISE = {
  instagram: normalizeInstagram,
  whatsapp: normalizeWhatsapp,
  website: normalizeWebsite,
};

/** Checked, normalised links; throws a 400 naming the bad one. */
export const cleanLinks = (links = {}, existing = {}) => {
  const out = { instagram: '', whatsapp: '', website: '', ...existing };
  for (const key of Object.keys(NORMALISE)) {
    if (!(key in links)) continue;
    const value = NORMALISE[key](links[key]);
    if (value === null) throw new ApiError(400, LINK_ERRORS[key], [], 'BAD_LINK', { field: key });
    out[key] = value;
  }
  return out;
};

const uniqueSlug = async (name, excludeId = null) => {
  const base = slugify(name);
  for (let n = 1; n < 100; n += 1) {
    const slug = n === 1 ? base : `${base}-${n}`;
    const taken = await OrganizingGroup.exists({
      slug,
      ...(excludeId && { _id: { $ne: excludeId } }),
    });
    if (!taken) return slug;
  }
  throw new ApiError(409, 'Pick a more distinctive name for this group');
};

/** Fields shown to everyone. */
export const toPublicGroup = (g) =>
  g && {
    _id: String(g._id),
    slug: g.slug,
    name: g.name,
    description: g.description || '',
    emoji: g.emoji,
    color: g.color,
    logoHash: g.logoHash || '',
    links: {
      instagram: g.links?.instagram || '',
      whatsapp: g.links?.whatsapp || '',
      website: g.links?.website || '',
    },
  };

// ── Admin ────────────────────────────────────────────────────────────────

export const listAllGroups = async () => {
  const groups = await OrganizingGroup.find().sort({ status: 1, name: 1 }).lean();
  const counts = await Event.aggregate([
    { $match: { group: { $in: groups.map((g) => g._id) } } },
    { $group: { _id: '$group', n: { $sum: 1 } } },
  ]);
  const byId = new Map(counts.map((c) => [String(c._id), c.n]));
  return groups.map((g) => ({
    ...toPublicGroup(g),
    status: g.status,
    eventCount: byId.get(String(g._id)) || 0,
    watch: {
      enabled: g.watch?.enabled !== false,
      lastCheckedAt: g.watch?.lastCheckedAt || null,
      lastError: g.watch?.lastError || '',
    },
    suggestedBy: g.suggestedBy ? String(g.suggestedBy) : null,
  }));
};

export const createGroup = async (body, adminId) => {
  assertClean(body.name, body.description);
  const group = await OrganizingGroup.create({
    name: body.name,
    description: body.description || '',
    ...(body.emoji && { emoji: body.emoji }),
    ...(body.color && { color: body.color }),
    links: cleanLinks(body.links),
    slug: await uniqueSlug(body.name),
    status: GROUP_STATUS.ACTIVE,
    createdBy: adminId,
  });
  return { ...toPublicGroup(group), status: group.status, eventCount: 0 };
};

const loadGroup = async (id) => {
  if (!mongoose.isValidObjectId(id)) throw new ApiError(404, 'Group not found');
  const group = await OrganizingGroup.findById(id);
  if (!group) throw new ApiError(404, 'Group not found');
  return group;
};

export const updateGroup = async (id, body) => {
  const group = await loadGroup(id);
  assertClean(body.name, body.description);
  for (const key of ['name', 'description', 'emoji', 'color', 'status'])
    if (key in body) group[key] = body[key];
  if (body.links) group.links = cleanLinks(body.links, group.links?.toObject?.() || group.links);
  if (body.watch) group.set('watch.enabled', body.watch.enabled);
  await group.save();
  return { ...toPublicGroup(group), status: group.status };
};

/** Must exist and be active (admins pick from the list; submitters pick public ones). */
export const assertActiveGroup = async (id) => {
  if (
    !mongoose.isValidObjectId(id) ||
    !(await OrganizingGroup.exists({ _id: id, status: GROUP_STATUS.ACTIVE }))
  )
    throw new ApiError(400, 'Choose an organising group from the list', [], 'BAD_GROUP');
};

// ── Suggestions with a submission ────────────────────────────────────────

/** A submitter's new group: pending until their event is reviewed (one review for both). */
export const suggestGroup = async (body, userId) => {
  assertClean(body.name, body.description);
  return OrganizingGroup.create({
    name: body.name,
    description: body.description || '',
    links: cleanLinks(body.links),
    slug: await uniqueSlug(body.name),
    status: GROUP_STATUS.PENDING,
    suggestedBy: userId,
  });
};

/** The event was approved: its suggested group goes live with it. */
export const activateForEvent = async (event) => {
  if (!event.group) return;
  await OrganizingGroup.updateOne(
    { _id: event.group, status: GROUP_STATUS.PENDING },
    { $set: { status: GROUP_STATUS.ACTIVE } },
  );
};

/** The event was rejected: a suggested group with nothing else to show is rejected too. */
export const rejectForEvent = async (event) => {
  if (!event.group) return;
  const others = await Event.exists({
    _id: { $ne: event._id },
    group: event.group,
    status: { $in: [EVENT_STATUS.PUBLISHED, EVENT_STATUS.DRAFT] },
  });
  if (others) return;
  await OrganizingGroup.updateOne(
    { _id: event.group, status: GROUP_STATUS.PENDING },
    { $set: { status: GROUP_STATUS.REJECTED } },
  );
};

// ── Public ───────────────────────────────────────────────────────────────

/**
 * Groups people can browse, most active first: how many plans they have in the next UPCOMING_DAYS
 * (the same number the group page shows) and how many people are going to them. Every live group is
 * here, with or without plans; `types` are the kinds of plan the group has hosted or has coming up
 * (the Groups panel's categories, Phase 26).
 */
export const listGroups = async (now = new Date()) => {
  const groups = await OrganizingGroup.find({ status: GROUP_STATUS.ACTIVE }).lean();
  if (!groups.length) return [];
  const occ = await occurrencesBetween(now, new Date(now.getTime() + UPCOMING_DAYS * DAY_MS), {
    filter: { group: { $in: groups.map((g) => g._id) } },
  });
  const live = capSeries(occ.filter((o) => o.endsAt > now));
  const going = await goingFor(live, null);
  const kindRows = await Event.aggregate([
    { $match: { group: { $in: groups.map((g) => g._id) }, status: EVENT_STATUS.PUBLISHED } },
    { $group: { _id: { g: '$group', t: '$type' } } },
  ]);
  const typeDocs = await EventType.find({ _id: { $in: kindRows.map((r) => r._id.t) } })
    .select('name emoji')
    .lean();
  const typeById = new Map(
    typeDocs.map((t) => [String(t._id), { _id: String(t._id), name: t.name, emoji: t.emoji }]),
  );
  const kindsOf = new Map();
  for (const r of kindRows) {
    const t = typeById.get(String(r._id.t));
    if (t) kindsOf.set(String(r._id.g), [...(kindsOf.get(String(r._id.g)) || []), t]);
  }
  const stats = new Map();
  for (const o of live) {
    const key = String(o.event.group?._id || o.event.group); // populated by the query
    const s = stats.get(key) || { upcoming: 0, going: 0, next: null };
    s.upcoming += 1;
    s.going += going.get(`${o.event._id}|${o.date}`)?.count || 0;
    if (!s.next || o.startsAt < s.next) s.next = o.startsAt;
    stats.set(key, s);
  }
  return groups
    .map((g) => ({
      ...toPublicGroup(g),
      ...(stats.get(String(g._id)) || { upcoming: 0, going: 0, next: null }),
      types: (kindsOf.get(String(g._id)) || []).sort((a, b) => a.name.localeCompare(b.name)),
    }))
    .sort((a, b) => b.going - a.going || b.upcoming - a.upcoming || a.name.localeCompare(b.name))
    .slice(0, LIST_MAX);
};

/** One group's page: who they are, what's coming up, and what they've held. */
export const getGroup = async (slug, viewer = null, now = new Date()) => {
  const group = await OrganizingGroup.findOne({ slug, status: GROUP_STATUS.ACTIVE }).lean();
  if (!group) throw new ApiError(404, 'Group not found');
  const filter = { group: group._id };
  const [ahead, behind] = await Promise.all([
    occurrencesBetween(now, new Date(now.getTime() + UPCOMING_DAYS * DAY_MS), { filter }),
    occurrencesBetween(new Date(now.getTime() - PAST_DAYS * DAY_MS), now, { filter }),
  ]);
  const allUpcoming = capSeries(ahead.filter((o) => o.endsAt > now));
  const upcoming = allUpcoming.slice(0, UPCOMING_MAX);
  const past = capSeries(
    behind.filter((o) => o.endsAt <= now).sort((a, b) => b.startsAt - a.startsAt),
  ).slice(0, 20); // the latest two dates of a repeating event
  const going = await goingFor([...upcoming, ...past], viewer);
  const shape = (o) => ({
    ...toPublicOccurrence(o, { going, viewer, now }),
    group: groupSummary(group),
  });
  const pastList = past.map(shape);
  return {
    group: toPublicGroup(group),
    upcoming: upcoming.map(shape),
    past: pastList,
    stats: {
      upcoming: allUpcoming.length, // the real count, even past the page's list cap
      held: pastList.length,
      went: pastList.reduce((s, e) => s + (e.interestCount || 0), 0),
    },
  };
};
