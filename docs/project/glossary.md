# Glossary — Canonical Terms for AI Agents

Use the **canonical term** in docs, comments, commit messages, and new UI text. Map user wording through the "Also called" column. Identifiers are exact. Rule IDs refer to `hotel-room-rates.md`.

| Canonical term | Definition | Code / data identifier | Current UI label | Also called (map to canonical) |
| --- | --- | --- | --- | --- |
| Stay | One guest occupancy of one room, check-in to check-out. | Row in `public.hourly_stays`; `id` (uuid) | Saved stays list item | booking, visit, session, row |
| Open stay | Stay with no check-out yet; guest is in-house. No total (R5). | `time_out IS NULL` | "Open" | in-house, active, ongoing |
| Closed stay | Stay with a check-out time; priced. | `time_out IS NOT NULL` | — | completed, checked out |
| Room | Room number or name entered by the agent; trimmed, then 1–30 characters. `roomTypeFor()` also trims before matching `302`/`402`. | `room` (text) | "Room number or name" | room number |
| Room type | Rate category: `single` or `double` (R1). | `room_type`; `roomTypeFor()` | "Room type": "Single room" / "Double room" | room category |
| Check-in | Start of a stay. | `time_in` (timestamptz) | "Check-in", **Check in now** | arrival, time in |
| Check-out | End of a stay. | `time_out` (timestamptz, nullable) | "Checkout", **Check out now** | departure, time out |
| Hourly rate | Pricing by billed hours (the only pricing model). | `priceStay()`, `hourly_room_price()` | — | day-use, short stay |
| Rate card | All rate constants. | `rates`, `graceMinutes` in `public/pricing.mjs`; SQL functions | — | price list, price table |
| One-hour rate | Charge when billed hours = 1. | `rates.<type>.oneHour` | — | single-hour price |
| First-hour rate | First-hour charge when billed hours ≥ 2. | `rates.<type>.firstHour` | — | base rate |
| Additional-hour rate | Charge per billed hour after the first. | `rates.<type>.additionalHour` | — | extra-hour rate, following hours |
| Grace period | Leftover minutes not billed (14 minutes, strict `>`) (R2). | `graceMinutes`; `14 * 60` in SQL | "Up to 14 extra minutes do not add an hour." | adjust time, tolerance, free minutes |
| Billed hours | Hours charged after the grace period (R2). | `hours` (JS), `billed_hours` (DB) | "Billed hours" | total hours, number of hours |
| Room charge | Price of billed hours (R3). | `roomPrice` (JS), `room_price` (DB) | "Room charge" | room price, room rate amount |
| Incidentals | Extra charges added to a stay: drinks, minibar, surcharges (R4). | `surcharge` (integer VND) | "Drinks / surcharges (VND)" | extras, misc, drinks, surcharge |
| Folio total | Room charge + incidentals; amount to collect (R4). | `total` (JS), `total_price` (DB) | "Total (incl. surcharges)" | total, bill, grand total |
| Notes | Free text on a stay, ≤ 500 characters. | `notes` | "Notes" | comments, remarks |
| Front-desk agent | Signed-in staff user who owns the stays they create (R9). | Supabase auth user; `user_id` | "Email", "Password", **Sign in** | staff, employee, receptionist, user |
| Audit trail | When a saved time was corrected (R8). | `time_in_edited_at`, `time_out_edited_at` | Not shown | edit check, edit log |
| Overnight rate | Not implemented (U1, U2). | — | — | night rate, weekend rate |
| Check-in/check-out cutoff | Not implemented (U3). | — | — | noon rule |
| Stay log | All stays; the original spreadsheet tab. | `public.hourly_stays` | **Saved stays** | timesheet |
| VND | Currency; integer amounts only. | `new Intl.NumberFormat('vi-VN', { style: 'currency', currency: 'VND' })` in `public/app.mjs` | Formatted as currency | dong |

## Naming rules

- Code, columns, and API fields use the identifiers above. Do not add synonyms (for example, do not add `misc_price` alongside `surcharge`).
- The UI currently says "Checkout" and "Drinks / surcharges". Keep these labels unless asked to change UI text; in docs use "check-out" and "incidentals".
- Room types are lowercase string literals `'single'` and `'double'` everywhere.
