import { displayActor, localeFor, pickLanguage, translate } from './i18n.mjs';
import { priceStay } from './pricing.mjs';
import { nightRateFields, rateAt, rateFields, roomTypes } from './rates.mjs';

const byId = (id) => document.getElementById(id);
const moneyFields = new Set(['surcharge', 'adjusted_total', 'room_price', 'total_price', ...rateFields,
  ...nightRateFields, ...nightRateFields.map((field) => `override_${field}`)]);
const timeFields = new Set(['time_in', 'time_out']);
const stayForm = byId('stay-form');
const room = byId('room');
const timeIn = byId('time-in');
const timeOut = byId('time-out');
const surcharge = byId('surcharge');
const notes = byId('notes');
const adjustedTotal = byId('adjusted-total');
const adjustReason = byId('adjust-reason');
const editedNightFields = new Set();
const tabForStay = (stay) => stay?.pricing_mode === 'night' ? 'night' : 'stays';

let lang;
try {
  lang = pickLanguage(localStorage.getItem('lang'));
} catch {
  lang = pickLanguage();
}
let vnd;
let timeFormat;
let hotel = { name: '', address: '' };
let rooms = [];
let rates = [];
let stays = [];
let editing = null;
let busy = false;
let currentTab = 'rooms';
let pricingMode = 'hourly';
let requestCounter = 0;

const t = (key, params) => translate(lang, key, params);
const actor = (name) => displayActor(lang, name);

class ApiError extends Error {
  constructor(code, params = {}, message = '') {
    super(message || code);
    this.code = code;
    this.params = params;
  }
}

const errorText = (error) => (error?.code ? t(`error.${error.code}`, error.params) : t('error.unknown'));

function toUtc(local) {
  const date = new Date(`${local}+07:00`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

const toLocal = (date) => new Date(new Date(date).getTime() + 7 * 3_600_000).toISOString().slice(0, 19);
const showTime = (iso) => (iso ? timeFormat.format(new Date(iso)) : '—');

function formatValue(field, value) {
  if (value === null || value === undefined || value === '') return '—';
  if (timeFields.has(field)) return showTime(value);
  if (moneyFields.has(field)) return vnd.format(value);
  if (field === 'room_type') return t(`roomType.${value}`);
  if (field === 'pricing_mode') return t(`pricingMode.${value}`);
  if (field === 'active') return t(value ? 'value.yes' : 'value.no');
  if (field === 'pin') return t('value.changed');
  return String(value);
}

function element(tag, { className, text, attrs } = {}, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  for (const [name, value] of Object.entries(attrs ?? {})) node.setAttribute(name, value);
  node.append(...children);
  return node;
}

function button(text, onClick, className = 'secondary') {
  const node = element('button', { className, text, attrs: { type: 'button' } });
  node.addEventListener('click', onClick);
  return node;
}

async function request(path, { method = 'GET', body } = {}) {
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  let response;
  try {
    response = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
  } catch {
    throw new ApiError('NETWORK');
  }
  if (response.ok) return response;
  let detail = {};
  try {
    detail = await response.json();
  } catch {
    detail = {};
  }
  const error = new ApiError(detail.code ?? 'unknown', detail.params ?? {}, detail.error);
  throw error;
}

const api = async (path, options) => {
  const response = await request(path, options);
  return response.status === 204 ? null : response.json();
};

function download(blob, name) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
}

async function run(statusId, action, { working = true } = {}) {
  const status = byId(statusId);
  if (working) status.textContent = t('msg.working');
  try {
    const message = await action();
    status.textContent = message ?? '';
  } catch (error) {
    status.textContent = errorText(error);
  }
}

// ---------- Language ----------

function applyLanguage() {
  document.documentElement.lang = lang;
  vnd = new Intl.NumberFormat(localeFor(lang), { style: 'currency', currency: 'VND' });
  timeFormat = new Intl.DateTimeFormat(localeFor(lang), { timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short' });
  for (const node of document.querySelectorAll('[data-i18n]')) node.textContent = t(node.dataset.i18n);
  renderHotel();
  renderRooms();
  renderStays();
  renderStayTitle();
  preview();
  renderRates();
  if (editing) void loadHistory(editing.id);
  if (currentTab === 'flags') void loadFlags();
}

byId('lang').addEventListener('click', () => {
  lang = lang === 'vi' ? 'en' : 'vi';
  try {
    localStorage.setItem('lang', lang);
  } catch {
    // The choice still applies to this tab.
  }
  applyLanguage();
});

function renderHotel() {
  const { name, address } = hotel;
  byId('hotel-line').textContent = [name, address].filter(Boolean).join(' · ');
}

function fillHotelForm() {
  byId('hotel-name').value = hotel.name;
  byId('hotel-address').value = hotel.address;
}

// ---------- Tabs ----------

function selectTab(name) {
  const stayTab = name === 'night' || name === 'stays';
  const mode = name === 'night' ? 'night' : 'hourly';
  if (busy && stayTab && mode !== pricingMode) return;
  currentTab = name;
  for (const tab of document.querySelectorAll('#tabs [data-tab]')) tab.setAttribute('aria-selected', String(tab.dataset.tab === name));
  for (const panel of document.querySelectorAll('[data-panel]')) {
    panel.hidden = panel.dataset.panel !== (stayTab ? 'stays' : name);
  }
  if (stayTab) {
    if (mode !== pricingMode) {
      pricingMode = mode;
      showStay(null);
    }
    renderStays();
    void loadRooms();
  }
  if (name === 'rooms') void loadRooms();
  if (name === 'flags') void loadFlags();
  if (name === 'rates') void loadRates();
  if (name === 'room-list') void loadRooms();
  if (name === 'hotel') fillHotelForm();
}

for (const tab of document.querySelectorAll('#tabs [data-tab]')) tab.addEventListener('click', () => selectTab(tab.dataset.tab));

// ---------- Rooms ----------

async function loadRooms() {
  try {
    const list = await api('/api/rooms');
    rooms = list;
    renderRooms();
    preview();
    byId('rooms-status').textContent = '';
    byId('room-list-status').textContent = '';
  } catch (error) {
    byId('rooms-status').textContent = errorText(error);
    byId('room-list-status').textContent = errorText(error);
  }
}

function renderRooms() {
  const active = rooms.filter((entry) => entry.active || entry.stay);
  const occupied = active.filter((entry) => entry.stay).length;
  byId('rooms-counts').textContent = active.length ? t('rooms.counts', { occupied, vacant: active.length - occupied }) : t('rooms.empty');
  byId('room-grid').replaceChildren(...active.map((entry) => {
    const tile = element('button', { className: `room-tile ${entry.stay ? 'occupied' : 'vacant'}`, attrs: { type: 'button' } },
      element('strong', { text: entry.number }),
      element('span', { text: t(`roomType.${entry.room_type}`) }),
      element('span', { className: 'state', text: t(entry.stay ? 'rooms.occupied' : 'rooms.vacant') }),
      ...(entry.stay ? [element('small', { text: t('rooms.since', { time: showTime(entry.stay.time_in), name: actor(entry.stay.created_by) }) })] : []));
    tile.addEventListener('click', () => openRoom(entry));
    return element('li', {}, tile);
  }));

  const selected = room.value;
  const choices = rooms.filter((entry) => entry.active || entry.number === editing?.room);
  room.replaceChildren(new Option(t('stay.chooseRoom'), ''), ...choices.map((entry) => new Option(entry.number, entry.number)));
  room.value = choices.some((entry) => entry.number === selected) ? selected : '';

  renderRoomList();
}

async function openRoom(entry) {
  if (busy) return;
  if (entry.stay) {
    let stay = stays.find((item) => item.id === entry.stay.id);
    if (!stay) {
      await refreshStays();
      stay = stays.find((item) => item.id === entry.stay.id);
    }
    if (!stay) return;
    selectTab(tabForStay(stay));
    showStay(stay);
    timeOut.value = toLocal(new Date());
  } else {
    selectTab('stays');
    showStay(null);
    room.value = entry.number;
    timeIn.value = toLocal(new Date());
  }
  preview();
  surcharge.focus();
}

byId('rooms-refresh').addEventListener('click', () => void loadRooms());

function renderRoomList() {
  byId('room-list').replaceChildren(...rooms.map((entry) => element('li', {},
    element('strong', { text: entry.number }),
    element('span', { text: t(`roomType.${entry.room_type}`) }),
    element('span', { text: t(entry.active ? 'roomList.inUse' : 'roomList.notInUse') }))));
}

// ---------- Stays ----------

function draft() {
  const adjusted = adjustedTotal.value === '' && !adjustedTotal.validity.badInput ? null : adjustedTotal.valueAsNumber;
  const data = {
    room: room.value, time_in: toUtc(timeIn.value),
    time_out: timeOut.value ? toUtc(timeOut.value) : null,
    surcharge: surcharge.value === '' && !surcharge.validity.badInput ? 0 : surcharge.valueAsNumber,
    notes: notes.value, adjusted_total: Number.isNaN(adjusted) ? -1 : adjusted,
    adjustment_reason: adjusted === null ? '' : adjustReason.value, pricing_mode: pricingMode,
  };
  if (pricingMode === 'night') {
    for (const field of nightRateFields) {
      const input = byId(field);
      data[`override_${field}`] = !data.time_out || !editedNightFields.has(field) ? null
        : input.validity.badInput ? -1 : input.value === '' ? null : input.valueAsNumber;
    }
  }
  return data;
}

function roomTypeOf(number) {
  if (editing && number.toLowerCase() === editing.room.toLowerCase()) return editing.room_type;
  return rooms.find((entry) => entry.number === number)?.room_type ?? null;
}

function preview() {
  const data = draft();
  const type = data.room ? roomTypeOf(data.room) : null;
  const night = data.pricing_mode === 'night';
  const savedRate = editing && data.room === editing.room && data.time_in === editing.time_in &&
    rates.find((rate) => rate.id === editing.rate_id);
  const rate = savedRate || (type && data.time_in ? rateAt(rates, type, data.time_in, data.pricing_mode) : null);
  byId('night-prices').hidden = !night;
  const showNightRates = night && rate && data.time_out && data.time_out >= data.time_in;
  for (const field of nightRateFields) {
    const input = byId(field);
    input.disabled = !showNightRates;
    if (!editedNightFields.has(field)) input.value = showNightRates ? rate[field] : '';
  }
  const agreedTotal = data.adjusted_total !== null && data.adjusted_total >= 0 ? data.adjusted_total : null;
  byId('room-type').textContent = type ? t(`roomType.${type}`) : '—';
  let result = null;
  let message = '';
  if (!type) message = t('price.chooseRoom');
  else if (!data.time_in) message = t('price.enterTimes');
  else {
    try {
      const overrides = Object.fromEntries(nightRateFields.map((field) => [field, data[`override_${field}`]]));
      result = priceStay(data.time_in, data.time_out, rate, data.surcharge, agreedTotal, { mode: data.pricing_mode, overrides });
      if (!result) message = t('price.open');
    } catch (error) {
      message = errorText(error);
    }
  }
  for (const [id, value] of [['hours', result?.hours], ['nights', result?.nights],
    ['early-hours', result?.earlyHours], ['late-hours', result?.lateHours]]) {
    byId(`${id}-row`).hidden = id === 'hours' ? night : !night;
    byId(id).textContent = value ?? '—';
  }
  byId('room-price').textContent = result ? vnd.format(result.roomPrice) : '—';
  byId('calculated-row').hidden = !result || agreedTotal === null;
  byId('calculated').textContent = result ? vnd.format(result.calculatedTotal) : '—';
  byId('total').textContent = result ? vnd.format(result.total) : '—';
  byId('price-status').textContent = message;
}

function renderStayTitle() {
  byId('stay-title').textContent = t(pricingMode === 'night' ? (editing ? 'night.edit' : 'night.new')
    : (editing ? 'stay.edit' : 'stay.new'));
  byId('new-stay').textContent = t(editing ? 'stay.new' : 'stay.clear');
}

function showStay(stay) {
  editing = stay;
  editedNightFields.clear();
  stayForm.reset();
  renderRooms();
  if (stay) {
    room.value = stay.room;
    timeIn.value = toLocal(stay.time_in);
    timeOut.value = stay.time_out ? toLocal(stay.time_out) : '';
    surcharge.value = stay.surcharge;
    notes.value = stay.notes;
    adjustedTotal.value = stay.adjusted_total ?? '';
    adjustReason.value = stay.adjustment_reason;
    for (const field of nightRateFields) {
      const value = stay[`override_${field}`];
      if (value == null) continue;
      editedNightFields.add(field);
      byId(field).value = value;
    }
  }
  byId('adjust').open = stay?.adjusted_total != null;
  renderStayTitle();
  byId('save-status').textContent = '';
  byId('audit').replaceChildren();
  byId('history-panel').hidden = !stay;
  if (stay) void loadHistory(stay.id);
  preview();
}

function changeList(changes, created) {
  const list = element('ul');
  for (const [field, { from, to, suggested }] of Object.entries(changes)) {
    if (!created && from === to) continue;
    if (created && (to === null || to === '')) continue;
    const label = t(`change.${field}`);
    const before = formatValue(field, from ?? suggested);
    const after = formatValue(field, to ?? suggested);
    list.append(element('li', { text: created && suggested === undefined ? `${label}: ${after}` : `${label}: ${before} → ${after}` }));
  }
  return list;
}

async function loadHistory(id) {
  const ticket = ++requestCounter;
  byId('audit-status').textContent = t('msg.loading');
  try {
    const events = await api(`/api/stays/${id}/history`);
    if (ticket !== requestCounter || editing?.id !== id) return;
    byId('audit').replaceChildren(...events.map((event) => element('li', { className: event.risk === 'high' ? 'high' : '' },
      element('strong', { text: `${showTime(event.at)} · ${t(event.action === 'created' ? 'history.created' : 'history.edited', { name: actor(event.staff) })}` }),
      ...event.reasons.map((reason) => element('span', { className: 'tag', text: t(`reason.${reason}`) })),
      changeList(event.changes, event.action === 'created'))));
    byId('audit-status').textContent = '';
  } catch (error) {
    if (ticket === requestCounter) byId('audit-status').textContent = errorText(error);
  }
}

async function refreshStays() {
  byId('stays-status').textContent = t('msg.loading');
  try {
    const list = await api('/api/stays');
    stays = list;
    renderStays();
  } catch (error) {
    byId('stays-status').textContent = errorText(error);
  }
}

function renderStays() {
  const visible = stays.filter((stay) => tabForStay(stay) === (pricingMode === 'night' ? 'night' : 'stays'));
  byId('stays').replaceChildren(...visible.map((stay) => {
    const end = stay.time_out ? `${showTime(stay.time_out)} · ${vnd.format(stay.total_price)}` : t('saved.open');
    const by = stay.updated_by === stay.created_by ? t('saved.by', { name: actor(stay.created_by) })
      : t('saved.editedBy', { created: actor(stay.created_by), updated: actor(stay.updated_by) });
    const edit = button(t('btn.edit'), () => {
      if (busy) return;
      showStay(stay);
      room.focus();
    });
    edit.setAttribute('aria-label', `${t('btn.edit')} ${stay.room} ${showTime(stay.time_in)}`);
    return element('li', { className: stay.time_out ? '' : 'open' },
      element('span', { text: `${stay.room} (${t(`roomType.${stay.room_type}`)}) · ${showTime(stay.time_in)} → ${end} · ${by}` }), edit);
  }));
  byId('stays-status').textContent = visible.length ? '' : t('saved.empty');
}

stayForm.addEventListener('input', (event) => {
  const input = event.target;
  if (nightRateFields.includes(input.id)) editedNightFields.add(input.id);
  byId('save-status').textContent = '';
  preview();
});
stayForm.addEventListener('focusout', (event) => {
  const input = event.target;
  if (nightRateFields.includes(input.id) && !input.value && !input.validity.badInput && editedNightFields.delete(input.id)) preview();
});
for (const [id, input] of [['check-in-now', timeIn], ['check-out-now', timeOut]]) {
  byId(id).addEventListener('click', () => {
    input.value = toLocal(new Date());
    preview();
  });
}
byId('new-stay').addEventListener('click', () => {
  showStay(null);
  room.focus();
});
byId('refresh').addEventListener('click', () => void refreshStays());

stayForm.addEventListener('submit', (event) => {
  event.preventDefault();
  if (busy) return;
  busy = true;
  byId('stay-fields').disabled = true;
  const target = editing;
  void run('save-status', async () => {
    try {
      const stay = await api(target ? `/api/stays/${target.id}` : '/api/stays', { method: target ? 'PATCH' : 'POST', body: draft() });
      if (stay.pricing_mode !== pricingMode) return '';
      showStay(stay);
      void refreshStays();
      void loadRooms();
      void loadFlags();
      return stay.time_out ? t('msg.savedTotal', { total: vnd.format(stay.total_price) }) : t('msg.savedOpen');
    } finally {
      busy = false;
      byId('stay-fields').disabled = false;
    }
  });
});

// ---------- Report and support ----------

function setReportToday() {
  const today = toLocal(new Date()).slice(0, 10);
  const tomorrow = toLocal(new Date(Date.parse(`${today}T00:00:00+07:00`) + 86_400_000)).slice(0, 10);
  byId('report-from').value = `${today}T00:00:00`;
  byId('report-to').value = `${tomorrow}T00:00:00`;
}

byId('report-today').addEventListener('click', setReportToday);

function reportRange() {
  const from = toUtc(byId('report-from').value);
  const to = toUtc(byId('report-to').value);
  if (!from || !to || to <= from) {
    byId('report-status').textContent = t('error.BAD_REPORT_RANGE');
    return null;
  }
  const label = `${byId('report-from').value.replaceAll(':', '')}_to_${byId('report-to').value.replaceAll(':', '')}`;
  return { query: new URLSearchParams({ from, to, lang }), label };
}

byId('report-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const range = reportRange();
  if (!range) return;
  void run('report-status', async () => {
    const response = await request(`/api/report?${range.query}`);
    download(await response.blob(), `stay-report_${range.label}.csv`);
    return t('report.downloaded');
  });
});

byId('download-support').addEventListener('click', () => void run('support-status', async () => {
  const response = await request('/api/support');
  download(await response.blob(), `support_${toLocal(new Date()).slice(0, 10)}.txt`);
  return t('support.downloaded');
}));

// ---------- Flagged changes ----------

function updateFlagCount(count) {
  byId('flag-count').hidden = !count;
  byId('flag-count').textContent = count > 99 ? '99+' : String(count);
}

async function loadFlags() {
  try {
    const { items, unreviewed } = await api(`/api/flags?all=${byId('flags-all').checked ? 1 : 0}`);
    updateFlagCount(unreviewed);
    byId('flag-list').replaceChildren(...items.map(renderFlag));
    byId('flags-status').textContent = items.length ? '' : t('flags.empty');
  } catch (error) {
    byId('flags-status').textContent = errorText(error);
  }
}

function renderFlag(item) {
  const created = item.action === 'created' || item.action === 'room_added';
  const heading = element('strong', { text: `${showTime(item.at)} · ${actor(item.staff)} · ${t(`action.${item.action}`)}${item.subject ? ` · ${item.kind === 'stay' ? `${t('field.room')} ` : ''}${item.subject}` : ''}` });
  const parts = [heading];
  if (item.risk === 'high') parts.push(element('span', { className: 'tag high', text: t('flags.high') }));
  for (const reason of item.reasons) parts.push(element('span', { className: 'tag', text: t(`reason.${reason}`) }));
  if (item.source && item.source !== 'ui') parts.push(element('span', { className: 'tag', text: t('flags.source', { source: item.source }) }));
  parts.push(changeList(item.changes, created));
  const actions = element('div', { className: 'actions' });
  if (item.reviewed_at) {
    actions.append(element('span', { className: 'hint', text: `${t('flags.reviewed', { name: actor(item.reviewed_by), time: showTime(item.reviewed_at) })}${item.review_note ? ` — ${item.review_note}` : ''}` }));
  } else {
    const note = element('input', { attrs: { maxlength: '300', placeholder: t('flags.note'), 'aria-label': t('flags.note') } });
    actions.append(note, button(t('flags.review'), () => void run('flags-status', async () => {
      const { unreviewed } = await api('/api/flags/review', { method: 'POST', body: { kind: item.kind, id: item.id, note: note.value } });
      updateFlagCount(unreviewed);
      await loadFlags();
      return t('msg.saved');
    }), ''));
  }
  if (item.stay_id) {
    actions.append(button(t('flags.openStay'), async () => {
      if (!stays.some((stay) => stay.id === item.stay_id)) await refreshStays();
      const stay = stays.find((entry) => entry.id === item.stay_id);
      if (!stay) return;
      selectTab(tabForStay(stay));
      showStay(stay);
    }));
  }
  parts.push(actions);
  return element('li', { className: item.risk === 'high' ? 'high' : '' }, ...parts);
}

byId('flags-all').addEventListener('change', () => void loadFlags());

// ---------- Rates ----------

async function loadRates() {
  try {
    const result = await api('/api/rates');
    rates = [...result.rates, ...result.night_rates];
    byId('rates-status').textContent = '';
    preview();
    renderRates();
  } catch (error) {
    byId('rates-status').textContent = errorText(error);
  }
}

function renderRates() {
  const now = new Date().toISOString();
  const fieldLabels = { one_hour: 'field.oneHour', first_hour: 'field.firstHour', additional_hour: 'field.additionalHour' };
  byId('rate-cards').replaceChildren(...['hourly', 'night'].flatMap((mode) => roomTypes.map((type) => {
    const night = mode === 'night';
    const current = rateAt(rates, type, now, mode);
    const card = element('section', { className: 'card' }, element('h3', { text: `${t(`pricingMode.${mode}`)} · ${t(`roomType.${type}`)}` }));
    const fields = night ? nightRateFields : rateFields;
    card.append(current ? element('dl', {}, ...fields.flatMap((field) => [
      element('dt', { text: t(fieldLabels[field] ?? `change.${field}`) }),
      element('dd', { text: vnd.format(current[field]) }),
    ])) : element('p', { className: 'hint', text: t('rates.notConfigured') }));
    return card;
  })));
  byId('rate-history').replaceChildren(...[...rates].sort((a, b) => b.effective_from.localeCompare(a.effective_from) || b.id - a.id).map((rate) => element('li', {},
    element('span', { text: `${t(`pricingMode.${rate.pricing_mode}`)} · ${t(`roomType.${rate.room_type}`)}: ${rate.pricing_mode === 'night'
      ? nightRateFields.map((field) => `${t(`change.${field}`)}: ${vnd.format(rate[field])}`).join(' / ')
      : `${vnd.format(rate.one_hour)} / ${vnd.format(rate.first_hour)} + ${vnd.format(rate.additional_hour)}`}` }),
    element('span', { className: 'hint', text: rate.created_by
      ? `${t('rates.since', { time: showTime(rate.effective_from) })} · ${actor(rate.created_by)}${rate.reason ? ` · ${rate.reason}` : ''}`
      : t('rates.start') }))));
}

// ---------- Hotel ----------

byId('hotel-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const body = { name: byId('hotel-name').value, address: byId('hotel-address').value };
  void run('hotel-status', async () => {
    hotel = await api('/api/hotel', { method: 'POST', body });
    renderHotel();
    void loadFlags();
    return t('msg.saved');
  });
});

// ---------- Unexpected errors ----------

async function reportBrowserError(error, where) {
  try {
    const response = await fetch('/api/client-error', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: String(error?.message ?? error), stack: String(error?.stack ?? ''), where }),
    });
    const { id } = await response.json();
    byId('notice').textContent = t('error.BROWSER', { id });
  } catch {
    byId('notice').textContent = t('error.BROWSER', { id: '—' });
  }
}

window.addEventListener('error', (event) => void reportBrowserError(event.error ?? event.message, 'error'));
window.addEventListener('unhandledrejection', (event) => void reportBrowserError(event.reason, 'promise'));

applyLanguage();
showStay(null);
setReportToday();
selectTab('rooms');
void loadRates();
void refreshStays();
void loadFlags();
void run('notice', async () => {
  hotel = await api('/api/hotel');
  renderHotel();
  if (currentTab === 'hotel' && !byId('hotel-name').value && !byId('hotel-address').value) fillHotelForm();
}, { working: false });
