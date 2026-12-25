import ApiError from '../../utils/ApiError.js';
import { isProfane } from './profanity.js';
import { lightCheck } from './lightFilter.js';

// The name someone types when they play a friend's quiz or vote on a plan without an account
// (Phase 55). Short, and through both filters.
export const NICKNAME_MAX = 20;

/** → the tidy name, or throws. */
export const checkNickname = (raw) => {
  const name = String(raw || '')
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!name || [...name].length > NICKNAME_MAX)
    throw new ApiError(400, `A name up to ${NICKNAME_MAX} letters`, ['name'], 'NAME_LENGTH');
  if (/https?:|www\.|\.(com|in)\b/i.test(name) || lightCheck(name) || isProfane(name))
    throw new ApiError(400, 'Pick another name', ['name'], 'NAME_NOT_ALLOWED');
  return name;
};
