import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { hashSecret, newRecoveryCode, newTotpSecret, normalizeRecoveryCode, totpCode, totpStep } from '../auth.mjs';
import { openDatabase } from '../db.mjs';
import { createLogger } from '../log.mjs';
import { buildServer, reportCsv } from '../server.mjs';

const openStay = { room: '302', time_in: '2026-12-16T16:30:00.000Z', time_out: null, surcharge: 10000, notes: 'Drinks' };
const json = { 'Content-Type': 'application/json' };
const startTime = Date.parse('2026-12-16T18:00:00.000Z');

async function listen(t, store, clock, extra = {}) {
  const logger = createLogger(null, { now: () => clock.now });
  const server = buildServer({ store, clock: () => clock.now, logger, version: '9.9.9', ...extra });
  t.after(() => new Promise((resolve) => server.close(() => { store.close(); resolve(); })));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (path, { method = 'GET', headers = {}, body } = {}) => {
    const response = await fetch(`${base}${path}`, { method, headers: body ? { ...json, ...headers } : headers, body: body && JSON.stringify(body) });
    const type = response.headers.get('content-type') ?? '';
    return { status: response.status, body: type.startsWith('application/json') ? await response.json()
      : new TextDecoder('utf-8', { ignoreBOM: true }).decode(await response.arrayBuffer()) };
  };
  return { base, call, logger };
}

async function start(t, { now = startTime } = {}) {
  const clock = { now };
  const store = openDatabase(':memory:', { now: () => new Date(clock.now) });
  const secret = newTotpSecret();
  const recovery = newRecoveryCode();
  const owner = store.bootstrapAdmin('Owner', { pin: '111111', totpSecret: secret, totpStep: 0, recoveryHash: hashSecret(normalizeRecoveryCode(recovery)) });
  store.addStaff('Lan', '123456', owner.id);
  store.addStaff('Minh', '654321', owner.id);
  for (const [number, type] of [['101', 'single'], ['103', 'single'], ['302', 'double'], ['402', 'double']]) store.addRoom(number, type, owner.id);
  const api = await listen(t, store, clock);
  const code = () => totpCode(secret, totpStep(clock.now));
  const auth = (token) => ({ Authorization: `Bearer ${token}` });
  const employee = async (name, pin) => auth((await api.call('/api/sign-in', { method: 'POST', body: { name, pin } })).body.token);
  const manager = async () => {
    clock.now += 30_000;
    const result = await api.call('/api/sign-in', { method: 'POST', body: { name: 'Owner', pin: '111111', code: code() } });
    assert.equal(result.status, 200);
    return auth(result.body.token);
  };
  return { ...api, store, clock, secret, recovery, code, employee, manager };
}

test('the browser can load the shared rates module as JavaScript before sign-in', async (t) => {
  const { base } = await listen(t, openDatabase(':memory:'), { now: startTime });
  const response = await fetch(`${base}/rates.mjs`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/javascript\b/);
  assert.match(await response.text(), /export function rateAt\(/);
});

test('first run: the manager account is created only after the authenticator and recovery code steps', async (t) => {
  const clock = { now: startTime };
  const store = openDatabase(':memory:', { now: () => new Date(clock.now) });
  const { call } = await listen(t, store, clock);
  assert.deepEqual((await call('/api/staff')).body, { names: [], manager: null, setup: true, hotel: { name: '', address: '' } });
  assert.equal((await call('/api/setup/start', { method: 'POST', body: { name: 'Owner', pin: '1234' } })).body.code, 'PIN_FORMAT');

  const started = (await call('/api/setup/start', { method: 'POST', body: { name: 'Owner', pin: '111111' } })).body;
  assert.match(started.secret, /^[A-Z2-7]{32}$/);
  assert.match(started.uri, /^otpauth:\/\/totp\//);
  assert.ok(started.qr.length >= 21 && started.qr.every((row) => /^[01]+$/.test(row)));
  assert.equal((await call('/api/enroll/finish', { method: 'POST', body: { token: started.token } })).body.code, 'BAD_CODE');
  assert.equal((await call('/api/staff')).body.setup, true);
  assert.equal((await call('/api/enroll/verify', { method: 'POST', body: { token: started.token, code: '000000' } })).body.code, 'BAD_CODE');

  const code = totpCode(started.secret, totpStep(clock.now));
  const verified = await call('/api/enroll/verify', { method: 'POST', body: { token: started.token, code } });
  assert.match(verified.body.recovery_code, /^[A-Z2-9]{5}(-[A-Z2-9]{5}){3}$/);
  const finished = await call('/api/enroll/finish', { method: 'POST', body: { token: started.token } });
  assert.equal(finished.status, 200);
  assert.equal(finished.body.admin, true);
  assert.equal(finished.body.expiresAt, clock.now + 5 * 60_000);
  assert.deepEqual((await call('/api/staff')).body, { names: ['Owner'], manager: 'Owner', setup: false, hotel: { name: '', address: '' } });
  assert.equal((await call('/api/setup/start', { method: 'POST', body: { name: 'Other', pin: '222222' } })).status, 409);

  const signIn = (body) => call('/api/sign-in', { method: 'POST', body: { name: 'Owner', pin: '111111', ...body } });
  assert.equal((await signIn({ code })).status, 401, 'the code used during setup cannot be reused');
  assert.equal((await signIn({})).status, 401);
  clock.now += 30_000;
  assert.equal((await signIn({ code: totpCode(started.secret, totpStep(clock.now)) })).status, 200);
  const flags = store.flags().items;
  assert.deepEqual(flags.map((flag) => flag.action), ['manager_created']);
});

test('setup and recovery steps expire and limit wrong codes', async (t) => {
  const clock = { now: startTime };
  const { call } = await listen(t, openDatabase(':memory:'), clock);
  const begin = async () => (await call('/api/setup/start', { method: 'POST', body: { name: 'Owner', pin: '111111' } })).body.token;
  const first = await begin();
  for (let attempt = 1; attempt < 5; attempt++) {
    assert.equal((await call('/api/enroll/verify', { method: 'POST', body: { token: first, code: '000000' } })).body.code, 'BAD_CODE');
  }
  assert.equal((await call('/api/enroll/verify', { method: 'POST', body: { token: first, code: '000000' } })).status, 429);
  assert.equal((await call('/api/enroll/verify', { method: 'POST', body: { token: first, code: '000000' } })).status, 410);
  const second = await begin();
  clock.now += 15 * 60_000;
  assert.equal((await call('/api/enroll/verify', { method: 'POST', body: { token: second, code: '000000' } })).status, 410);
});

test('the recovery code replaces a forgotten manager PIN, the authenticator and the recovery code itself', async (t) => {
  const { call, recovery, store, clock } = await start(t);
  assert.equal((await call('/api/recover/start', { method: 'POST', body: { name: 'Owner', recovery_code: newRecoveryCode() } })).body.code, 'WRONG_RECOVERY');
  assert.equal((await call('/api/recover/start', { method: 'POST', body: { name: 'Lan', recovery_code: recovery } })).body.code, 'WRONG_RECOVERY');
  const started = (await call('/api/recover/start', { method: 'POST', body: { name: 'owner', recovery_code: recovery.toLowerCase() } })).body;
  assert.equal(started.need_pin, true);
  const code = totpCode(started.secret, totpStep(clock.now));
  assert.equal((await call('/api/enroll/verify', { method: 'POST', body: { token: started.token, code } })).body.code, 'PIN_FORMAT');
  const { recovery_code: next } = (await call('/api/enroll/verify', { method: 'POST', body: { token: started.token, code, pin: '999999' } })).body;
  assert.equal((await call('/api/enroll/finish', { method: 'POST', body: { token: started.token } })).status, 200);

  clock.now += 30_000;
  const fresh = totpCode(started.secret, totpStep(clock.now));
  assert.equal((await call('/api/sign-in', { method: 'POST', body: { name: 'Owner', pin: '111111', code: fresh } })).status, 401);
  assert.equal((await call('/api/sign-in', { method: 'POST', body: { name: 'Owner', pin: '999999', code: fresh } })).status, 200);
  assert.equal((await call('/api/recover/start', { method: 'POST', body: { name: 'Owner', recovery_code: recovery } })).status, 400);
  assert.equal((await call('/api/recover/start', { method: 'POST', body: { name: 'Owner', recovery_code: next } })).status, 200);
  const flag = store.flags().items.find((item) => item.action === 'manager_recovered');
  assert.deepEqual([flag.risk, flag.reasons], ['high', ['manager_recovered']]);
});

test('a manager without an authenticator must add one at sign-in, and wrong attempts lock the name', async (t) => {
  const clock = { now: startTime };
  const store = openDatabase(':memory:');
  store.bootstrapAdmin('Owner', { pin: '111111', source: 'cli' });
  const { call } = await listen(t, store, clock);
  for (let attempt = 0; attempt < 5; attempt++) {
    assert.equal((await call('/api/sign-in', { method: 'POST', body: { name: 'Owner', pin: '000000' } })).status, 401);
  }
  assert.equal((await call('/api/sign-in', { method: 'POST', body: { name: ' OWNER ', pin: '111111' } })).status, 429);
  clock.now += 5 * 60_000 + 1;
  const { enroll } = (await call('/api/sign-in', { method: 'POST', body: { name: 'Owner', pin: '111111' } })).body;
  const stale = (await call('/api/sign-in', { method: 'POST', body: { name: 'Owner', pin: '111111' } })).body.enroll;
  assert.equal(enroll.need_pin, false);
  await call('/api/enroll/verify', { method: 'POST', body: { token: enroll.token, code: totpCode(enroll.secret, totpStep(clock.now)) } });
  await call('/api/enroll/verify', { method: 'POST', body: { token: stale.token, code: totpCode(stale.secret, totpStep(clock.now)) } });
  const session = await call('/api/enroll/finish', { method: 'POST', body: { token: enroll.token } });
  assert.equal(session.body.admin, true);
  assert.equal((await call('/api/enroll/finish', { method: 'POST', body: { token: stale.token } })).status, 410, 'a second pending enrollment cannot replace the new authenticator');
  assert.equal((await call('/api/sign-in', { method: 'POST', body: { name: 'Owner', pin: '111111' } })).status, 401);
});

test('rooms come from the list, two open stays in one room are refused, and room status follows stays', async (t) => {
  const { call, employee, manager } = await start(t);
  const lan = await employee('Lan', '123456');
  const created = await call('/api/stays', { method: 'POST', headers: lan, body: { ...openStay, room: ' 302 ', total_price: 1 } });
  assert.equal(created.status, 201);
  assert.deepEqual([created.body.room, created.body.room_type, created.body.total_price, created.body.created_by], ['302', 'double', null, 'Lan']);
  assert.equal((await call('/api/stays', { method: 'POST', headers: lan, body: openStay })).body.code, 'ROOM_OCCUPIED');
  assert.equal((await call('/api/stays', { method: 'POST', headers: lan, body: { ...openStay, room: '999' } })).body.code, 'ROOM_UNKNOWN');

  const rooms = (await call('/api/rooms', { headers: lan })).body;
  assert.deepEqual(rooms.map((room) => [room.number, Boolean(room.stay)]), [['101', false], ['103', false], ['302', true], ['402', false]]);
  assert.equal(rooms[2].stay.created_by, 'Lan');
  assert.equal((await call('/api/rooms', { method: 'POST', headers: lan, body: { action: 'add', number: '501', room_type: 'single' } })).status, 403);

  const owner = await manager();
  assert.equal((await call('/api/rooms', { method: 'POST', headers: owner, body: { action: 'add', number: '101', room_type: 'single' } })).status, 409);
  await call('/api/rooms', { method: 'POST', headers: owner, body: { action: 'update', number: '103', room_type: 'single', active: false } });
  const minh = await employee('Minh', '654321');
  assert.equal((await call('/api/stays', { method: 'POST', headers: minh, body: { ...openStay, room: '103' } })).body.code, 'ROOM_INACTIVE');
  const checkout = await call(`/api/stays/${created.body.id}`, { method: 'PATCH', headers: minh, body: { ...openStay, time_out: '2026-12-16T18:45:00.000Z' } });
  assert.deepEqual([checkout.body.total_price, checkout.body.created_by, checkout.body.updated_by], [220000, 'Lan', 'Minh']);
  assert.equal((await call('/api/rooms', { headers: minh })).body[2].stay, null);
});

test('manager reports show each included stay as original followed by numbered versions', async (t) => {
  const { call, employee, manager, store } = await start(t);
  const lan = await employee('Lan', '123456');
  const { id } = (await call('/api/stays', { method: 'POST', headers: lan, body: openStay })).body;
  const checkout = { ...openStay, time_out: '2026-12-16T19:30:00.000Z' };
  await call(`/api/stays/${id}`, { method: 'PATCH', headers: lan, body: checkout });
  await call(`/api/stays/${id}`, { method: 'PATCH', headers: lan, body: {
    ...checkout, time_out: '2026-12-16T18:30:00.000Z', surcharge: 5000, notes: '=unsafe',
  } });
  await call(`/api/stays/${id}`, { method: 'PATCH', headers: lan, body: {
    ...checkout, time_out: '2026-12-16T18:30:00.000Z', surcharge: 7000, notes: '=unsafe',
  } });
  const unchanged = (await call('/api/stays', { method: 'POST', headers: lan, body: {
    ...openStay, room: '402', time_out: '2026-12-16T18:40:00.000Z',
  } })).body;
  const outside = { ...openStay, room: '101', time_out: '2026-12-18T18:00:00.000Z' };
  const other = (await call('/api/stays', { method: 'POST', headers: lan, body: outside })).body;
  await call(`/api/stays/${other.id}`, { method: 'PATCH', headers: lan, body: { ...outside, notes: 'Excluded edit' } });
  const query = new URLSearchParams({ from: '2026-12-16T18:15:00.000Z', to: '2026-12-16T19:00:00.000Z', lang: 'en' });
  const staffCsv = (await call(`/api/report?${query}`, { headers: lan })).body;
  assert.ok(!staffCsv.includes('Change report'), 'staff cannot see audit history');
  assert.equal((await call(`/api/report/changes?${query}`, { headers: lan })).status, 403);

  const owner = await manager();
  const csv = (await call(`/api/report?${query}`, { headers: owner })).body;
  assert.match(csv, /^\uFEFFStay report\r\n/);
  assert.ok(csv.includes(id));
  assert.ok(!csv.includes(other.id), 'edits and revenue for out-of-period stays are excluded');
  const rows = csv.split('\r\n');
  const changeRows = rows.filter((row) => /^\d+,(Original|Version \d+),/.test(row)).map((row) => row.split(','));
  assert.equal(changeRows.length, 5);
  assert.deepEqual(changeRows.map((row) => [row[2], row[1]]), [
    [id, 'Original'], [id, 'Version 1'], [id, 'Version 2'], [id, 'Version 3'], [unchanged.id, 'Original'],
  ]);
  assert.deepEqual(changeRows.slice(0, 4).map((row) => row[6]), ['', '2026-12-17 02:30:00', '2026-12-17 01:30:00', '2026-12-17 01:30:00']);
  assert.deepEqual(changeRows.slice(0, 4).map((row) => row[8]), ['', '210000', '170000', '170000']);
  assert.deepEqual(changeRows.slice(0, 4).map((row) => row[9]), ['10000', '10000', '5000', '7000']);
  assert.deepEqual(changeRows.slice(0, 4).map((row) => row[12]), ['', '220000', '175000', '177000']);
  assert.equal(changeRows[3][13], "'=unsafe", 'formula-like audit values are escaped');
  assert.ok(changeRows.every((row) => row[17] !== 'Unavailable'), 'new histories include the rate ID');
  assert.match(csv, /\r\nEdits,3\r\nFlagged edits,2\r\n$/);
  const vi = new URLSearchParams(query);
  vi.set('lang', 'vi');
  const translated = (await call(`/api/report?${vi}`, { headers: owner })).body;
  assert.ok(translated.startsWith('\uFEFFBáo cáo lượt ở'));
  assert.match(translated, /\r\nBáo cáo thay đổi\r\n/);
  assert.match(translated, /,Bản gốc,/);
  assert.match(translated, /,Phiên bản 1,/);
  assert.ok(!translated.includes(',Before,') && !translated.includes(',After,'));
  assert.ok(store.stayHistory(id).every((event) => Object.hasOwn(event.changes, 'rate_id')));
});

test('every edit after checkout is logged silently and flagged for the manager with risk reasons', async (t) => {
  const { call, employee, manager } = await start(t);
  const lan = await employee('Lan', '123456');
  const { id } = (await call('/api/stays', { method: 'POST', headers: lan, body: openStay })).body;
  const checkout = { ...openStay, time_out: '2026-12-16T19:30:00.000Z' };
  await call(`/api/stays/${id}`, { method: 'PATCH', headers: lan, body: checkout });
  await call(`/api/stays/${id}`, { method: 'PATCH', headers: lan, body: { ...checkout, time_out: '2026-12-16T17:30:00.000Z', room: '101' } });
  assert.equal((await call(`/api/stays/${id}/history`, { headers: lan })).status, 403, 'staff cannot see the edit history');

  const owner = await manager();
  const history = (await call(`/api/stays/${id}/history`, { headers: owner })).body;
  assert.deepEqual(history.map((event) => [event.staff, event.action, event.flagged]), [['Lan', 'created', false], ['Lan', 'updated', false], ['Lan', 'updated', true]]);
  assert.deepEqual(history[2].reasons, ['total_decreased', 'checkout_earlier', 'cheaper_room']);
  assert.deepEqual(history[2].changes.room, { from: '302', to: '101' });

  const flags = (await call('/api/flags', { headers: owner })).body;
  const stayFlag = flags.items.find((item) => item.kind === 'stay');
  assert.deepEqual([stayFlag.staff, stayFlag.subject, stayFlag.risk, stayFlag.stay_id], ['Lan', '101', 'high', id]);
  const before = flags.unreviewed;
  const reviewed = await call('/api/flags/review', { method: 'POST', headers: owner, body: { kind: 'stay', id: stayFlag.id, note: 'Asked Lan' } });
  assert.equal(reviewed.body.unreviewed, before - 1);
  assert.equal((await call('/api/flags/review', { method: 'POST', headers: owner, body: { kind: 'stay', id: stayFlag.id, note: '' } })).status, 409);
  assert.ok(!(await call('/api/flags', { headers: owner })).body.items.some((item) => item.id === stayFlag.id && item.kind === 'stay'));
  assert.equal((await call('/api/flags?all=1', { headers: owner })).body.items.find((item) => item.kind === 'stay').review_note, 'Asked Lan');

  // One person is signed in at a time on the hotel PC, so Lan signs in again.
  const lanAgain = await employee('Lan', '123456');
  assert.equal((await call('/api/flags', { headers: lanAgain })).status, 403);
  await call(`/api/stays/${id}`, { method: 'PATCH', headers: lanAgain, body: { ...checkout, room: '101', notes: 'Later' } });
  const last = (await call(`/api/stays/${id}/history`, { headers: await manager() })).body.at(-1);
  assert.ok(last.reasons.includes('after_review'));
});

test('a price adjustment needs a checkout and a reason, sets the total, and is always high risk', async (t) => {
  const { call, employee, manager } = await start(t);
  const lan = await employee('Lan', '123456');
  const closed = { ...openStay, time_out: '2026-12-16T19:30:00.000Z' };
  assert.equal((await call('/api/stays', { method: 'POST', headers: lan, body: { ...openStay, adjusted_total: 100000, adjustment_reason: 'Regular' } })).body.code, 'ADJUST_NEEDS_CHECKOUT');
  assert.equal((await call('/api/stays', { method: 'POST', headers: lan, body: { ...closed, adjusted_total: 100000, adjustment_reason: ' ' } })).body.code, 'ADJUST_NEEDS_REASON');
  const stay = (await call('/api/stays', { method: 'POST', headers: lan, body: { ...closed, adjusted_total: 150000, adjustment_reason: 'Regular guest' } })).body;
  assert.deepEqual([stay.room_price, stay.adjusted_total, stay.total_price], [210000, 150000, 150000]);
  const owner = await manager();
  const flag = (await call('/api/flags', { headers: owner })).body.items.find((item) => item.kind === 'stay');
  assert.deepEqual([flag.action, flag.risk, flag.reasons], ['created', 'high', ['price_adjusted']]);
  const query = new URLSearchParams({ from: '2026-12-16T00:00:00.000Z', to: '2026-12-17T00:00:00.000Z' });
  assert.match((await call(`/api/report?${query}`, { headers: await employee('Lan', '123456') })).body, /,210000,10000,150000,Regular guest,150000,Drinks,/);
});

test('rate changes apply from now on, saved stays keep their rate, and every change is flagged', async (t) => {
  const { call, employee, manager, clock } = await start(t);
  let lan = await employee('Lan', '123456');
  const old = (await call('/api/stays', { method: 'POST', headers: lan, body: { ...openStay, room: '101' } })).body;
  const rate = { room_type: 'single', one_hour: 120000, first_hour: 120000, additional_hour: 50000, reason: 'New year' };
  assert.equal((await call('/api/rates', { method: 'POST', headers: lan, body: rate })).status, 403);
  let owner = await manager();
  assert.equal((await call('/api/rates', { method: 'POST', headers: owner, body: { ...rate, one_hour: -1 } })).body.code, 'BAD_RATE');
  const saved = (await call('/api/rates', { method: 'POST', headers: owner, body: rate })).body;
  assert.equal(saved.current.single.one_hour, 120000);
  assert.equal(saved.rates.length, 3);
  assert.equal((await call('/api/rates', { method: 'POST', headers: owner, body: rate })).body.code, 'RATE_UNCHANGED');

  lan = await employee('Lan', '123456');
  const checkoutOld = await call(`/api/stays/${old.id}`, { method: 'PATCH', headers: lan, body: { ...openStay, room: '101', time_out: '2026-12-16T18:30:00.000Z' } });
  assert.equal(checkoutOld.body.room_price, 130000, 'old single rate: 100,000 + 30,000');
  const later = new Date(clock.now + 60_000).toISOString();
  const fresh = (await call('/api/stays', { method: 'POST', headers: lan, body: { ...openStay, room: '103', time_in: later, time_out: new Date(clock.now + 2 * 3_600_000 + 60_000).toISOString() } })).body;
  assert.equal(fresh.room_price, 170000);
  assert.notEqual(fresh.rate_id, checkoutOld.body.rate_id);
  owner = await manager();
  const flag = (await call('/api/flags', { headers: owner })).body.items.find((item) => item.action === 'rate_changed');
  assert.deepEqual([flag.subject, flag.risk, flag.changes.one_hour, flag.changes.reason.to], ['single', 'high', { from: 100000, to: 120000 }, 'New year']);
});

test('night rates are isolated by room type and mode, and draft overrides are audited on save', async (t) => {
  const { call, clock, employee, manager } = await start(t);
  const night = { ...openStay, pricing_mode: 'night', room: '101',
    time_in: '2026-12-17T04:00:00.000Z', time_out: '2026-12-18T05:01:00.000Z' };
  const single = { pricing_mode: 'night', room_type: 'single', nightly: 300000, early_hour: 30000, late_hour: 45000 };
  const double = { ...single, room_type: 'double', nightly: 450000, early_hour: 50000, late_hour: 60000 };
  const changeRate = (headers, body) => call('/api/rates', { method: 'POST', headers, body });
  const create = (headers, body) => call('/api/stays', { method: 'POST', headers, body });
  const lan = await employee('Lan', '123456');
  assert.equal((await changeRate(lan, single)).status, 403);
  assert.equal((await create(lan, night)).body.code, 'NIGHT_RATE_REQUIRED');
  const owner = await manager();
  assert.equal((await changeRate(owner, { ...single, nightly: null })).body.code, 'BAD_RATE');
  assert.equal((await changeRate(owner, { ...single, late_hour: undefined })).body.code, 'BAD_RATE');
  assert.equal((await changeRate(owner, single)).status, 200);
  const { body: flags } = await call('/api/flags', { headers: owner });
  const firstRate = flags.items.find((item) => item.action === 'rate_changed');
  assert.deepEqual(firstRate.changes.early_hour, { from: null, to: 30000 });
  assert.deepEqual(firstRate.changes.late_hour, { from: null, to: 45000 });
  const rates = (await changeRate(owner, double)).body;
  assert.equal(rates.current_night.double.early_hour, 50000);
  assert.equal(rates.current.single.one_hour, 100000);
  assert.equal(rates.night_rates.length, 2);

  const agent = await employee('Lan', '123456');
  assert.equal((await create(agent, { ...night, override_nightly: 1.5 })).body.code, 'BAD_RATE');
  assert.equal((await create(agent, { ...night, time_out: null, override_nightly: 1 })).body.code, 'ADJUST_NEEDS_CHECKOUT');
  const { status, body: stay } = await create(agent, { ...night, override_nightly: 250000, override_early_hour: 0,
    override_late_hour: 45000, room_price: 1 });
  assert.equal(status, 201);
  assert.deepEqual([stay.billed_hours, stay.nights, stay.early_hours, stay.late_hours, stay.room_price, stay.total_price],
    [null, 1, 1, 1, 295000, 305000]);
  assert.equal(stay.override_late_hour, null, 'entering the suggested amount is not an override');
  assert.equal((await call(`/api/stays/${stay.id}/history`, { headers: agent })).status, 403);
  const { body: open } = await create(agent, { ...night, room: '302', time_out: null });
  assert.equal(open.total_price, null);
  const patch = (body) => call(`/api/stays/${open.id}`, { method: 'PATCH', headers: agent, body });
  assert.equal((await patch({ ...night, room: '302', pricing_mode: 'hourly' })).body.code, 'BAD_PRICING_MODE');
  const closed = await patch({ ...night, room: '302' });
  assert.equal(closed.body.room_price, 560000);

  clock.now = Date.parse('2026-12-18T06:00:00.000Z');
  const reviewer = await manager();
  assert.equal((await changeRate(reviewer, { ...single, nightly: 350000, late_hour: 55000 })).status, 200);
  const { body: edits } = await call(`/api/stays/${stay.id}/history`, { headers: reviewer });
  assert.equal(edits.length, 1);
  assert.equal(edits[0].staff, 'Lan');
  assert.equal(edits[0].flagged, true);
  assert.equal(edits[0].risk, 'high');
  assert.deepEqual(edits[0].changes.override_nightly, { from: null, to: 250000, suggested: 300000 });
  assert.deepEqual(edits[0].changes.override_early_hour, { from: null, to: 0, suggested: 30000 });
  assert.deepEqual(edits[0].changes.override_late_hour, { from: null, to: null });
  const { body: checkoutEvents } = await call(`/api/stays/${open.id}/history`, { headers: reviewer });
  assert.equal(checkoutEvents[1].flagged, false);
  const updated = await call(`/api/stays/${stay.id}`, { method: 'PATCH', headers: reviewer,
    body: { ...night, notes: 'Kept the original rates', override_nightly: null } });
  assert.deepEqual([updated.body.rate_id, updated.body.total_price], [stay.rate_id, 355000]);
  const query = 'from=2026-12-18T00:00:00.000Z&to=2026-12-19T00:00:00.000Z';
  const { body: csv } = await call(`/api/report?${query}`, { headers: reviewer });
  assert.match(csv, /Nightly rate override,Early check-in rate override,Late checkout rate override/);
  assert.match(csv, /Night rate,1,1,1,250000,0,/);
});

test('the manager edits the hotel name and address, which appear on every screen and report', async (t) => {
  const { call, employee, manager } = await start(t);
  const lan = await employee('Lan', '123456');
  const hotel = { name: 'Đà Lan 1', address: '12 Lê Lợi, Huế' };
  assert.equal((await call('/api/hotel', { method: 'POST', headers: lan, body: hotel })).status, 403);
  const owner = await manager();
  assert.deepEqual((await call('/api/hotel', { method: 'POST', headers: owner, body: hotel })).body, hotel);
  assert.deepEqual((await call('/api/staff')).body.hotel, hotel);
  const flag = (await call('/api/flags', { headers: owner })).body.items.find((item) => item.action === 'hotel_updated');
  assert.deepEqual(flag.changes.hotel_name, { from: '', to: 'Đà Lan 1' });
  const query = new URLSearchParams({ from: '2026-12-16T00:00:00.000Z', to: '2026-12-17T00:00:00.000Z', lang: 'vi' });
  const csv = (await call(`/api/report?${query}`, { headers: await employee('Lan', '123456') })).body;
  assert.ok(csv.startsWith('\uFEFFBáo cáo lượt ở'));
  assert.match(csv, /^Khách sạn,Đà Lan 1\r$/m);
  assert.match(csv, /^Địa chỉ,"12 Lê Lợi, Huế"\r$/m);
});

test('the report lists checkouts in the chosen period with totals and neutralized formulas', async (t) => {
  const { call, employee } = await start(t);
  const lan = await employee('Lan', '123456');
  const save = (stay) => call('/api/stays', { method: 'POST', headers: lan, body: stay });
  await save({ ...openStay, time_out: '2026-12-16T17:30:00.000Z', notes: '=HYPERLINK("x")' });
  await save({ ...openStay, room: '101', time_in: '2026-12-16T18:00:00.000Z', time_out: '2026-12-16T21:00:00.000Z', surcharge: 0 });
  await save({ ...openStay, room: '402', time_in: '2026-12-17T18:00:00.000Z', time_out: '2026-12-17T19:00:00.000Z' });
  await save({ ...openStay, room: '103' });
  const query = new URLSearchParams({ from: '2026-12-16T16:00:00.000Z', to: '2026-12-16T22:00:00.000Z' });
  const csv = (await call(`/api/report?${query}`, { headers: lan })).body;
  assert.ok(csv.startsWith('\uFEFFStay report'));
  assert.match(csv, /^302,Double room,2026-12-16 23:30:00,2026-12-17 00:30:00,1,130000,10000,,,140000,"'=HYPERLINK\(""x""\)",Lan,Lan,/m);
  assert.match(csv, /^101,Single room,2026-12-17 01:00:00,2026-12-17 04:00:00,3,160000,0,,,160000,Drinks,Lan,Lan,/m);
  assert.match(csv, /^Stays checked out,2\r$/m);
  assert.match(csv, /^Total,300000\r$/m);
  assert.match(csv, /^Open stays at export,1\r$/m);
  const reversed = new URLSearchParams({ from: query.get('to'), to: query.get('from') });
  assert.equal((await call(`/api/report?${reversed}`, { headers: lan })).body.code, 'BAD_REPORT_RANGE');
  assert.equal((await call(`/api/report?${query}`)).status, 401);
});

test('employee sessions last ten hours, manager sessions five minutes, and disabled staff lose access', async (t) => {
  const { call, clock, store, manager } = await start(t);
  const signedIn = (await call('/api/sign-in', { method: 'POST', body: { name: 'Lan', pin: '123456' } })).body;
  assert.equal(signedIn.expiresAt, clock.now + 10 * 3_600_000);
  const lan = { Authorization: `Bearer ${signedIn.token}` };
  const owner = await manager();
  assert.equal((await call('/api/stays', { headers: lan })).status, 401, 'one session at a time');
  clock.now += 5 * 60_000;
  assert.equal((await call('/api/employees', { headers: owner })).status, 401);
  const lan2 = { Authorization: `Bearer ${(await call('/api/sign-in', { method: 'POST', body: { name: 'Lan', pin: '123456' } })).body.token}` };
  clock.now += 10 * 3_600_000 - 1;
  assert.equal((await call('/api/stays', { headers: lan2 })).status, 200);
  store.setActive('Lan', false);
  assert.equal((await call('/api/stays', { headers: lan2 })).status, 401);
  assert.deepEqual((await call('/api/staff')).body.names, ['Minh', 'Owner']);
});

test('only the manager manages employees, and the manager PIN changes only through recovery', async (t) => {
  const { call, employee, manager } = await start(t);
  const add = { action: 'add', name: 'Mai', pin: '444444', admin: true };
  const lan = await employee('Lan', '123456');
  assert.equal((await call('/api/employees', { method: 'POST', headers: lan, body: add })).status, 403);
  const owner = await manager();
  assert.equal((await call('/api/employees', { method: 'POST', headers: owner, body: { ...add, pin: '4444' } })).body.code, 'PIN_FORMAT');
  assert.equal((await call('/api/employees', { method: 'POST', headers: owner, body: add })).status, 200);
  assert.equal((await call('/api/employees', { method: 'POST', headers: owner, body: { action: 'disable', name: 'Owner' } })).body.code, 'NO_EMPLOYEE');
  assert.equal((await call('/api/pin', { method: 'POST', headers: owner, body: { pin: '222222' } })).body.code, 'ADMIN_PIN_VIA_RECOVERY');
  const mai = (await call('/api/sign-in', { method: 'POST', body: { name: 'Mai', pin: '444444' } })).body;
  assert.deepEqual([mai.admin, mai.must_change_pin], [false, false]);
});

test('the support file and browser error reports help the developer without exposing secrets', async (t) => {
  const { call, employee, manager, secret, store } = await start(t);
  const reported = await call('/api/client-error', { method: 'POST', body: { message: 'x is undefined', stack: 'at app.mjs:1', where: 'error' } });
  assert.match(reported.body.id, /^E-\d{8}-[0-9A-F]{6}$/);
  const lan = await employee('Lan', '123456');
  assert.equal((await call('/api/support', { headers: lan })).status, 403);
  const owner = await manager();
  const support = await call('/api/support', { headers: owner });
  assert.match(support.body, /App version: 9\.9\.9/);
  assert.match(support.body, /Database schema: 4/);
  assert.ok(support.body.includes(reported.body.id));
  assert.ok(!support.body.includes(secret));
  assert.ok(!support.body.includes('123456'));
  store.close = () => {};
  const broken = { ...store, listStays: () => { throw new Error('disk failed'); } };
  const other = await listen(t, broken, { now: startTime });
  const session = (await other.call('/api/sign-in', { method: 'POST', body: { name: 'Lan', pin: '123456' } })).body.token;
  const failed = await other.call('/api/stays', { headers: { Authorization: `Bearer ${session}` } });
  assert.equal(failed.status, 500);
  assert.equal(failed.body.code, 'SERVER_ERROR');
  assert.ok(other.logger.recent().some((line) => line.includes(failed.body.params.id) && line.includes('disk failed')));
});

test('invalid requests never reach the database and other origins are refused', async (t) => {
  const { base, call, employee } = await start(t);
  const page = await (await fetch(base)).text();
  assert.match(page, /<div id="workspace" hidden>/);
  assert.equal((await fetch(`${base}/i18n.mjs`)).status, 200);
  assert.deepEqual((await call('/api/about')).body, { app: 'hourly-price-calculation', version: '9.9.9' });
  assert.equal((await call('/api/stays')).status, 401);
  const lan = await employee('Lan', '123456');
  const bad = await call('/api/stays', { method: 'POST', headers: lan, body: { ...openStay, time_out: '2026-12-16T16:29:00.000Z' } });
  assert.deepEqual([bad.status, bad.body.code], [400, 'CHECKOUT_BEFORE_CHECKIN']);
  assert.equal((await call('/api/stays', { method: 'POST', headers: lan, body: { ...openStay, surcharge: 1.5 } })).body.code, 'BAD_SURCHARGE');
  assert.deepEqual((await call('/api/stays', { headers: lan })).body, []);
  assert.equal((await fetch(base, { headers: { Origin: 'https://example.com' } })).status, 403);
});

function makeVersion2Database(path) {
  const raw = new DatabaseSync(path);
  const at = '2026-12-01T00:00:00.000Z';
  raw.exec(`
    create table staff (id integer primary key, name text not null unique collate nocase, pin_hash text not null,
      active integer not null default 1, created_at text not null, admin integer not null default 0, revision integer not null default 0);
    create unique index one_admin on staff(admin) where admin = 1;
    create table stays (id text primary key, room text not null, room_type text not null, time_in text not null, time_out text,
      surcharge integer not null default 0, notes text not null default '', billed_hours integer, room_price integer, total_price integer,
      created_by integer not null references staff (id), created_at text not null, updated_by integer not null references staff (id), updated_at text not null);
    create table stay_events (id integer primary key, stay_id text not null, staff_id integer not null, action text not null, changes text not null, at text not null);
    pragma user_version = 2;`);
  raw.prepare('insert into staff (name, pin_hash, created_at, admin) values (?, ?, ?, ?)').run('Boss', hashSecret('12345678'), at, 1);
  raw.prepare('insert into staff (name, pin_hash, created_at, admin) values (?, ?, ?, ?)').run('Lan', hashSecret('1234'), at, 0);
  raw.prepare(`insert into stays values ('11111111-1111-1111-1111-111111111111', '302', 'single', '2026-12-01T01:00:00.000Z',
    '2026-12-01T03:00:00.000Z', 0, 'old', 2, 130000, 130000, 2, ?, 2, ?)`).run(at, at);
  raw.prepare(`insert into stay_events (stay_id, staff_id, action, changes, at) values ('11111111-1111-1111-1111-111111111111', 2, 'created', '{}', ?)`).run(at);
  raw.close();
}

test('upgrading a version 2 database keeps every record, backs it up first, and asks for 6-digit PINs', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hourly-upgrade-'));
  const path = join(dir, 'hourly.db');
  makeVersion2Database(path);
  const store = openDatabase(path);
  assert.ok(readdirSync(dir).some((name) => /^hourly\.db\.before-v4-.+\.db$/.test(name)));
  assert.equal(store.schemaVersion(), 4);
  assert.deepEqual(store.listRooms().map((room) => [room.number, room.room_type]), [['302', 'single']]);
  const stay = store.getStay('11111111-1111-1111-1111-111111111111');
  assert.deepEqual([stay.room_type, stay.total_price, stay.created_by, stay.notes], ['single', 130000, 'Lan', 'old']);
  assert.deepEqual([stay.pricing_mode, stay.nights, stay.override_nightly], ['hourly', null, null]);
  assert.ok(stay.rate_id);
  assert.equal(store.stayHistory(stay.id)[0].flagged, false);
  assert.equal(store.flags().items.length, 0);
  const changedStay = store.updateStay(stay.id, {
    room: stay.room, time_in: stay.time_in, time_out: stay.time_out, surcharge: stay.surcharge, notes: 'new',
  }, store.verifyStaff('Lan', '1234').id);
  const legacyVersions = store.reportHistory([changedStay]);
  assert.deepEqual(legacyVersions.map((row) => row.version), [0, 1]);
  assert.equal(Object.hasOwn(legacyVersions[0].state, 'notes'), false);
  assert.equal(legacyVersions[1].state.notes, 'new');
  assert.equal(legacyVersions[1].state.rate_id, stay.rate_id);
  assert.equal(Object.hasOwn(legacyVersions[1].state, 'room'), false, 'fields absent from old events remain unavailable');
  const legacyReport = { ...store.report('2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z'), versions: legacyVersions };
  const options = { from: '2026-12-01T00:00:00.000Z', to: '2026-12-02T00:00:00.000Z',
    exportedBy: 'Boss', exportedAt: '2026-12-02T00:00:00.000Z' };
  assert.match(reportCsv(legacyReport, { ...options, lang: 'en' }), /,Unavailable,/);
  assert.match(reportCsv(legacyReport, { ...options, lang: 'vi' }), /,Không có dữ liệu,/);

  const clock = { now: startTime };
  const { call } = await listen(t, store, clock);
  // Registered after listen() so the database is closed before the folder is removed.
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const lan = (await call('/api/sign-in', { method: 'POST', body: { name: 'Lan', pin: '1234' } })).body;
  assert.equal(lan.must_change_pin, true);
  const headers = { Authorization: `Bearer ${lan.token}` };
  assert.equal((await call('/api/stays', { headers })).body.code, 'PIN_CHANGE_REQUIRED');
  const changed = (await call('/api/pin', { method: 'POST', headers, body: { pin: '123456' } })).body;
  assert.equal((await call('/api/stays', { headers: { Authorization: `Bearer ${changed.token}` } })).status, 200);
  const boss = (await call('/api/sign-in', { method: 'POST', body: { name: 'Boss', pin: '12345678' } })).body;
  assert.equal(boss.enroll.need_pin, true);

  const again = openDatabase(path);
  again.close();
  assert.equal(readdirSync(dir).filter((name) => name.includes('before-v4')).length, 1);
});

test('upgrading version 3 preserves hourly prices, rate IDs, and historical events', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hourly-v3-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'hourly.db');
  const store = openDatabase(path);
  const owner = store.bootstrapAdmin('Owner', { pin: '111111' });
  store.addRoom('302', 'double', owner.id);
  const stay = store.createStay({ ...openStay, time_out: '2026-12-16T18:30:00.000Z' }, owner.id);
  store.close();
  const raw = new DatabaseSync(path);
  try {
    // Remove only the columns and creation-audit keys that version 3 would not have written.
    const newStayFields = ['pricing_mode', 'nights', 'early_hours', 'late_hours', 'override_nightly', 'override_early_hour', 'override_late_hour'];
    const row = raw.prepare('select id, changes from stay_events where stay_id = ?').get(stay.id);
    const changes = JSON.parse(row.changes);
    for (const field of newStayFields) delete changes[field];
    raw.exec('drop trigger stay_events_no_update;');
    raw.prepare('update stay_events set changes = ? where id = ?').run(JSON.stringify(changes), row.id);
    raw.exec(`create trigger stay_events_no_update before update on stay_events
      begin select raise(abort, 'The audit log is append-only.'); end;`);
    for (const field of newStayFields) raw.exec(`alter table stays drop column ${field};`);
    for (const field of ['pricing_mode', 'nightly', 'early_hour', 'late_hour']) raw.exec(`alter table rates drop column ${field};`);
    raw.exec('pragma user_version = 3;');
  } finally {
    raw.close();
  }
  const upgraded = openDatabase(path);
  try {
    const saved = upgraded.getStay(stay.id);
    assert.deepEqual(saved, stay);
    assert.equal(Object.hasOwn(upgraded.stayHistory(stay.id)[0].changes, 'pricing_mode'), false);
    const copy = readdirSync(dir).find((name) => name.startsWith('hourly.db.before-v4-'));
    assert.ok(copy);
    const backup = new DatabaseSync(join(dir, copy), { readOnly: true });
    try {
      assert.equal(backup.prepare('pragma user_version').get().user_version, 3);
    } finally {
      backup.close();
    }
  } finally {
    upgraded.close();
  }
});

test('replay marks inconsistent historical fields unavailable rather than guessing', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hourly-history-'));
  const path = join(dir, 'hourly.db');
  makeVersion2Database(path);
  const raw = new DatabaseSync(path);
  raw.prepare('update stay_events set changes = ?').run(JSON.stringify({
    room: { from: null, to: '101' }, notes: { from: null, to: 'old' },
  }));
  raw.prepare('insert into stay_events (stay_id, staff_id, action, changes, at) values (?, ?, ?, ?, ?)').run(
    '11111111-1111-1111-1111-111111111111', 2, 'updated',
    JSON.stringify({ room: { from: '103', to: '302' } }), '2026-12-01T04:00:00.000Z',
  );
  raw.close();
  const store = openDatabase(path);
  try {
    const [original, edit] = store.reportHistory(store.report('2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z').stays);
    assert.equal(original.state.room, '101');
    assert.equal(edit.gap, true);
    assert.equal(edit.state.room, '302');
    assert.equal(Object.hasOwn(edit.state, 'notes'), false);
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a missing creation event is shown as an unavailable original version', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hourly-history-missing-'));
  const path = join(dir, 'hourly.db');
  makeVersion2Database(path);
  const raw = new DatabaseSync(path);
  raw.exec('delete from stay_events');
  raw.close();
  const store = openDatabase(path);
  try {
    const stay = store.getStay('11111111-1111-1111-1111-111111111111');
    const changed = store.updateStay(stay.id, {
      room: stay.room, time_in: stay.time_in, time_out: stay.time_out, surcharge: stay.surcharge, notes: 'new',
    }, store.verifyStaff('Lan', '1234').id);
    const versions = store.reportHistory([changed]);
    assert.deepEqual(versions.map((row) => row.version), [0, 1]);
    assert.equal(versions[0].action, 'missing');
    assert.deepEqual(versions[0].state, {});
    assert.equal(versions[0].gap, true);
    assert.equal(versions[1].state.notes, 'new');
  } finally {
    store.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the database refuses to change or delete audit records, rates, rooms and stays', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hourly-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'hourly.db');
  const store = openDatabase(path);
  const owner = store.bootstrapAdmin('Owner', { pin: '111111' });
  store.addStaff('Lan', '123456', owner.id);
  store.addRoom('302', 'double', owner.id);
  const lan = store.verifyStaff('Lan', '123456');
  const stay = store.createStay(openStay, lan.id);
  store.close();
  assert.ok(existsSync(path));
  const raw = new DatabaseSync(path);
  try {
    for (const [sql, message] of [
      ['update staff set admin = 1', /identity cannot change/],
      ["update stay_events set changes = '{}'", /append-only/],
      ['delete from stay_events', /append-only/],
      [`delete from stays where id = '${stay.id}'`, /cannot be deleted/],
      ['update rates set one_hour = 1', /append-only/],
      ['delete from rates', /append-only/],
      ["update admin_events set subject = 'x'", /append-only/],
      ['delete from admin_events', /append-only/],
      ["update rooms set number = '303'", /cannot change/],
      ['delete from rooms', /Deactivate/],
    ]) assert.throws(() => raw.exec(sql), message, sql);
  } finally {
    raw.close();
  }
});
