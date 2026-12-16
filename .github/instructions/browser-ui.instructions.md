---
applyTo:
  - "public/index.html"
  - "public/app.mjs"
  - "public/style.css"
---

# Browser UI

Read the "Browser" section of `docs/architecture/overview.md` first.

## Invariants

- The UI calls only the local server (`/api/...`), never Supabase directly.
- The access token is held in memory for the tab only; do not persist it to `localStorage`, `sessionStorage`, or cookies.
- Times are entered and shown in Vietnam time (UTC+7) and sent to the server as UTC ISO strings (`toUtc()` / `toLocal()` in `app.mjs`).
- The price preview must call `priceStay()` from `pricing.mjs`; do not duplicate pricing logic in the UI.
- The Content-Security-Policy allows only same-origin scripts and styles: no inline scripts, inline event handlers, or third-party assets.
- New files under `public/` must also be added to the `assets` map in `server.mjs`.

When the UI flow changes (new screens, fields, or saved-stay behavior), update `docs/architecture/overview.md` and the usage notes in `README.md`, and add a change-log entry.
