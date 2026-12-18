import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { arch, platform, release } from 'node:os';
import { normalizeStaffName, schemaVersion } from './db.mjs';
import { AppError, isLanguage, translate } from './public/i18n.mjs';
import { maxSurcharge } from './public/pricing.mjs';
import { isPricingMode, isRateAmount, nightRateFields } from './public/rates.mjs';
import {
  hashSecret, legacyPinPattern, newRecoveryCode, newTotpSecret, normalizeRecoveryCode, otpauthUri, pinPattern, verifyTotp,
} from './auth.mjs';
import { qrMatrix } from './qr.mjs';
import { createLogger } from './log.mjs';

export const appId = 'hourly-price-calculation';
export const appName = 'Hourly Price Calculation';
const host = '127.0.0.1';
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.mjs', ['app.mjs', 'text/javascript']],
  ['/pricing.mjs', ['pricing.mjs', 'text/javascript']],
  ['/rates.mjs', ['rates.mjs', 'text/javascript']],
  ['/i18n.mjs', ['i18n.mjs', 'text/javascript']],
]);
const stayPath = /^\/api\/stays(?:\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(\/history)?)?$/i;
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;
const employeeHours = 10;
const managerMinutes = 5;
const maxFailures = 5;
const lockMinutes = 5;
const maxReportDays = 366;
const enrollMinutes = 15;
const maxEnrollAttempts = 5;
const statusFor = {
  JSON_REQUIRED: 415, TOO_LARGE: 413, WRONG_CREDENTIALS: 401, SIGN_IN_REQUIRED: 401, SESSION_EXPIRED: 401,
  LOCKED: 429, TOO_MANY_ATTEMPTS: 429, TOO_MANY_REQUESTS: 429, ADMIN_REQUIRED: 403, PIN_CHANGE_REQUIRED: 403,
  FOREIGN_ORIGIN: 403, NOT_FOUND: 404, STAY_GONE: 404, METHOD: 405, SETUP_DONE: 409, ALREADY_REVIEWED: 409,
  ROOM_OCCUPIED: 409, ROOM_EXISTS: 409, NAME_TAKEN: 409, SETUP_EXPIRED: 410,
};

async function readJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) throw new AppError('JSON_REQUIRED');
  let length = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 8192) throw new AppError('TOO_LARGE');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new AppError('BAD_JSON');
}

const isTimestamp = (value) => typeof value === 'string' && timestamp.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

// The store selects the default rate and computes prices, including any explicit overrides.
export function validateStay({ room, time_in, time_out, surcharge, notes, adjusted_total = null, adjustment_reason = '',
  pricing_mode, ...fields }) {
  if (typeof room !== 'string' || !room.trim() || [...room.trim()].length > 30) throw new AppError('ROOM_REQUIRED');
  if (typeof notes !== 'string' || [...notes].length > 500) throw new AppError('NOTES_TOO_LONG');
  if (!isTimestamp(time_in) || (time_out !== null && !isTimestamp(time_out))) throw new AppError('BAD_TIMES');
  if (!Number.isInteger(surcharge) || surcharge < 0 || surcharge > maxSurcharge) throw new AppError('BAD_SURCHARGE');
  if (adjusted_total !== null && (!Number.isInteger(adjusted_total) || adjusted_total < 0 || adjusted_total > maxSurcharge)) {
    throw new AppError('BAD_ADJUSTMENT');
  }
  const reason = typeof adjustment_reason === 'string' ? adjustment_reason.trim() : null;
  if (reason === null || [...reason].length > 200) throw new AppError('ADJUST_NEEDS_REASON');
  if (adjusted_total !== null) {
    if (!reason) throw new AppError('ADJUST_NEEDS_REASON');
    if (time_out === null) throw new AppError('ADJUST_NEEDS_CHECKOUT');
  }
  if (pricing_mode !== undefined && !isPricingMode(pricing_mode)) throw new AppError('BAD_PRICING_MODE');
  const stay = {
    room: room.trim(), time_in, time_out, surcharge, notes, adjusted_total,
    adjustment_reason: adjusted_total === null ? '' : reason,
  };
  if (pricing_mode !== undefined) stay.pricing_mode = pricing_mode;
  for (const field of nightRateFields) {
    const key = `override_${field}`;
    if (!Object.hasOwn(fields, key)) continue;
    const value = fields[key];
    if (value !== null && !isRateAmount(value)) throw new AppError('BAD_RATE');
    if (value !== null && time_out === null) throw new AppError('ADJUST_NEEDS_CHECKOUT');
    stay[key] = value;
  }
  return stay;
}

const vietnamTime = (iso) => iso && new Date(Date.parse(iso) + 7 * 3_600_000).toISOString().slice(0, 19).replace('T', ' ');
const nightReportFields = ['pricing_mode', 'nights', 'early_hours', 'late_hours'];
const overrideReportFields = nightRateFields.map((field) => `override_${field}`);

function csvCell(value) {
  let text = value === null || value === undefined ? '' : String(value);
  // Stop spreadsheet apps from running formulas typed into rooms, notes or names.
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function reportCsv({ stays, openStays, versions }, { from, to, exportedBy, exportedAt, hotel = { name: '', address: '' }, lang = 'en' }) {
  const t = (key) => translate(lang, key);
  const sum = (field) => stays.reduce((total, stay) => total + (stay[field] ?? 0), 0);
  const rows = [
    [t('report.csvTitle')],
    [t('report.hotel'), hotel.name],
    [t('report.address'), hotel.address],
    [t('report.csvFrom'), vietnamTime(from)],
    [t('report.csvTo'), vietnamTime(to)],
    [t('report.exportedBy'), exportedBy],
    [t('report.exportedAt'), vietnamTime(exportedAt)],
    [],
    [t('field.room'), t('field.roomType'), t('field.checkIn'), t('field.checkOut'), t('field.billedHours'),
      t('report.roomCharge'), t('report.surcharges'), t('report.adjustedTotal'), t('report.adjustReason'),
      t('report.total'), t('field.notes'), t('report.checkedInBy'), t('report.lastEditedBy'), t('report.lastEditedAt'),
      t('report.stayId'), t('report.rateId'), ...nightReportFields.map((field) => t(`change.${field}`))],
    ...stays.map((stay) => [stay.room, t(`roomType.${stay.room_type}`), vietnamTime(stay.time_in), vietnamTime(stay.time_out),
      stay.billed_hours, stay.room_price, stay.surcharge, stay.adjusted_total, stay.adjustment_reason, stay.total_price,
      stay.notes, stay.created_by, stay.updated_by, vietnamTime(stay.updated_at), stay.id, stay.rate_id,
      t(`pricingMode.${stay.pricing_mode ?? 'hourly'}`), stay.nights, stay.early_hours, stay.late_hours]),
    [],
    [t('report.staysCheckedOut'), stays.length],
    [t('report.roomCharges'), sum('room_price')],
    [t('report.surcharges'), sum('surcharge')],
    [t('report.total'), sum('total_price')],
    [t('report.openAtExport'), openStays],
  ];
  if (versions) rows.push(...changeReportRows(versions, lang));
  return toCsv(rows);
}

// The byte-order mark makes Excel on Windows read the file as UTF-8 (Vietnamese text).
const toCsv = (rows) => `\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;

function changeReportRows(versions, lang) {
  const t = (key, params) => translate(lang, key, params);
  const value = (state, field) => {
    if (!Object.hasOwn(state, field)) return t('report.unavailable');
    const raw = state[field];
    if (raw === null || raw === '') return '';
    if (field === 'time_in' || field === 'time_out') return vietnamTime(raw);
    if (field === 'room_type') return t(`roomType.${raw}`);
    if (field === 'pricing_mode') return t(`pricingMode.${raw}`);
    if (field === 'updated_at') return vietnamTime(raw);
    return raw;
  };
  const fields = ['room', 'room_type', 'time_in', 'time_out', 'billed_hours', 'room_price', 'surcharge',
    'adjusted_total', 'adjustment_reason', 'total_price', 'notes', 'created_by', 'updated_by', 'updated_at'];
  return [
    [],
    [t('report.changesTitle')],
    [t('report.changesScope')],
    [t('report.eventId'), t('report.version'), t('report.stayId'), t('field.room'), t('field.roomType'),
      t('field.checkIn'), t('field.checkOut'), t('field.billedHours'), t('report.roomCharge'), t('report.surcharges'),
      t('report.adjustedTotal'), t('report.adjustReason'), t('report.total'), t('field.notes'), t('report.checkedInBy'),
      t('report.lastEditedBy'), t('report.lastEditedAt'), t('report.rateId'), t('report.recordedBy'), t('report.recordedAt'),
      t('report.flagged'), t('report.riskReasons'), t('report.reviewedBy'), t('report.historyGap'),
      ...[...nightReportFields, ...overrideReportFields].map((field) => t(`change.${field}`))],
    ...versions.map((event) => [
      event.id ?? t('report.unavailable'), event.version === 0 ? t('report.original') : t('report.versionNumber', { number: event.version }),
      event.stay_id, ...fields.map((field) => value(event.state, field)), value(event.state, 'rate_id'),
      event.staff ?? t('report.unavailable'), event.at ? vietnamTime(event.at) : t('report.unavailable'),
      event.flagged === null ? t('report.unavailable') : t(!event.flagged ? 'value.no' : event.risk === 'high' ? 'flags.high' : 'value.yes'),
      event.reasons.map((reason) => t(`reason.${reason}`)).join('; '), event.reviewed_by ?? '',
      t(event.gap ? 'value.yes' : 'value.no'),
      ...[...nightReportFields, ...overrideReportFields].map((field) => value(event.state, field)),
    ]),
    [],
    [t('report.edits'), versions.filter((event) => event.action === 'updated').length],
    [t('report.flaggedEdits'), versions.filter((event) => event.action === 'updated' && event.flagged).length],
  ];
}

export function buildServer({ store, clock = () => Date.now(), logger = createLogger(null), version = '0.0.0', dataPath = '' } = {}) {
  if (!store) throw new Error('buildServer needs a store from openDatabase().');
  const sessions = new Map();
  const failures = new Map();
  const enrollments = new Map();
  let clientErrors = { minute: 0, count: 0 };

  const knownName = (key) => store.activeStaffNames().some((known) => known.toLowerCase() === key);
  const nameKey = (name) => {
    try {
      return normalizeStaffName(name).toLowerCase();
    } catch {
      return null;
    }
  };
  function assertNotLocked(key) {
    if (key && failures.get(key)?.lockedUntil > clock()) throw new AppError('LOCKED', { minutes: lockMinutes });
  }
  function recordFailure(key) {
    // Only real staff names count, so spelling variants cannot reset a lockout or grow this map.
    if (!key || !knownName(key)) return;
    const record = failures.get(key);
    const count = (record?.lockedUntil ? 0 : record?.count ?? 0) + 1;
    failures.set(key, count >= maxFailures ? { count, lockedUntil: clock() + lockMinutes * 60_000 } : { count });
    if (count >= maxFailures) logger.warn('sign_in_locked', { minutes: lockMinutes });
  }

  function issueSession(staff, { mustChangePin = false } = {}) {
    const token = randomBytes(32).toString('base64url');
    sessions.clear();
    const expiresAt = clock() + (staff.admin ? managerMinutes * 60_000 : employeeHours * 3_600_000);
    sessions.set(token, { staffId: staff.id, revision: staff.revision, expiresAt, mustChangePin });
    return { token, name: staff.name, admin: Boolean(staff.admin), expiresAt, must_change_pin: mustChangePin };
  }

  function startEnrollment(details) {
    for (const [token, pending] of enrollments) if (pending.expires <= clock()) enrollments.delete(token);
    while (enrollments.size >= 20) enrollments.delete(enrollments.keys().next().value);
    const token = randomBytes(32).toString('base64url');
    const secret = newTotpSecret();
    enrollments.set(token, { ...details, secret, attempts: 0, expires: clock() + enrollMinutes * 60_000 });
    const uri = otpauthUri(secret, details.name, appName);
    return { token, secret, uri, qr: qrMatrix(uri).map((row) => row.map(Number).join('')), need_pin: Boolean(details.needPin) };
  }

  function pendingEnrollment(token) {
    const pending = typeof token === 'string' && enrollments.get(token);
    if (!pending || pending.expires <= clock()) {
      if (pending) enrollments.delete(token);
      throw new AppError('SETUP_EXPIRED');
    }
    return pending;
  }

  function signIn({ name, pin, code }) {
    if (typeof name !== 'string' || !name.trim() || typeof pin !== 'string' || !pin) throw new AppError('NAME_PIN_REQUIRED');
    const key = nameKey(name);
    if (!key) throw new AppError('WRONG_CREDENTIALS');
    assertNotLocked(key);
    const staff = store.verifyStaff(name, pin);
    if (staff?.admin && !staff.totpSecret) {
      // A manager created before authenticator support (or with the terminal tool) adds one now.
      failures.delete(key);
      return { enroll: startEnrollment({ kind: 'upgrade', staffId: staff.id, revision: staff.revision, name: staff.name, needPin: !pinPattern.test(pin) }) };
    }
    const step = staff?.admin ? verifyTotp(staff.totpSecret, code, clock(), staff.totpStep) : null;
    if (!staff || (staff.admin && (step === null || !store.useTotpStep(staff.id, step)))) {
      recordFailure(key);
      throw new AppError('WRONG_CREDENTIALS');
    }
    failures.delete(key);
    return issueSession(staff, { mustChangePin: !staff.admin && !pinPattern.test(pin) });
  }

  function authenticate(req, { allowPinChange = false } = {}) {
    const token = /^Bearer ([\w-]+)$/.exec(req.headers.authorization ?? '')?.[1];
    const session = token && sessions.get(token);
    if (!session) throw new AppError('SIGN_IN_REQUIRED');
    const staff = session.expiresAt > clock() && store.activeStaff(session.staffId);
    if (!staff || staff.revision !== session.revision) {
      sessions.delete(token);
      throw new AppError('SESSION_EXPIRED');
    }
    if (session.mustChangePin && !allowPinChange) throw new AppError('PIN_CHANGE_REQUIRED');
    return { token, staff, session };
  }

  function requireAdmin(req) {
    const auth = authenticate(req);
    if (!auth.staff.admin) throw new AppError('ADMIN_REQUIRED');
    return auth;
  }

  function supportReport() {
    const lines = [
      `${appName} support file`,
      `Created: ${new Date(clock()).toISOString()}`,
      `App version: ${version}`,
      `Database schema: ${store.schemaVersion()} (app expects ${schemaVersion})`,
      `Node.js: ${process.version}`,
      `Windows: ${platform()} ${release()} ${arch()}`,
      `Hotel: ${store.hotel().name}`,
      `Address: ${store.hotel().address}`,
      `Data file: ${dataPath}`,
      `Logs folder: ${logger.dir ?? '(not saved)'}`,
      `Counts: ${JSON.stringify(store.counts())}`,
      '',
      'Recent log entries (newest last):',
      ...logger.recent(300),
    ];
    return `${lines.join('\r\n')}\r\n`;
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const send = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    };
    let path = '';
    try {
      const origin = `http://${host}:${server.address().port}`;
      if (`http://${req.headers.host}` !== origin || (req.headers.origin && req.headers.origin !== origin)) {
        throw new AppError('FOREIGN_ORIGIN');
      }
      const url = new URL(req.url, origin);
      path = url.pathname;
      const asset = assets.get(path);
      if (req.method === 'GET' && asset) {
        const body = await readFile(new URL(`./public/${asset[0]}`, import.meta.url));
        res.writeHead(200, { 'Content-Type': `${asset[1]}; charset=utf-8` });
        res.end(body);
        return;
      }
      const post = req.method === 'POST';
      if (req.method === 'GET' && path === '/api/about') {
        send(200, { app: appId, version });
        return;
      }
      if (req.method === 'GET' && path === '/api/staff') {
        send(200, { names: store.activeStaffNames(), manager: store.adminName(), setup: !store.hasAdmin(), hotel: store.hotel() });
        return;
      }
      if (post && path === '/api/client-error') {
        const minute = Math.floor(clock() / 60_000);
        if (clientErrors.minute !== minute) clientErrors = { minute, count: 0 };
        if (++clientErrors.count > 20) throw new AppError('TOO_MANY_REQUESTS');
        const { message, stack, where } = await readJson(req);
        const id = logger.error('browser_error', { message: String(message ?? '').slice(0, 500), stack: String(stack ?? '').slice(0, 2000) },
          { where: String(where ?? '').slice(0, 100) });
        send(200, { id });
        return;
      }
      if (post && path === '/api/setup/start') {
        const { name, pin } = await readJson(req);
        if (store.hasAdmin()) throw new AppError('SETUP_DONE');
        const clean = normalizeStaffName(name);
        if (typeof pin !== 'string' || !pinPattern.test(pin)) throw new AppError('PIN_FORMAT');
        if (store.activeStaffNames().some((known) => known.toLowerCase() === clean.toLowerCase())) throw new AppError('NAME_TAKEN');
        send(200, startEnrollment({ kind: 'setup', name: clean, pinHash: hashSecret(pin) }));
        return;
      }
      if (post && path === '/api/recover/start') {
        const { name, recovery_code: code } = await readJson(req);
        const key = nameKey(name);
        if (!key || !normalizeRecoveryCode(code)) throw new AppError('WRONG_RECOVERY');
        assertNotLocked(key);
        const admin = store.verifyRecovery(name, code);
        if (!admin) {
          recordFailure(key);
          throw new AppError('WRONG_RECOVERY');
        }
        failures.delete(key);
        logger.info('recovery_started');
        send(200, startEnrollment({ kind: 'recover', staffId: admin.id, revision: admin.revision, name: admin.name, needPin: true }));
        return;
      }
      if (post && path === '/api/enroll/verify') {
        const { token, code, pin } = await readJson(req);
        const pending = pendingEnrollment(token);
        if (pending.needPin && (typeof pin !== 'string' || !pinPattern.test(pin))) throw new AppError('PIN_FORMAT');
        const step = verifyTotp(pending.secret, code, clock());
        if (step === null) {
          if (++pending.attempts >= maxEnrollAttempts) {
            enrollments.delete(token);
            throw new AppError('TOO_MANY_ATTEMPTS');
          }
          throw new AppError('BAD_CODE');
        }
        const recoveryCode = newRecoveryCode();
        Object.assign(pending, {
          step, verified: true, recoveryHash: hashSecret(normalizeRecoveryCode(recoveryCode)),
          ...(pending.needPin ? { pinHash: hashSecret(pin) } : {}),
        });
        send(200, { recovery_code: recoveryCode });
        return;
      }
      if (post && path === '/api/enroll/finish') {
        const { token } = await readJson(req);
        const pending = pendingEnrollment(token);
        if (!pending.verified) throw new AppError('BAD_CODE');
        const security = { pinHash: pending.pinHash ?? null, totpSecret: pending.secret, totpStep: pending.step, recoveryHash: pending.recoveryHash };
        let staff;
        if (pending.kind === 'setup') {
          const admin = store.bootstrapAdmin(pending.name, security);
          staff = store.activeStaff(admin.id);
        } else {
          // A pending upgrade or recovery is void once the account changed (for example another enrollment finished first).
          if (store.activeStaff(pending.staffId)?.revision !== pending.revision) {
            enrollments.delete(token);
            throw new AppError('SETUP_EXPIRED');
          }
          staff = store.setManagerSecurity(pending.staffId, security, pending.kind === 'recover' ? 'manager_recovered' : 'authenticator_set');
          staff = store.activeStaff(staff.id);
        }
        for (const [other, entry] of enrollments) if (other === token || entry.staffId === staff.id) enrollments.delete(other);
        logger.info('manager_security_saved', { kind: pending.kind });
        send(200, issueSession(staff));
        return;
      }
      if (post && path === '/api/sign-in') {
        send(200, signIn(await readJson(req)));
        return;
      }
      if (post && path === '/api/sign-out') {
        sessions.delete(authenticate(req, { allowPinChange: true }).token);
        res.writeHead(204).end();
        return;
      }
      if (post && path === '/api/pin') {
        const { pin } = await readJson(req);
        const { staff } = authenticate(req, { allowPinChange: true });
        if (staff.admin) throw new AppError('ADMIN_PIN_VIA_RECOVERY');
        send(200, issueSession(store.setOwnPin(staff.id, pin)));
        return;
      }
      if (path === '/api/employees') {
        const body = post ? await readJson(req) : null;
        const { staff } = requireAdmin(req);
        if (body) {
          const { action, name, pin } = body;
          if (action === 'add') store.addStaff(name, pin, staff.id);
          else if (action === 'pin') store.setPin(name, pin, staff.id);
          else if (action === 'enable' || action === 'disable') store.setActive(name, action === 'enable', staff.id);
          else throw new AppError('BAD_ACTION');
        } else if (req.method !== 'GET') throw new AppError('METHOD');
        send(200, store.listStaff());
        return;
      }
      if (path === '/api/rooms') {
        const body = post ? await readJson(req) : null;
        if (body) {
          const { staff } = requireAdmin(req);
          const { action, number, room_type, active } = body;
          if (action === 'add') store.addRoom(number, room_type, staff.id);
          else if (action === 'update') store.updateRoom(number, { room_type, active }, staff.id);
          else throw new AppError('BAD_ACTION');
        } else if (req.method === 'GET') authenticate(req);
        else throw new AppError('METHOD');
        send(200, store.listRooms());
        return;
      }
      if (path === '/api/rates') {
        const body = post ? await readJson(req) : null;
        if (body) {
          const { staff } = requireAdmin(req);
          const { room_type, reason, pricing_mode = 'hourly' } = body;
          store.setRate(room_type, body, reason, staff.id, 'ui', pricing_mode);
        } else if (req.method === 'GET') authenticate(req);
        else throw new AppError('METHOD');
        const history = store.listRates();
        send(200, {
          rates: history.filter((rate) => rate.pricing_mode === 'hourly'), current: store.currentRates(),
          night_rates: history.filter((rate) => rate.pricing_mode === 'night'), current_night: store.currentRates('night'),
        });
        return;
      }
      if (path === '/api/hotel') {
        const body = post ? await readJson(req) : null;
        if (!post) throw new AppError('METHOD');
        const { staff } = requireAdmin(req);
        send(200, store.setHotel(body, staff.id));
        return;
      }
      if (path === '/api/flags') {
        if (req.method !== 'GET') throw new AppError('METHOD');
        requireAdmin(req);
        send(200, store.flags(url.searchParams.get('all') === '1'));
        return;
      }
      if (post && path === '/api/flags/review') {
        const { kind, id, note } = await readJson(req);
        const { staff } = requireAdmin(req);
        store.review(kind, id, note, staff.id);
        send(200, { unreviewed: store.unreviewedCount() });
        return;
      }
      if (path === '/api/support') {
        if (req.method !== 'GET') throw new AppError('METHOD');
        requireAdmin(req);
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="support.txt"',
        });
        res.end(supportReport());
        return;
      }
      if (path === '/api/report' || path === '/api/report/changes') {
        if (req.method !== 'GET') throw new AppError('METHOD');
        const changes = path === '/api/report/changes';
        const { staff } = changes ? requireAdmin(req) : authenticate(req);
        const from = url.searchParams.get('from');
        const to = url.searchParams.get('to');
        const lang = isLanguage(url.searchParams.get('lang')) ? url.searchParams.get('lang') : 'en';
        if (!isTimestamp(from) || !isTimestamp(to) || Date.parse(to) <= Date.parse(from)) throw new AppError('BAD_REPORT_RANGE');
        if (Date.parse(to) - Date.parse(from) > maxReportDays * 86_400_000) throw new AppError('REPORT_TOO_LONG', { days: maxReportDays });
        const options = { from, to, exportedBy: staff.name, exportedAt: new Date(clock()).toISOString(), hotel: store.hotel(), lang };
        const report = store.report(from, to);
        if (staff.admin) report.versions = store.reportHistory(report.stays);
        const csv = reportCsv(report, options);
        res.writeHead(200, {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="stay-report.csv"',
        });
        res.end(csv);
        return;
      }
      const route = stayPath.exec(path);
      if (!route) throw new AppError('NOT_FOUND');
      const [, id, history] = route;
      const writing = (post && !id) || (req.method === 'PATCH' && id && !history);
      const body = writing ? await readJson(req) : null;
      const { staff } = history ? requireAdmin(req) : authenticate(req);
      if (history) {
        if (req.method !== 'GET') throw new AppError('METHOD');
        if (!store.getStay(id)) throw new AppError('STAY_GONE');
        send(200, store.stayHistory(id));
      } else if (req.method === 'GET' && !id) {
        send(200, store.listStays());
      } else if (post && !id) {
        send(201, store.createStay(validateStay(body), staff.id, new Date(clock())));
      } else if (req.method === 'PATCH' && id) {
        const stay = store.updateStay(id, validateStay(body), staff.id, new Date(clock()));
        if (!stay) throw new AppError('STAY_GONE');
        send(200, stay);
      } else {
        throw new AppError('METHOD');
      }
    } catch (error) {
      if (error instanceof AppError) {
        send(statusFor[error.code] ?? 400, { error: error.message, code: error.code, params: error.params });
      } else {
        const id = logger.error('request_failed', error, { method: req.method, path });
        send(500, { error: translate('en', 'error.SERVER_ERROR', { id }), code: 'SERVER_ERROR', params: { id } });
      }
    }
  });
  return server;
}
