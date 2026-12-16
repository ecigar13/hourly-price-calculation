# Pricing Architecture

The pricing rules, where they came from, and why they are implemented twice. Governed by `.github/instructions/pricing.instructions.md`.

## Rules

1. **Billed hours** = whole elapsed hours, plus one more if the leftover time is **more than 14 minutes** (`remaining > 14 min`). Exactly 14:00 extra does not add an hour; 14:01 does. A stay of 14 minutes or less bills 0 hours.
2. **Room price**: 0 hours → 0; 1 hour → one-hour rate; n ≥ 2 hours → first-hour rate + (n − 1) × additional-hour rate.
3. **Total** = room price + surcharge (drinks etc., whole VND ≥ 0).
4. An open stay (no checkout) has no price. Checkout before check-in is rejected.
5. Times are Vietnam time (UTC+7) in the UI and `timestamptz` in the database. Stays past midnight are priced hourly.

| BangGia cell | Meaning | Value |
| --- | --- | ---: |
| B1 | Grace minutes (`Giờ du di`) | 14 |
| B4 / C4 | One-hour stay, single / double | 100,000 / 130,000 VND |
| B7 / C7 | First hour of a longer stay, single / double | 100,000 / 130,000 VND |
| B8 / C8 | Each additional hour, single / double | 30,000 / 40,000 VND |
| A11–A12 | Double rooms (`Danh sách phòng đôi`) | 302, 402 |

Examples (single room): 1h 14m → 100,000; 1h 15m → 130,000; 3h → 160,000.

## Where it is implemented

| Implementation | Used for |
| --- | --- |
| `public/pricing.mjs` → `priceStay()` | Browser preview; server-side validation before writes. |
| `supabase/schema.sql` → `hourly_billable_hours()`, `hourly_room_price()` | Generated columns; the saved, authoritative totals. |

Both were verified equal to a direct port of the original `calculateRoundedHour()` / `calculateHourPrice()` for every second from 0 to 30 hours, single and double (216,002 cases each, no mismatches). Re-run an equivalent comparison when either changes.

## Intentional differences from the Apps Script

- **Room type:** the script chose rates by tab (`PhongDon` vs `PhongDoi`) and never read A11–A12; the app defaults by room number (302/402 → double) and lets staff override.
- **Rates are code constants**, not editable cells. Changing them is a code + migration change.
- **Open stay:** the script produced `#NUM!`; the app shows no price.
- **Reversed times:** the script billed 0; the app rejects the input.
- **Edit audit:** the script stamped Y/Z when a box was unchecked or D/E typed; the app stamps when a saved check-in changes or an already-set checkout changes.
- **Not implemented:** overnight / weekend overnight pricing and the "quá 10 phút" note in BangGia rows 17–20, which have no rates in the sheet.
