import Setting from '../../models/Setting.js';
import { decryptSecret, encryptSecret, secretsKeyProblem } from '../secrets/crypto.js';
import { exchangeToken, findAccount, tokenInfo } from './client.js';

// The Instagram connection (Phase 32), kept in Setting 'instagram', secrets encrypted with
// SECRETS_KEY: the Meta app id and secret, and the token used for Business Discovery. A long-lived
// user token gives a Page token that doesn't expire; that is kept when Meta returns one.

const KEY = 'instagram';

const read = async () => (await Setting.findById(KEY).lean())?.value || null;

/** For the admin panel: never the secret or the token. */
export const publicConnection = async () => {
  const v = await read();
  if (!v?.tokenEnc) return { connected: false, canStore: !secretsKeyProblem(), problem: secretsKeyProblem() };
  return {
    connected: true,
    canStore: !secretsKeyProblem(),
    problem: secretsKeyProblem(),
    appId: v.appId,
    igUsername: v.igUsername,
    pageName: v.pageName,
    tokenType: v.tokenType,
    expiresAt: v.expiresAt || null,
    connectedAt: v.connectedAt,
    lastError: v.lastError || '',
    lastErrorAt: v.lastErrorAt || null,
  };
};

/** { token, igId } for API calls, or null when not connected. */
export const getConnection = async () => {
  const v = await read();
  if (!v?.tokenEnc) return null;
  return { token: decryptSecret(v.tokenEnc), igId: v.igId, igUsername: v.igUsername };
};

/**
 * Connect: exchange the pasted token for a long-lived one, find our Instagram account, keep a
 * Page token when there is one. Throws GraphError with Meta's message when something is off.
 */
export const connect = async ({ appId, appSecret, token }, now = new Date()) => {
  const problem = secretsKeyProblem();
  if (problem) throw Object.assign(new Error(problem), { status: 503 });
  const long = await exchangeToken({ appId, appSecret, token });
  const account = await findAccount(long.token);
  let kept = { token: long.token, type: 'user', expiresAt: long.expiresAt };
  if (account.pageToken) {
    const info = await tokenInfo(account.pageToken).catch(() => null);
    kept = { token: account.pageToken, type: 'page', expiresAt: info?.expiresAt || null };
  }
  await Setting.updateOne(
    { _id: KEY },
    {
      $set: {
        value: {
          appId,
          appSecretEnc: encryptSecret(appSecret),
          tokenEnc: encryptSecret(kept.token),
          tokenType: kept.type,
          expiresAt: kept.expiresAt,
          igId: account.igId,
          igUsername: account.igUsername,
          pageName: account.pageName,
          connectedAt: now,
          lastError: '',
          lastErrorAt: null,
        },
      },
    },
    { upsert: true },
  );
  return publicConnection();
};

export const disconnect = async () => {
  await Setting.deleteOne({ _id: KEY });
  return publicConnection();
};

/** Remember the last connection-level failure (an expired token) for the panel. */
export const noteError = async (message, now = new Date()) => {
  await Setting.updateOne(
    { _id: KEY },
    { $set: { 'value.lastError': String(message).slice(0, 300), 'value.lastErrorAt': now } },
  );
};

export const clearError = async () => {
  await Setting.updateOne({ _id: KEY }, { $set: { 'value.lastError': '', 'value.lastErrorAt': null } });
};
