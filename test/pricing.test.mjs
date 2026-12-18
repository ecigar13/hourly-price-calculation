import assert from 'node:assert/strict';
import test from 'node:test';
import { priceStay } from '../public/pricing.mjs';
import { defaultRates, rateAt } from '../public/rates.mjs';

const start = '2026-12-16T16:30:00.000Z';
const after = (minutes, seconds = 0) => new Date(Date.parse(start) + minutes * 60_000 + seconds * 1000).toISOString();
const single = defaultRates.single;
const double = defaultRates.double;

test('14 minutes is inclusive, and zero billed hours still allow surcharges', () => {
  assert.deepEqual(priceStay(start, after(14), single, 5000), { hours: 0, roomPrice: 0, calculatedTotal: 5000, total: 5000 });
  assert.deepEqual(priceStay(start, after(14, 1), single, 0), { hours: 1, roomPrice: 100000, calculatedTotal: 100000, total: 100000 });
  assert.deepEqual(priceStay(start, after(74), single, 0), { hours: 1, roomPrice: 100000, calculatedTotal: 100000, total: 100000 });
  assert.deepEqual(priceStay(start, after(74, 1), single, 5000), { hours: 2, roomPrice: 130000, calculatedTotal: 135000, total: 135000 });
});

test('double rooms have their own rate and stays can cross midnight', () => {
  assert.deepEqual(priceStay(start, after(60), double, 0), { hours: 1, roomPrice: 130000, calculatedTotal: 130000, total: 130000 });
  assert.deepEqual(priceStay(start, after(180), double, 10000), { hours: 3, roomPrice: 210000, calculatedTotal: 220000, total: 220000 });
});

test('an agreed total, including zero, replaces only the final total', () => {
  const expected = { hours: 3, roomPrice: 210000, calculatedTotal: 220000 };
  assert.deepEqual(priceStay(start, after(180), double, 10000, 185000), { ...expected, total: 185000 });
  assert.deepEqual(priceStay(start, after(180), double, 10000, 0), { ...expected, total: 0 });
});

test('a stay uses the latest rate that took effect at or before check-in', () => {
  const rates = [
    { id: 1, room_type: 'single', effective_from: '1970-01-01T00:00:00.000Z', ...single },
    { id: 2, room_type: 'double', effective_from: '1970-01-01T00:00:00.000Z', ...double },
    { id: 3, room_type: 'single', effective_from: start, one_hour: 120000, first_hour: 110000, additional_hour: 35000 },
  ];
  assert.equal(rateAt(rates, 'single', after(-1)).id, 1);
  assert.equal(rateAt(rates, 'single', start).id, 3);
  assert.equal(rateAt(rates, 'double', after(600)).id, 2);
  assert.equal(rateAt(rates, 'single', '1960-01-01T00:00:00.000Z').id, 1);
  assert.deepEqual(priceStay(start, after(120), rateAt(rates, 'single', start), 0), { hours: 2, roomPrice: 145000, calculatedTotal: 145000, total: 145000 });
});

test('open stays have no total and invalid inputs are rejected with error codes', () => {
  assert.equal(priceStay(start, null, single, 0), null);
  assert.throws(() => priceStay(start, after(-1), single, 0), { code: 'CHECKOUT_BEFORE_CHECKIN' });
  assert.throws(() => priceStay(start, 'invalid', single, 0), { code: 'BAD_CHECKOUT' });
  assert.throws(() => priceStay('invalid', null, single, 0), { code: 'BAD_CHECKIN' });
  assert.throws(() => priceStay(start, after(1), single, -1), { code: 'BAD_SURCHARGE' });
  assert.throws(() => priceStay(start, after(1), { ...single, additional_hour: 1.5 }, 0), { code: 'BAD_RATE' });
  assert.throws(() => priceStay(start, after(1), null, 0), { code: 'BAD_RATE' });
});

test('night pricing uses Vietnam noon and rounds the early and late hours independently', () => {
  const rate = { nightly: 350000, early_hour: 30000, late_hour: 45000 };
  const price = (from, to, overrides) => priceStay(from, to, rate, 10000, null, { mode: 'night', overrides });
  assert.deepEqual(price('2026-12-16T05:00:00Z', '2026-12-17T05:00:00Z'),
    { nights: 1, earlyHours: 0, lateHours: 0, roomPrice: 350000, calculatedTotal: 360000, total: 360000 });
  assert.deepEqual(price('2026-12-16T03:59:59Z', '2026-12-18T05:00:01Z', { early_hour: 0 }),
    { nights: 2, earlyHours: 2, lateHours: 1, roomPrice: 745000, calculatedTotal: 755000, total: 755000 });
  const sameDay = price('2026-12-16T04:00:00Z', '2026-12-16T21:00:00+07:00');
  assert.deepEqual([sameDay.nights, sameDay.earlyHours, sameDay.lateHours], [1, 1, 0]);
  const acrossUtcMidnight = price('2026-12-16T17:01:00Z', '2026-12-17T05:00:00Z');
  assert.deepEqual([acrossUtcMidnight.nights, acrossUtcMidnight.earlyHours], [1, 12]);
  assert.equal(price('2026-12-16T05:00:00Z', null), null);
});
