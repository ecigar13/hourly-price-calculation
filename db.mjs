import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { hashSecret, legacyPinPattern, normalizeRecoveryCode, pinPattern, secretMatches } from './auth.mjs';
import { AppError } from './public/i18n.mjs';
import { priceStay } from './public/pricing.mjs';
import {
  defaultRates, isPricingMode, isRateAmount, isRoomType, isValidRate, nightRateFields, rateAt, rateFields, roomTypes,
} from './public/rates.mjs';

export const schemaVersion = 4;
export const defaultDatabasePath = fileURLToPath(new URL('./data/hourly.db', import.meta.url));
const overrideFields = nightRateFields.map((field) => `override_${field}`);
const computedUnits = ['billed_hours', 'nights', 'early_hours', 'late_hours'];
const auditedFields = ['room', 'room_type', 'time_in', 'time_out', 'surcharge', 'notes',
  'adjusted_total', 'adjustment_reason', 'pricing_mode', ...overrideFields, 'rate_id', ...computedUnits, 'room_price', 'total_price'];
const lateEditMs = 24 * 3_600_000;

const schemaV1 = `
create table if not exists staff (
  id integer primary key,
  name text not null unique collate nocase check (length(name) between 1 and 40),
  pin_hash text not null,
  active integer not null default 1 check (active in (0, 1)),
  created_at text not null
);
create table if not exists stays (
  id text primary key,
  room text not null check (length(room) between 1 and 30),
  room_type text not null check (room_type in ('single', 'double')),
  time_in text not null,
  time_out text check (time_out is null or time_out >= time_in),
  surcharge integer not null default 0 check (surcharge >= 0),
  notes text not null default '' check (length(notes) <= 500),
  billed_hours integer,
  room_price integer,
  total_price integer,
  created_by integer not null references staff (id),
  created_at text not null,
  updated_by integer not null references staff (id),
  updated_at text not null
);
create index if not exists stays_time_out_idx on stays (time_out, time_in);
create table if not exists stay_events (
  id integer primary key,
  stay_id text not null references stays (id),
  staff_id integer not null references staff (id),
  action text not null check (action in ('created', 'updated')),
  changes text not null,
  at text not null
);
create index if not exists stay_events_stay_idx on stay_events (stay_id, id);
create trigger if not exists stay_events_no_update before update on stay_events
begin select raise(abort, 'The audit log is append-only.'); end;
`;

const schemaV2 = `
alter table staff add column admin integer not null default 0 check (admin in (0, 1));
alter table staff add column revision integer not null default 0;
create unique index one_admin on staff(admin) where admin = 1;
create trigger staff_identity before update of id, name, admin on staff
  begin select raise(abort, 'Staff identity cannot change.'); end;
create trigger staff_no_delete before delete on staff
  begin select raise(abort, 'Disable staff instead.'); end;
`;

const schemaV3 = `
alter table staff add column totp_secret text;
alter table staff add column totp_step integer not null default 0;
alter table staff add column recovery_hash text;
create table rooms (
  id integer primary key,
  number text not null unique collate nocase check (length(number) between 1 and 30),
  room_type text not null check (room_type in ('single', 'double')),
  active integer not null default 1 check (active in (0, 1)),
  created_at text not null
);
create trigger rooms_number_fixed before update of id, number on rooms
  begin select raise(abort, 'Room numbers cannot change.'); end;
create trigger rooms_no_delete before delete on rooms
  begin select raise(abort, 'Deactivate rooms instead.'); end;
create table rates (
  id integer primary key,
  room_type text not null check (room_type in ('single', 'double')),
  one_hour integer not null check (one_hour >= 0),
  first_hour integer not null check (first_hour >= 0),
  additional_hour integer not null check (additional_hour >= 0),
  effective_from text not null,
  created_by integer references staff (id),
  created_at text not null,
  reason text not null default '' check (length(reason) <= 200)
);
create trigger rates_no_update before update on rates
  begin select raise(abort, 'Rate history is append-only.'); end;
create trigger rates_no_delete before delete on rates
  begin select raise(abort, 'Rate history is append-only.'); end;
create table settings (key text primary key, value text not null);
create table admin_events (
  id integer primary key,
  staff_id integer not null references staff (id),
  action text not null,
  subject text not null default '',
  changes text not null,
  risk text not null default 'normal' check (risk in ('normal', 'high')),
  reasons text not null default '[]',
  source text not null default 'ui',
  at text not null
);
create trigger admin_events_no_update before update on admin_events
  begin select raise(abort, 'The audit log is append-only.'); end;
create trigger admin_events_no_delete before delete on admin_events
  begin select raise(abort, 'The audit log is append-only.'); end;
create table reviews (
  id integer primary key,
  kind text not null check (kind in ('stay', 'admin')),
  event_id integer not null,
  staff_id integer not null references staff (id),
  note text not null default '' check (length(note) <= 300),
  at text not null,
  unique (kind, event_id)
);
create trigger reviews_no_update before update on reviews
  begin select raise(abort, 'Reviews cannot be changed.'); end;
create trigger reviews_no_delete before delete on reviews
  begin select raise(abort, 'Reviews cannot be deleted.'); end;
alter table stays add column rate_id integer references rates (id);
alter table stays add column adjusted_total integer check (adjusted_total is null or adjusted_total >= 0);
alter table stays add column adjustment_reason text not null default '' check (length(adjustment_reason) <= 200);
alter table stay_events add column source text not null default 'ui';
alter table stay_events add column flagged integer not null default 0 check (flagged in (0, 1));
alter table stay_events add column risk text not null default 'normal' check (risk in ('normal', 'high'));
alter table stay_events add column reasons text not null default '[]';
create index stays_open_room_idx on stays (room) where time_out is null;
`;

const schemaV4 = `
alter table rates add column nightly integer check (nightly >= 0);
alter table rates add column early_hour integer check (early_hour >= 0);
alter table rates add column late_hour integer check (late_hour >= 0);
alter table rates add column pricing_mode text not null default 'hourly'
  check ((pricing_mode = 'hourly' and nightly is null and early_hour is null and late_hour is null) or
    (pricing_mode = 'night' and nightly is not null and early_hour is not null and late_hour is not null));
alter table stays add column pricing_mode text not null default 'hourly' check (pricing_mode in ('hourly', 'night'));
${overrideFields.map((field) => `alter table stays add column ${field} integer check (${field} >= 0);`).join('\n')}
alter table stays add column nights integer;
alter table stays add column early_hours integer;
alter table stays add column late_hours integer;
`;

const deleteGuards = `
create trigger if not exists stay_events_no_delete before delete on stay_events
begin select raise(abort, 'The audit log is append-only.'); end;
create trigger if not exists stays_no_delete before delete on stays
begin select raise(abort, 'Stays cannot be deleted.'); end;
`;

const stayColumns = `s.id, ${auditedFields.map((field) => `s.${field}`).join(', ')},
  s.created_at, s.updated_at, c.name as created_by, u.name as updated_by
  from stays s join staff c on c.id = s.created_by join staff u on u.id = s.updated_by`;

const plainText = (value, max) => typeof value === 'string' && [...value].length <= max && !/\p{Cc}/u.test(value);

export function normalizeStaffName(name) {
  const trimmed = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
  if (!trimmed || !plainText(trimmed, 40)) throw new AppError('NAME_FORMAT');
  return trimmed;
}

export function normalizeRoomNumber(number) {
  const trimmed = typeof number === 'string' ? number.trim() : '';
  if (!trimmed || !plainText(trimmed, 30)) throw new AppError('ROOM_NUMBER_FORMAT');
  return trimmed;
}

export function hashPin(pin) {
  if (typeof pin !== 'string' || !pinPattern.test(pin)) throw new AppError('PIN_FORMAT');
  return hashSecret(pin);
}

const dummyHash = hashSecret('000000');
const byRoomNumber = (a, b) => a.number.localeCompare(b.number, undefined, { numeric: true, sensitivity: 'base' });

export function openDatabase(path = defaultDatabasePath, { now = () => new Date() } = {}) {
  const file = path !== ':memory:';
  if (file) mkdirSync(dirname(resolve(path)), { recursive: true });
  const db = new DatabaseSync(path);
  db.exec(`pragma foreign_keys = on; pragma busy_timeout = 5000;
    pragma trusted_schema = off; pragma secure_delete = on; pragma recursive_triggers = on;`);
  if (file) db.exec('pragma journal_mode = wal;');

  function transaction(work) {
    db.exec('begin immediate');
    try {
      const result = work();
      db.exec('commit');
      return result;
    } catch (error) {
      db.exec('rollback');
      throw error;
    }
  }

  try {
    const { user_version: found } = db.prepare('pragma user_version').get();
    if (found > schemaVersion) throw new AppError('DB_NEWER');
    if (file && found && found < schemaVersion) {
      // Keep an untouched copy of the previous version before upgrading the file.
      const stamp = now().toISOString().replace(/[-:]/g, '').slice(0, 15);
      db.prepare('vacuum into ?').run(`${path}.before-v${schemaVersion}-${stamp}.db`);
    }
    transaction(() => {
      const { user_version: version } = db.prepare('pragma user_version').get();
      if (!version) db.exec(schemaV1);
      if (version < 2) db.exec(schemaV2);
      if (version < 3) {
        db.exec(schemaV3);
        const at = now().toISOString();
        const insertRate = db.prepare(`insert into rates (room_type, one_hour, first_hour, additional_hour,
          effective_from, created_by, created_at) values (?, ?, ?, ?, '1970-01-01T00:00:00.000Z', null, ?)`);
        for (const type of roomTypes) {
          const rate = defaultRates[type];
          insertRate.run(type, rate.one_hour, rate.first_hour, rate.additional_hour, at);
        }
        // Rooms already used by saved stays become the starting room list, with their latest saved room type.
        const insertRoom = db.prepare('insert or ignore into rooms (number, room_type, active, created_at) values (?, ?, 1, ?)');
        for (const { room, room_type } of db.prepare('select trim(room) as room, room_type from stays order by time_in desc').all()) {
          insertRoom.run(room, room_type, at);
        }
        db.exec('update stays set rate_id = (select id from rates where rates.room_type = stays.room_type order by id limit 1)');
      }
      if (version < 4) db.exec(schemaV4);
      db.exec(`${deleteGuards} pragma user_version = ${schemaVersion};`);
    });
  } catch (error) {
    db.close();
    throw error;
  }

  const plain = (row) => row && { ...row };
  const statements = {
    staffByName: db.prepare(`select id, name, pin_hash, active, admin, revision, totp_secret, totp_step, recovery_hash
      from staff where name = ?`),
    staffById: db.prepare('select id, name, active, admin, revision, totp_secret, totp_step from staff where id = ?'),
    adminRow: db.prepare('select id, name from staff where admin = 1'),
    listStaff: db.prepare('select name, active from staff where admin = 0 order by name collate nocase'),
    activeNames: db.prepare('select name from staff where active = 1 order by name collate nocase'),
    addStaff: db.prepare(`insert into staff (name, pin_hash, created_at, admin, totp_secret, totp_step, recovery_hash)
      values (?, ?, ?, ?, ?, ?, ?)`),
    setPin: db.prepare('update staff set pin_hash = ?, revision = revision + 1 where name = ? and admin = 0'),
    setOwnPin: db.prepare('update staff set pin_hash = ?, revision = revision + 1 where id = ?'),
    setActive: db.prepare('update staff set active = ?, revision = revision + 1 where name = ? and admin = 0 and active != ?'),
    employeeByName: db.prepare('select id, name, active from staff where name = ? and admin = 0'),
    setSecurity: db.prepare(`update staff set pin_hash = coalesce(?, pin_hash), totp_secret = ?, totp_step = ?,
      recovery_hash = ?, revision = revision + 1 where id = ? and admin = 1`),
    useTotpStep: db.prepare('update staff set totp_step = ? where id = ? and totp_step < ?'),
    rooms: db.prepare(`select r.id, r.number, r.room_type, r.active, s.id as stay_id, s.time_in as stay_time_in,
      c.name as stay_created_by from rooms r
      left join stays s on s.room = r.number collate nocase and s.time_out is null
      left join staff c on c.id = s.created_by order by r.id, s.time_in`),
    roomByNumber: db.prepare('select id, number, room_type, active from rooms where number = ?'),
    addRoom: db.prepare('insert into rooms (number, room_type, active, created_at) values (?, ?, 1, ?)'),
    updateRoom: db.prepare('update rooms set room_type = ?, active = ? where id = ?'),
    rates: db.prepare(`select r.id, r.room_type, r.one_hour, r.first_hour, r.additional_hour, r.effective_from,
      r.pricing_mode, r.nightly, r.early_hour, r.late_hour, r.reason, f.name as created_by from rates r left join staff f on f.id = r.created_by
      order by r.effective_from, r.id`),
    addRate: db.prepare(`insert into rates (room_type, one_hour, first_hour, additional_hour, effective_from,
      created_by, created_at, reason, pricing_mode, nightly, early_hour, late_hour) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    setting: db.prepare('select value from settings where key = ?'),
    putSetting: db.prepare('insert into settings (key, value) values (?, ?) on conflict (key) do update set value = excluded.value'),
    stay: db.prepare(`select ${stayColumns} where s.id = ?`),
    openStays: db.prepare(`select ${stayColumns} where s.time_out is null order by s.time_in desc, s.id`),
    closedStays: db.prepare(`select ${stayColumns} where s.time_out is not null order by s.time_out desc, s.id`),
    report: db.prepare(`select ${stayColumns} where s.time_out >= ? and s.time_out < ? order by s.time_out, s.id`),
    openCount: db.prepare('select count(*) as count from stays where time_out is null'),
    openInRoom: db.prepare('select id from stays where room = ? collate nocase and time_out is null and id != ?'),
    insertStay: db.prepare(`insert into stays (id, ${auditedFields.join(', ')},
      created_by, created_at, updated_by, updated_at)
      values ($id, ${auditedFields.map((field) => `$${field}`).join(', ')},
      $staff, $now, $staff, $now)`),
    updateStay: db.prepare(`update stays set ${auditedFields.map((field) => `${field} = $${field}`).join(', ')},
      updated_by = $staff, updated_at = $now
      where id = $id`),
    insertEvent: db.prepare(`insert into stay_events (stay_id, staff_id, action, changes, at, source, flagged, risk, reasons)
      values (?, ?, ?, ?, ?, ?, ?, ?, ?)`),
    insertAdminEvent: db.prepare(`insert into admin_events (staff_id, action, subject, changes, risk, reasons, source, at)
      values (?, ?, ?, ?, ?, ?, ?, ?)`),
    events: db.prepare(`select e.id, e.action, e.changes, e.at, e.source, e.flagged, e.risk, e.reasons, f.name as staff,
      v.at as reviewed_at, rv.name as reviewed_by, v.note as review_note
      from stay_events e join staff f on f.id = e.staff_id
      left join reviews v on v.kind = 'stay' and v.event_id = e.id left join staff rv on rv.id = v.staff_id
      where e.stay_id = ? order by e.id`),
    stayReviewed: db.prepare(`select 1 from reviews v join stay_events e on v.kind = 'stay' and v.event_id = e.id
      where e.stay_id = ? limit 1`),
    flags: db.prepare(`select * from (
      select 'stay' as kind, e.id, e.at, e.action, e.changes, e.risk, e.reasons, e.source, f.name as staff,
        s.room as subject, e.stay_id, v.at as reviewed_at, rv.name as reviewed_by, v.note as review_note
      from stay_events e join staff f on f.id = e.staff_id join stays s on s.id = e.stay_id
      left join reviews v on v.kind = 'stay' and v.event_id = e.id left join staff rv on rv.id = v.staff_id
      where e.flagged = 1
      union all
      select 'admin', a.id, a.at, a.action, a.changes, a.risk, a.reasons, a.source, f.name,
        a.subject, null, v.at, rv.name, v.note
      from admin_events a join staff f on f.id = a.staff_id
      left join reviews v on v.kind = 'admin' and v.event_id = a.id left join staff rv on rv.id = v.staff_id
    ) where $all = 1 or reviewed_at is null order by at desc, id desc limit 500`),
    unreviewed: db.prepare(`select
      (select count(*) from stay_events e where e.flagged = 1
        and not exists (select 1 from reviews v where v.kind = 'stay' and v.event_id = e.id)) +
      (select count(*) from admin_events a
        where not exists (select 1 from reviews v where v.kind = 'admin' and v.event_id = a.id)) as count`),
    stayEventFlagged: db.prepare('select 1 from stay_events where id = ? and flagged = 1'),
    adminEventExists: db.prepare('select 1 from admin_events where id = ?'),
    insertReview: db.prepare('insert into reviews (kind, event_id, staff_id, note, at) values (?, ?, ?, ?, ?)'),
    counts: db.prepare(`select (select count(*) from staff) as staff, (select count(*) from rooms) as rooms,
      (select count(*) from stays) as stays, (select count(*) from stay_events) as stay_events,
      (select count(*) from admin_events) as admin_events`),
  };

  const iso = (date) => (date instanceof Date ? date : new Date(date)).toISOString();

  function logAdmin(staffId, action, subject, changes, at, { risk = 'normal', reasons = [], source = 'ui' } = {}) {
    statements.insertAdminEvent.run(staffId, action, subject, JSON.stringify(changes), risk, JSON.stringify(reasons), source, at);
  }

  function insertStaff(name, pinHash, admin, security = {}) {
    const clean = normalizeStaffName(name);
    if (statements.staffByName.get(clean)) throw new AppError('NAME_TAKEN');
    const { lastInsertRowid } = statements.addStaff.run(clean, pinHash, now().toISOString(), admin,
      security.totpSecret ?? null, security.totpStep ?? 0, security.recoveryHash ?? null);
    return { id: Number(lastInsertRowid), name: clean };
  }

  const allRates = () => statements.rates.all().map(plain);

  function priced(data, previous) {
    const room = statements.roomByNumber.get(data.room);
    if (!room) throw new AppError('ROOM_UNKNOWN');
    const sameRoom = Boolean(previous) && previous.room.toLowerCase() === room.number.toLowerCase();
    if (!room.active && !sameRoom) throw new AppError('ROOM_INACTIVE');
    // An edit that keeps the room keeps the room type the stay was saved with.
    const room_type = sameRoom ? previous.room_type : room.room_type;
    const pricing_mode = data.pricing_mode ?? previous?.pricing_mode ?? 'hourly';
    if (!isPricingMode(pricing_mode) || (previous && pricing_mode !== previous.pricing_mode)) throw new AppError('BAD_PRICING_MODE');
    const rate = rateAt(allRates(), room_type, data.time_in, pricing_mode);
    const adjusted = data.adjusted_total ?? null;
    const overrides = {};
    for (const field of nightRateFields) {
      const key = `override_${field}`;
      const value = Object.hasOwn(data, key) ? data[key] : previous?.[key] ?? null;
      if (value !== null) {
        if (pricing_mode !== 'night' || !isRateAmount(value)) throw new AppError('BAD_RATE');
        if (data.time_out === null) throw new AppError('ADJUST_NEEDS_CHECKOUT');
      }
      overrides[field] = value === rate?.[field] ? null : value;
    }
    const price = priceStay(data.time_in, data.time_out, rate, data.surcharge, adjusted, { mode: pricing_mode, overrides });
    if (adjusted !== null && !price) throw new AppError('ADJUST_NEEDS_CHECKOUT');
    const stay = {
      room: sameRoom ? previous.room : room.number, room_type, time_in: data.time_in, time_out: data.time_out,
      surcharge: data.surcharge, notes: data.notes, adjusted_total: adjusted,
      adjustment_reason: adjusted === null ? '' : data.adjustment_reason, pricing_mode, rate_id: rate.id,
      billed_hours: price?.hours ?? null, nights: price?.nights ?? null,
      early_hours: price?.earlyHours ?? null, late_hours: price?.lateHours ?? null, room_price: price?.roomPrice ?? null,
      total_price: price?.total ?? null,
    };
    for (const field of nightRateFields) stay[`override_${field}`] = overrides[field];
    return { stay, rate };
  }

  function noteOverrides(changes, rate) {
    for (const field of nightRateFields) {
      const change = changes[`override_${field}`];
      if (change && change.from !== change.to) change.suggested = rate[field];
    }
  }

  function assertVacant(stay, id = '') {
    if (stay.time_out === null && statements.openInRoom.get(stay.room, id)) throw new AppError('ROOM_OCCUPIED', { room: stay.room });
  }

  function riskReasons(previous, next, changes, at) {
    const reasons = [];
    if ('adjusted_total' in changes || 'adjustment_reason' in changes || overrideFields.some((field) => field in changes)) {
      reasons.push('price_adjusted');
    }
    if (previous.total_price !== null && next.total_price !== null && next.total_price < previous.total_price) reasons.push('total_decreased');
    if (previous.time_out && next.time_out && next.time_out < previous.time_out) reasons.push('checkout_earlier');
    if (next.time_in > previous.time_in) reasons.push('checkin_later');
    if (previous.room_type === 'double' && next.room_type === 'single') reasons.push('cheaper_room');
    if (previous.time_out && !next.time_out) reasons.push('reopened');
    if (statements.stayReviewed.get(previous.id)) reasons.push('after_review');
    if (previous.time_out && Date.parse(at) - Date.parse(previous.time_out) > lateEditMs) reasons.push('late_edit');
    return reasons;
  }

  return {
    close: () => db.close(),
    schemaVersion: () => db.prepare('pragma user_version').get().user_version,
    counts: () => plain(statements.counts.get()),

    hasAdmin: () => Boolean(statements.adminRow.get()),
    adminName: () => statements.adminRow.get()?.name ?? null,
    bootstrapAdmin(name, { pin, pinHash, totpSecret = null, totpStep = 0, recoveryHash = null, source = 'ui' }) {
      const hash = pinHash ?? hashPin(pin);
      return transaction(() => {
        if (statements.adminRow.get()) throw new AppError('SETUP_DONE');
        const admin = insertStaff(name, hash, 1, { totpSecret, totpStep, recoveryHash });
        logAdmin(admin.id, 'manager_created', admin.name, {}, now().toISOString(), { source });
        return admin;
      });
    },
    setManagerSecurity(staffId, { pinHash = null, totpSecret, totpStep, recoveryHash }, action, source = 'ui') {
      return transaction(() => {
        const admin = statements.adminRow.get();
        if (!admin || admin.id !== staffId) throw new AppError('ADMIN_REQUIRED');
        statements.setSecurity.run(pinHash, totpSecret, totpStep, recoveryHash, staffId);
        const recovered = action === 'manager_recovered';
        logAdmin(staffId, action, admin.name, pinHash ? { pin: { from: null, to: 'changed' } } : {},
          now().toISOString(), { risk: recovered ? 'high' : 'normal', reasons: recovered ? ['manager_recovered'] : [], source });
        return plain(statements.staffById.get(staffId));
      });
    },
    useTotpStep: (staffId, step) => statements.useTotpStep.run(step, staffId, step).changes === 1,
    addStaff(name, pin, actorId, source = 'ui') {
      const hash = hashPin(pin);
      return transaction(() => {
        const added = insertStaff(name, hash, 0);
        if (actorId) logAdmin(actorId, 'employee_added', added.name, { active: { from: null, to: true } }, now().toISOString(), { source });
        return added.name;
      });
    },
    setPin(name, pin, actorId, source = 'ui') {
      const hash = hashPin(pin);
      const clean = normalizeStaffName(name);
      transaction(() => {
        const employee = statements.employeeByName.get(clean);
        if (!employee) throw new AppError('NO_EMPLOYEE');
        statements.setPin.run(hash, clean);
        if (actorId) logAdmin(actorId, 'employee_pin_reset', employee.name, { pin: { from: null, to: 'changed' } }, now().toISOString(), { source });
      });
    },
    setActive(name, active, actorId, source = 'ui') {
      const clean = normalizeStaffName(name);
      transaction(() => {
        const employee = statements.employeeByName.get(clean);
        if (!employee) throw new AppError('NO_EMPLOYEE');
        if (!statements.setActive.run(active ? 1 : 0, clean, active ? 1 : 0).changes) return;
        if (actorId) {
          logAdmin(actorId, active ? 'employee_enabled' : 'employee_disabled', employee.name,
            { active: { from: !active, to: active } }, now().toISOString(), { source });
        }
      });
    },
    setOwnPin(staffId, pin, source = 'ui') {
      const hash = hashPin(pin);
      transaction(() => {
        const staff = statements.staffById.get(staffId);
        if (!staff) throw new AppError('SESSION_EXPIRED');
        statements.setOwnPin.run(hash, staffId);
        logAdmin(staffId, 'own_pin_changed', staff.name, { pin: { from: null, to: 'changed' } }, now().toISOString(), { source });
      });
      const staff = statements.staffById.get(staffId);
      return { ...staff, admin: Boolean(staff.admin) };
    },
    listStaff: () => statements.listStaff.all().map((row) => ({ ...row, active: row.active === 1 })),
    activeStaffNames: () => statements.activeNames.all().map((row) => row.name),
    verifyStaff(name, pin) {
      let staff = null;
      try {
        staff = statements.staffByName.get(normalizeStaffName(name));
      } catch {
        staff = null;
      }
      const format = typeof pin === 'string' && legacyPinPattern.test(pin);
      const matches = secretMatches(format ? pin : '', staff?.pin_hash ?? dummyHash);
      return matches && format && staff?.active === 1 ? {
        id: staff.id, name: staff.name, admin: Boolean(staff.admin), revision: staff.revision,
        totpSecret: staff.totp_secret, totpStep: staff.totp_step,
      } : null;
    },
    verifyRecovery(name, code) {
      let staff = null;
      try {
        staff = statements.staffByName.get(normalizeStaffName(name));
      } catch {
        staff = null;
      }
      const usable = staff?.admin === 1 && staff.active === 1 && Boolean(staff.recovery_hash);
      const matches = secretMatches(normalizeRecoveryCode(code), usable ? staff.recovery_hash : dummyHash);
      return matches && usable ? { id: staff.id, name: staff.name, revision: staff.revision } : null;
    },
    activeStaff(id) {
      const staff = statements.staffById.get(id);
      return staff?.active === 1 ? { ...staff, admin: Boolean(staff.admin) } : null;
    },

    listRooms() {
      const rooms = new Map();
      for (const row of statements.rooms.all()) {
        if (rooms.has(row.id)) continue;
        rooms.set(row.id, {
          id: row.id, number: row.number, room_type: row.room_type, active: row.active === 1,
          stay: row.stay_id ? { id: row.stay_id, time_in: row.stay_time_in, created_by: row.stay_created_by } : null,
        });
      }
      return [...rooms.values()].sort(byRoomNumber);
    },
    addRoom(number, roomType, actorId, source = 'ui') {
      const clean = normalizeRoomNumber(number);
      if (!isRoomType(roomType)) throw new AppError('BAD_ROOM_TYPE');
      return transaction(() => {
        if (statements.roomByNumber.get(clean)) throw new AppError('ROOM_EXISTS', { room: clean });
        statements.addRoom.run(clean, roomType, now().toISOString());
        logAdmin(actorId, 'room_added', clean, { room_type: { from: null, to: roomType }, active: { from: null, to: true } },
          now().toISOString(), { source });
        return plain(statements.roomByNumber.get(clean));
      });
    },
    updateRoom(number, { room_type, active }, actorId, source = 'ui') {
      if (!isRoomType(room_type) || typeof active !== 'boolean') throw new AppError('BAD_ROOM_TYPE');
      return transaction(() => {
        const room = statements.roomByNumber.get(normalizeRoomNumber(number));
        if (!room) throw new AppError('ROOM_UNKNOWN');
        const changes = {};
        if (room.room_type !== room_type) changes.room_type = { from: room.room_type, to: room_type };
        if (Boolean(room.active) !== active) changes.active = { from: Boolean(room.active), to: active };
        if (!Object.keys(changes).length) return plain(room);
        statements.updateRoom.run(room_type, active ? 1 : 0, room.id);
        const cheaper = changes.room_type?.from === 'double';
        logAdmin(actorId, 'room_updated', room.number, changes, now().toISOString(),
          { risk: cheaper ? 'high' : 'normal', reasons: cheaper ? ['cheaper_room'] : [], source });
        return plain(statements.roomByNumber.get(room.number));
      });
    },

    listRates: allRates,
    currentRates(mode = 'hourly') {
      const at = now().toISOString();
      const rates = allRates();
      return Object.fromEntries(roomTypes.map((type) => [type, rateAt(rates, type, at, mode)]));
    },
    setRate(roomType, rate, reason, actorId, source = 'ui', mode = 'hourly') {
      if (!isRoomType(roomType)) throw new AppError('BAD_ROOM_TYPE');
      if (!isPricingMode(mode)) throw new AppError('BAD_PRICING_MODE');
      const night = mode === 'night';
      const fields = night ? nightRateFields : rateFields;
      if (!isValidRate(rate, fields)) throw new AppError('BAD_RATE');
      const note = typeof reason === 'string' ? reason.trim() : '';
      if (!plainText(note, 200)) throw new AppError('BAD_REASON');
      return transaction(() => {
        const at = now().toISOString();
        const current = rateAt(allRates(), roomType, at, mode) ?? {};
        const changes = Object.fromEntries(fields.filter((field) => current[field] !== rate[field])
          .map((field) => [field, { from: current[field] ?? null, to: rate[field] }]));
        if (!Object.keys(changes).length) throw new AppError('RATE_UNCHANGED');
        statements.addRate.run(roomType, ...rateFields.map((field) => night ? 0 : rate[field]), at, actorId, at, note,
          mode, ...nightRateFields.map((field) => night ? rate[field] : null));
        if (note) changes.reason = { from: null, to: note };
        logAdmin(actorId, 'rate_changed', roomType, changes, at, { risk: 'high', reasons: ['rate_changed'], source });
        return rateAt(allRates(), roomType, at, mode);
      });
    },

    hotel: () => ({
      name: statements.setting.get('hotel_name')?.value ?? '',
      address: statements.setting.get('hotel_address')?.value ?? '',
    }),
    setHotel({ name, address }, actorId, source = 'ui') {
      const next = { name: typeof name === 'string' ? name.trim() : null, address: typeof address === 'string' ? address.trim() : null };
      if (!plainText(next.name, 100) || !plainText(next.address, 200)) throw new AppError('BAD_HOTEL');
      return transaction(() => {
        const previous = { name: statements.setting.get('hotel_name')?.value ?? '', address: statements.setting.get('hotel_address')?.value ?? '' };
        const changes = {};
        if (previous.name !== next.name) changes.hotel_name = { from: previous.name, to: next.name };
        if (previous.address !== next.address) changes.hotel_address = { from: previous.address, to: next.address };
        if (!Object.keys(changes).length) return next;
        statements.putSetting.run('hotel_name', next.name);
        statements.putSetting.run('hotel_address', next.address);
        logAdmin(actorId, 'hotel_updated', next.name, changes, now().toISOString(), { source });
        return next;
      });
    },

    listStays: () => [...statements.openStays.all(), ...statements.closedStays.all()].map(plain),
    getStay: (id) => plain(statements.stay.get(id)),

    createStay(data, staffId, at = now(), source = 'ui') {
      return transaction(() => {
        const { stay: values, rate } = priced(data);
        const stay = { id: randomUUID(), ...values };
        assertVacant(stay);
        statements.insertStay.run({ ...stay, staff: staffId, now: iso(at) });
        const changes = Object.fromEntries(auditedFields.map((field) => [field, { from: null, to: stay[field] }]));
        noteOverrides(changes, rate);
        const adjusted = stay.adjusted_total !== null || overrideFields.some((field) => stay[field] !== null);
        statements.insertEvent.run(stay.id, staffId, 'created', JSON.stringify(changes), iso(at), source,
          adjusted ? 1 : 0, adjusted ? 'high' : 'normal', JSON.stringify(adjusted ? ['price_adjusted'] : []));
        return plain(statements.stay.get(stay.id));
      });
    },

    updateStay(id, data, staffId, at = now(), source = 'ui') {
      return transaction(() => {
        const previous = statements.stay.get(id);
        if (!previous) return null;
        const { stay: next, rate } = priced(data, previous);
        assertVacant(next, id);
        const changes = Object.fromEntries(auditedFields
          .filter((field) => previous[field] !== next[field])
          .map((field) => [field, { from: previous[field], to: next[field] }]));
        if (!Object.keys(changes).length) return plain(previous);
        statements.updateStay.run({ ...next, id, staff: staffId, now: iso(at) });
        // Checking out an open stay is routine; every other edit is flagged for the manager.
        const routineCheckout = previous.time_out === null && next.time_out !== null &&
          Object.keys(changes).every((field) => ['time_out', ...computedUnits, 'room_price', 'total_price'].includes(field));
        const reasons = riskReasons(previous, next, changes, iso(at));
        noteOverrides(changes, rate);
        // Anchor the rate on older histories where it was not previously audited.
        if (!changes.rate_id) changes.rate_id = { from: previous.rate_id, to: next.rate_id };
        statements.insertEvent.run(id, staffId, 'updated', JSON.stringify(changes), iso(at), source,
          routineCheckout ? 0 : 1, reasons.length ? 'high' : 'normal', JSON.stringify(reasons));
        return plain(statements.stay.get(id));
      });
    },

    stayHistory: (id) => statements.events.all(id).map((row) => ({
      ...row, flagged: row.flagged === 1, changes: JSON.parse(row.changes), reasons: JSON.parse(row.reasons),
    })),

    flags(all = false) {
      return {
        items: statements.flags.all({ all: all ? 1 : 0 }).map((row) => ({
          ...row, changes: JSON.parse(row.changes), reasons: JSON.parse(row.reasons),
        })),
        unreviewed: statements.unreviewed.get().count,
      };
    },
    unreviewedCount: () => statements.unreviewed.get().count,
    review(kind, eventId, note, staffId) {
      const text = typeof note === 'string' ? note.trim() : '';
      if (!plainText(text, 300) || !Number.isInteger(eventId)) throw new AppError('BAD_REVIEW');
      const exists = kind === 'stay' ? statements.stayEventFlagged.get(eventId)
        : kind === 'admin' ? statements.adminEventExists.get(eventId) : null;
      if (!exists) throw new AppError('BAD_REVIEW');
      try {
        statements.insertReview.run(kind, eventId, staffId, text, now().toISOString());
      } catch (error) {
        if (/UNIQUE/.test(error.message)) throw new AppError('ALREADY_REVIEWED');
        throw error;
      }
    },

    report(from, to) {
      return { stays: statements.report.all(from, to).map(plain), openStays: statements.openCount.get().count };
    },
    reportHistory(stays) {
      const versions = [];
      for (const stay of stays) {
        let current = {};
        let version = 0;
        const events = statements.events.all(stay.id);
        if (events[0]?.action !== 'created') {
          versions.push({
            id: null, action: 'missing', stay_id: stay.id, version, state: {}, gap: true,
            staff: null, at: null, flagged: null, risk: null, reasons: [], reviewed_by: null,
          });
        }
        for (const row of events) {
          const changes = JSON.parse(row.changes);
          let gap = false;
          if (row.action === 'created') {
            for (const [field, change] of Object.entries(changes)) current[field] = change.to;
            current.created_by = row.staff;
          } else {
            version++;
            gap = Object.entries(changes).some(([field, change]) =>
              Object.hasOwn(current, field) && current[field] !== change.from);
            if (gap) {
              current = Object.hasOwn(current, 'created_by') ? { created_by: current.created_by } : {};
            }
            for (const [field, change] of Object.entries(changes)) current[field] = change.to;
          }
          current.updated_by = row.staff;
          current.updated_at = row.at;
          versions.push({
            ...row, stay_id: stay.id, version, state: { ...current }, gap,
            flagged: row.flagged === 1, reasons: JSON.parse(row.reasons),
          });
        }
      }
      return versions;
    },
  };
}
