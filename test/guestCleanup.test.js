import { describe, expect, it } from 'vitest';
import User from '../src/models/User.js';
import UserShade from '../src/models/UserShade.js';
import { cleanupInactiveGuests } from '../src/services/users/accountDeletion.js';
import { useTestDb } from './helpers.js';

useTestDb();

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-11-22T12:00:00Z');
const make = (username, role, daysInactive) =>
  User.create({
    username,
    role,
    avatarId: 'av01',
    ageConfirmedAt: now,
    lastActiveAt: new Date(now.getTime() - daysInactive * DAY),
    ...(role !== 'guest' && { googleSub: `sub-${username}` }),
  });

describe('cleanupInactiveGuests', () => {
  it('deletes guests inactive for 90+ days, with their data, and nobody else', async () => {
    const stale = await make('stale_guest', 'guest', 91);
    const recent = await make('recent_guest', 'guest', 89);
    const oldGoogle = await make('old_google', 'user', 400);
    await UserShade.create({ userId: stale._id, shade: 'music', data: {}, labelPool: [] });

    const removed = await cleanupInactiveGuests({ now });

    expect(removed).toBe(1);
    expect(await User.exists({ _id: stale._id })).toBeNull();
    expect(await UserShade.countDocuments({ userId: stale._id })).toBe(0);
    expect(await User.exists({ _id: recent._id })).toBeTruthy();
    expect(await User.exists({ _id: oldGoogle._id })).toBeTruthy();
  });

  it('works through more guests than one batch', async () => {
    await Promise.all(Array.from({ length: 7 }, (_, i) => make(`stale_${i}`, 'guest', 120)));
    expect(await cleanupInactiveGuests({ now, batchSize: 3 })).toBe(7);
    expect(await User.countDocuments()).toBe(0);
  });
});
