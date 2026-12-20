import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  base32Decode, base32Encode, hashSecret, newRecoveryCode, normalizeRecoveryCode, secretMatches, totpCode, verifyTotp,
} from '../auth.mjs';
import { createLogger } from '../log.mjs';
import { AppError, messages, pickLanguage, translate } from '../public/i18n.mjs';

const rfcSecret = base32Encode(Buffer.from('12345678901234567890'));

test('authenticator codes match the RFC 6238 test vectors', () => {
  assert.equal(rfcSecret, 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  assert.deepEqual(base32Decode(rfcSecret), Buffer.from('12345678901234567890'));
  assert.equal(totpCode(rfcSecret, Math.floor(59 / 30)), '287082');
  assert.equal(totpCode(rfcSecret, Math.floor(1111111109 / 30)), '081804');
  assert.equal(totpCode(rfcSecret, Math.floor(2000000000 / 30)), '279037');
});

test('authenticator codes allow one step of clock drift and are never accepted twice', () => {
  const now = 1_111_111_109_000;
  const step = Math.floor(now / 30_000);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step), now), step);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step - 1), now), step - 1);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step + 1), now), step + 1);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step - 2), now), null);
  assert.equal(verifyTotp(rfcSecret, totpCode(rfcSecret, step), now, step), null);
  assert.equal(verifyTotp(rfcSecret, '12345', now), null);
  assert.equal(verifyTotp(rfcSecret, null, now), null);
});

test('recovery codes are readable, normalized when typed, and stored only as hashes', () => {
  const code = newRecoveryCode();
  assert.match(code, /^[A-HJ-NP-Z2-9]{5}(?:-[A-HJ-NP-Z2-9]{5}){3}$/);
  const stored = hashSecret(normalizeRecoveryCode(code));
  assert.ok(!stored.includes(normalizeRecoveryCode(code)));
  assert.ok(secretMatches(normalizeRecoveryCode(` ${code.toLowerCase().replaceAll('-', ' ')} `), stored));
  assert.ok(!secretMatches(normalizeRecoveryCode(newRecoveryCode()), stored));
});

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
  const error = new AppError('LOCKED', { minutes: 5 });
  assert.equal(error.message, 'Too many wrong attempts. Try again in 5 minutes.');
  assert.equal(error.code, 'LOCKED');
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
