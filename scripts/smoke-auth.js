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

const regBody = {
  email: 'alice@example.com',
  password: 'hunter2hunter',
  username: 'alice_42',
  locationQuery: 'Mumbai, India',
  locationGranularity: 'city',
};

// --- a. POST /api/v1/auth/register ---
const r1 = await request.post('/api/v1/auth/register').send(regBody);
if (r1.status !== 201) fail('register → 201', r1.body);
if (!r1.body?.data?.token) fail('register returns token', r1.body);
if (!r1.body?.data?.user?._id) fail('register returns user', r1.body);
if (r1.body.data.user.passwordHash) fail('register MUST NOT return passwordHash', r1.body.data.user);
if (!r1.body.data.user.h3Cells?.res5) fail('register populates h3Cells', r1.body.data.user.h3Cells);
ok('POST /auth/register → 201 with { user, token } and populated h3Cells (no passwordHash)');

const token = r1.body.data.token;

// --- b. POST /api/v1/auth/login ---
const r2 = await request.post('/api/v1/auth/login').send({ email: regBody.email, password: regBody.password });
if (r2.status !== 200) fail('login → 200', r2.body);
if (!r2.body?.data?.token) fail('login returns token', r2.body);
if (r2.body.data.user.passwordHash) fail('login MUST NOT return passwordHash', r2.body.data.user);
ok('POST /auth/login → 200 with { user, token } (no passwordHash)');

// --- c. GET /api/v1/users/me ---
const r3 = await request.get('/api/v1/users/me').set('Authorization', `Bearer ${token}`);
if (r3.status !== 200) fail('GET /users/me → 200', r3.body);
if (r3.body.data.username !== regBody.username) fail('GET /users/me returns current user', r3.body.data);
if (r3.body.data.passwordHash) fail('GET /users/me MUST NOT return passwordHash', r3.body.data);
ok('GET /users/me → 200 with current user (no passwordHash)');

// --- d. GET /api/v1/users/:username ---
const r4 = await request.get(`/api/v1/users/${regBody.username}`).set('Authorization', `Bearer ${token}`);
if (r4.status !== 200) fail('GET /users/:username → 200', r4.body);
if (!r4.body.data?.username) fail('public profile has username', r4.body.data);
if (r4.body.data.passwordHash) fail('public profile MUST NOT return passwordHash', r4.body.data);
if (r4.body.data.isSelf !== true) fail('public profile flags isSelf when requester == owner', r4.body.data);
ok('GET /users/:username → 200 with public profile shape');

// --- e. duplicate register ---
const r5 = await request.post('/api/v1/auth/register').send(regBody);
if (r5.status !== 409 && r5.status !== 400) fail('duplicate register rejected', { status: r5.status, body: r5.body });
ok(`duplicate POST /auth/register → ${r5.status} (rejected)`);

// --- f. GET /api/v1/health ---
const r6 = await request.get('/api/v1/health');
if (r6.status !== 200) fail('GET /api/v1/health → 200', r6.body);
if (r6.body?.status !== 'ok') fail('GET /api/v1/health → { status: "ok" }', r6.body);
ok('GET /api/v1/health → 200 { status: "ok" }');

// --- DB sanity ---
const { default: User } = await import('../src/models/User.js');
const stored = await User.findOne({ email: regBody.email }).lean();
if (!stored) fail('User stored in MongoDB');
if (!stored.h3Cells?.res1 || !stored.h3Cells?.res9) fail('h3Cells populated across all resolutions', stored.h3Cells);
if (stored.location?.coordinates?.length !== 2) fail('location.coordinates stored', stored.location);
ok('MongoDB: User document persisted with h3Cells (res1..res9) and location.coordinates');

await mongoose.disconnect();
await mongod.stop();
console.log('\nALL CHECKS PASSED');
process.exit(0);
