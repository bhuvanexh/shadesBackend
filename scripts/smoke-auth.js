/*
 * Smoke test: spins up an in-memory MongoDB + a mock Redis (via the ESM loader
 * in test-loader.mjs), mounts the real Express app, and exercises v3 accounts
 * (guest, Google with the dev mock, ~1 km location) plus the retained v1/v2 modules.
 *
 * Not used in production — one-shot validation script.
 */
import 'dotenv/config';
import { register } from 'node:module';

// Google sign-in is exercised through the development mock (tokens "mock:<sub>:<email>").
process.env.GOOGLE_AUTH_MOCK = 'true';

// Register the loader BEFORE we import anything that should be mocked.
register('./test-loader.mjs', import.meta.url);

const { MongoMemoryServer } = await import('mongodb-memory-server');
const { default: mongoose } = await import('mongoose');
const { default: supertest } = await import('supertest');
const { latLngToCell } = await import('h3-js');
const { default: User } = await import('../src/models/User.js');

const ok = (label) => console.log(`PASS  ${label}`);
const fail = (label, detail) => {
  console.error(`FAIL  ${label}`);
  if (detail !== undefined) console.error(detail);
  process.exit(1);
};

const mongod = await MongoMemoryServer.create();
await mongoose.connect(mongod.getUri());

const { default: app } = await import('../src/app.js');
const request = supertest(app);

// The device snaps a location to a ~1 km cell; only the cell id is ever sent.
const SAKET = latLngToCell(28.5245, 77.2066, 7);
const NOIDA = latLngToCell(28.57, 77.326, 7);
const MUMBAI = latLngToCell(19.076, 72.8777, 7);
const profile = (username, h3Cell) => ({ username, avatarId: 'av03', h3Cell, ageConfirmed: true });

// --- a. Google sign-in: new user → needsProfile → create with profile ---
const g1 = await request
  .post('/api/v1/auth/google')
  .send({ idToken: 'mock:alice:alice@example.com' });
if (g1.status !== 200 || g1.body.data?.needsProfile !== true)
  fail('new Google user → needsProfile', g1.body);
const r1 = await request
  .post('/api/v1/auth/google')
  .send({ idToken: 'mock:alice:alice@example.com', profile: profile('alice_42', SAKET) });
if (r1.status !== 201) fail('Google sign-up → 201', r1.body);
if (!r1.body?.data?.token || r1.body.data.user.role !== 'user')
  fail('Google sign-up returns a user session', r1.body);
if (r1.body.data.user.location?.h3Cell !== SAKET)
  fail('sign-up stores the cell', r1.body.data.user);
ok('POST /auth/google → needsProfile, then 201 with { user, token } and a ~1 km cell');

const token = r1.body.data.token;

// --- b. Google sign-in again (existing user) ---
const r2 = await request
  .post('/api/v1/auth/google')
  .send({ idToken: 'mock:alice:alice@example.com' });
if (r2.status !== 200 || r2.body.data.user.username !== 'alice_42')
  fail('existing Google user signs in', r2.body);
ok('POST /auth/google (existing user) → 200');

// --- c. GET /api/v1/users/me ---
const r3 = await request.get('/api/v1/users/me').set('Authorization', `Bearer ${token}`);
if (r3.status !== 200) fail('GET /users/me → 200', r3.body);
if (r3.body.data.username !== 'alice_42' || r3.body.data.email !== 'alice@example.com')
  fail('GET /users/me returns current user with own email', r3.body.data);
if (r3.body.data.googleSub || r3.body.data.passwordHash)
  fail('GET /users/me leaks identity fields', r3.body.data);
ok('GET /users/me → 200 with current user (email to self only, no googleSub)');

// --- d. GET /api/v1/users/:username ---
const r4 = await request.get('/api/v1/users/alice_42').set('Authorization', `Bearer ${token}`);
if (r4.status !== 200) fail('GET /users/:username → 200', r4.body);
if (r4.body.data.isSelf !== true)
  fail('public profile flags isSelf when requester == owner', r4.body.data);
ok('GET /users/:username → 200 with public profile shape');

// --- e. guest sign-up: duplicate name rejected, coordinates rejected, outside NCR rejected ---
const dup = await request.post('/api/v1/auth/guest').send({ profile: profile('Alice_42', SAKET) });
if (dup.status !== 409) fail('duplicate username rejected', { status: dup.status, body: dup.body });
const coords = await request
  .post('/api/v1/auth/guest')
  .send({ profile: { ...profile('coord_guy', SAKET), lat: 28.5, lng: 77.2 } });
if (coords.status !== 400) fail('coordinates in sign-up rejected', coords.body);
const mumbai = await request
  .post('/api/v1/auth/guest')
  .send({ profile: profile('mumbai_guy', MUMBAI) });
if (mumbai.status !== 422) fail('outside NCR rejected', mumbai.body);
ok('POST /auth/guest rejects duplicate names (409), coordinates (400) and cells outside NCR (422)');

// --- f. GET /api/v1/health ---
const r6 = await request.get('/api/v1/health');
if (r6.status !== 200) fail('GET /api/v1/health → 200', r6.body);
if (r6.body?.status !== 'ok') fail('GET /api/v1/health → { status: "ok" }', r6.body);
ok('GET /api/v1/health → 200 { status: "ok" }');

// --- f2. GET /api/v1/config (public feature flags) ---
const rConfig = await request.get('/api/v1/config');
if (rConfig.status !== 200) fail('GET /api/v1/config → 200 without a token', rConfig.body);
const flags = rConfig.body?.data?.features;
const expectedFlags = [
  'baseChat',
  'chat1to1',
  'eventSubmissions',
  'interlinkedTest',
  'pasteImport',
];
if (JSON.stringify(Object.keys(flags || {}).sort()) !== JSON.stringify(expectedFlags))
  fail('GET /api/v1/config exposes exactly the known flags', flags);
if (!Object.values(flags).every((value) => typeof value === 'boolean'))
  fail('GET /api/v1/config flags are booleans', flags);
ok('GET /api/v1/config → 200 with boolean feature flags');

// --- DB sanity: no coordinates for people, anywhere ---
const stored = await User.findOne({ username: 'alice_42' }).select('+email').lean();
if (!stored) fail('User stored in MongoDB');
if (stored.location?.h3Cell !== SAKET || !stored.location?.localityName)
  fail('location stored as { h3Cell, localityName }', stored.location);
if (/coordinates|"lat"|"lng"|passwordHash/.test(JSON.stringify(stored)))
  fail('no coordinates or password stored for a person', stored);
ok('MongoDB: User persisted with location { h3Cell, localityName } and no coordinates');

// =================================================================
// Retained modules: events, shades, connections, messaging, moderation
// =================================================================

// Second user: Bob, a guest in Noida, then saved with Google (upgrade keeps the same user).
const r7 = await request.post('/api/v1/auth/guest').send({ profile: profile('bob_99', NOIDA) });
if (r7.status !== 201 || r7.body.data.user.role !== 'guest') fail('guest Bob → 201', r7.body);
const bobId = r7.body.data.user._id;
const up = await request
  .post('/api/v1/auth/upgrade')
  .set('Authorization', `Bearer ${r7.body.data.token}`)
  .send({ idToken: 'mock:bob:bob@example.com' });
if (up.status !== 200 || up.body.data.user._id !== bobId || up.body.data.user.role !== 'user')
  fail('guest → Google upgrade keeps the same user', up.body);
const bobToken = up.body.data.token;
ok('Guest Bob created in Noida, then upgraded to Google (same user id)');

// --- Events + admin role flow ---
await User.updateOne({ username: 'alice_42' }, { $set: { role: 'admin' } });
const deniedType = await request
  .post('/api/v1/events/admin/types')
  .set('Authorization', `Bearer ${bobToken}`)
  .send({ name: 'Hidden type' });
if (deniedType.status !== 403) fail('non-admin cannot create event types', deniedType.body);
ok('Event type writes require admin role');

const typeRes = await request
  .post('/api/v1/events/admin/types')
  .set('Authorization', `Bearer ${token}`)
  .send({ name: 'Local music', emoji: '🎸', color: '#8b6bff' });
if (typeRes.status !== 201) fail('admin creates event type', typeRes.body);
const eventStart = new Date(Date.now() + 60_000);
const eventEnd = new Date(Date.now() + 3_600_000);
const eventRes = await request
  .post('/api/v1/events/admin/events')
  .set('Authorization', `Bearer ${token}`)
  .send({
    title: 'Smoke test gathering',
    type: typeRes.body.data._id,
    startsAt: eventStart.toISOString(),
    endsAt: eventEnd.toISOString(),
    venueName: 'Test Cafe',
    area: 'Connaught Place',
    lng: 77.2167,
    lat: 28.6315,
    price: { kind: 'free' },
  });
if (eventRes.status !== 201) fail('admin publishes event', eventRes.body);
const listedEvents = await request.get('/api/v1/events');
if (!listedEvents.body.data.some((event) => event._id === eventRes.body.data._id))
  fail('public event list includes published event', listedEvents.body);
ok('Public event discovery returns published events');
const interestRes = await request
  .post(`/api/v1/events/${eventRes.body.data._id}/interest`)
  .set('Authorization', `Bearer ${bobToken}`);
if (interestRes.status !== 200 || !interestRes.body.data.interested)
  fail('authenticated user marks interest', interestRes.body);
const peopleRes = await request
  .get(`/api/v1/events/${eventRes.body.data._id}/people`)
  .set('Authorization', `Bearer ${token}`);
if (peopleRes.status !== 200 || peopleRes.body.data[0]?.username !== 'bob_99')
  fail('authenticated people list', peopleRes.body);
const saveRes = await request
  .post(`/api/v1/events/${eventRes.body.data._id}/save`)
  .set('Authorization', `Bearer ${token}`);
if (saveRes.status !== 200 || !saveRes.body.data.saved)
  fail('authenticated wishlist save', saveRes.body);
const savedRes = await request
  .get('/api/v1/events/saved/mine')
  .set('Authorization', `Bearer ${token}`);
if (savedRes.status !== 200 || savedRes.body.data.length !== 1)
  fail('wishlist returns saved event', savedRes.body);
ok('RSVP, attendees, and wishlist work for signed-in users');

// Alice's token + id were saved by the earlier sign-up
const aliceToken = token;
const aliceId = r1.body.data.user._id;

// --- GET /api/v1/shades — list definitions ---
const sDefs = await request.get('/api/v1/shades').set('Authorization', `Bearer ${aliceToken}`);
if (sDefs.status !== 200) fail('GET /shades → 200', sDefs.body);
if (!Array.isArray(sDefs.body.data) || sDefs.body.data.length !== 5)
  fail('5 shade definitions', sDefs.body.data);
const musicDef = sDefs.body.data.find((d) => d.id === 'music');
// Music is manual-fill only since Spotify's Nov 2024 / Feb 2026 Web API
// restrictions retired the playlist flow — hasExternalLink must be false.
if (!musicDef || musicDef.aiMatchEnabled !== true || musicDef.hasExternalLink !== false)
  fail('music definition shape', musicDef);
ok('GET /shades → 5 definitions returned with correct flags');

// --- POST /api/v1/shades/music/fill — Alice fills music ---
const fillBody = {
  artists: ['Bon Iver', 'Mitski', 'Phoebe Bridgers'],
  songs: ['Holocene'],
  genres: ['indie folk', 'slowcore'],
  moodDescription: 'late-night drives',
};
const sFill = await request
  .post('/api/v1/shades/music/fill')
  .set('Authorization', `Bearer ${aliceToken}`)
  .send(fillBody);
if (sFill.status !== 201) fail('POST /shades/music/fill → 201', sFill.body);
if (sFill.body.data.passwordHash) fail('fill response leaks passwordHash');
if (sFill.body.data.embedding) fail('fill response should strip embedding', sFill.body.data);
ok('POST /shades/music/fill → 201 (embedding stripped from response)');

// --- GET /api/v1/shades/me — Alice's shades ---
const sMine = await request.get('/api/v1/shades/me').set('Authorization', `Bearer ${aliceToken}`);
if (sMine.status !== 200) fail('GET /shades/me → 200', sMine.body);
if (!sMine.body.data.length) fail('GET /shades/me returns shades');
if (sMine.body.data[0].embedding) fail('GET /shades/me must strip embedding');
ok('GET /shades/me → 200 with embedding stripped');

// Bob also fills music so we have something to cluster + match against
const bobFill = await request
  .post('/api/v1/shades/music/fill')
  .set('Authorization', `Bearer ${bobToken}`)
  .send({
    artists: ['Bon Iver', 'Big Thief', 'Sufjan Stevens'],
    genres: ['indie folk'],
    moodDescription: 'late-night drives',
  });
if (bobFill.status !== 201) fail('Bob fills music → 201', bobFill.body);
ok('Bob fills music shade');

// --- GET /api/v1/globe — v1 clustering is retired until Phase 4 (people globe). It must still
// answer, and it must not expose anyone: v3 users have no precomputed h3Cells.
const sGlobe = await request
  .get('/api/v1/globe?shade=music&zoom=0&bbox=0,0,100,60')
  .set('Authorization', `Bearer ${aliceToken}`);
if (sGlobe.status !== 200 || !Array.isArray(sGlobe.body.data))
  fail('GET /globe → 200', sGlobe.body);
ok(`GET /globe?shade=music → 200 (${sGlobe.body.data.length} clusters; v1 clustering retired)`);

// --- POST /api/v1/connections — Alice → Bob ---
const sConn = await request
  .post('/api/v1/connections')
  .set('Authorization', `Bearer ${aliceToken}`)
  .send({
    toUserId: bobId,
    note: 'loved your music picks',
  });
if (sConn.status !== 201) fail('send connection → 201', sConn.body);
const connectionId = sConn.body.data._id;
ok('POST /connections → 201 (Alice → Bob)');

// --- GET /api/v1/connections/incoming — Bob sees the pending ---
const sInc = await request
  .get('/api/v1/connections/incoming')
  .set('Authorization', `Bearer ${bobToken}`);
if (sInc.status !== 200 || sInc.body.data.length !== 1) fail('Bob has 1 incoming', sInc.body);
ok('GET /connections/incoming → 1 pending for Bob');

// --- POST /api/v1/connections/:id/accept ---
const sAcc = await request
  .post(`/api/v1/connections/${connectionId}/accept`)
  .set('Authorization', `Bearer ${bobToken}`);
if (sAcc.status !== 200) fail('accept connection → 200', sAcc.body);
if (!sAcc.body.data?.conversation?._id) fail('accept creates a conversation', sAcc.body.data);
const conversationId = sAcc.body.data.conversation._id;
ok('POST /connections/:id/accept → 200, conversation created');

// --- POST /api/v1/conversations/:id/messages ---
const sMsg = await request
  .post(`/api/v1/conversations/${conversationId}/messages`)
  .set('Authorization', `Bearer ${aliceToken}`)
  .send({
    body: 'hey! love Bon Iver too',
  });
if (sMsg.status !== 201) fail('send message → 201', sMsg.body);
ok('POST /conversations/:id/messages → 201');

// --- GET /api/v1/conversations and /messages ---
const sConvList = await request
  .get('/api/v1/conversations')
  .set('Authorization', `Bearer ${aliceToken}`);
if (sConvList.status !== 200 || !sConvList.body.data.length)
  fail('list conversations', sConvList.body);
const sMsgList = await request
  .get(`/api/v1/conversations/${conversationId}/messages`)
  .set('Authorization', `Bearer ${bobToken}`);
if (sMsgList.status !== 200 || sMsgList.body.data.items.length !== 1)
  fail('Bob reads messages', sMsgList.body);
ok('GET /conversations + /conversations/:id/messages → 200');

// --- GET /api/v1/matching/usage ---
const sUsage = await request
  .get('/api/v1/matching/usage')
  .set('Authorization', `Bearer ${aliceToken}`);
if (sUsage.status !== 200) fail('matching usage → 200', sUsage.body);
if (sUsage.body.data.music?.limit !== 5) fail('usage shape', sUsage.body.data);
ok('GET /matching/usage → 200 with per-shade quotas');

// --- POST /api/v1/matching/music — Alice runs AI Match ---
const sMatch = await request
  .post('/api/v1/matching/music')
  .set('Authorization', `Bearer ${aliceToken}`);
if (sMatch.status !== 200) fail('runMatch → 200', sMatch.body);
if (!Array.isArray(sMatch.body.data) || sMatch.body.data.length < 1)
  fail('match returns top users', sMatch.body);
if (String(sMatch.body.data[0].user._id) !== String(bobId))
  fail('Bob is the top match', sMatch.body.data);
ok(`POST /matching/music → 200, top match is Bob (similarity ${sMatch.body.data[0].similarity})`);

// --- POST /api/v1/moderation/block/:userId — Alice blocks Bob ---
const sBlock = await request
  .post(`/api/v1/moderation/block/${bobId}`)
  .set('Authorization', `Bearer ${aliceToken}`);
if (sBlock.status !== 201) fail('block → 201', sBlock.body);
ok('POST /moderation/block/:userId → 201');

// --- Public profile blocked → 404 ---
const sPubBlocked = await request
  .get('/api/v1/users/bob_99')
  .set('Authorization', `Bearer ${aliceToken}`);
if (sPubBlocked.status !== 404)
  fail('public profile blocked → 404', { status: sPubBlocked.status, body: sPubBlocked.body });
ok('GET /users/bob_99 (blocked) → 404');

// --- Moderation report ---
const sReport = await request
  .post('/api/v1/moderation/reports')
  .set('Authorization', `Bearer ${aliceToken}`)
  .send({
    targetType: 'user',
    targetId: bobId,
    reason: 'spam in DMs',
  });
if (sReport.status !== 201) fail('file report → 201', sReport.body);
ok('POST /moderation/reports → 201');

// --- AI Match rate limit: hit it 4 more times then expect 429 on the 6th call (5 allowed total) ---
let lastStatus = 200;
for (let i = 0; i < 5; i++) {
  const r = await request
    .post('/api/v1/matching/music')
    .set('Authorization', `Bearer ${aliceToken}`);
  lastStatus = r.status;
}
if (lastStatus !== 429) fail(`6th matching call should be 429, got ${lastStatus}`);
ok('AI Match rate limit: 6th call returned 429');

await mongoose.disconnect();
await mongod.stop();
console.log('\nALL CHECKS PASSED');
process.exit(0);
