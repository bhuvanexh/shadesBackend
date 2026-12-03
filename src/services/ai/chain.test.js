import { describe, expect, it, vi } from 'vitest';
import { AiCallError } from './errors.js';
import { parseJson, runChain } from './index.js';

const client = (id, generate) => ({
  id,
  label: id,
  modelFor: (img) => (img ? `${id}-vision` : `${id}-text`),
  generate: vi.fn(generate),
});
const ok = (text) => async () => ({ text, model: 'm', promptTokens: 10, outputTokens: 5 });
const fail = (status) => async () => {
  throw new AiCallError(`boom ${status}`, status);
};
const opts = { retryDelayMs: 0, record: false };

describe('runChain', () => {
  it('returns the first provider that answers with JSON', async () => {
    const a = client('a', ok('{"x":1}'));
    const b = client('b', ok('{"x":2}'));
    const r = await runChain([{ client: a }, { client: b }], { prompt: 'p' }, opts);
    expect(r.data).toEqual({ x: 1 });
    expect(r.provider).toBe('a');
    expect(b.generate).not.toHaveBeenCalled();
  });

  it('falls back on rate limits, bad keys and unreadable answers, recording each attempt', async () => {
    const a = client('a', fail(429));
    const b = client('b', fail(401));
    const c = client('c', ok('sorry, I cannot'));
    const d = client('d', ok('```json\n{"x":4}\n```'));
    const r = await runChain(
      [a, b, c, d].map((x) => ({ client: x })),
      { prompt: 'p', images: [{}] },
      opts,
    );
    expect(r.data).toEqual({ x: 4 });
    expect(r.attempts.map((x) => x.provider)).toEqual(['a', 'b', 'c']);
    expect(r.attempts[0].model).toBe('a-vision');
    expect(r.attempts[2].error).toMatch(/unreadable/);
  });

  it('retries the same provider once on a passing outage (503)', async () => {
    let n = 0;
    const a = client('a', async () => {
      n += 1;
      if (n === 1) throw new AiCallError('overloaded', 503);
      return { text: '{"ok":true}' };
    });
    const r = await runChain([{ client: a }], { prompt: 'p' }, opts);
    expect(r.data).toEqual({ ok: true });
    expect(a.generate).toHaveBeenCalledTimes(2);
  });

  it('moves on when the answer fails validation', async () => {
    const a = client('a', ok('{"post_kind":"weird"}'));
    const b = client('b', ok('{"post_kind":"recap","events":[]}'));
    const r = await runChain([{ client: a }, { client: b }], { prompt: 'p' }, {
      ...opts,
      validate: (d) => {
        if (d.post_kind !== 'recap') throw new Error('bad shape');
      },
    });
    expect(r.provider).toBe('b');
  });

  it('throws with every attempt when all fail, and explains an empty chain', async () => {
    await expect(
      runChain([{ client: client('a', fail(500)) }, { client: client('b', fail(429)) }], { prompt: 'p' }, opts),
    ).rejects.toMatchObject({ status: 502, attempts: expect.arrayContaining([expect.objectContaining({ provider: 'b' })]) });
    await expect(runChain([], { prompt: 'p' }, opts)).rejects.toThrow(/No AI provider/);
  });
});

describe('parseJson', () => {
  it('reads plain, fenced and wrapped JSON', () => {
    expect(parseJson('{"a":1}')).toEqual({ a: 1 });
    expect(parseJson('```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(parseJson('Here you go: {"a":3} hope it helps')).toEqual({ a: 3 });
    expect(() => parseJson('no json here')).toThrow();
  });
});
