import assert from 'node:assert/strict';

const base = 'http://127.0.0.1:5000/api/v1';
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
assert.equal(demo.length, 24, 'Refresh the local demo first with npm run seed:demo');
assert.equal(new Set(demo.map((event) => event.type.slug)).size, 8);
assert(demo.some((event) => new Date(event.startsAt) <= new Date()));
assert(demo.some((event) => new Date(event.startsAt) > new Date()));
assert(demo.every((event) => !('interested' in event) && !('interestCount' in event)));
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

// Ten demo people with 23 filled shades, each placed by a ~1 km cell (never coordinates).
const demoPeople = devUsers.filter((user) => user.role === 'user');
assert.equal(demoPeople.length, 10, 'Expected ten demo people');
let demoShadeCount = 0;
for (const person of demoPeople) {
  assert(person.location?.localityName, 'Demo person without a locality: @' + person.username);
  const profile = await request('/users/' + person.username, { auth: true });
  assert(!JSON.stringify(profile).match(/coordinates|"lat"|"lng"|h3Cell/));
  demoShadeCount += profile.shades.length;
  for (const shade of profile.shades) assert(shade.labelPool.length > 0);
}
assert.equal(demoShadeCount, 23, 'Expected all twenty-three demo shades');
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
const personSession = await devLogin('sana_sketches');
assert.equal(personSession.user.role, 'user');
assert.equal(personSession.user.username, 'sana_sketches');
token = personSession.token;
await request('/events/admin/types', { auth: true, status: 403 });
console.log(
  'PASS: 24 public demo events, 8 types, ongoing/upcoming, privacy gates, dev-login admin access/edit, wishlist, interest, 10 demo people with 23 filled shades placed by ~1 km cells, and a regular demo user with no admin access.',
);
