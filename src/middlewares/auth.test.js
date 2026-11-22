import { describe, expect, it } from 'vitest';
import { ACTIVITY_WRITE_INTERVAL_MS, shouldRecordActivity } from './auth.js';

describe('shouldRecordActivity', () => {
  const now = Date.UTC(2026, 10, 22, 12);

  it('writes when never recorded or older than 10 minutes', () => {
    expect(shouldRecordActivity(null, now)).toBe(true);
    expect(shouldRecordActivity(new Date(now - ACTIVITY_WRITE_INTERVAL_MS), now)).toBe(true);
  });

  it('skips when recorded within 10 minutes', () => {
    expect(shouldRecordActivity(new Date(now - 60_000), now)).toBe(false);
  });
});
