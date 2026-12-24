import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLogger } from '../log.mjs';
import { AppError, messages, pickLanguage, translate } from '../public/i18n.mjs';

test('every message exists in both languages and every error code used in code is translated', () => {
  assert.deepEqual(Object.keys(messages.vi).sort(), Object.keys(messages.en).sort());
  const source = ['server.mjs', 'db.mjs', 'public/pricing.mjs', 'public/app.mjs']
    .map((path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')).join('\n');
  const codes = new Set([...source.matchAll(/(?:AppError|ApiError)\('([A-Z_]+)'/g)].map((match) => match[1]));
  assert.ok(codes.size > 20);
  for (const code of codes) assert.ok(messages.en[`error.${code}`], `missing error.${code}`);
});

test('the language defaults to Vietnamese unless a supported choice is saved', () => {
  assert.equal(pickLanguage('en'), 'en');
  assert.equal(pickLanguage(null, ['en-US']), 'vi');
  assert.equal(pickLanguage('xx'), 'vi');
  assert.equal(pickLanguage(), 'vi');
});

test('translations interpolate parameters and AppError messages stay in English', () => {
  assert.equal(translate('vi', 'error.ROOM_OCCUPIED', { room: '302' }).includes('302'), true);
  assert.equal(translate('vi', 'missing.key'), 'missing.key');
  const error = new AppError('ROOM_OCCUPIED', { room: '302' });
  assert.equal(error.message, 'Room 302 already has an open stay. Check that stay out first.');
  assert.equal(error.code, 'ROOM_OCCUPIED');
});

test('the logger returns an error ID and keeps recent lines', () => {
  const logger = createLogger(null, { now: () => Date.parse('2026-12-16T10:00:00.000Z') });
  const id = logger.error('request_failed', new Error('boom'), { path: '/api/stays' });
  assert.match(id, /^E-20261216-[0-9A-F]{6}$/);
  const [line] = logger.recent();
  assert.deepEqual({ ...JSON.parse(line), stack: undefined }, {
    at: '2026-12-16T10:00:00.000Z', level: 'error', event: 'request_failed', id, name: 'Error', message: 'boom', path: '/api/stays', stack: undefined,
  });
});
