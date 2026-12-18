# Pricing Architecture

The pricing rules, where they came from, and where they are implemented. Governed by `.github/instructions/pricing.instructions.md`.

## Hourly rules

1. **Billed hours** = whole elapsed hours, plus one more if the leftover time is **more than 14 minutes** (`remaining > 14 min`). Exactly 14:00 extra does not add an hour; 14:01 does. A stay of 14 minutes or less bills 0 hours.
2. **Room charge**: 0 hours → 0; 1 hour → one-hour rate; n ≥ 2 hours → first-hour rate + (n − 1) × additional-hour rate.
3. **Total** = room charge + incidentals (drinks etc., whole VND ≥ 0), unless staff entered an **agreed total** with a reason; then the total is the agreed total (R13).
4. An open stay (no checkout) has no price. Checkout before check-in is rejected.
5. Times are Vietnam time (UTC+7) in the UI and UTC ISO strings in the database. Stays past midnight are priced hourly.
6. The **room type** comes from the `rooms` table, which the manager edits. Existing stays keep their saved room type while their room is unchanged (R1).
7. The **rate** is the latest row of the `rates` history for that room type whose `effective_from` is at or before check-in (`rateAt()`). The manager adds rates on the **Rates** tab; a new rate is effective from the moment it is saved, so it never changes stays that were checked in earlier, even when they are edited later (R12).

Starting rate card (from `BangGia`, seeded from `defaultRates` in `public/rates.mjs` effective 1970-01-01):

| BangGia cell | Meaning | Value |
| --- | --- | ---: |
| B1 | Grace minutes (`Giờ du di`) | 14 |
| B4 / C4 | One-hour stay, single / double | 100,000 / 130,000 VND |
| B7 / C7 | First hour of a longer stay, single / double | 100,000 / 130,000 VND |
| B8 / C8 | Each additional hour, single / double | 30,000 / 40,000 VND |
| A11–A12 | Double rooms (`Danh sách phòng đôi`) | 302, 402 — now entries in the room list |

Examples (single room, starting rates): 1h 14m → 100,000; 1h 15m → 130,000; 3h → 160,000.

## Night rate (R18–R20)

- Work in Vietnam calendar dates. The first included block starts at noon on the check-in date. Nights are the calendar-date difference, at least one; final included noon is check-in-date noon plus that many days.
- Early hours are time before first noon; late hours are time after final noon. Clamp each at zero and round each up independently to a whole hour, with no grace period. No checkout means no price.
- Room charge = nights × rate per night + early hours × early hourly rate + late hours × late hourly rate. The manager sets all three prices independently for each room type; there are no starting night rate amounts. An agreed total still replaces only the folio total.
- The signed-in browser fills the three unit rates from the applicable night card. Only explicit overrides are sent. The store resolves the baseline independently, normalizes an override equal to the baseline to null, and flags actual changes with a field name and suggested amount in the audit. Nights and the two hour counts are stored separately from hourly `billed_hours`.

## Where it is implemented

- `public/rates.mjs` defines the starting rate card and validates rates. `rateAt()` selects a rate from the supplied history; if check-in predates the first entry for a room type, it uses that earliest rate. To change live rates, use the app's **Rates** tab; to change only the starting rates for a new rate history, edit `defaultRates`.
- `public/pricing.mjs` owns the billing formula. `priceStay(timeIn, timeOut, rate, surcharge, agreedTotal)` takes a selected rate and an optional agreed total and returns billed hours, room charge, the calculated total before adjustment, and the final total. The same function powers the preview and saves; change the formula here rather than in the UI, API or SQL. Errors are `AppError`s with codes (`BAD_RATE`, `BAD_SURCHARGE`, `BAD_CHECKIN`, `BAD_CHECKOUT`, `CHECKOUT_BEFORE_CHECKIN`) translated by `public/i18n.mjs`.

| Caller | Used for |
| --- | --- |
| `public/app.mjs` | Show the read-only room type and preview the price with the rates from `GET /api/rates`. |
| `server.mjs` → `validateStay()` | Shape checks (times, incidentals, agreed total, reason). |
| `db.mjs` → `createStay()` / `updateStay()` | Resolve room type and mode, select the rate with `rateAt()`, apply only validated overrides, and store the rate ID, billed units and prices. Clients never send room type, rate ID or calculated prices. |
| `db.mjs` → `setRate()` | Append a rate effective now; the change is recorded in `admin_events` as high risk. |

Saved prices are stored, not recomputed on read. Editing a stay reprices it with the rate in force for that mode and room type at its check-in time. The earliest configured rate is used for dates before the first record; later rate changes do not affect those stays.

`priceStay()` and the former SQL functions were verified equal to a direct port of the original `calculateRoundedHour()` / `calculateHourPrice()` for every second from 0 to 30 hours, single and double (216,002 cases each, no mismatches). Re-run an equivalent comparison when R2 or R3 changes.

## Intentional differences from the Apps Script

- **Room type:** the script chose rates by tab (`PhongDon` vs `PhongDoi`) and never read A11–A12; the app takes the room type from the manager's room list.
- **Rate changes** keep a history; each stay uses the rate in force at its check-in. The sheet's single editable rate card repriced every formula.
- **Open stay:** the script produced `#NUM!`; the app shows no price.
- **Reversed times:** the script billed 0; the app rejects the input.
- **Edit audit:** the script stamped Y/Z; the app records every change silently and flags it for the manager.
- **Not implemented:** weekend-specific night pricing and the separate "quá 10 phút" grace note in BangGia rows 17–20. Night Rate follows R18, not the incomplete spreadsheet rules.
