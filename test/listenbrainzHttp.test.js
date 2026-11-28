// ListenBrainz adapter over mocked HTTP: bad answers and network resets are retried, not crashed on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const request = vi.fn();
vi.mock('axios', () => ({ default: { request: (...args) => request(...args) } }));

const lb = await import('../src/services/catalog/listenbrainz.js');
const MBID = '11111111-1111-1111-1111-111111111111';

beforeEach(() => {
  vi.useFakeTimers();
  request.mockReset();
});
afterEach(() => vi.useRealTimers());

const settle = async (promise) => {
  const done = promise.then(
    (value) => ({ value }),
    (error) => ({ error }),
  );
  await vi.advanceTimersByTimeAsync(60_000);
  return done;
};

describe('ListenBrainz per-artist lists', () => {
  it('retries a 200 whose body is not a list, then returns the list', async () => {
    request
      .mockResolvedValueOnce({ data: { error: 'slow down' }, headers: {} })
      .mockResolvedValueOnce({ data: [{ release_group_mbid: 'x' }], headers: {} });
    const { value } = await settle(lb.topReleaseGroupsForArtist(MBID));
    expect(value).toEqual([{ release_group_mbid: 'x' }]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('retries a connection reset', async () => {
    request
      .mockRejectedValueOnce(Object.assign(new Error('reset'), { code: 'ECONNRESET' }))
      .mockResolvedValueOnce({ data: [], headers: {} });
    const { value } = await settle(lb.topRecordingsForArtist(MBID));
    expect(value).toEqual([]);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('gives up with CATALOG_UNAVAILABLE when the answer stays bad', async () => {
    request.mockResolvedValue({ data: '<html>', headers: {} });
    const { error } = await settle(lb.topRecordingsForArtist(MBID));
    expect(error?.code).toBe('CATALOG_UNAVAILABLE');
    expect(request).toHaveBeenCalledTimes(4);
  });

  it('treats 404 as no data', async () => {
    request.mockRejectedValue({ response: { status: 404 } });
    const { value } = await settle(lb.topReleaseGroupsForArtist(MBID));
    expect(value).toEqual([]);
  });
});
