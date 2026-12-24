---
applyTo:
  - "public/pricing.mjs"
  - "public/rates.mjs"
  - "db.mjs"
  - "test/pricing.test.mjs"
---

# Pricing Rules

Before changing how a stay is priced, read `docs/architecture/pricing.architecture.md`. It explains each rule, the Google Sheets cell it came from, and where the app intentionally differs from the original Apps Script.

## One implementation

`public/rates.mjs` owns starting rates, rate validation, and rate selection (`rateAt()`). `public/pricing.mjs` owns the calculation (`priceStay()`): billed hours, room charge, and total. The browser preview and `createStay()` / `updateStay()` in `db.mjs` call both modules, and `db.mjs` stores `rate_id`, `billed_hours`, `room_price` and `total_price`. Do not duplicate rates or formulas in the browser, API, or SQL.

- `hotel-config.mjs` supplies deployed cards. A higher revision appends changed cards to the `rates` table on startup (R12). Do not duplicate rates or make the configuration editable in the app.
- For an existing stay with the same room and check-in, use its saved rate ID. A changed room or check-in selects by check-in time; never reprice existing stays merely because a new configuration was installed.
- An agreed total (R13) replaces only `total_price`; keep `room_price` as calculated.

When you change the grace minutes, the rounding rule, or the room types:

1. Change the formula in `public/pricing.mjs` or the supported room types in `public/rates.mjs`, as applicable.
2. Update the cases in `test/pricing.test.mjs`, including the exact grace-minute boundary.
3. Saved stays keep the price they were stored with. If the user wants existing stays repriced, ask first, then do it as an explicit one-off step that goes through `updateStay()` so the audit log records it.
4. Update `README.md`, `docs/architecture/pricing.architecture.md`, the constants and boundary tables in `docs/project/hotel-room-rates.md` (regenerate them from `priceStay()`), and `docs/project/glossary.md`. Search the repo for the old value to catch every copy, and add a change-log entry.

Do not round amounts; prices and incidentals are whole VND integers. Pricing errors are `AppError` codes translated in `public/i18n.mjs`.
