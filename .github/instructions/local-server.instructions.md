---
applyTo:
  - "server.mjs"
  - "test/server.test.mjs"
  - ".env.example"
  - "package.json"
---

# Local Server and API

Read the "Local server" and "Trust boundaries" sections of `docs/architecture/overview.md` first. Sign-in, authenticator and recovery rules are also in `security.instructions.md`.

## Invariants

- The server listens only on `127.0.0.1` and rejects requests whose `Host`/`Origin` is not its own address.
- Only `/api/about`, `/api/staff`, `/api/setup/*`, `/api/recover/start`, `/api/enroll/*`, `/api/sign-in` and `/api/client-error` work without a session. Every other route calls `authenticate()` (or `requireAdmin()`), which also rejects disabled staff, changed revisions and sessions that must change their PIN. Staff identity for the audit log comes from the session, never from the request.
- Manager-only routes use `requireAdmin()`: employees, room and rate changes, hotel, flags, reviews, stay history, change report, support. The shared stay-report route appends audit history only for an authenticated manager.
- Keep the lockout (5 failures → 5 minutes per known name), random 32-byte tokens, one session at a time, 10 hours for employees and 5 minutes for the manager, and the generic `WRONG_CREDENTIALS` for every sign-in failure.
- Clients send only editable fields, including explicit night-rate overrides on closed night stays. Room type, default rate, calculated prices, flags and audit data are produced by `db.mjs`.
- Throw `AppError(code, params)` for expected errors and add `error.<CODE>` to both dictionaries in `public/i18n.mjs`; map non-400 codes in `statusFor`. Unexpected errors are logged with an ID and returned as `SERVER_ERROR`; never send stack traces to the browser.
- Validate every request body before it reaches the store and keep the 8 KB body limit and JSON-only content type.
- Report CSV cells go through `csvCell()`, which quotes values and neutralizes spreadsheet formulas. Keep the UTF-8 byte-order mark so Excel shows Vietnamese text correctly.
- Static files are served only from the explicit `assets` map; adding a browser file means adding it there.
- Never log or put in the support file PINs, authenticator secrets or codes, recovery codes, tokens or request bodies.

## When you change routes or data shape

Cover the behavior in `test/server.test.mjs` (it uses an in-memory store from `openDatabase(':memory:')` and an injected clock; remember one session at a time when a test signs in several people).

## Docs to update

Update the "Local server" route table and "Trust boundaries" in `docs/architecture/overview.md`, and add a change-log entry.
