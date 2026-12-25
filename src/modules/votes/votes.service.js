import PlanVote from '../../models/PlanVote.js';
import Event, { EVENT_STATUS } from '../../models/Event.js';
import ApiError from '../../utils/ApiError.js';
import { randomCode } from '../../utils/code.js';
import { checkNickname } from '../../services/moderation/nickname.js';
import { findOccurrence } from '../events/events.query.js';

// The group vote (Phase 55, spec §7.9): someone sends two to four plans to their group chat, everyone
// taps one. No accounts anywhere, and votes are never tied to one.

export const VOTERS_MAX = 50;
const DAY_MS = 24 * 60 * 60 * 1000;
const KEEP_DAYS = 3; // after the last plan starts

/** Pure: { votes per option, who's ahead (index) or null on a tie or no votes }. */
export const tally = (optionCount, voters) => {
  const counts = Array.from({ length: optionCount }, () => 0);
  for (const v of voters) counts[v.choice] += 1;
  const top = Math.max(0, ...counts);
  const leaders = counts.filter((c) => c === top).length;
  return { counts, leader: top > 0 && leaders === 1 ? counts.indexOf(top) : null };
};

const publicVote = async (vote, deviceHash) => {
  const live = new Set(
    (
      await Event.find({
        _id: { $in: vote.options.map((o) => o.eventId) },
        status: EVENT_STATUS.PUBLISHED,
      })
        .select('_id')
        .lean()
    ).map((e) => String(e._id)),
  );
  const now = Date.now();
  const you = deviceHash && vote.voters.find((v) => v.deviceHash === deviceHash);
  return {
    code: vote.code,
    options: vote.options.map((o, i) => ({
      key: o.key,
      title: o.title,
      venueName: o.venueName,
      area: o.area,
      startsAt: o.startsAt,
      price: o.price,
      off: !live.has(String(o.eventId)),
      past: new Date(o.startsAt).getTime() < now,
      names: vote.voters.filter((v) => v.choice === i).map((v) => v.name),
    })),
    voters: vote.voters.length,
    leader: tally(vote.options.length, vote.voters).leader,
    you: you ? { name: you.name, choice: you.choice } : null,
  };
};

const gone = () => new ApiError(404, 'This vote is over', [], 'VOTE_GONE');

/** POST /votes: two to four plans that haven't started. */
export const create = async (keys) => {
  const now = Date.now();
  const options = [];
  for (const key of keys) {
    const { event, startsAt } = await findOccurrence(key);
    if (new Date(startsAt).getTime() < now)
      throw new ApiError(400, 'One of these has already started', [], 'VOTE_PAST');
    options.push({
      key,
      eventId: event._id,
      title: event.title,
      venueName: event.venueName,
      area: event.area,
      startsAt,
      price: event.price ?? null,
    });
  }
  const last = Math.max(...options.map((o) => new Date(o.startsAt).getTime()));
  const vote = await PlanVote.create({
    code: randomCode(9),
    options,
    expiresAt: new Date(last + KEEP_DAYS * DAY_MS),
  });
  return { code: vote.code };
};

/** GET /votes/:code */
export const get = async (code, deviceHash) => {
  const vote = await PlanVote.findOne({ code, expiresAt: { $gt: new Date() } }).lean();
  if (!vote) throw gone();
  return publicVote(vote, deviceHash);
};

/** POST /votes/:code/vote: one vote per phone; voting again moves it. */
export const cast = async (code, { name: raw, choice }, deviceHash) => {
  const name = checkNickname(raw);
  const current = await PlanVote.findOne({ code, expiresAt: { $gt: new Date() } }).lean();
  if (!current) throw gone();
  const option = current.options[choice];
  if (!option) throw new ApiError(400, 'Pick one of the plans', ['choice'], 'VOTE_CHOICE');
  if (new Date(option.startsAt).getTime() < Date.now())
    throw new ApiError(400, 'That one has already started', ['choice'], 'VOTE_PAST');

  const after = { returnDocument: 'after' };
  const move = () =>
    PlanVote.findOneAndUpdate(
      { code, 'voters.deviceHash': deviceHash },
      { $set: { 'voters.$.name': name, 'voters.$.choice': choice } },
      after,
    ).lean();
  const vote =
    (await move()) ||
    (await PlanVote.findOneAndUpdate(
      {
        code,
        'voters.deviceHash': { $ne: deviceHash },
        [`voters.${VOTERS_MAX - 1}`]: { $exists: false },
      },
      { $push: { voters: { deviceHash, name, choice } } },
      after,
    ).lean()) ||
    (await move());
  if (!vote) throw new ApiError(409, 'This vote is full', [], 'VOTE_FULL');
  return publicVote(vote, deviceHash);
};
