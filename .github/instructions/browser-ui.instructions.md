---
applyTo:
  - "public/index.html"
  - "public/app.mjs"
  - "public/style.css"
  - "public/i18n.mjs"
---

# Browser UI and Languages

Read the "Browser" section of `docs/architecture/overview.md` first.

## Invariants

- The UI calls only the local server (`/api/...`).
- The session token is held in memory for the tab only; do not persist it. PINs, authenticator codes and recovery codes are never stored in the browser. The only `localStorage` key is `lang`.
- Keep the workspace hidden before sign-in. Clear it at the server-provided session expiry, on sign-out, or after a session 401.
- Manager-only tabs are a convenience; the server enforces every permission.
- Times are entered and shown in Vietnam time (UTC+7) and sent to the server as UTC ISO strings (`toUtc()` / `toLocal()` in `app.mjs`).
- The price preview must call `rateAt()` from `rates.mjs` and `priceStay()` from `pricing.mjs`; do not duplicate pricing logic in the UI.
- Rooms are chosen from the room list, never typed.
- The Content-Security-Policy allows only same-origin scripts and styles: no inline scripts, inline styles, inline event handlers, or third-party assets. Build DOM nodes with `textContent` (never `innerHTML` with data).
- New files under `public/` must also be added to the `assets` map in `server.mjs` (`scripts/build-exe.mjs` packages every `public/` file automatically).

## Text and languages

- All user-facing text lives in `public/i18n.mjs` with the same keys in `messages.en` and `messages.vi` (`test/auth.test.mjs` checks this). Static text uses `data-i18n="key"` (put it on a `<span>` inside labels so inputs are not overwritten); dynamic text uses `t(key, params)`.
- Show server errors by code: `errorText(error)` → `error.<CODE>`.
- `applyLanguage()` must re-render every dynamic list when the language changes.
- Default language: honor a supported saved choice; otherwise use Vietnamese regardless of browser language (`pickLanguage()`).

## Docs to update

When the UI flow changes (new screens, fields, or saved-stay behavior), update "Browser" in `docs/architecture/overview.md` and the usage notes in `README.md`, and add a change-log entry.
