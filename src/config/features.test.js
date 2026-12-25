import { describe, expect, it } from 'vitest';
import { FEATURE_ENV_VARS, parseFeatures } from './features.js';

describe('parseFeatures', () => {
  it('defaults every flag to false', () => {
    const flags = parseFeatures({});
    expect(Object.keys(flags).sort()).toEqual([
      'baseChat',
      'chat1to1',
      'eventSubmissions',
      'interlinkedTest',
      'nightRadio',
      'pasteImport',
    ]);
    expect(Object.values(flags).every((value) => value === false)).toBe(true);
  });

  it('turns a flag on only for "true" or "1"', () => {
    expect(parseFeatures({ FEATURE_BASE_CHAT: 'true' }).baseChat).toBe(true);
    expect(parseFeatures({ FEATURE_BASE_CHAT: ' TRUE ' }).baseChat).toBe(true);
    expect(parseFeatures({ FEATURE_BASE_CHAT: '1' }).baseChat).toBe(true);
    for (const value of ['false', '0', 'yes', 'on', '']) {
      expect(parseFeatures({ FEATURE_BASE_CHAT: value }).baseChat).toBe(false);
    }
  });

  it('maps each flag to its own env var', () => {
    for (const [flag, envVar] of Object.entries(FEATURE_ENV_VARS)) {
      const flags = parseFeatures({ [envVar]: 'true' });
      expect(Object.entries(flags).filter(([, on]) => on)).toEqual([[flag, true]]);
    }
  });

  it('returns a frozen object', () => {
    expect(Object.isFrozen(parseFeatures({}))).toBe(true);
  });
});
