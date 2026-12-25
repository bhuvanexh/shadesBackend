import Joi from 'joi';
import { NOTE_COLORS, ROOM_SKINS, SOCIAL_KEYS } from '../constants/profile.js';

// Shape checks only. The real rules (username, pronouns, socials) live in
// services/users/profileRules.js so sign-up and PATCH /users/me share them.

export const updateMeSchema = Joi.object({
  username: Joi.string().max(40),
  pronouns: Joi.string().allow('', null).max(40),
  avatarId: Joi.string().max(10),
  socials: Joi.object(
    Object.fromEntries(SOCIAL_KEYS.map((key) => [key, Joi.string().allow('', null).max(300)])),
  ),
  // Email types the person doesn't want (spec §10); unknown types are dropped in the service.
  emailOptOut: Joi.array().items(Joi.string().max(40)).max(10),
  showPlans: Joi.boolean(),
  openRoom: Joi.boolean(),
  roomSkin: Joi.string().valid(...ROOM_SKINS),
}).min(1);

export const createRoomNoteSchema = Joi.object({
  text: Joi.string().trim().min(1).max(90).required(),
  authorName: Joi.string().trim().allow('', null).max(24),
  color: Joi.string()
    .valid(...NOTE_COLORS)
    .default('yellow'),
});

export const roomNoteIdParam = Joi.object({
  noteId: Joi.string().hex().length(24).required(),
});

// ONLY a cell id. Unknown keys are rejected (not stripped), so a client that sends
// lat/lng gets a 400 instead of the server quietly accepting coordinates (spec §4.5).
export const setLocationSchema = Joi.object({
  h3Cell: Joi.string().hex().length(15).required(),
  // The area picked from our list (Phase 14), only to name the dot; never coordinates.
  areaKey: Joi.string().trim().lowercase().pattern(/^[a-z0-9-]+$/).max(120).allow(null, ''),
}).unknown(false);

export const usernameQuerySchema = Joi.object({
  u: Joi.string().allow('').max(40).required(),
});
