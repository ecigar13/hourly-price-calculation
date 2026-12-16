---
applyTo:
  - "public/pricing.mjs"
  - "supabase/**"
  - "test/pricing.test.mjs"
---

# Pricing Rules

Before changing how a stay is priced, read `docs/architecture/pricing.architecture.md`. It explains each rule, the Google Sheets cell it came from, and where the app intentionally differs from the original Apps Script.

## Two implementations must agree

Pricing is implemented twice and the two must stay identical:

- `public/pricing.mjs` — `priceStay()`, used by the browser preview and by `server.mjs` to validate writes.
- `supabase/schema.sql` — `hourly_billable_hours()` and `hourly_room_price()`, used by the generated `billed_hours`, `room_price`, and `total_price` columns. Saved totals come from these.

When you change a rate, the grace minutes, the rounding rule, or the room types:

1. Change both implementations in the same commit.
2. Update the cases in `test/pricing.test.mjs`, including the exact grace-minute boundary.
3. For an existing database, add a migration under `supabase/` instead of editing history only, and decide (and document) whether stored totals are recalculated.
4. Update the rate table in `README.md`, `docs/architecture/pricing.architecture.md`, the rate constants and boundary tables in `docs/project/hotel-room-rates.md` (regenerate them from `priceStay()`), and `docs/project/glossary.md`. For a grace-period change, also update the hint text in `public/index.html`. Search the repo for the old value to catch every copy, and add a change-log entry.

Do not round amounts; prices and surcharges are whole VND integers.
