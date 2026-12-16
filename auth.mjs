import { createHmac, randomBytes, randomInt, scryptSync, timingSafeEqual } from 'node:crypto';

export const pinPattern = /^\d{6}$/;
// PINs created before version 3 could have 4–8 digits; they still sign in once and must then be changed.
export const legacyPinPattern = /^\d{4,8}$/;
const base32Alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
// No 0/O or 1/I so a handwritten recovery code is easy to read back.
const recoveryAlphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const totpPeriodMs = 30_000;

export function hashSecret(text) {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString('hex')}$${scryptSync(text, salt, 32).toString('hex')}`;
}

export function secretMatches(text, stored) {
  const [, salt, hash] = stored.split('$');
  const actual = scryptSync(typeof text === 'string' ? text : '', Buffer.from(salt, 'hex'), 32);
  return timingSafeEqual(actual, Buffer.from(hash, 'hex'));
}

export function base32Encode(bytes) {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += base32Alphabet[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += base32Alphabet[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(text) {
  let bits = 0;
  let value = 0;
  const bytes = [];
  for (const char of text.toUpperCase().replace(/[\s=-]/g, '')) {
    const index = base32Alphabet.indexOf(char);
    if (index < 0) throw new Error('Invalid base32 text.');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export const newTotpSecret = () => base32Encode(randomBytes(20));
export const totpStep = (ms) => Math.floor(ms / totpPeriodMs);

export function totpCode(secret, step, digits = 6) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const hmac = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  const offset = hmac[hmac.length - 1] & 15;
  return String((hmac.readUInt32BE(offset) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}

// Accepts the current 30-second code and one on either side for clock drift.
// Returns the matching step so callers can refuse to accept the same code twice.
export function verifyTotp(secret, code, now, lastStep = -1) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return null;
  const current = totpStep(now);
  for (const step of [current, current - 1, current + 1]) {
    if (step > lastStep && timingSafeEqual(Buffer.from(totpCode(secret, step)), Buffer.from(code))) return step;
  }
  return null;
}

export function otpauthUri(secret, account, issuer) {
  const label = encodeURIComponent(`${issuer}:${account}`);
  const query = new URLSearchParams({ secret, issuer, algorithm: 'SHA1', digits: '6', period: '30' });
  return `otpauth://totp/${label}?${query.toString().replaceAll('+', '%20')}`;
}

export function newRecoveryCode() {
  const chars = Array.from({ length: 20 }, () => recoveryAlphabet[randomInt(recoveryAlphabet.length)]).join('');
  return chars.match(/.{5}/g).join('-');
}

export const normalizeRecoveryCode = (text) => (typeof text === 'string' ? text : '').toUpperCase().replace(/[^A-Z0-9]/g, '');
