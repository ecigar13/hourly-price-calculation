import { priceStay, roomTypeFor } from './pricing.mjs';

const byId = (id) => document.getElementById(id);
const stayForm = byId('stay-form');
const room = byId('room');
const roomType = byId('room-type');
const timeIn = byId('time-in');
const timeOut = byId('time-out');
const surcharge = byId('surcharge');
const notes = byId('notes');
const signInForm = byId('sign-in-form');
const accountStatus = byId('account-status');
const saveStatus = byId('save-status');
const historyStatus = byId('history-status');
const stays = byId('stays');
const vnd = new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' });
const displayTime = new Intl.DateTimeFormat('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
});
let token = null;
let editing = null;
let busy = false;
let historyRequest = 0;

function toUtc(local) {
  const date = new Date(`${local}+07:00`);
  return Number.isFinite(date.getTime()) ? date.toISOString() : '';
}

function toLocal(date) {
  return new Date(new Date(date).getTime() + 7 * 3_600_000).toISOString().slice(0, 19);
}

function draft() {
  return {
    room: room.value.trim(), room_type: roomType.value, time_in: toUtc(timeIn.value),
    time_out: timeOut.value ? toUtc(timeOut.value) : null,
    surcharge: surcharge.value === '' && !surcharge.validity.badInput ? 0 : surcharge.valueAsNumber,
    notes: notes.value,
  };
}

function preview() {
  let result;
  let message;
  try {
    const data = draft();
    result = data.time_in && priceStay(data.time_in, data.time_out, data.room_type, data.surcharge);
    message = !data.time_in ? 'Enter check-in and checkout to calculate a price.'
      : !result ? 'Checkout is blank. Save to keep this stay open.' : '';
  } catch (error) {
    message = error.message;
  }
  byId('hours').textContent = result ? result.hours : '—';
  byId('room-price').textContent = result ? vnd.format(result.roomPrice) : '—';
  byId('total').textContent = result ? vnd.format(result.total) : '—';
  byId('price-status').textContent = message;
}

function showSession(message) {
  signInForm.hidden = Boolean(token);
  byId('sign-out').hidden = !token;
  byId('saved-section').hidden = !token;
  byId('save').disabled = !token;
  accountStatus.textContent = message;
  if (!token) {
    ++historyRequest;
    stays.replaceChildren();
    historyStatus.textContent = '';
  }
}

async function api(path, { method = 'GET', body } = {}) {
  const session = token;
  const headers = {};
  if (body) headers['Content-Type'] = 'application/json';
  if (session) headers.Authorization = `Bearer ${session}`;
  const response = await fetch(path, { method, headers, body: body && JSON.stringify(body) });
  const result = await response.json();
  if (response.ok) return result;
  if (response.status === 401 && session && token === session) {
    token = null;
    if (editing) showStay(null);
    showSession(result.error);
  }
  throw new Error(result.error);
}

function showStay(stay) {
  editing = stay?.id ?? null;
  stayForm.reset();
  if (stay) {
    room.value = stay.room;
    roomType.value = stay.room_type;
    timeIn.value = toLocal(stay.time_in);
    timeOut.value = stay.time_out ? toLocal(stay.time_out) : '';
    surcharge.value = stay.surcharge;
    notes.value = stay.notes;
  }
  byId('stay-title').textContent = editing ? 'Edit stay' : 'New stay';
  byId('new-stay').textContent = editing ? 'New stay' : 'Clear form';
  saveStatus.textContent = '';
  preview();
}

async function refreshStays() {
  const request = ++historyRequest;
  historyStatus.textContent = 'Loading saved stays…';
  try {
    const entries = await api('/api/stays');
    if (request !== historyRequest || !token) return;
    stays.replaceChildren(...entries.map((stay) => {
      const item = document.createElement('li');
      const summary = document.createElement('span');
      const end = stay.time_out
        ? `${displayTime.format(new Date(stay.time_out))} · ${vnd.format(stay.total_price)}`
        : 'Open';
      summary.textContent = `${stay.room} (${stay.room_type}) · ${displayTime.format(new Date(stay.time_in))} → ${end}`;
      const button = document.createElement('button');
      button.className = 'secondary';
      button.type = 'button';
      button.textContent = 'Edit';
      button.setAttribute('aria-label', `Edit stay for room ${stay.room}, ${displayTime.format(new Date(stay.time_in))}`);
      button.addEventListener('click', () => {
        if (busy) return;
        showStay(stay);
        room.focus();
      });
      item.append(summary, button);
      return item;
    }));
    historyStatus.textContent = entries.length ? '' : 'No saved stays yet.';
  } catch (error) {
    if (request === historyRequest) historyStatus.textContent = error.message;
  }
}

stayForm.addEventListener('input', () => {
  saveStatus.textContent = '';
  preview();
});
room.addEventListener('input', () => { roomType.value = roomTypeFor(room.value); });
for (const [button, input] of [['check-in-now', timeIn], ['check-out-now', timeOut]]) {
  byId(button).addEventListener('click', () => {
    input.value = toLocal(new Date());
    saveStatus.textContent = '';
    preview();
  });
}
byId('new-stay').addEventListener('click', () => {
  showStay(null);
  room.focus();
});
byId('refresh').addEventListener('click', refreshStays);

stayForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (!token || busy) return;
  const data = draft();
  const session = token;
  busy = true;
  byId('stay-fields').disabled = true;
  byId('sign-out').disabled = true;
  saveStatus.textContent = 'Saving…';
  try {
    const stay = await api(editing ? `/api/stays/${editing}` : '/api/stays', {
      method: editing ? 'PATCH' : 'POST', body: data,
    });
    if (token !== session) return;
    showStay(stay);
    saveStatus.textContent = stay.time_out
      ? `Saved. Total: ${vnd.format(stay.total_price)}.` : 'Saved as an open stay.';
    void refreshStays();
  } catch (error) {
    saveStatus.textContent = error.message;
  } finally {
    busy = false;
    byId('stay-fields').disabled = false;
    byId('sign-out').disabled = false;
  }
});

signInForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = byId('sign-in');
  if (button.disabled) return;
  button.disabled = true;
  accountStatus.textContent = 'Signing in…';
  try {
    const email = byId('email').value.trim();
    const { token: accessToken } = await api('/api/sign-in', {
      method: 'POST', body: { email, password: byId('password').value },
    });
    token = accessToken;
    showSession(`Signed in as ${email}.`);
    void refreshStays();
  } catch (error) {
    accountStatus.textContent = error.message;
  } finally {
    byId('password').value = '';
    button.disabled = false;
  }
});

byId('sign-out').addEventListener('click', () => {
  token = null;
  showStay(null);
  showSession('Signed out of this tab.');
});
