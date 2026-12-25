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
// Shade catalogue served from scripts/fixtures/catalog.json (real provider ids, no network).
process.env.CATALOG_PROVIDER_MOCK = 'true';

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
  'nightRadio',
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
    // Admins place events from venue search or a pin (no typed coordinates in the UI).
    place: {
      name: 'Test Cafe',
      address: '1 Test Lane, Connaught Place, New Delhi',
      area: 'Connaught Place',
      lng: 77.2167,
      lat: 28.6315,
      source: 'pin',
    },
    price: { kind: 'free' },
  });
if (eventRes.status !== 201) fail('admin publishes event', eventRes.body);
const listedEvents = await request.get('/api/v1/events');
if (!listedEvents.body.data.some((event) => event._id === eventRes.body.data._id))
  fail('public event list includes published event', listedEvents.body);
ok('Public event discovery returns published events');
const windows = await Promise.all(
  ['today', 'tomorrow', 'weekend'].map((w) => request.get(`/api/v1/events?window=${w}`)),
);
if (windows.some((r) => r.status !== 200)) fail('event windows answer 200', windows[0].body);
const deepLink = await request.get(`/api/v1/events/${eventRes.body.data._id}`);
if (deepLink.status !== 200 || deepLink.body.data.title !== 'Smoke test gathering')
  fail('GET /events/:id deep link', deepLink.body);
ok('Event windows (today / tomorrow / weekend) and GET /events/:id deep links');

// --- Organising groups (Phase 11): admin creates one, attaches it, the public page lists the event.
const groupRes = await request
  .post('/api/v1/groups/admin')
  .set('Authorization', `Bearer ${token}`)
  .send({
    name: 'Smoke Test Collective',
    description: 'Testing the group page',
    links: {
      instagram: '@smoke.collective',
      whatsapp: 'https://chat.whatsapp.com/AbCdEf1234567890',
    },
  });
if (groupRes.status !== 201) fail('admin creates an organising group', groupRes.body);
const attach = await request
  .patch(`/api/v1/events/admin/events/${eventRes.body.data._id}`)
  .set('Authorization', `Bearer ${token}`)
  .send({ group: groupRes.body.data._id });
if (attach.status !== 200) fail('admin attaches the group to the event', attach.body);
const groupPage = await request.get(`/api/v1/groups/${groupRes.body.data.slug}`);
if (
  groupPage.status !== 200 ||
  !groupPage.body.data.upcoming.some((e) => e.eventId === eventRes.body.data._id) ||
  groupPage.body.data.group.links.instagram !== 'smoke.collective'
)
  fail('GET /groups/:slug lists the group’s upcoming event', groupPage.body);
const withGroup = await request.get(`/api/v1/events/${eventRes.body.data._id}`);
if (withGroup.body.data.group?.slug !== groupRes.body.data.slug)
  fail('events carry their organising group', withGroup.body);
const typesRes = await request.get('/api/v1/events/types');
if (!typesRes.body.data.some((t) => t._id === typeRes.body.data._id && t.upcoming >= 1))
  fail('GET /events/types counts upcoming plans per type', typesRes.body);
ok('Organising groups: admin creates and attaches; public page and event summary; type counts');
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

// --- Event submissions (Phase 8, spec §13): Google users submit, admins approve ---
const eCfg = (await request.get('/api/v1/config')).body.data.features;
const sub = {
  title: 'Smoke submitted gig',
  type: typeRes.body.data._id,
  startsAt: new Date(Date.now() + 86_400_000).toISOString(),
  endsAt: new Date(Date.now() + 90_000_000).toISOString(),
  place: {
    name: 'Test Cafe',
    address: '1 Test Lane, Connaught Place, New Delhi',
    area: 'Connaught Place',
    lng: 77.2167,
    lat: 28.6315,
    source: 'pin',
  },
  price: { kind: 'free' },
  sourceUrl: 'https://example.com/gig',
};
if (eCfg.eventSubmissions) {
  const subRes = await request
    .post('/api/v1/events/submissions')
    .set('Authorization', `Bearer ${bobToken}`)
    .send(sub);
  if (subRes.status !== 201 || subRes.body.data.status !== 'draft')
    fail('a Google user submits an event (draft)', subRes.body);
  const queueRes = await request
    .get('/api/v1/events/admin/queue')
    .set('Authorization', `Bearer ${token}`);
  if (!queueRes.body.data.some((d) => d._id === subRes.body.data._id))
    fail('the submission waits in the admin queue', queueRes.body);
  const approveRes = await request
    .post(`/api/v1/events/admin/events/${subRes.body.data._id}/approve`)
    .set('Authorization', `Bearer ${token}`)
    .send({});
  if (approveRes.status !== 200 || approveRes.body.data.status !== 'published')
    fail('admin approves the submission', approveRes.body);
  const toldRes = await request
    .get('/api/v1/notifications')
    .set('Authorization', `Bearer ${bobToken}`);
  if (!toldRes.body.data.items.some((x) => x.type === 'submission_approved'))
    fail('the submitter is notified of approval', toldRes.body);
  ok('Submissions: Google user submits → admin queue → approved → submitter notified');
} else {
  const hidden = await request
    .post('/api/v1/events/submissions')
    .set('Authorization', `Bearer ${bobToken}`)
    .send(sub);
  if (hidden.status !== 404) fail('submissions hidden while the flag is off', hidden.body);
  ok('Submissions hidden while FEATURE_EVENT_SUBMISSIONS is off');
}

// Alice's token + id were saved by the earlier sign-up
const aliceToken = token;
const aliceId = r1.body.data.user._id;

// --- Shades v3: definitions, catalogue search, save, shared items, exact counts ---
const auth = (t) => ({ Authorization: `Bearer ${t}` });
const sDefs = await request.get('/api/v1/shades');
if (sDefs.status !== 200 || sDefs.body.data.shades.map((x) => x.id).join() !== 'music,film,books')
  fail('GET /shades → music, film, books', sDefs.body);
ok('GET /shades → Music, Film, Books (+ Other coming soon), public');

const search = async (token, kind, q) => {
  const r = await request
    .get(`/api/v1/catalog/search?kind=${kind}&q=${encodeURIComponent(q)}`)
    .set(auth(token));
  if (r.status !== 200 || !r.body.data.length) fail(`search ${kind} "${q}"`, r.body);
  return r.body.data[0];
};
const pick = (hit) => ({ provider: hit.provider, providerId: hit.providerId });
const prateek = await search(aliceToken, 'artist', 'prateek');
const bonIver = await search(aliceToken, 'artist', 'bon iver');
const holocene = await search(aliceToken, 'song', 'holocene');
ok(`GET /catalog/search → ${prateek.title}, ${bonIver.title}, ${holocene.title}`);

const sFill = await request
  .put('/api/v1/users/me/shades/music')
  .set(auth(aliceToken))
  .send({ lists: { artists: [pick(prateek), pick(bonIver)], songs: [pick(holocene)] } });
if (sFill.status !== 200 || sFill.body.data.itemCount !== 3)
  fail('PUT music shade → 200', sFill.body);
if (sFill.body.data.lists.artists[0].item.title !== prateek.title)
  fail('rank order kept', sFill.body.data);
ok('PUT /users/me/shades/music → 200 with ranked lists');

const bobFill = await request
  .put('/api/v1/users/me/shades/music')
  .set(auth(bobToken))
  .send({ lists: { artists: [pick(bonIver)] } });
if (bobFill.status !== 200) fail('Bob saves music → 200', bobFill.body);
const sMine = await request.get('/api/v1/users/me/shades').set(auth(bobToken));
if (sMine.status !== 200 || sMine.body.data[0].lists.artists[0].item.title !== bonIver.title)
  fail('GET /users/me/shades → Bob’s list', sMine.body);
// Phase 36: the welcome box after the first shade.
const bobWelcome = await request.get('/api/v1/users/me/shades/music/welcome').set(auth(bobToken));
if (bobWelcome.status !== 200 || !bobWelcome.body.data.taste?.line)
  fail('GET /users/me/shades/music/welcome → 200 with a taste line', bobWelcome.body);
ok(
  `GET /users/me/shades/music/welcome → shared pick ${bobWelcome.body.data.common?.item.title || 'none'}`,
);
const { default: CatalogItem } = await import('../src/models/CatalogItem.js');
const shared = await CatalogItem.findOne({ providerId: bonIver.providerId }).lean();
if (shared.userCount !== 2) fail('Bon Iver userCount === 2', shared);
const empty = await request
  .put('/api/v1/users/me/shades/books')
  .set(auth(bobToken))
  .send({ lists: {} });
if (empty.status !== 400) fail('saving an empty shade is refused', empty.body);
ok('Shared catalogue item counts both users (userCount 2); empty shade refused');

// --- Phase 12: local index search, popular, and the nightly reconcile of typed items ---
const local = await request
  .get('/api/v1/catalog/search?kind=artist&q=bon&source=local')
  .set(auth(bobToken));
if (local.status !== 200 || local.body.data[0]?.title !== bonIver.title)
  fail('local search finds a just-picked item', local.body);
const popular = await request.get('/api/v1/catalog/popular?kind=artist').set(auth(bobToken));
if (popular.status !== 200 || popular.body.data[0]?.title !== bonIver.title)
  fail('popular on Shades lists the most picked first', popular.body);
ok('GET /catalog/search?source=local and /catalog/popular → picked items, instantly');

// --- Phase 12d: admin "add by name" (Alice is the admin made above) ---
{
  const denied = await request
    .get('/api/v1/admin/catalog/lookup?kind=film&q=masaan')
    .set(auth(bobToken));
  if (denied.status !== 403) fail('add by name is admin only', denied.body);
  const found = await request
    .get('/api/v1/admin/catalog/lookup?kind=film&q=masaan')
    .set(auth(aliceToken));
  const film = found.body?.data?.results?.[0];
  if (found.status !== 200 || film?.title !== 'Masaan') fail('admin lookup by name', found.body);
  const added = await request
    .post('/api/v1/admin/catalog/add-by-name')
    .set(auth(aliceToken))
    .send({ kind: film.kind, provider: film.provider, providerId: film.providerId });
  if (added.status !== 200 || added.body.data.item.boost !== 1)
    fail('add by name adds the film, slightly boosted', added.body);
  const again = await request
    .post('/api/v1/admin/catalog/add-by-name')
    .set(auth(aliceToken))
    .send({ kind: film.kind, provider: film.provider, providerId: film.providerId });
  if (again.body.data.created !== false) fail('adding it again reports it exists', again.body);
  ok('Admin add by name: lookup, add (boost 1), repeat is a no-op; non-admin refused');
}
{
  const { resolveTyped, recountItems } = await import('../src/services/catalog/index.js');
  const { runReconcile } = await import('../src/services/catalog/reconcile.js');
  const { default: UserShade } = await import('../src/models/UserShade.js');
  const typed = await resolveTyped('artist', 'PRATEEK KUHAD!');
  const shade = await UserShade.create({
    userId: new mongoose.Types.ObjectId(),
    shade: 'music',
    lists: { artists: [{ itemId: typed._id, rank: 1, addedAt: new Date() }] },
    itemIds: [typed._id],
  });
  await recountItems([typed._id]);
  const result = await runReconcile({ mbBudget: 0 });
  const after = await UserShade.findById(shade._id).lean();
  const verified = await CatalogItem.findOne({ providerId: prateek.providerId }).lean();
  if (result.merged !== 1 || String(after.itemIds[0]) !== String(verified._id))
    fail('reconcile merges a typed item into the picked verified item', result);
  await UserShade.deleteOne({ _id: shade._id });
  await recountItems([verified._id, typed._id]);
  ok('Nightly reconcile: typed "PRATEEK KUHAD!" merged into the verified pick');
}

// --- GET /api/v1/people/* — the People globe (Phase 4). Public; nothing more precise than a
// dot's pos inside the ~1 km cell; the old v1 /globe is unmounted.
// Phase 23: the People endpoints need an account; the stats count stays public.
if ((await request.get('/api/v1/people/dots')).status !== 401)
  fail('GET /people/dots without an account → 401');
const sDots = await request.get('/api/v1/people/dots').set(auth(aliceToken));
if (sDots.status !== 200 || !Array.isArray(sDots.body.data.people))
  fail('GET /people/dots → 200', sDots.body);
const aliceRow = sDots.body.data.people.find((row) => row[1] === 'alice_42');
if (!aliceRow)
  fail(
    'alice (location + a shade) has a dot',
    sDots.body.data.people.map((r) => r[1]),
  );
if (/h3Cell|"location"|"lat"|"lng"|email/.test(JSON.stringify(sDots.body)))
  fail('dots payload carries no cells, coordinates or emails', sDots.body);
const sAreas = await request.get('/api/v1/people/areas?shade=music').set(auth(aliceToken));
if (sAreas.status !== 200 || !sAreas.body.data.areas.length)
  fail('GET /people/areas → 200', sAreas.body);
const sStats = await request.get('/api/v1/people/stats');
if (sStats.status !== 200 || sStats.body.data.dotsLit < 1)
  fail('GET /people/stats → 200', sStats.body);
if ((await request.get('/api/v1/globe')).status !== 404) fail('/globe is unmounted');
// Richer list rows for one shade (Phase 10): alice's #1 music items, with an account.
const sPicks = await request
  .get(`/api/v1/people/picks?shade=music&ids=${aliceRow[0]}`)
  .set(auth(aliceToken));
const alicePicks = sPicks.body.data?.people?.[aliceRow[0]]?.flat();
if (sPicks.status !== 200 || !alicePicks?.length)
  fail('GET /people/picks → 200 with alice’s music picks', sPicks.body);
if (
  (await request.get('/api/v1/people/picks?shade=all&ids=' + aliceRow[0]).set(auth(aliceToken)))
    .status !== 400
)
  fail('GET /people/picks?shade=all → 400');
ok(`GET /people/picks → 200 (${alicePicks.length} music title(s) for alice); shade=all → 400`);
// The person preview asks for cover URLs too (Phase 12b); everyone else's rows stay title-only.
const sPicksCovers = await request
  .get(`/api/v1/people/picks?shade=music&ids=${aliceRow[0]}&covers=1`)
  .set(auth(aliceToken));
if (sPicksCovers.status !== 200 || !sPicksCovers.body.data?.items?.length)
  fail('GET /people/picks?covers=1 → 200', sPicksCovers.body);
if (
  (
    await request
      .get(`/api/v1/people/picks?shade=music&ids=${aliceRow[0]}&covers=maybe`)
      .set(auth(aliceToken))
  ).status !== 400
)
  fail('GET /people/picks?covers=maybe → 400');
ok('GET /people/picks?covers=1 → 200; a bad covers value → 400');
// Phase 37: the stats panel. Alice and Bob both list Bon Iver.
const sTop = await request.get('/api/v1/people/top?shade=music').set(auth(aliceToken));
const sTopArtists = sTop.body.data?.lists?.find((l) => l.id === 'artists')?.items || [];
if (sTop.status !== 200 || !sTopArtists.some((i) => i.count >= 2))
  fail('GET /people/top?shade=music → 200 with a 2+ pick', sTop.body);
if ((await request.get('/api/v1/people/top?shade=music')).status !== 401)
  fail('GET /people/top without an account → 401');
const sByItem = await request
  .get(`/api/v1/people/by-item/${sTopArtists[0].id}`)
  .set(auth(aliceToken));
if (sByItem.status !== 200 || sByItem.body.data.people.length < 2)
  fail('GET /people/by-item/:id → 200 with the people who picked it', sByItem.body);
ok(
  `GET /people/top → ${sTopArtists[0].title} · ${sTopArtists[0].count}; /people/by-item lists them`,
);
ok(
  `GET /people/dots, /areas need an account (401 without), /stats is public (${sStats.body.data.dotsLit} dot(s) lit, ` +
    `${sAreas.body.data.areas.length} music area(s)); payload has pos only; /globe → 404`,
);

// --- Cards and link previews (Phase 6, spec §11) ---
const sOg = await request.get('/api/v1/cards/og/u/alice_42.jpg');
if (sOg.status !== 200 || sOg.headers['content-type'] !== 'image/jpeg')
  fail('OG image → JPEG', sOg.status);
const sPreview = await request.get('/u/alice_42');
if (!sPreview.text.includes('<meta property="og:title" content="@alice_42’s room on Shades" />'))
  fail('/u/:username carries og tags', sPreview.text.slice(0, 300));
const sMyCard = await request.get('/api/v1/cards/me/music.png').set(auth(aliceToken));
if (sMyCard.status !== 200 || sMyCard.headers['content-type'] !== 'image/png')
  fail('own shade card → PNG', sMyCard.status);
ok('Cards: OG image (JPEG), own shade card (PNG); /u/:username serves og tags');

// --- Base chat (Phase 7, spec §12): visitors read, accounts post ---
const sCfg = await request.get('/api/v1/config');
if (sCfg.body.data.features.baseChat) {
  const sPost = await request
    .post('/api/v1/base/messages')
    .set(auth(aliceToken))
    .send({ text: 'hello Base' });
  if (sPost.status !== 201) fail('an account can post in Base', sPost.body);
  const sRead = await request.get('/api/v1/base/messages');
  if (sRead.status !== 200 || sRead.body.data.items[0]?.text !== 'hello Base')
    fail('visitors can read Base', sRead.body);
  if ((await request.post('/api/v1/base/messages').send({ text: 'x' })).status !== 401)
    fail('visitors cannot post');
  ok('Base: account posts, visitor reads, visitor cannot post');
} else {
  if ((await request.get('/api/v1/base/messages')).status !== 404)
    fail('/base hidden while the flag is off');
  ok('Base hidden while FEATURE_BASE_CHAT is off');
}

// --- Fist bumps (Phase 5, spec §9): Alice (admin, Google) → Bob (upgraded to Google) ---
const sNoSocial = await request
  .post('/api/v1/fistbumps')
  .set(auth(aliceToken))
  .send({ toUserId: bobId });
if (sNoSocial.status !== 400 || sNoSocial.body.code !== 'SOCIALS_REQUIRED')
  fail('the first fist bump needs a social', sNoSocial.body);
await request
  .patch('/api/v1/users/me')
  .set(auth(aliceToken))
  .send({ socials: { instagram: 'alice_42' } });
await request
  .patch('/api/v1/users/me')
  .set(auth(bobToken))
  .send({ socials: { x: 'bob_99' } });
const sBump = await request
  .post('/api/v1/fistbumps')
  .set(auth(aliceToken))
  .send({ toUserId: bobId, note: 'loved your music picks' });
if (sBump.status !== 201 || sBump.body.data.status !== 'pending')
  fail('send fist bump → 201', sBump.body);
const bumpId = sBump.body.data.bump._id;
const sAgain = await request
  .post('/api/v1/fistbumps')
  .set(auth(aliceToken))
  .send({ toUserId: bobId });
if (sAgain.status !== 409) fail('a second bump while one is waiting → 409', sAgain.body);
ok('POST /fistbumps → 201 (needs a social first; one waiting bump per pair)');

const sInc = await request.get('/api/v1/fistbumps/incoming').set(auth(bobToken));
if (
  sInc.status !== 200 ||
  sInc.body.data.length !== 1 ||
  sInc.body.data[0].note !== 'loved your music picks'
)
  fail('Bob has 1 incoming bump with the note', sInc.body);
const sBell = await request.get('/api/v1/notifications').set(auth(bobToken));
if (
  sBell.status !== 200 ||
  sBell.body.data.unread < 1 ||
  sBell.body.data.items[0].type !== 'bump_received'
)
  fail('Bob is notified', sBell.body);
ok('GET /fistbumps/incoming + /notifications → Bob sees the bump (unread bell)');

const sBefore = await request.get('/api/v1/users/bob_99').set(auth(aliceToken));
if (sBefore.body.data?.socials) fail('no socials before accepting', sBefore.body.data);
const sAcc = await request.post(`/api/v1/fistbumps/${bumpId}/accept`).set(auth(bobToken));
if (sAcc.status !== 200 || sAcc.body.data.status !== 'accepted') fail('accept → 200', sAcc.body);
const sAfter = await request.get('/api/v1/users/bob_99').set(auth(aliceToken));
const sConns = await request.get('/api/v1/connections').set(auth(bobToken));
if (
  sAfter.body.data?.socials?.x !== 'bob_99' ||
  sConns.body.data[0]?.user?.socials?.instagram !== 'alice_42'
)
  fail('both see socials once connected', { alice: sAfter.body.data, bob: sConns.body.data });
ok('POST /fistbumps/:id/accept → connected; socials visible both ways');

// 1:1 chat stays behind the chat1to1 flag (off by default).
const sChat = await request.get('/api/v1/conversations').set(auth(aliceToken));
if (sChat.status !== 404) fail('/conversations → 404 while chat1to1 is off', sChat.body);
ok('1:1 chat routes are hidden while FEATURE_CHAT_1TO1 is off');

// --- Parked AI Match is unmounted (DECISIONS, Phase 2) ---
const sMatch = await request.post('/api/v1/matching/music').set(auth(aliceToken));
if (sMatch.status !== 404) fail('POST /matching/music → 404 (unmounted)', sMatch.body);
ok('Parked /matching and /feed routes are unmounted');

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

// --- Admin console (Phase 9, spec §14): board, reports, ban/unban, audit log, charts ---
const board = await request.get('/api/v1/admin/board').set(auth(aliceToken));
if (board.status !== 200 || typeof board.body.data.dots.total !== 'number')
  fail('admin launch board', board.body);
if ((await request.get('/api/v1/admin/board').set(auth(bobToken))).status !== 403)
  fail('launch board needs the admin role');
const reports = await request.get('/api/v1/admin/reports').set(auth(aliceToken));
if (!reports.body.data.items.some((r) => r.target?.username === 'bob_99'))
  fail('the report shows in the admin queue with its target', reports.body);
await request
  .post(`/api/v1/admin/users/${bobId}/ban`)
  .set(auth(aliceToken))
  .send({ reason: 'smoke' });
const banned = await request.get('/api/v1/users/me').set(auth(bobToken));
if (banned.status !== 401 || banned.body.code !== 'ACCOUNT_SUSPENDED')
  fail('a banned token is refused with ACCOUNT_SUSPENDED', banned.body);
await request.delete(`/api/v1/admin/users/${bobId}/ban`).set(auth(aliceToken));
if ((await request.get('/api/v1/users/me').set(auth(bobToken))).status !== 200)
  fail('unban restores the account');
await new Promise((resolve) => setTimeout(resolve, 200)); // audit rows are written after the response
const audit = await request.get('/api/v1/admin/audit?q=ban').set(auth(aliceToken));
if (audit.body.data.items.length < 2) fail('ban and unban are in the audit log', audit.body);
const charts = await request.get('/api/v1/admin/charts').set(auth(aliceToken));
if (charts.status !== 200 || charts.body.data.minPeople !== 3) fail('chart options', charts.body);
ok('Admin: launch board, reports, ban → suspended → unban, audit log, charts (>= 3 people)');

// --- Deleting an account stops its picks counting ---
await request.delete('/api/v1/users/me').set(auth(bobToken));
const afterDelete = await CatalogItem.findOne({ providerId: bonIver.providerId }).lean();
if (afterDelete.userCount !== 1)
  fail('Bon Iver userCount back to 1 after Bob deletes his account', afterDelete);
ok('Account deletion recounts catalogue items');

console.log('\nALL CHECKS PASSED');
process.exit(0);
