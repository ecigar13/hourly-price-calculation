import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { arch, platform, release } from 'node:os';
import { localActorId, schemaVersion } from './db.mjs';
import { AppError, displayActor, isLanguage, localActorName, translate } from './public/i18n.mjs';
import { maxSurcharge } from './public/pricing.mjs';
import { isPricingMode, isRateAmount, nightRateFields } from './public/rates.mjs';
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
const maxReportDays = 366;
const statusFor = {
  JSON_REQUIRED: 415, TOO_LARGE: 413, TOO_MANY_REQUESTS: 429, FOREIGN_ORIGIN: 403,
  NOT_FOUND: 404, STAY_GONE: 404, METHOD: 405, ALREADY_REVIEWED: 409, ROOM_OCCUPIED: 409,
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
    [t('report.exportedBy'), displayActor(lang, exportedBy)],
    [t('report.exportedAt'), vietnamTime(exportedAt)],
    [],
    [t('field.room'), t('field.roomType'), t('field.checkIn'), t('field.checkOut'), t('field.billedHours'),
      t('report.roomCharge'), t('report.surcharges'), t('report.adjustedTotal'), t('report.adjustReason'),
      t('report.total'), t('field.notes'), t('report.checkedInBy'), t('report.lastEditedBy'), t('report.lastEditedAt'),
      t('report.stayId'), t('report.rateId'), ...nightReportFields.map((field) => t(`change.${field}`))],
    ...stays.map((stay) => [stay.room, t(`roomType.${stay.room_type}`), vietnamTime(stay.time_in), vietnamTime(stay.time_out),
      stay.billed_hours, stay.room_price, stay.surcharge, stay.adjusted_total, stay.adjustment_reason, stay.total_price,
      stay.notes, displayActor(lang, stay.created_by), displayActor(lang, stay.updated_by), vietnamTime(stay.updated_at), stay.id, stay.rate_id,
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
    if (field === 'created_by' || field === 'updated_by') return displayActor(lang, raw);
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
      displayActor(lang, event.staff) ?? t('report.unavailable'), event.at ? vietnamTime(event.at) : t('report.unavailable'),
      event.flagged === null ? t('report.unavailable') : t(!event.flagged ? 'value.no' : event.risk === 'high' ? 'flags.high' : 'value.yes'),
      event.reasons.map((reason) => t(`reason.${reason}`)).join('; '), displayActor(lang, event.reviewed_by) ?? '',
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
  let clientErrors = { minute: 0, count: 0 };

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
      if (path === '/api/rooms') {
        if (req.method !== 'GET') throw new AppError('METHOD');
        send(200, store.listRooms());
        return;
      }
      if (path === '/api/rates') {
        if (req.method !== 'GET') throw new AppError('METHOD');
        const history = store.listRates();
        send(200, {
          rates: history.filter((rate) => rate.pricing_mode === 'hourly'), current: store.currentRates(),
          night_rates: history.filter((rate) => rate.pricing_mode === 'night'), current_night: store.currentRates('night'),
        });
        return;
      }
      if (path === '/api/hotel') {
        if (req.method === 'GET') send(200, store.hotel());
        else if (post) send(200, store.setHotel(await readJson(req), localActorId));
        else throw new AppError('METHOD');
        return;
      }
      if (path === '/api/flags') {
        if (req.method !== 'GET') throw new AppError('METHOD');
        send(200, store.flags(url.searchParams.get('all') === '1'));
        return;
      }
      if (post && path === '/api/flags/review') {
        const { kind, id, note } = await readJson(req);
        store.review(kind, id, note, localActorId);
        send(200, { unreviewed: store.unreviewedCount() });
        return;
      }
      if (path === '/api/support') {
        if (req.method !== 'GET') throw new AppError('METHOD');
        res.writeHead(200, {
          'Content-Type': 'text/plain; charset=utf-8',
          'Content-Disposition': 'attachment; filename="support.txt"',
        });
        res.end(supportReport());
        return;
      }
      if (path === '/api/report' || path === '/api/report/changes') {
        if (req.method !== 'GET') throw new AppError('METHOD');
        const from = url.searchParams.get('from');
        const to = url.searchParams.get('to');
        const lang = isLanguage(url.searchParams.get('lang')) ? url.searchParams.get('lang') : 'en';
        if (!isTimestamp(from) || !isTimestamp(to) || Date.parse(to) <= Date.parse(from)) throw new AppError('BAD_REPORT_RANGE');
        if (Date.parse(to) - Date.parse(from) > maxReportDays * 86_400_000) throw new AppError('REPORT_TOO_LONG', { days: maxReportDays });
        const options = { from, to, exportedBy: localActorName, exportedAt: new Date(clock()).toISOString(), hotel: store.hotel(), lang };
        const report = store.report(from, to);
        report.versions = store.reportHistory(report.stays);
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
      if (history) {
        if (req.method !== 'GET') throw new AppError('METHOD');
        if (!store.getStay(id)) throw new AppError('STAY_GONE');
        send(200, store.stayHistory(id));
      } else if (req.method === 'GET' && !id) {
        send(200, store.listStays());
      } else if (post && !id) {
        send(201, store.createStay(validateStay(body), localActorId, new Date(clock())));
      } else if (req.method === 'PATCH' && id) {
        const stay = store.updateStay(id, validateStay(body), localActorId, new Date(clock()));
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
