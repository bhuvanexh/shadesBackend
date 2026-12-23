import { createHash } from 'node:crypto';
import RoomNote from '../../models/RoomNote.js';
import User from '../../models/User.js';
import BlockList from '../../models/BlockList.js';
import ApiError from '../../utils/ApiError.js';
import { isProfane } from '../../services/moderation/profanity.js';
import { lightCheck } from '../../services/moderation/lightFilter.js';
import { normalizeUsername } from '../../services/users/profileRules.js';
import { NOTE_COLORS } from '../../constants/profile.js';

export const MAX_PUBLIC_NOTES = 8;
export const MAX_PENDING_PER_DEVICE = 3;

export const hashNoteDevice = (raw = '') =>
  raw ? createHash('sha256').update(`room-note:${raw}`).digest('hex') : '';

const tidy = (s) =>
  String(s || '')
    .trim()
    .replace(/\s+/g, ' ');

const checkClean = (value, field) => {
  if (!value) return;
  const light = lightCheck(value);
  if (light === 'phone')
    throw new ApiError(400, 'No phone numbers on sticky notes.', [field], 'NOTE_PHONE');
  if (light === 'email')
    throw new ApiError(400, 'No email addresses on sticky notes.', [field], 'NOTE_EMAIL');
  if (light === 'slur' || isProfane(value)) {
    throw new ApiError(
      400,
      'Keep sticky notes clean — try phrasing that another way.',
      [field],
      'NOTE_PROFANE',
    );
  }
};

const deterministicTilt = (text) => {
  let h = 0;
  for (const ch of String(text)) h = (h * 31 + ch.charCodeAt(0)) | 0;
  return (Math.abs(h) % 13) - 6 || 2;
};

const publicNote = (doc) => ({
  id: String(doc._id),
  authorName: doc.authorName || 'anon',
  text: doc.text,
  color: doc.color || 'yellow',
  tilt: doc.tilt || 0,
  status: doc.status,
  createdAt: doc.createdAt,
});

const resolveHost = async (username, viewer) => {
  const host = await User.findOne({ username: normalizeUsername(username), isActive: true })
    .select('_id username')
    .lean();
  if (!host) throw new ApiError(404, 'User not found');
  if (viewer && String(viewer._id) !== String(host._id)) {
    const blocked = await BlockList.exists({
      $or: [
        { blockerId: host._id, blockedId: viewer._id },
        { blockerId: viewer._id, blockedId: host._id },
      ],
    });
    if (blocked) throw new ApiError(404, 'User not found');
  }
  return host;
};

/** GET /users/:username/notes → { approved: [...], pending: [...] (self only) } */
export const listRoomNotes = async (username, viewer) => {
  const host = await resolveHost(username, viewer);
  const isSelf = Boolean(viewer && String(viewer._id) === String(host._id));
  const [approved, pending] = await Promise.all([
    RoomNote.find({ hostId: host._id, status: 'approved' })
      .sort({ updatedAt: -1, createdAt: -1 })
      .limit(MAX_PUBLIC_NOTES)
      .lean(),
    isSelf
      ? RoomNote.find({ hostId: host._id, status: 'pending' })
          .sort({ createdAt: -1 })
          .limit(30)
          .lean()
      : [],
  ]);
  return {
    approved: approved.map(publicNote),
    ...(isSelf ? { pending: pending.map(publicNote) } : {}),
  };
};

/** POST /users/:username/notes — visitors or signed-in users slap a sticky note on the board. */
export const createRoomNote = async (username, body, { viewer = null, deviceId = '' } = {}) => {
  const host = await resolveHost(username, viewer);
  const isSelf = Boolean(viewer && String(viewer._id) === String(host._id));
  const text = tidy(body.text);
  // "@name" is only ever the signed-in author's own name; a typed one loses its @.
  const own = viewer?.username ? `@${viewer.username}` : '';
  const typed = tidy(body.authorName);
  const authorName =
    !typed || typed.toLowerCase() === own.toLowerCase() ? own : typed.replace(/^[@＠\s]+/, '');
  if (!text) throw new ApiError(400, 'Write something on the note first.', ['text'], 'NOTE_EMPTY');
  if (text.length > 90)
    throw new ApiError(400, 'Keep it under 90 characters.', ['text'], 'NOTE_LONG');
  if (authorName.length > 24)
    throw new ApiError(400, 'Signature is too long.', ['authorName'], 'NOTE_AUTHOR_LONG');

  checkClean(text, 'text');
  checkClean(authorName.replace(/^@/, ''), 'authorName');

  const deviceHash = hashNoteDevice(deviceId || String(viewer?._id || ''));
  if (!isSelf && deviceHash) {
    const waiting = await RoomNote.countDocuments({
      hostId: host._id,
      deviceHash,
      status: 'pending',
    });
    if (waiting >= MAX_PENDING_PER_DEVICE) {
      throw new ApiError(
        429,
        `You already left ${MAX_PENDING_PER_DEVICE} notes waiting on @${host.username}’s desk.`,
        [],
        'NOTE_LIMIT',
      );
    }
  }

  const color = NOTE_COLORS.includes(body.color) ? body.color : 'yellow';
  const doc = await RoomNote.create({
    hostId: host._id,
    authorId: viewer?._id || null,
    authorName: authorName || 'anon',
    text,
    color,
    tilt: deterministicTilt(text),
    status: isSelf ? 'approved' : 'pending',
    deviceHash,
  });
  return publicNote(doc);
};

/** PATCH /users/me/notes/:noteId/approve — owner pins a pending note onto their public corkboard. */
export const approveRoomNote = async (userId, noteId) => {
  const doc = await RoomNote.findOneAndUpdate(
    { _id: noteId, hostId: userId },
    { $set: { status: 'approved' } },
    { new: true },
  ).lean();
  if (!doc) throw new ApiError(404, 'Sticky note not found');
  return publicNote(doc);
};

/** DELETE /users/me/notes/:noteId — owner peels a note off their board. */
export const deleteRoomNote = async (userId, noteId) => {
  const res = await RoomNote.deleteOne({ _id: noteId, hostId: userId });
  if (!res.deletedCount) throw new ApiError(404, 'Sticky note not found');
  return { deleted: true };
};
