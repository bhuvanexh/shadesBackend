/*
 * Smoke test: spins up an in-memory MongoDB + a mock Redis (via the ESM loader
 * in test-loader.mjs), mounts the real Express app, and exercises the
 * register/login/me/public-profile flow.
 *
 * Not used in production — one-shot validation script.
 */
import 'dotenv/config';
import { register } from 'node:module';

// Register the loader BEFORE we import anything that should be mocked.
register('./test-loader.mjs', import.meta.url);

const { MongoMemoryServer } = await import('mongodb-memory-server');
const { default: mongoose } = await import('mongoose');
const { default: supertest } = await import('supertest');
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

// New post-overhaul shape: the LocationPicker resolves coordinates client-side
// (via MapTiler) and POSTs them directly. The smoke mock just echoes a
// canned reverse-geocode name, so we send `placeName` explicitly.
const regBody = {
  email: 'alice@example.com',
  password: 'hunter2hunter',
  username: 'alice_42',
  location: { lng: 72.8777, lat: 19.076, placeName: 'Mumbai (mocked)' },
};

// --- a. POST /api/v1/auth/register ---
const r1 = await request.post('/api/v1/auth/register').send(regBody);
if (r1.status !== 201) fail('register → 201', r1.body);
if (!r1.body?.data?.token) fail('register returns token', r1.body);
if (!r1.body?.data?.user?._id) fail('register returns user', r1.body);
if (r1.body.data.user.passwordHash)
  fail('register MUST NOT return passwordHash', r1.body.data.user);
if (!r1.body.data.user.h3Cells?.res5) fail('register populates h3Cells', r1.body.data.user.h3Cells);
ok('POST /auth/register → 201 with { user, token } and populated h3Cells (no passwordHash)');

const token = r1.body.data.token;

// --- b. POST /api/v1/auth/login ---
const r2 = await request
  .post('/api/v1/auth/login')
  .send({ email: regBody.email, password: regBody.password });
if (r2.status !== 200) fail('login → 200', r2.body);
if (!r2.body?.data?.token) fail('login returns token', r2.body);
if (r2.body.data.user.passwordHash) fail('login MUST NOT return passwordHash', r2.body.data.user);
ok('POST /auth/login → 200 with { user, token } (no passwordHash)');

// --- c. GET /api/v1/users/me ---
const r3 = await request.get('/api/v1/users/me').set('Authorization', `Bearer ${token}`);
if (r3.status !== 200) fail('GET /users/me → 200', r3.body);
if (r3.body.data.username !== regBody.username)
  fail('GET /users/me returns current user', r3.body.data);
if (r3.body.data.passwordHash) fail('GET /users/me MUST NOT return passwordHash', r3.body.data);
ok('GET /users/me → 200 with current user (no passwordHash)');

// --- d. GET /api/v1/users/:username ---
const r4 = await request
  .get(`/api/v1/users/${regBody.username}`)
  .set('Authorization', `Bearer ${token}`);
if (r4.status !== 200) fail('GET /users/:username → 200', r4.body);
if (!r4.body.data?.username) fail('public profile has username', r4.body.data);
if (r4.body.data.passwordHash) fail('public profile MUST NOT return passwordHash', r4.body.data);
if (r4.body.data.isSelf !== true)
  fail('public profile flags isSelf when requester == owner', r4.body.data);
ok('GET /users/:username → 200 with public profile shape');

// --- e. duplicate register ---
const r5 = await request.post('/api/v1/auth/register').send(regBody);
if (r5.status !== 409 && r5.status !== 400)
  fail('duplicate register rejected', { status: r5.status, body: r5.body });
ok(`duplicate POST /auth/register → ${r5.status} (rejected)`);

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

// --- DB sanity ---
const stored = await User.findOne({ email: regBody.email }).lean();
if (!stored) fail('User stored in MongoDB');
if (!stored.h3Cells?.res1 || !stored.h3Cells?.res9)
  fail('h3Cells populated across all resolutions', stored.h3Cells);
if (stored.location?.coordinates?.length !== 2)
  fail('location.coordinates stored', stored.location);
ok('MongoDB: User document persisted with h3Cells (res1..res9) and location.coordinates');

// =================================================================
// Prompt 3 / Prompt 4 modules: shades, globe, connections, messaging, moderation
// =================================================================

// Register a second user (Bob in Berlin)
const bobBody = {
  email: 'bob@example.com',
  password: 'sunsetsAreNice',
  username: 'bob_99',
  location: { lng: 13.405, lat: 52.52, placeName: 'Berlin (mocked)' },
};
const r7 = await request.post('/api/v1/auth/register').send(bobBody);
if (r7.status !== 201) fail('register Bob → 201', r7.body);
const bobToken = r7.body.data.token;
const bobId = r7.body.data.user._id;
ok('Second user registered (Bob in Berlin)');

// --- Events + admin role flow ---
await User.updateOne({ email: regBody.email }, { $set: { role: 'admin' } });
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

// Alice's token + id were saved by the earlier register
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

// --- GET /api/v1/globe — clusters world-wide should include both users ---
const sGlobe = await request
  .get('/api/v1/globe?shade=music&zoom=0&bbox=0,0,100,60')
  .set('Authorization', `Bearer ${aliceToken}`);
if (sGlobe.status !== 200) fail('GET /globe → 200', sGlobe.body);
const totalDots = sGlobe.body.data.reduce((acc, c) => acc + c.count, 0);
if (totalDots < 2) fail('globe clusters should sum to >= 2 dots', sGlobe.body.data);
ok(
  `GET /globe?shade=music (world bbox) → ${sGlobe.body.data.length} cluster(s), ${totalDots} dot(s)`,
);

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

// --- Globe must now exclude Bob from Alice's view ---
const sGlobe2 = await request
  .get('/api/v1/globe?shade=music&zoom=0&bbox=0,0,100,60')
  .set('Authorization', `Bearer ${aliceToken}`);
const totalAfterBlock = sGlobe2.body.data.reduce((acc, c) => acc + c.count, 0);
if (totalAfterBlock !== 1)
  fail(
    `after block, globe should show 1 dot (Alice only), got ${totalAfterBlock}`,
    sGlobe2.body.data,
  );
ok('Block list enforced on globe — blocked user excluded from clusters');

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
