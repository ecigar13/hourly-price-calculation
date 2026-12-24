import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { localActorId, openDatabase } from '../db.mjs';
import { hotelConfig } from '../hotel-config.mjs';
import { createLogger } from '../log.mjs';
import { buildServer, reportCsv } from '../server.mjs';
import { localActorName } from '../public/i18n.mjs';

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

const testConfig = {
  ...hotelConfig,
  rooms: [{ number: '101', room_type: 'single' }, { number: '103', room_type: 'single' }, ...hotelConfig.rooms],
};
const legacyConfig = { ...hotelConfig, rooms: [] };

async function start(t, { now = startTime, configuration = testConfig } = {}) {
  const clock = { now };
  const store = openDatabase(':memory:', { now: () => new Date(clock.now), configuration });
  return { ...await listen(t, store, clock), store, clock };
}

test('a fresh installation seeds rooms and hourly prices and prevents API edits to either', async (t) => {
  const { base, call } = await listen(t, openDatabase(':memory:'), { now: startTime });
  const page = (await call('/')).body;
  assert.match(page, /<div id="workspace">/);
  assert.doesNotMatch(page, /id="(?:setup|sign-in|sign-out)"|data-tab="employees"/);
  assert.doesNotMatch(page, /id="(?:room-add-form|rate-forms)"/);
  const rooms = (await call('/api/rooms')).body;
  assert.deepEqual(rooms.map(({ number, room_type, active }) => [number, room_type, active]),
    [['302', 'double', true], ['402', 'double', true]]);
  assert.equal((await call('/api/rates')).body.current.double.one_hour, 130000);
  assert.equal((await call('/api/rooms', { method: 'POST', body: { action: 'add', number: '501', room_type: 'single' } })).status, 405);
  assert.equal((await call('/api/rooms', { method: 'POST', body: { action: 'update', number: '302', room_type: 'single', active: false } })).status, 405);
  assert.equal((await call('/api/rates', { method: 'POST', body: { room_type: 'double', one_hour: 1, first_hour: 1, additional_hour: 1 } })).status, 405);
  assert.equal((await call('/api/stays', { method: 'POST', body: { ...openStay, pricing_mode: 'night' } })).body.code, 'NIGHT_RATE_REQUIRED');
  const created = await call('/api/stays', {
    method: 'POST', body: { ...openStay, created_by: 'Fake operator', updated_by: 'Fake operator' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.body.created_by, localActorName);
  assert.equal(created.body.updated_by, localActorName);
  for (const path of ['/api/setup/start', '/api/sign-in', '/api/employees']) {
    assert.equal((await call(path, { method: 'POST', body: {} })).status, 404);
  }
  assert.equal((await fetch(`${base}/app.mjs`)).status, 200);
});

test('the browser can load the shared rates module as JavaScript', async (t) => {
  const { base } = await listen(t, openDatabase(':memory:'), { now: startTime });
  const response = await fetch(`${base}/rates.mjs`);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /^text\/javascript\b/);
  assert.match(await response.text(), /export function rateAt\(/);
});

test('rooms come from the list, two open stays in one room are refused, and room status follows stays', async (t) => {
  const configuration = { ...testConfig, rooms: testConfig.rooms.map((room) => room.number === '103' ? { ...room, active: false } : room) };
  const { call } = await start(t, { configuration });
  const created = await call('/api/stays', { method: 'POST', body: { ...openStay, room: ' 302 ', total_price: 1 } });
  assert.equal(created.status, 201);
  assert.deepEqual([created.body.room, created.body.room_type, created.body.total_price, created.body.created_by], ['302', 'double', null, localActorName]);
  assert.equal((await call('/api/stays', { method: 'POST', body: openStay })).body.code, 'ROOM_OCCUPIED');
  assert.equal((await call('/api/stays', { method: 'POST', body: { ...openStay, room: '999' } })).body.code, 'ROOM_UNKNOWN');

  const rooms = (await call('/api/rooms')).body;
  assert.deepEqual(rooms.map((room) => [room.number, Boolean(room.stay)]), [['101', false], ['103', false], ['302', true], ['402', false]]);
  assert.equal(rooms[2].stay.created_by, localActorName);

  assert.equal((await call('/api/stays', { method: 'POST', body: { ...openStay, room: '103' } })).body.code, 'ROOM_INACTIVE');
  const checkout = await call(`/api/stays/${created.body.id}`, { method: 'PATCH', body: { ...openStay, time_out: '2026-12-16T18:45:00.000Z' } });
  assert.deepEqual([checkout.body.total_price, checkout.body.created_by, checkout.body.updated_by], [220000, localActorName, localActorName]);
  assert.equal((await call('/api/rooms')).body[2].stay, null);
});

test('reports show each included stay as original followed by numbered versions', async (t) => {
  const { call, store } = await start(t);
  const { id } = (await call('/api/stays', { method: 'POST', body: openStay })).body;
  const checkout = { ...openStay, time_out: '2026-12-16T19:30:00.000Z' };
  await call(`/api/stays/${id}`, { method: 'PATCH', body: checkout });
  await call(`/api/stays/${id}`, { method: 'PATCH', body: {
    ...checkout, time_out: '2026-12-16T18:30:00.000Z', surcharge: 5000, notes: '=unsafe',
  } });
  await call(`/api/stays/${id}`, { method: 'PATCH', body: {
    ...checkout, time_out: '2026-12-16T18:30:00.000Z', surcharge: 7000, notes: '=unsafe',
  } });
  const unchanged = (await call('/api/stays', { method: 'POST', body: {
    ...openStay, room: '402', time_out: '2026-12-16T18:40:00.000Z',
  } })).body;
  const outside = { ...openStay, room: '101', time_out: '2026-12-18T18:00:00.000Z' };
  const other = (await call('/api/stays', { method: 'POST', body: outside })).body;
  await call(`/api/stays/${other.id}`, { method: 'PATCH', body: { ...outside, notes: 'Excluded edit' } });
  const query = new URLSearchParams({ from: '2026-12-16T18:15:00.000Z', to: '2026-12-16T19:00:00.000Z', lang: 'en' });

  const csv = (await call(`/api/report?${query}`)).body;
  assert.equal((await call(`/api/report/changes?${query}`)).body, csv);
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
  const translated = (await call(`/api/report?${vi}`)).body;
  assert.ok(translated.startsWith('\uFEFFBáo cáo lượt ở'));
  assert.match(translated, /\r\nBáo cáo thay đổi\r\n/);
  assert.match(translated, /,Bản gốc,/);
  assert.match(translated, /,Phiên bản 1,/);
  assert.match(translated, /,Máy lễ tân,/);
  assert.ok(!translated.includes(',Before,') && !translated.includes(',After,'));
  assert.ok(store.stayHistory(id).every((event) => Object.hasOwn(event.changes, 'rate_id')));
});

test('every edit after checkout is logged and flagged with risk reasons', async (t) => {
  const { call } = await start(t);
  const { id } = (await call('/api/stays', { method: 'POST', body: openStay })).body;
  const checkout = { ...openStay, time_out: '2026-12-16T19:30:00.000Z' };
  await call(`/api/stays/${id}`, { method: 'PATCH', body: checkout });
  await call(`/api/stays/${id}`, { method: 'PATCH', body: { ...checkout, time_out: '2026-12-16T17:30:00.000Z', room: '101' } });

  const history = (await call(`/api/stays/${id}/history`)).body;
  assert.deepEqual(history.map((event) => [event.staff, event.action, event.flagged]), [[localActorName, 'created', false], [localActorName, 'updated', false], [localActorName, 'updated', true]]);
  assert.deepEqual(history[2].reasons, ['total_decreased', 'checkout_earlier', 'cheaper_room']);
  assert.deepEqual(history[2].changes.room, { from: '302', to: '101' });

  const flags = (await call('/api/flags')).body;
  const stayFlag = flags.items.find((item) => item.kind === 'stay');
  assert.deepEqual([stayFlag.staff, stayFlag.subject, stayFlag.risk, stayFlag.stay_id], [localActorName, '101', 'high', id]);
  const before = flags.unreviewed;
  const reviewed = await call('/api/flags/review', { method: 'POST', body: { kind: 'stay', id: stayFlag.id, note: 'Asked Lan' } });
  assert.equal(reviewed.body.unreviewed, before - 1);
  assert.equal((await call('/api/flags/review', { method: 'POST', body: { kind: 'stay', id: stayFlag.id, note: '' } })).status, 409);
  assert.ok(!(await call('/api/flags')).body.items.some((item) => item.id === stayFlag.id && item.kind === 'stay'));
  assert.equal((await call('/api/flags?all=1')).body.items.find((item) => item.kind === 'stay').review_note, 'Asked Lan');

  await call(`/api/stays/${id}`, { method: 'PATCH', body: { ...checkout, room: '101', notes: 'Later' } });
  const last = (await call(`/api/stays/${id}/history`)).body.at(-1);
  assert.ok(last.reasons.includes('after_review'));
});

test('a price adjustment needs a checkout and a reason, sets the total, and is always high risk', async (t) => {
  const { call } = await start(t);
  const closed = { ...openStay, time_out: '2026-12-16T19:30:00.000Z' };
  assert.equal((await call('/api/stays', { method: 'POST', body: { ...openStay, adjusted_total: 100000, adjustment_reason: 'Regular' } })).body.code, 'ADJUST_NEEDS_CHECKOUT');
  assert.equal((await call('/api/stays', { method: 'POST', body: { ...closed, adjusted_total: 100000, adjustment_reason: ' ' } })).body.code, 'ADJUST_NEEDS_REASON');
  const stay = (await call('/api/stays', { method: 'POST', body: { ...closed, adjusted_total: 150000, adjustment_reason: 'Regular guest' } })).body;
  assert.deepEqual([stay.room_price, stay.adjusted_total, stay.total_price], [210000, 150000, 150000]);
  const flag = (await call('/api/flags')).body.items.find((item) => item.kind === 'stay');
  assert.deepEqual([flag.action, flag.risk, flag.reasons], ['created', 'high', ['price_adjusted']]);
  const query = new URLSearchParams({ from: '2026-12-16T00:00:00.000Z', to: '2026-12-17T00:00:00.000Z' });
  assert.match((await call(`/api/report?${query}`)).body, /,210000,10000,150000,Regular guest,150000,Drinks,/);
});

test('a new deployed revision updates rooms and future prices without duplicating or repricing records', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hourly-config-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'hourly.db');
  const now = () => new Date(startTime);
  const original = openDatabase(path, { now, configuration: testConfig });
  const sameTime = now().toISOString();
  const old = original.createStay({ ...openStay, time_in: sameTime }, localActorId);
  original.close();
  const configuration = {
    ...testConfig,
    revision: testConfig.revision + 1,
    rooms: [{ number: '302', room_type: 'single', active: false }, { number: '501', room_type: 'double' }],
    hourly: { ...testConfig.hourly, double: { one_hour: 180000, first_hour: 180000, additional_hour: 50000 } },
  };
  const upgraded = openDatabase(path, { now, configuration });
  let eventCount;
  try {
    assert.deepEqual(upgraded.getStay(old.id), old);
    const checkout = new Date(startTime + 3_600_000).toISOString();
    const closed = upgraded.updateStay(old.id, { ...openStay, time_in: sameTime, time_out: checkout }, localActorId);
    assert.deepEqual([closed.room_type, closed.rate_id, closed.room_price], ['double', old.rate_id, 130000]);
    const fresh = upgraded.createStay({ ...openStay, room: '501', time_in: sameTime, time_out: checkout }, localActorId);
    assert.deepEqual([fresh.room_type, fresh.room_price], ['double', 180000]);
    assert.throws(() => upgraded.createStay(openStay, localActorId), { code: 'ROOM_INACTIVE' });
    assert.ok(upgraded.listRooms().some((room) => room.number === '402' && room.active), 'unlisted rooms are preserved');
    assert.equal(upgraded.listRates().length, 3);
    const flag = upgraded.flags().items.find((item) => item.action === 'rate_changed');
    assert.deepEqual([flag.risk, flag.source, flag.changes.one_hour], ['high', 'config', { from: 130000, to: 180000 }]);
    eventCount = upgraded.counts().admin_events;
  } finally {
    upgraded.close();
  }
  for (const config of [configuration, testConfig]) {
    const reopened = openDatabase(path, { now, configuration: config });
    try {
      assert.equal(reopened.listRates().length, 3);
      assert.equal(reopened.currentRates().double.one_hour, 180000);
      assert.equal(reopened.counts().admin_events, eventCount);
    } finally {
      reopened.close();
    }
  }
});

test('night rates are isolated by room type and mode, and draft overrides are audited on save', async (t) => {
  const single = { nightly: 300000, early_hour: 30000, late_hour: 45000 };
  const double = { nightly: 450000, early_hour: 50000, late_hour: 60000 };
  const { call } = await start(t, { configuration: { ...testConfig, night: { single, double } } });
  const night = { ...openStay, pricing_mode: 'night', room: '101',
    time_in: '2026-12-17T04:00:00.000Z', time_out: '2026-12-18T05:01:00.000Z' };
  const create = (body) => call('/api/stays', { method: 'POST', body });
  const rates = (await call('/api/rates')).body;
  assert.equal(rates.current_night.double.early_hour, 50000);
  assert.equal(rates.current.single.one_hour, 100000);
  assert.equal(rates.night_rates.length, 2);
  const { body: flags } = await call('/api/flags');
  assert.ok(flags.items.some((item) => item.action === 'rate_changed' && item.source === 'config' &&
    item.changes.early_hour?.from === null && item.changes.early_hour.to === 30000));

  assert.equal((await create({ ...night, override_nightly: 1.5 })).body.code, 'BAD_RATE');
  assert.equal((await create({ ...night, time_out: null, override_nightly: 1 })).body.code, 'ADJUST_NEEDS_CHECKOUT');
  const { status, body: stay } = await create({ ...night, override_nightly: 250000, override_early_hour: 0,
    override_late_hour: 45000, room_price: 1 });
  assert.equal(status, 201);
  assert.deepEqual([stay.billed_hours, stay.nights, stay.early_hours, stay.late_hours, stay.room_price, stay.total_price],
    [null, 1, 1, 1, 295000, 305000]);
  assert.equal(stay.override_late_hour, null, 'entering the suggested amount is not an override');
  const { body: open } = await create({ ...night, room: '302', time_out: null });
  assert.equal(open.total_price, null);
  const patch = (body) => call(`/api/stays/${open.id}`, { method: 'PATCH', body });
  assert.equal((await patch({ ...night, room: '302', pricing_mode: 'hourly' })).body.code, 'BAD_PRICING_MODE');
  const closed = await patch({ ...night, room: '302' });
  assert.equal(closed.body.room_price, 560000);

  const { body: edits } = await call(`/api/stays/${stay.id}/history`);
  assert.equal(edits.length, 1);
  assert.equal(edits[0].staff, localActorName);
  assert.equal(edits[0].flagged, true);
  assert.equal(edits[0].risk, 'high');
  assert.deepEqual(edits[0].changes.override_nightly, { from: null, to: 250000, suggested: 300000 });
  assert.deepEqual(edits[0].changes.override_early_hour, { from: null, to: 0, suggested: 30000 });
  assert.deepEqual(edits[0].changes.override_late_hour, { from: null, to: null });
  const { body: checkoutEvents } = await call(`/api/stays/${open.id}/history`);
  assert.equal(checkoutEvents[1].flagged, false);
  const updated = await call(`/api/stays/${stay.id}`, { method: 'PATCH',
    body: { ...night, notes: 'Kept the original rates', override_nightly: null } });
  assert.deepEqual([updated.body.rate_id, updated.body.total_price], [stay.rate_id, 355000]);
  const query = 'from=2026-12-18T00:00:00.000Z&to=2026-12-19T00:00:00.000Z';
  const { body: csv } = await call(`/api/report?${query}`);
  assert.match(csv, /Nightly rate override,Early check-in rate override,Late checkout rate override/);
  assert.match(csv, /Night rate,1,1,1,250000,0,/);
});

test('hotel details are editable without an account and appear in reports', async (t) => {
  const { call } = await start(t);
  const hotel = { name: 'Đà Lan 1', address: '12 Lê Lợi, Huế' };
  assert.deepEqual((await call('/api/hotel', { method: 'POST', body: hotel })).body, hotel);
  assert.deepEqual((await call('/api/hotel')).body, hotel);
  const flag = (await call('/api/flags')).body.items.find((item) => item.action === 'hotel_updated');
  assert.deepEqual(flag.changes.hotel_name, { from: '', to: 'Đà Lan 1' });
  const query = new URLSearchParams({ from: '2026-12-16T00:00:00.000Z', to: '2026-12-17T00:00:00.000Z', lang: 'vi' });
  const csv = (await call(`/api/report?${query}`)).body;
  assert.ok(csv.startsWith('\uFEFFBáo cáo lượt ở'));
  assert.match(csv, /^Khách sạn,Đà Lan 1\r$/m);
  assert.match(csv, /^Địa chỉ,"12 Lê Lợi, Huế"\r$/m);
});

test('the report lists checkouts in the chosen period with totals and neutralized formulas', async (t) => {
  const { call } = await start(t);
  const save = (stay) => call('/api/stays', { method: 'POST', body: stay });
  await save({ ...openStay, time_out: '2026-12-16T17:30:00.000Z', notes: '=HYPERLINK("x")' });
  await save({ ...openStay, room: '101', time_in: '2026-12-16T18:00:00.000Z', time_out: '2026-12-16T21:00:00.000Z', surcharge: 0 });
  await save({ ...openStay, room: '402', time_in: '2026-12-17T18:00:00.000Z', time_out: '2026-12-17T19:00:00.000Z' });
  await save({ ...openStay, room: '103' });
  const query = new URLSearchParams({ from: '2026-12-16T16:00:00.000Z', to: '2026-12-16T22:00:00.000Z' });
  const csv = (await call(`/api/report?${query}`)).body;
  assert.ok(csv.startsWith('\uFEFFStay report'));
  assert.match(csv, /^302,Double room,2026-12-16 23:30:00,2026-12-17 00:30:00,1,130000,10000,,,140000,"'=HYPERLINK\(""x""\)",Local workspace,Local workspace,/m);
  assert.match(csv, /^101,Single room,2026-12-17 01:00:00,2026-12-17 04:00:00,3,160000,0,,,160000,Drinks,Local workspace,Local workspace,/m);
  assert.match(csv, /^Stays checked out,2\r$/m);
  assert.match(csv, /^Total,300000\r$/m);
  assert.match(csv, /^Open stays at export,1\r$/m);
  const reversed = new URLSearchParams({ from: query.get('to'), to: query.get('from') });
  assert.equal((await call(`/api/report?${reversed}`)).body.code, 'BAD_REPORT_RANGE');
});

test('the support file and browser error reports help the developer without exposing secrets', async (t) => {
  const { call, store } = await start(t);
  const reported = await call('/api/client-error', { method: 'POST', body: { message: 'x is undefined', stack: 'at app.mjs:1', where: 'error' } });
  assert.match(reported.body.id, /^E-\d{8}-[0-9A-F]{6}$/);
  const support = await call('/api/support');
  assert.match(support.body, /App version: 9\.9\.9/);
  assert.match(support.body, /Database schema: 5/);
  assert.ok(support.body.includes(reported.body.id));
  store.close = () => {};
  const broken = { ...store, listStays: () => { throw new Error('disk failed'); } };
  const other = await listen(t, broken, { now: startTime });
  const failed = await other.call('/api/stays');
  assert.equal(failed.status, 500);
  assert.equal(failed.body.code, 'SERVER_ERROR');
  assert.ok(other.logger.recent().some((line) => line.includes(failed.body.params.id) && line.includes('disk failed')));
});

test('invalid requests never reach the database and other origins are refused', async (t) => {
  const { base, call } = await start(t);
  const page = await (await fetch(base)).text();
  assert.match(page, /<div id="workspace">/);
  assert.equal((await fetch(`${base}/i18n.mjs`)).status, 200);
  assert.deepEqual((await call('/api/about')).body, { app: 'hourly-price-calculation', version: '9.9.9' });
  const bad = await call('/api/stays', { method: 'POST', body: { ...openStay, time_out: '2026-12-16T16:29:00.000Z' } });
  assert.deepEqual([bad.status, bad.body.code], [400, 'CHECKOUT_BEFORE_CHECKIN']);
  assert.equal((await call('/api/stays', { method: 'POST', body: { ...openStay, surcharge: 1.5 } })).body.code, 'BAD_SURCHARGE');
  assert.deepEqual((await call('/api/stays')).body, []);
  assert.equal((await fetch(base, { headers: { Origin: 'https://example.com' } })).status, 403);
  const foreignWrite = await call('/api/hotel', {
    method: 'POST', headers: { Origin: 'https://example.com' }, body: { name: 'Blocked', address: '' },
  });
  assert.deepEqual([foreignWrite.status, foreignWrite.body.code], [403, 'FOREIGN_ORIGIN']);
  assert.deepEqual((await call('/api/hotel')).body, { name: '', address: '' });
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
  raw.prepare('insert into staff (name, pin_hash, created_at, admin) values (?, ?, ?, ?)').run('Boss', 'legacy-hash', at, 1);
  raw.prepare('insert into staff (name, pin_hash, created_at, admin) values (?, ?, ?, ?)').run('Lan', 'legacy-hash', at, 0);
  raw.prepare(`insert into stays values ('11111111-1111-1111-1111-111111111111', '302', 'single', '2026-12-01T01:00:00.000Z',
    '2026-12-01T03:00:00.000Z', 0, 'old', 2, 130000, 130000, 2, ?, 2, ?)`).run(at, at);
  raw.prepare(`insert into stay_events (stay_id, staff_id, action, changes, at) values ('11111111-1111-1111-1111-111111111111', 2, 'created', '{}', ?)`).run(at);
  raw.close();
}

test('upgrading a version 2 database keeps every record, backs it up first, and no longer needs sign-in', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hourly-upgrade-'));
  const path = join(dir, 'hourly.db');
  makeVersion2Database(path);
  const store = openDatabase(path, { configuration: legacyConfig });
  assert.ok(readdirSync(dir).some((name) => /^hourly\.db\.before-v5-.+\.db$/.test(name)));
  assert.equal(store.schemaVersion(), 5);
  assert.deepEqual(store.listRooms().map((room) => [room.number, room.room_type]), [['302', 'single']]);
  const stay = store.getStay('11111111-1111-1111-1111-111111111111');
  assert.deepEqual([stay.room_type, stay.total_price, stay.created_by, stay.notes], ['single', 130000, 'Lan', 'old']);
  assert.deepEqual([stay.pricing_mode, stay.nights, stay.override_nightly], ['hourly', null, null]);
  assert.ok(stay.rate_id);
  assert.equal(store.stayHistory(stay.id)[0].flagged, false);
  assert.equal(store.flags().items.length, 0);
  const changedStay = store.updateStay(stay.id, {
    room: stay.room, time_in: stay.time_in, time_out: stay.time_out, surcharge: stay.surcharge, notes: 'new',
  }, localActorId);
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
  assert.equal((await call('/api/stays')).body[0].created_by, 'Lan');
  assert.equal((await call('/api/stays')).body[0].updated_by, localActorName);
  assert.equal((await call(`/api/stays/${stay.id}/history`)).body[0].staff, 'Lan');

  const again = openDatabase(path);
  again.close();
  assert.equal(readdirSync(dir).filter((name) => name.includes('before-v5')).length, 1);
});

function seedLegacyActor(path) {
  const raw = new DatabaseSync(path);
  try {
    raw.exec(`insert into staff (id, name, pin_hash, created_at, admin, totp_secret, totp_step, recovery_hash)
      values (1, 'Owner', 'legacy-hash', '2026-12-01T00:00:00.000Z', 1, 'legacy-secret', 99, 'legacy-recovery-hash');
      insert into rooms (number, room_type, created_at) values ('302', 'double', '2026-12-01T00:00:00.000Z');`);
  } finally {
    raw.close();
  }
}

function removeLocalActorFromFixture(raw) {
  raw.exec(`drop trigger staff_no_delete;
    delete from staff where id = -1;
    delete from settings where key = 'hotel_config_revision';
    create trigger staff_no_delete before delete on staff
      begin select raise(abort, 'Disable staff instead.'); end;`);
}

test('upgrading version 4 preserves settings and named history but retires the old credentials', async (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hourly-v4-'));
  const path = join(dir, 'hourly.db');
  const original = openDatabase(path, { configuration: legacyConfig });
  seedLegacyActor(path);
  original.setHotel({ name: 'Hotel', address: 'Address' }, 1);
  const stay = original.createStay(openStay, 1);
  original.close();

  const raw = new DatabaseSync(path);
  removeLocalActorFromFixture(raw);
  raw.exec('pragma user_version = 4');
  raw.close();

  const store = openDatabase(path);
  const { call } = await listen(t, store, { now: startTime });
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  assert.deepEqual((await call('/api/hotel')).body, { name: 'Hotel', address: 'Address' });
  const changed = await call(`/api/stays/${stay.id}`, { method: 'PATCH', body: { ...openStay, notes: 'Changed' } });
  assert.deepEqual([changed.status, changed.body.created_by, changed.body.updated_by], [200, 'Owner', localActorName]);
  assert.deepEqual((await call(`/api/stays/${stay.id}/history`)).body.map((event) => event.staff), ['Owner', localActorName]);

  const current = new DatabaseSync(path, { readOnly: true });
  try {
    const row = current.prepare('select active, pin_hash, totp_secret, totp_step, recovery_hash from staff where id = 1').get();
    assert.deepEqual({ ...row }, { active: 0, pin_hash: '', totp_secret: null, totp_step: 0, recovery_hash: null });
    assert.deepEqual(current.prepare('pragma foreign_key_check').all(), []);
  } finally {
    current.close();
  }
});

test('upgrading version 3 preserves hourly prices, rate IDs, and historical events', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hourly-v3-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'hourly.db');
  const store = openDatabase(path, { configuration: legacyConfig });
  seedLegacyActor(path);
  const stay = store.createStay({ ...openStay, time_out: '2026-12-16T18:30:00.000Z' }, 1);
  store.close();
  const raw = new DatabaseSync(path);
  try {
    removeLocalActorFromFixture(raw);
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
    const copy = readdirSync(dir).find((name) => name.startsWith('hourly.db.before-v5-'));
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
    }, localActorId);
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
  const stay = store.createStay(openStay, localActorId);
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
