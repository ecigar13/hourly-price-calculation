# Architecture Overview

How the Hourly Price Calculation app is put together. Keep this file accurate: every source file, route, table, and data flow must be described here (see `architecture-sync.architecture.md`).

## Big picture

The app replaces the "Da Lan 1" Google Sheet and its Apps Script (`onEdit.gs`, `onOpen.gs`). It runs entirely on one Windows PC: a small Node.js server serves a browser UI on `127.0.0.1` and forwards saves to Supabase using the signed-in staff member's token.

```mermaid
flowchart LR
  subgraph PC["Windows PC"]
    UI["Browser UI<br/>index.html, app.mjs, style.css"]
    P["pricing.mjs<br/>priceStay()"]
    S["Local server<br/>server.mjs (127.0.0.1)"]
    UI -- preview --> P
    UI -- "/api/* (JSON + bearer token)" --> S
    S -- validate --> P
  end
  subgraph SB["Supabase"]
    A["Auth<br/>/auth/v1/token"]
    R["PostgREST<br/>/rest/v1/hourly_stays"]
    D[("Postgres<br/>hourly_stays + RLS<br/>pricing functions")]
    R --> D
  end
  S -- sign-in --> A
  S -- "select / insert / update<br/>(user token + publishable key)" --> R
```

Pricing runs in two places on purpose: `pricing.mjs` gives an instant preview and validates input, while Postgres computes the saved `billed_hours`, `room_price`, and `total_price`, so stored totals cannot be forged by a client. Details: `pricing.architecture.md`.

## Source file map

| Path | Role |
| --- | --- |
| `server.mjs` | Local HTTP server: static assets, `/api/sign-in`, `/api/stays` proxy to Supabase, input validation, security headers. |
| `public/index.html` | Single-page UI: stay form, price preview, sign-in, saved stays list. |
| `public/app.mjs` | UI behavior: Vietnam-time conversion, preview, sign-in/out, save/edit, saved-stay list. |
| `public/pricing.mjs` | Pricing rules and rates (`priceStay()`, `roomTypeFor()`); shared by browser and server. |
| `public/style.css` | Styles. |
| `supabase/schema.sql` | One-time schema: `hourly_stays` table, pricing functions, edit-audit trigger, grants, RLS policies. |
| `test/pricing.test.mjs` | Pricing boundary and validation tests. |
| `test/server.test.mjs` | Server tests against a fake Supabase `request` function. |
| `test/architecture-docs.test.mjs` | Fails when a source file is missing from this table or a documented path does not exist. |
| `package.json` | `npm start` / `npm test` scripts; Node >= 22.9; no dependencies. |
| `.env.example` | Template for `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` (copied to the git-ignored `.env`). |

## Browser

- `index.html` loads `app.mjs` as a module; no inline script (CSP blocks it).
- Staff type a room; `roomTypeFor()` pre-selects **double** for rooms `302`/`402`, otherwise **single**, and the selection can be overridden.
- "Check in now" / "Check out now" fill the current Vietnam time (UTC+7). `toUtc()` sends UTC ISO strings; `toLocal()` converts back for editing.
- Every input change re-runs `priceStay()` for the preview. A blank checkout means an open stay (no total).
- After sign-in, the access token lives only in a JavaScript variable for that tab. A 401 clears it and returns to the signed-out state.
- Saved stays list: all open stays plus the 50 most recent checkouts. "Edit" loads a stay into the form; saving sends `PATCH`.

## Local server

`buildServer({ url, key, request })` returns an `http.Server`; `request` defaults to `fetch` and is injected in tests. It listens on `127.0.0.1` only (`PORT`, default 3000).

| Method & path | Behavior |
| --- | --- |
| `GET /`, `/style.css`, `/app.mjs`, `/pricing.mjs` | Serve files from the fixed `assets` map in `public/`. |
| `POST /api/sign-in` | Email/password → Supabase `/auth/v1/token?grant_type=password`; returns `{ token }`. |
| `GET /api/stays` | Two queries: open stays (`time_out is null`) and the 50 latest closed stays. |
| `POST /api/stays` | Validate, then insert editable fields; returns the row with computed prices. |
| `PATCH /api/stays/:uuid` | Validate, then update editable fields of that row. |

Every request: `Host`/`Origin` must equal the server's own address; responses carry `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and a same-origin CSP. Bodies must be JSON, at most 8 KB. `validateStay()` checks room (1–30 chars), notes (≤ 500), exact UTC ISO timestamps, and calls `priceStay()` for room type, surcharge, and time order. Supabase calls time out after 10 s, refuse redirects, and map failures to generic messages.

## Database

`public.hourly_stays`:

| Column | Source |
| --- | --- |
| `id`, `created_at` | Defaults. |
| `user_id` | `auth.uid()` default; owner of the row. |
| `room`, `room_type`, `time_in`, `time_out`, `surcharge`, `notes` | Editable by the client. |
| `billed_hours`, `room_price`, `total_price` | Generated columns from `hourly_billable_hours()` / `hourly_room_price()`. Null while the stay is open. |
| `time_in_edited_at`, `time_out_edited_at` | Set by trigger `hourly_record_time_edits` when a saved check-in changes, or an already-set checkout changes (replaces sheet columns Y/Z). |

Access: RLS on; `anon` has nothing; `authenticated` can select and insert/update only the editable columns, and only rows where `user_id = auth.uid()`. Each staff account sees only its own stays.

## Trust boundaries

1. **Browser → local server:** untrusted input; validated by `validateStay()`. Host/Origin checks block other websites from driving the local API.
2. **Local server → Supabase:** uses only the publishable key plus the user's JWT, so Postgres RLS and column grants are the real authorization. No service-role key exists in this app.
3. **Database:** authoritative for prices and audit timestamps; clients cannot write them.

## Mapping from the Google Sheet

| Sheet | App |
| --- | --- |
| `BangGia` (price tab) | Constants in `pricing.mjs` and the SQL pricing functions. |
| `PhongDon` / `PhongDoi` timesheet rows | Rows in `hourly_stays` with `room_type` `single` / `double`. |
| Columns A (room), B/C (check boxes), D/E (times) | `room`, "Check in/out now" buttons, `time_in`/`time_out`. |
| F (hours), G (room price), I (drinks/surcharge), J (total), K (notes) | `billed_hours`, `room_price`, `surcharge`, `total_price`, `notes`. |
| Y/Z (edit checks) | `time_in_edited_at` / `time_out_edited_at`. |
| `onOpen.gs` validation and formats | HTML input types/limits, server validation, VND/date formatting in `app.mjs`. |
