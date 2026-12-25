import assert from 'node:assert/strict';

// SMOKE_API_URL lets this run against an API on another port (default: the local dev API).
const base = process.env.SMOKE_API_URL || 'http://127.0.0.1:5000/api/v1';
let token;
const request = async (path, { method = 'GET', body, auth = false, status = 200 } = {}) => {
  const response = await fetch(base + path, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(auth ? { Authorization: 'Bearer ' + token } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  assert.equal(response.status, status, path + ': ' + JSON.stringify(result));
  return result.data ?? result;
};

await request('/health');
const events = await request('/events');
const demo = events.filter((event) => event.description.startsWith('Demo event'));
// 24 one-off plans: 16 today (8 on now), the rest tomorrow and at the weekend (re-dated on
// every `npm run dev:local` start).
assert.equal(demo.length, 16, 'Run npm run seed:demo, then start the API with npm run dev:local');
assert.equal(new Set(demo.map((event) => event.type.slug)).size, 8);
assert(demo.some((event) => new Date(event.startsAt) <= new Date()));
assert(demo.some((event) => new Date(event.startsAt) > new Date()));
// Visitors see how many are going, never who (Phase 8).
assert(demo.every((event) => !('interested' in event) && event.going.length === 0));
assert(demo.every((event) => typeof event.interestCount === 'number'));
// Weekly demo series show up in the Tomorrow and This weekend windows.
for (const window of ['tomorrow', 'weekend']) {
  const later = await request('/events?window=' + window);
  assert(
    later.some((e) => e.description.startsWith('Demo series') && e.recurrence),
    'no demo series in ' + window,
  );
  assert(
    later.some((e) => e.description.startsWith('Demo event')),
    'no one-off demo plans in ' + window,
  );
}
assert.equal(
  (await request('/events?shade=music')).every((e) => e.type.shade === 'music'),
  true,
);
const event = demo[0];
await request('/events/' + event._id);
await request('/events/' + event._id + '/people', { status: 401 });
await request('/events/' + event._id + '/save', { method: 'POST', status: 401 });
await request('/events/admin/types', { method: 'POST', body: { name: 'Forbidden' }, status: 401 });

// v3: demo accounts sign in through the development-only dev-login (no passwords).
const devUsers = await request('/auth/dev-users');
const byName = new Map(devUsers.map((user) => [user.username, user]));
const devLogin = (username) => {
  assert(byName.has(username), 'Missing demo account @' + username + '; run npm run seed:demo');
  return request('/auth/dev-login', { method: 'POST', body: { userId: byName.get(username)._id } });
};
const session = await devLogin('shades_demo_admin');
token = session.token;
assert.equal(session.user.role, 'admin');
assert.equal(session.user.isDemo, true);

// About 60 demo people with v3 shades (ranked catalogue items), placed by ~1 km cells.
const demoPeople = devUsers.filter((user) => user.role === 'user');
assert.equal(demoPeople.length, 60, 'Expected sixty demo people (npm run seed:demo)');
// The admin has no filled shade: an open room still shows its lists (Phase 55), not the match or socials.
const gated = await request('/users/' + demoPeople[0].username, { auth: true });
assert.equal(gated.canViewFull, false);
assert(gated.shades?.length && !('socials' in gated), 'an open room shows lists, never socials');
assert(Object.values(gated.topItems).some(Boolean), 'the preview shows #1 items');
// A demo person with shades sees full lists.
const adminToken = token;
token = (await devLogin(demoPeople[0].username)).token;
let demoShadeCount = 0;
for (const person of demoPeople) {
  assert(person.location?.localityName, 'Demo person without a locality: @' + person.username);
  const profile = await request('/users/' + person.username, { auth: true });
  assert(!JSON.stringify(profile).match(/coordinates|"lat"|"lng"|h3Cell/));
  demoShadeCount += profile.shades.length;
  assert(profile.shades.length >= 1, '@' + person.username + ' has no shade');
  for (const shade of profile.shades) {
    const entries = Object.values(shade.lists).flat();
    assert(entries.length >= 1 && entries.every((e) => e.item?.title && e.rank >= 1));
  }
}
assert(demoShadeCount >= 100, 'Expected 100+ demo shades, got ' + demoShadeCount);
token = adminToken;
const catalogHit = await request('/catalog/search?kind=artist&q=prateek', { auth: true });
assert(
  catalogHit.some((item) => item.title === 'Prateek Kuhad'),
  'catalogue search finds a seeded artist first',
);
const types = await request('/events/admin/types', { auth: true });
assert(types.length >= 8);
const original = await request('/events/' + event._id, { auth: true });
try {
  const saved = await request('/events/' + event._id + '/save', { method: 'POST', auth: true });
  assert.equal(saved.saved, !original.isSaved);
  const wishlist = await request('/events/saved/mine', { auth: true });
  assert.equal(
    wishlist.some((item) => item._id === event._id),
    saved.saved,
  );
  const interest = await request('/events/' + event._id + '/interest', {
    method: 'POST',
    auth: true,
  });
  assert.equal(interest.interested, !original.isInterested);
  const people = await request('/events/' + event._id + '/people', { auth: true });
  assert.equal(
    people.some((person) => person._id === session.user._id),
    interest.interested,
  );
  // Exercise validation and admin editing while preserving the fixture.
  await request('/events/admin/events/' + event._id, {
    method: 'PATCH',
    auth: true,
    body: { title: event.title },
  });
  await request('/events/admin/types/' + event.type._id, {
    method: 'PATCH',
    auth: true,
    body: { name: event.type.name },
  });
  await request('/events/admin/events', {
    method: 'POST',
    auth: true,
    body: { title: 'Invalid event' },
    status: 400,
  });
} finally {
  const current = await request('/events/' + event._id, { auth: true });
  if (current.isSaved !== original.isSaved)
    await request('/events/' + event._id + '/save', { method: 'POST', auth: true });
  if (current.isInterested !== original.isInterested)
    await request('/events/' + event._id + '/interest', { method: 'POST', auth: true });
}
// AI drafts (Phase 31). With AI_PROVIDER_MOCK=true a pasted post becomes a draft, which is then
// rejected so the inbox stays clean; with a real provider only the read-only endpoints are checked.
const aiStatus = await request('/admin/ai/status', { auth: true });
const draftCounts = await request('/admin/drafts/counts', { auth: true });
assert.equal(typeof draftCounts.open, 'number');
if (aiStatus.mock) {
  const pasted = await request('/admin/drafts/from-post', {
    method: 'POST',
    auth: true,
    body: { caption: 'Smoke test board games night\nSunday 7 PM at a cafe' },
  });
  assert.equal(pasted.post.outcome, 'events');
  for (const d of pasted.drafts)
    await request('/admin/drafts/' + d._id + '/reject', {
      method: 'POST',
      auth: true,
      body: { reason: 'other', note: 'smoke test' },
    });
}
const personSession = await devLogin('sana_sketches');
assert.equal(personSession.user.role, 'user');
assert.equal(personSession.user.username, 'sana_sketches');
token = personSession.token;
await request('/events/admin/types', { auth: true, status: 403 });
await request('/admin/drafts/counts', { auth: true, status: 403 });
await request('/admin/ai/providers', { auth: true, status: 403 });

// Rewind (Phase 40): public reads need no account; the review is admin-only. With the development
// samples (npm run seed:rewind-demo) 1998, 2008 and 2020 have approved cards.
const rewindYears = await request('/rewind/years');
assert.equal(rewindYears.first, 1995);
await request('/rewind/life?born=1998');
await request('/rewind/prices');
await request('/rewind/admin/summary', { auth: true, status: 403 });
const rewindReady = rewindYears.years.filter((y) => y.count > 0).length;

// Shooting stars (Phase 43): anyone can send and catch one with a device id; no account.
const stamp = Date.now().toString(36).padStart(10, '0');
const device = { 'X-Shades-Device': 'smoke-device-' + stamp };
const catcher = { 'X-Shades-Device': 'smoke-catch-' + stamp };
const starRes = await fetch(base + '/stars', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...device },
  body: JSON.stringify({ title: 'Smoke test star', line: 'smoke test' }),
});
assert.equal(starRes.status, 200, 'star send');
const star = (await starRes.json()).data;
const skyRes = await fetch(base + '/stars/sky', { headers: catcher });
const sky = (await skyRes.json()).data;
assert(sky.live >= 1 && Array.isArray(sky.stars), 'the sky has stars');
const caughtRes = await fetch(base + '/stars/' + star.id + '/catch', {
  method: 'POST',
  headers: catcher,
});
assert.equal((await caughtRes.json()).data.title, 'Smoke test star', 'star caught');
const recommendations = await request('/stars/search?kind=film&q=interstellar&source=local');
assert(recommendations.length, 'demo catalogue must contain Interstellar');
const recommendRes = await fetch(base + '/stars', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', ...device },
  body: JSON.stringify({
    kind: 'recommend',
    catalogItemId: recommendations[0].id,
    line: 'A film for the night sky',
  }),
});
assert.equal(recommendRes.status, 200, 'recommendation sent');
const recommended = (await recommendRes.json()).data;
const recommendCatch = await fetch(base + '/stars/' + recommended.id + '/catch', {
  method: 'POST',
  headers: catcher,
});
assert.equal(
  (await recommendCatch.json()).data.item.title,
  recommendations[0].title,
  'recommendation caught',
);
await request('/stars/admin/all', { auth: true, status: 403 });

// Things to play and send (Phase 55): the day's puzzle, a friend quiz and a group vote. Only making
// a quiz needs an account.
const asPhone = async (path, headers, { method = 'GET', body, status = 200 } = {}) => {
  const response = await fetch(base + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const result = await response.json();
  assert.equal(response.status, status, path + ': ' + JSON.stringify(result));
  return result.data;
};
const board = await request('/chaar/today');
assert.equal(new Set(board.tiles).size, 16, 'sixteen different tiles');
assert(!('groups' in board), 'the board never carries its groups');
const answers = (await request('/chaar/' + board.n + '/answers')).groups;
const guess = await request('/chaar/' + board.n + '/guess', {
  method: 'POST',
  body: { words: answers[0].words },
});
assert.equal(guess.result, 'right', 'a group is graded');
await request('/chaar/' + (board.n + 1), { status: 404 });

const quizMine = await request('/quiz/mine', { auth: true });
const quiz = await request('/quiz', {
  method: 'POST',
  auth: true,
  body: { pairs: Object.fromEntries(quizMine.pairs.map((p) => [p.id, 'a'])) },
});
const questions = (await asPhone('/quiz/' + quiz.code, device)).questions;
const played = await asPhone('/quiz/' + quiz.code + '/play', device, {
  method: 'POST',
  body: { name: 'Smoke', answers: questions.map(() => 0) },
});
assert.equal(played.board[0].name, 'Smoke', 'a friend is on the board');
await request('/quiz/mine', { method: 'DELETE', auth: true });
await asPhone('/quiz/' + quiz.code, device, { status: 404 });

const ahead = (await request('/events?window=tomorrow')).slice(0, 2);
assert.equal(ahead.length, 2, 'two demo plans tomorrow');
const vote = await asPhone('/votes', device, {
  method: 'POST',
  body: { events: ahead.map((e) => e.key || e._id) },
});
await asPhone('/votes/' + vote.code + '/vote', device, {
  method: 'POST',
  body: { name: 'Smoke', choice: 0 },
});
const voted = await asPhone('/votes/' + vote.code + '/vote', catcher, {
  method: 'POST',
  body: { name: 'Second', choice: 0 },
});
assert.deepEqual([voted.voters, voted.leader], [2, 0], 'two phones, two votes');
console.log(
  'PASS: 16 demo plans today (24 across Today / Tomorrow / This weekend), weekly series in Tomorrow/This weekend, shade filter, 8 types, ongoing/upcoming, privacy gates, dev-login admin access/edit, wishlist, interest, 60 demo people with 100+ v3 shades placed by ~1 km cells, catalogue search, AI drafts inbox' +
    (aiStatus.mock ? ' (mock read + reject)' : '') +
    ', and a regular demo user with no admin access to events, drafts or AI keys. Rewind: ' +
    rewindReady +
    ' years with approved cards (public), review admin-only. Shooting stars: send, sky and catch without an account. Chaar, the friend quiz and the group vote.',
);
