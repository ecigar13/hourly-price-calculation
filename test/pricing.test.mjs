import assert from 'node:assert/strict';
import test from 'node:test';
import { priceStay, roomTypeFor } from '../public/pricing.mjs';

const start = '2026-12-16T16:30:00.000Z';
const after = (minutes, seconds = 0) => new Date(Date.parse(start) + minutes * 60_000 + seconds * 1000).toISOString();

test('14 minutes is inclusive, and zero billed hours still allow surcharges', () => {
  assert.deepEqual(priceStay(start, after(14), 'single', 5000), { hours: 0, roomPrice: 0, total: 5000 });
  assert.deepEqual(priceStay(start, after(14, 1), 'single', 0), { hours: 1, roomPrice: 100000, total: 100000 });
  assert.deepEqual(priceStay(start, after(74), 'single', 0), { hours: 1, roomPrice: 100000, total: 100000 });
  assert.deepEqual(priceStay(start, after(74, 1), 'single', 5000), { hours: 2, roomPrice: 130000, total: 135000 });
});

test('double rooms have their own rate and stays can cross midnight', () => {
  assert.deepEqual(priceStay(start, after(60), roomTypeFor('302'), 0), { hours: 1, roomPrice: 130000, total: 130000 });
  assert.deepEqual(priceStay(start, after(180), roomTypeFor('402'), 10000), { hours: 3, roomPrice: 210000, total: 220000 });
  assert.equal(roomTypeFor('103'), 'single');
});

test('open stays have no total and invalid inputs are rejected', () => {
  assert.equal(priceStay(start, null, 'single', 0), null);
  assert.throws(() => priceStay(start, after(-1), 'single', 0), /before check-in/);
  assert.throws(() => priceStay(start, 'invalid', 'single', 0), /valid checkout/);
  assert.throws(() => priceStay(start, after(1), 'single', -1), /surcharge/);
  assert.throws(() => priceStay(start, after(1), 'constructor', 0), /valid room type/);
});
