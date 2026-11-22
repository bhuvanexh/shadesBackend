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

const session = await request('/auth/login', {
  method: 'POST',
  body: { email: 'admin.demo@shades.dev', password: 'ShadesDemo!2026' },
});
token = session.token;
assert.equal(session.user.role, 'admin');
await request('/globe?shade=mood&zoom=4&bbox=77.0,28.45,77.4,28.75', { status: 401 });
const demoUserIds = new Set();
let demoShadeCount = 0;
for (const shade of ['music', 'cinema', 'books', 'hobbies', 'mood']) {
  const clusters = await request('/globe?shade=' + shade + '&zoom=4&bbox=77.0,28.45,77.4,28.75', {
    auth: true,
  });
  assert(clusters.length > 0, 'Missing demo clusters for ' + shade);
  const people = clusters.filter((item) => item.userId);
  for (const cluster of clusters.filter((item) => !item.userId)) {
    const { lng, lat } = cluster.centroid;
    const bbox = [lng - 0.03, lat - 0.03, lng + 0.03, lat + 0.03].join(',');
    const closeUp = await request('/globe?shade=' + shade + '&zoom=5&bbox=' + bbox, { auth: true });
    people.push(...closeUp.filter((item) => item.userId));
  }
  const seenInShade = new Set();
  for (const cluster of people) {
    if (seenInShade.has(cluster.userId)) continue;
    seenInShade.add(cluster.userId);
    const person = await request('/globe/user/' + cluster.userId + '?shade=' + shade, {
      auth: true,
    });
    if (!person.user.locationPlaceName.endsWith('(demo)')) continue;
    demoUserIds.add(person.user._id);
    demoShadeCount++;
    assert(person.shade.labelPool.length > 0);
    assert(Object.keys(person.shade.data).length > 1);
    assert(!('embedding' in person.shade));
  }
}
assert.equal(demoUserIds.size, 10, 'Expected all ten demo people across the shades');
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
const personSession = await request('/auth/login', {
  method: 'POST',
  body: { email: 'demo.person.01@shades.dev', password: 'ShadesPeopleDemo!2026' },
});
assert.equal(personSession.user.role, 'user');
assert.equal(personSession.user.username, 'sana_sketches');
token = personSession.token;
await request('/events/admin/types', { auth: true, status: 403 });
console.log(
  'PASS: 24 public demo events, 8 types, ongoing/upcoming, privacy gates, admin login/access/edit, wishlist, interest, 10 demo people with 23 filled shades, and regular demo login with no admin access.',
);
