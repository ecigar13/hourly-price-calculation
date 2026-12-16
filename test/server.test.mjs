import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import { buildServer } from '../server.mjs';

const id = '23c09a78-1b6d-49f1-8b13-2ee38b2b9fb0';
const openStay = {
  room: '302', room_type: 'double', time_in: '2026-12-16T16:30:00.000Z',
  time_out: null, surcharge: 10000, notes: 'Drinks',
};

async function start(t, options) {
  const server = buildServer(options);
  t.after(() => new Promise((resolve) => server.close(resolve)));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return `http://127.0.0.1:${server.address().port}`;
}

test('sign-in, saving an open stay, and checking out use the user token and editable fields only', async (t) => {
  const calls = [];
  const base = await start(t, {
    url: 'https://example.supabase.co', key: 'sb_publishable_test',
    request: async (url, options) => {
      calls.push({ url, ...options });
      if (url.pathname.startsWith('/auth/')) return Response.json({ access_token: 'test.jwt', refresh_token: 'unused' });
      if (options.method === 'GET') return Response.json(url.searchParams.get('time_out') === 'is.null' ? [{ id, ...openStay }] : []);
      return Response.json([{ id, ...JSON.parse(options.body), total_price: options.method === 'PATCH' ? 180000 : null }]);
    },
  });
  const json = { 'Content-Type': 'application/json' };
  const signIn = await fetch(`${base}/api/sign-in`, {
    method: 'POST', headers: json, body: JSON.stringify({ email: 'staff@example.com', password: 'test-only' }),
  });
  assert.deepEqual(await signIn.json(), { token: 'test.jwt' });
  assert.equal(calls[0].url.searchParams.get('grant_type'), 'password');
  assert.equal(calls[0].headers.apikey, 'sb_publishable_test');
  const headers = { ...json, Authorization: 'Bearer test.jwt' };
  const create = await fetch(`${base}/api/stays`, {
    method: 'POST', headers, body: JSON.stringify({ ...openStay, total_price: 1, user_id: id }),
  });
  assert.equal(create.status, 201);
  assert.equal((await create.json()).total_price, null);
  assert.deepEqual(JSON.parse(calls[1].body), openStay);
  assert.equal(calls[1].headers.Prefer, 'return=representation');
  const history = await fetch(`${base}/api/stays`, { headers });
  assert.deepEqual(await history.json(), [{ id, ...openStay }]);
  const checkout = await fetch(`${base}/api/stays/${id}`, {
    method: 'PATCH', headers, body: JSON.stringify({ ...openStay, time_out: '2026-12-16T17:45:00.000Z' }),
  });
  assert.equal(checkout.status, 200);
  assert.equal((await checkout.json()).total_price, 180000);
  assert.equal(calls.at(-1).url.searchParams.get('id'), `eq.${id}`);
  assert.ok(calls.slice(1).every((call) => call.headers.Authorization === 'Bearer test.jwt'));
});

test('preview assets work without Supabase and invalid writes do not reach the database', async (t) => {
  const base = await start(t);
  assert.match(await (await fetch(base)).text(), /Hourly Price Calculation/);
  assert.equal((await fetch(`${base}/api/stays`)).status, 401);
  const bad = await fetch(`${base}/api/stays`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test.jwt' },
    body: JSON.stringify({ ...openStay, time_out: '2026-12-16T16:29:00.000Z' }),
  });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /before check-in/);
  const unconfigured = await fetch(`${base}/api/sign-in`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'staff@example.com', password: 'test-only' }),
  });
  assert.equal(unconfigured.status, 503);
  assert.equal((await fetch(base, { headers: { Origin: 'https://example.com' } })).status, 403);
});
