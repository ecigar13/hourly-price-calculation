# Hotel Room Rates — Domain Reference for AI Agents

Audience: AI coding agents. Purpose: the business rules this app implements, stated precisely enough to change code safely. Terms are defined in `glossary.md`; use those terms and identifiers exactly.

## 0. Source of truth

Order of authority when sources disagree:

1. `public/pricing.mjs` (`priceStay()`, `roomTypeFor()`, constants) and `supabase/schema.sql` (`hourly_billable_hours()`, `hourly_room_price()`). These two must agree; Postgres values are what get saved.
2. This document.
3. `README.md`, `docs/architecture/pricing.architecture.md`.

If code and this document disagree, do not silently pick one. Report the mismatch to the user, then fix the stale side in the same change.

## 1. Domain summary

- Business: a hotel that sells rooms at an **hourly rate** (day-use). There is no nightly rate in the app.
- Users: front-desk agents on one PC. Each agent signs in with a Supabase email/password account.
- Unit of work: a **stay** = one guest occupancy of one room, from check-in to check-out.
- Currency: VND, integer amounts only. Never introduce decimals, rounding, or tax.
- Time zone: all business times are Vietnam time (UTC+7, no DST). Storage is UTC `timestamptz`.
- Origin: replaces a spreadsheet (rate card tab + stay log tab + edit-triggered script). Section 8 lists intentional differences.

## 2. Constants

| Constant | Code identifier (`public/pricing.mjs`) | SQL location | Value |
| --- | --- | --- | ---: |
| Grace period (minutes) | `graceMinutes` | `14 * 60` in `hourly_billable_hours()` | 14 |
| Single, one-hour rate | `rates.single.oneHour` | `hourly_room_price()` | 100000 |
| Single, first-hour rate | `rates.single.firstHour` | `hourly_room_price()` | 100000 |
| Single, additional-hour rate | `rates.single.additionalHour` | `hourly_room_price()` | 30000 |
| Double, one-hour rate | `rates.double.oneHour` | `hourly_room_price()` | 130000 |
| Double, first-hour rate | `rates.double.firstHour` | `hourly_room_price()` | 130000 |
| Double, additional-hour rate | `rates.double.additionalHour` | `hourly_room_price()` | 40000 |
| Double rooms | `roomTypeFor()` list | none (UI default only) | `302`, `402` |
| Max incidentals | `maxSurcharge` | `integer` column limit | 2147483647 |

`oneHour` and `firstHour` are currently equal but are separate business concepts. Keep them separate.

## 3. Rules

Rule IDs are stable. Cite them in change-log entries and commit messages (for example "changes R3").

- **R1 Room type.** `room_type ∈ {'single', 'double'}`. Default: `roomTypeFor(room)` returns `'double'` iff `room.trim()` is exactly `'302'` or `'402'`, otherwise `'single'`. The agent may override; the saved `room_type` is what is priced. The database does not validate room numbers against room type.
- **R2 Billed hours.** With `d = time_out − time_in` in milliseconds and `g = 14 × 60 000`:
  `billed_hours = floor(d / 3 600 000) + (d mod 3 600 000 > g ? 1 : 0)`.
  The comparison is strict `>` on exact milliseconds (seconds count): 14:00.000 extra → no extra hour; 14:00.001 → extra hour. The grace period applies to every hour, including the first, so `d ≤ 14 min` → 0 billed hours. No maximum duration; crossing midnight changes nothing.

  Procedure (do these steps in order; do not shortcut):
  1. `d` = check-out minus check-in, using full dates (add one day to check-out when it is after midnight).
  2. `full` = whole hours in `d`.
  3. `leftover` = `d − full × 1 h`.
  4. `billed_hours` = `full + 1` if `leftover > 14 min 0 s`, else `full`.

  Worked example: check-in 22:50:00, check-out 01:04:30 next day → `d` = 2 h 14 min 30 s → `full` = 2 → `leftover` = 14 min 30 s > 14 min → `billed_hours` = **3** (not 2).
- **R3 Room charge.** `h = billed_hours`, `r = rates[room_type]`:
  `h = 0 → 0`; `h = 1 → r.oneHour`; `h ≥ 2 → r.firstHour + (h − 1) × r.additionalHour`.
- **R4 Folio total.** `total = room charge + surcharge`. `surcharge` (incidentals) is an integer, `0 ≤ surcharge ≤ 2147483647`, default 0. A 0-hour stay can still have a non-zero total.
- **R5 Open stay.** `time_out = null` means in-house. `priceStay()` returns `null`; the database's `billed_hours`, `room_price`, `total_price` are `NULL` (SQL functions are `strict`). An open stay never has a total.
- **R6 Order.** `time_out < time_in` is invalid and rejected (JS throws; SQL `check (time_out is null or time_out >= time_in)`). `time_out = time_in` is valid → 0 hours.
- **R7 Authoritative pricing.** Clients never send prices. `billed_hours`, `room_price`, `total_price` are Postgres generated columns. `priceStay()` is only for preview and validation.
- **R8 Audit trail.** Trigger `hourly_record_time_edits` (before update): if `time_in` changes → `time_in_edited_at = now()`; if the old `time_out` was non-null and changes → `time_out_edited_at = now()`. Setting `time_out` for the first time (normal check-out) is not an edit. Inserts never set these columns.
- **R9 Ownership.** Row Level Security: an account can select, insert, and update only rows where `user_id = auth.uid()`. There is no delete.

## 4. Boundary cases (expected outputs)

Generated from `priceStay()`; `test/pricing.test.mjs` covers the starred rows. Use these as regression checks when changing R2–R4.

| Duration | Billed hours | Single room charge | Double room charge |
| --- | ---: | ---: | ---: |
| 0 | 0 | 0 | 0 |
| 10 min | 0 | 0 | 0 |
| 14 min 0 s ★ | 0 | 0 | 0 |
| 14 min 1 s ★ | 1 | 100000 | 130000 |
| 1 h ★ | 1 | 100000 | 130000 |
| 1 h 14 min ★ | 1 | 100000 | 130000 |
| 1 h 14 min 1 s ★ | 2 | 130000 | 170000 |
| 2 h | 2 | 130000 | 170000 |
| 3 h ★ (double) | 3 | 160000 | 210000 |
| 3 h 30 min | 4 | 190000 | 250000 |
| 5 h | 5 | 220000 | 290000 |
| 10 h | 10 | 370000 | 490000 |

Composite example: room `302` → double; 2 h 15 min → 3 billed hours → 130000 + 2 × 40000 = 210000; surcharge 25000 → total 235000.

Composite example crossing midnight: single room; 22:50:00 → 01:04:30 → 3 billed hours (R2 worked example) → 100000 + 2 × 30000 = 160000; surcharge 15000 → total 175000.

## 5. Validation and error messages

`priceStay(timeIn, timeOut, roomType, surcharge)` throws `Error` with these messages, which the UI shows verbatim:

| Condition | Message |
| --- | --- |
| `roomType` not an own key of `rates` | `Choose a valid room type.` |
| `surcharge` not an integer in range | `Enter a non-negative whole VND surcharge (maximum 2,147,483,647).` |
| `timeIn` unparseable | `Enter a valid check-in date and time.` |
| `timeOut` non-null and unparseable | `Enter a valid checkout date and time.` |
| `timeOut < timeIn` | `Checkout cannot be before check-in. For stays past midnight, select the next date.` |

`server.mjs` `validateStay()` additionally requires: `room` 1–30 characters after trim; `notes` ≤ 500 characters; `time_in`/`time_out` as exact UTC ISO strings `YYYY-MM-DDTHH:mm:ss.sssZ`.

## 6. Stay lifecycle

```
(none) --POST /api/stays, time_out=null--> OPEN --PATCH, time_out set--> CLOSED
(none) --POST /api/stays, time_out set---> CLOSED
OPEN   --PATCH (surcharge, notes, room, room_type, time_in)--> OPEN
CLOSED --PATCH (any editable field)--> CLOSED  (repricing happens in Postgres)
```

Editable fields: `room`, `room_type`, `time_in`, `time_out`, `surcharge`, `notes`. A closed stay can be reopened by setting `time_out = null`; nothing prevents it.

UI mapping (`public/index.html`): check-in = **Check in now** fills `#time-in`; check-out = **Edit** on an open stay, then **Check out now** fills `#time-out`, then **Save stay**. **Saved stays** lists all open stays plus the 50 most recent closed stays for the signed-in account.

## 7. Not implemented — do not guess

The original rate card names these, but has no amounts or complete rules. If a request depends on one, ask the user for the exact rates and rules. Do not invent values or infer them from the hourly rates.

| ID | Item | What is known |
| --- | --- | --- |
| U1 | Overnight rate, double room | Exists as a category; no amount. |
| U2 | Weekend overnight rate (Saturday and Sunday nights) | Exists as a category; no amount. |
| U3 | Noon check-in/check-out cutoff | Applies around 12:00 with a 10-minute grace period; the rule text is cut off. This 10-minute grace is separate from the 14-minute hourly grace period. |
| U4 | Editable rate card | Rates are code constants; the spreadsheet allowed owners to edit them. |

Until implemented, every stay, including overnight ones, is priced by R2–R4.

## 8. Intentional differences from the spreadsheet script

| ID | Spreadsheet behavior | App behavior | Reason |
| --- | --- | --- | --- |
| D1 | Double rate chosen by which stay log tab the row was on; double-room tab missing from the sheet | R1 room-number default plus override | No working double-room path existed in the sheet |
| D2 | Open stay showed `#NUM!` | R5: no price | Error value is not a price |
| D3 | Reversed times billed 0 | R6: rejected | Prevents silent zero charges |
| D4 | Audit time on unticking a box or typing a time | R8 | No tick boxes; first check-out is not a correction |

Verification already done: `priceStay()` and both SQL functions matched a direct port of the original script for every second from 0 to 30 hours, both room types (216 002 cases each, 0 mismatches). Re-run an equivalent comparison when R2 or R3 changes.

## 9. Known limitations (open product questions)

| ID | Limitation | Where | Change needed if the user wants otherwise |
| --- | --- | --- | --- |
| L1 | Agents see only their own stays (R9), so a stay checked in under one account cannot be checked out under another (no shift handover) | RLS policies in `supabase/schema.sql` | Shared-hotel ownership model (for example a `hotel_id` and membership table) plus migration |
| L2 | Rates are fixed in code (U4) | `public/pricing.mjs`, `supabase/schema.sql` | Rate table plus admin role; both pricing paths read it |
| L3 | Double-room list is fixed in code | `roomTypeFor()` | Rooms table |
| L4 | UTC+7 is hard-coded | `toUtc()` / `toLocal()` in `public/app.mjs`, `displayTime` | Configurable time zone |

## 10. Decision rules for agents

- "Change a rate / grace period / rounding" → change R2/R3 in both implementations in one commit, then update everything below. Full procedure: `.github/instructions/pricing.instructions.md`.
  1. `public/pricing.mjs`: the `rates` / `graceMinutes` constant.
  2. `supabase/schema.sql`: the matching literal in `hourly_room_price()` or `hourly_billable_hours()`; for an existing database also add a migration under `supabase/` and decide whether stored totals are recalculated.
  3. `test/pricing.test.mjs`: expected amounts.
  4. This file: section 2 table, section 4 table (regenerate from `priceStay()`), composite examples.
  5. `docs/architecture/pricing.architecture.md`, the rate table in `README.md`, and `glossary.md` (rate and grace-period rows).
  6. Grace period only: the hint text "Up to 14 extra minutes do not add an hour." in `public/index.html`.
  7. `docs/architecture/change-log.md`: entry citing the rule IDs.

  Find every hard-coded copy before finishing: search the repo for the old value (for example `14` near "min", or the old rate amount).
- "Add overnight / weekend pricing" → U1–U3; get exact rules first, then add new rules (R10+) rather than altering R2–R4 silently.
- "Let staff share stays" → L1; this is a schema and security change; update R9 and `docs/architecture/overview.md`.
- "Add a room / mark a room as double" → L3; currently a one-line change in `roomTypeFor()`; it changes only the UI default, not saved stays.
- Any change to rules here → update this file, keep rule IDs stable (mark removed rules "Removed", do not renumber), and add a `docs/architecture/change-log.md` entry citing the IDs.
