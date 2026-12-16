import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { priceStay } from './public/pricing.mjs';

const host = '127.0.0.1';
const assets = new Map([
  ['/', ['index.html', 'text/html']],
  ['/style.css', ['style.css', 'text/css']],
  ['/app.mjs', ['app.mjs', 'text/javascript']],
  ['/pricing.mjs', ['pricing.mjs', 'text/javascript']],
]);
const fields = 'id,room,room_type,time_in,time_out,surcharge,notes,billed_hours,room_price,total_price';
const stayPath = /^\/api\/stays(?:\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}))?$/i;
const timestamp = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function readJson(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] ?? '')) {
    throw new HttpError(415, 'Send a JSON request.');
  }
  let length = 0;
  const chunks = [];
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    length += chunk.length;
    if (length > 8192) throw new HttpError(413, 'Request is too large.');
    chunks.push(chunk);
  }
  try {
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  throw new HttpError(400, 'Invalid JSON request.');
}

function validateStay({ room, room_type, time_in, time_out, surcharge, notes }) {
  if (typeof room !== 'string' || !room.trim() || [...room.trim()].length > 30) {
    throw new HttpError(400, 'Enter a room number or name (1–30 characters).');
  }
  if (typeof notes !== 'string' || [...notes].length > 500) {
    throw new HttpError(400, 'Notes cannot exceed 500 characters.');
  }
  for (const value of [time_in, ...(time_out === null ? [] : [time_out])]) {
    if (typeof value !== 'string' || !timestamp.test(value) ||
      !Number.isFinite(Date.parse(value)) || new Date(value).toISOString() !== value) {
      throw new HttpError(400, 'Enter valid check-in and checkout dates and times.');
    }
  }
  try {
    priceStay(time_in, time_out, room_type, surcharge);
  } catch (error) {
    throw new HttpError(400, error.message);
  }
  return { room: room.trim(), room_type, time_in, time_out, surcharge, notes };
}

export function buildServer({ url, key, request = fetch } = {}) {
  let project;
  if (url && key) {
    project = new URL(url);
    if (project.protocol !== 'https:' || project.username || project.password ||
      project.pathname !== '/' || project.search || project.hash) {
      throw new Error('SUPABASE_URL must be an HTTPS project origin.');
    }
    if (!key.startsWith('sb_publishable_')) {
      throw new Error('Use a Supabase publishable key (sb_publishable_...), not a secret or service-role key.');
    }
  }

  async function supabase(path, { token, method = 'GET', body } = {}) {
    if (!project) throw new HttpError(503, 'Supabase is not configured. See the setup instructions.');
    const headers = { apikey: key, Accept: 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    if (body) headers['Content-Type'] = 'application/json';
    if (path.startsWith('/rest/') && method !== 'GET') headers.Prefer = 'return=representation';
    let response;
    try {
      response = await request(new URL(path, project), {
        method, headers, body: body && JSON.stringify(body),
        redirect: 'error', signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new HttpError(502, 'Could not reach Supabase. Check the project URL and connection.');
    }
    if (!response.ok) {
      console.error(`Supabase ${method} returned HTTP ${response.status}.`);
      if (path.startsWith('/auth/') && [400, 401, 403].includes(response.status)) {
        throw new HttpError(401, 'Sign-in failed. Check your email, password, and account confirmation.');
      }
      if (response.status === 401) throw new HttpError(401, 'Your session expired. Sign in again.');
      if (response.status === 429) throw new HttpError(429, 'Too many requests. Try again shortly.');
      throw new HttpError(502, 'Supabase rejected the request. Check the project configuration and schema.');
    }
    return response.json();
  }

  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
    const send = (status, value) => {
      res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(value));
    };
    try {
      const origin = `http://${host}:${server.address().port}`;
      if (`http://${req.headers.host}` !== origin || (req.headers.origin && req.headers.origin !== origin)) {
        throw new HttpError(403, 'Open the app using its local address.');
      }
      const path = req.url;
      const asset = assets.get(path);
      if (req.method === 'GET' && asset) {
        const body = await readFile(new URL(`./public/${asset[0]}`, import.meta.url));
        res.writeHead(200, { 'Content-Type': `${asset[1]}; charset=utf-8` });
        res.end(body);
        return;
      }
      if (req.method === 'POST' && path === '/api/sign-in') {
        const { email, password } = await readJson(req);
        if (typeof email !== 'string' || !email.trim() || typeof password !== 'string' || !password) {
          throw new HttpError(400, 'Enter your email and password.');
        }
        const { access_token: token } = await supabase('/auth/v1/token?grant_type=password', {
          method: 'POST', body: { email: email.trim(), password },
        });
        if (typeof token !== 'string' || !token) throw new HttpError(502, 'Supabase did not return a session.');
        send(200, { token });
        return;
      }
      const route = stayPath.exec(path);
      if (!route) throw new HttpError(404, 'Not found.');
      const [, id] = route;
      const token = /^Bearer ([\w.-]+)$/.exec(req.headers.authorization ?? '')?.[1];
      if (!token) throw new HttpError(401, 'Sign in to access saved stays.');
      const table = `/rest/v1/hourly_stays?select=${fields}`;
      if (req.method === 'GET' && !id) {
        const [open, closed] = await Promise.all([
          supabase(`${table}&time_out=is.null&order=time_in.desc,id.asc`, { token }),
          supabase(`${table}&time_out=not.is.null&order=time_out.desc,id.asc&limit=50`, { token }),
        ]);
        send(200, [...open, ...closed]);
      } else if ((req.method === 'POST' && !id) || (req.method === 'PATCH' && id)) {
        const body = validateStay(await readJson(req));
        const [stay] = await supabase(id ? `${table}&id=eq.${id}` : table, { token, method: req.method, body });
        if (!stay) throw new HttpError(404, 'The stay no longer exists or is not available to this account.');
        send(id ? 200 : 201, stay);
      } else {
        throw new HttpError(405, 'Method not allowed.');
      }
    } catch (error) {
      if (error instanceof HttpError) send(error.status, { error: error.message });
      else {
        console.error(`Local app request failed: ${error.name}.`);
        send(500, { error: 'The local app could not complete the request.' });
      }
    }
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (!process.env.SUPABASE_URL || !process.env.SUPABASE_PUBLISHABLE_KEY) {
    console.warn('Supabase is not configured; pricing preview is available but saving is disabled.');
  }
  const port = process.env.PORT ?? '3000';
  if (!/^[0-9]+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error('PORT must be a number between 1 and 65535.');
  }
  buildServer({ url: process.env.SUPABASE_URL, key: process.env.SUPABASE_PUBLISHABLE_KEY })
    .listen(Number(port), host, () => console.log(`Hourly Price Calculation: http://${host}:${port}`));
}
