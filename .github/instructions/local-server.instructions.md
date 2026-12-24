---
applyTo:
  - "server.mjs"
  - "test/server.test.mjs"
  - ".env.example"
  - "package.json"
---

# Local Server and API

Read the "Local server" and "Trust boundaries" sections of `docs/architecture/overview.md` first.

## Invariants

- The server listens only on `127.0.0.1` and rejects requests whose `Host`/`Origin` is not its own address.
- All app features are available without a session; the API chooses the fixed local workspace actor, never an identity supplied by the request. CSV reports always include audit history.
- `/api/rooms` and `/api/rates` are read-only. Room and rate configuration changes come from the executable at startup, never from requests.
- Clients send only editable fields, including explicit night-rate overrides on closed night stays. Room type, default rate, calculated prices, flags and audit data are produced by `db.mjs`.
- Throw `AppError(code, params)` for expected errors and add `error.<CODE>` to both dictionaries in `public/i18n.mjs`; map non-400 codes in `statusFor`. Unexpected errors are logged with an ID and returned as `SERVER_ERROR`; never send stack traces to the browser.
- Validate every request body before it reaches the store and keep the 8 KB body limit and JSON-only content type.
- Report CSV cells go through `csvCell()`, which quotes values and neutralizes spreadsheet formulas. Keep the UTF-8 byte-order mark so Excel shows Vietnamese text correctly.
- Static files are served only from the explicit `assets` map; adding a browser file means adding it there.
- Never log or put in the support file PINs, authenticator secrets or codes, recovery codes, tokens or request bodies.

## When you change routes or data shape

Cover the behavior in `test/server.test.mjs` (it uses an in-memory store from `openDatabase(':memory:')` and an injected clock).

## Docs to update

Update the "Local server" route table and "Trust boundaries" in `docs/architecture/overview.md`, and add a change-log entry.
