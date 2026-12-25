// Feature flags (docs/v3/DECISIONS.md). Env-driven, read once at boot, exposed to the
// frontend through GET /api/v1/config. A flag is on only when its env var is "true" or "1".
// Adding a flag: add it here, document it in .env.example, and wire it in the phase that owns it.

export const FEATURE_ENV_VARS = Object.freeze({
  chat1to1: 'FEATURE_CHAT_1TO1',
  eventSubmissions: 'FEATURE_EVENT_SUBMISSIONS',
  pasteImport: 'FEATURE_PASTE_IMPORT',
  interlinkedTest: 'FEATURE_INTERLINKED_TEST',
  baseChat: 'FEATURE_BASE_CHAT',
  nightRadio: 'FEATURE_NIGHT_RADIO',
});

const isTruthy = (value) =>
  ['true', '1'].includes(
    String(value ?? '')
      .trim()
      .toLowerCase(),
  );

export const parseFeatures = (env = {}) =>
  Object.freeze(
    Object.fromEntries(
      Object.entries(FEATURE_ENV_VARS).map(([flag, envVar]) => [flag, isTruthy(env[envVar])]),
    ),
  );

export const features = parseFeatures(process.env);

export const isFeatureEnabled = (flag) => features[flag] === true;
