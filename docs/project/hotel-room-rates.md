# Hotel Room Rates — Domain Reference for AI Agents

Audience: AI coding agents. Purpose: the business rules this app implements, stated precisely enough to change code safely. Terms are defined in `glossary.md`; use those terms and identifiers exactly.

## 0. Source of truth

Order of authority when sources disagree:

1. `public/rates.mjs` (`rateAt()`, `defaultRates`), `public/pricing.mjs` (`priceStay()`), and the store in `db.mjs`. The rate card and lookup are separate from the billing formula; `db.mjs` stores the calculated results on save.
2. This document.
3. `README.md`, `docs/architecture/pricing.architecture.md`.

If code and this document disagree, do not silently pick one. Report the mismatch to the user, then fix the stale side in the same change.

## 1. Domain summary

- Business: a hotel that sells rooms at an **hourly rate** (day-use) or **night rate** (noon-to-noon).
- Users: front-desk agents and one manager on one PC. Everyone signs in with their name and a 6-digit PIN; the manager also enters a code from an authenticator app.
- Unit of work: a **stay** = one guest occupancy of one room, from check-in to check-out.
- Currency: VND, integer amounts only. Never introduce decimals, rounding, or tax.
- Time zone: all business times are Vietnam time (UTC+7, no DST). Storage is UTC ISO strings in the local SQLite database.
- Languages: Vietnamese and English UI (`public/i18n.mjs`); code, data and logs are English.
- Origin: replaces a spreadsheet (rate card tab + stay log tab + edit-triggered script). Section 8 lists intentional differences.

## 2. Constants

| Constant | Code identifier | Value |
| --- | --- | ---: |
| Grace period (minutes) | `graceMinutes` (`public/pricing.mjs`) | 14 |
| Starting single rates (one hour / first hour / additional hour) | `defaultRates.single` (`public/rates.mjs`) | 100000 / 100000 / 30000 |
| Starting double rates | `defaultRates.double` | 130000 / 130000 / 40000 |
| Maximum rate | `maxRate` | 100000000 |
| Maximum incidentals and agreed total | `maxSurcharge` | 2147483647 |
| PIN length | `pinPattern` (`auth.mjs`) | 6 digits |
| Employee session | `employeeHours` (`server.mjs`) | 10 hours |
| Manager session | `managerMinutes` | 5 minutes |
| Lockout | `maxFailures`, `lockMinutes` | 5 failures → 5 minutes |
| Late edit | `lateEditMs` (`db.mjs`) | 24 hours after checkout |

`one_hour` and `first_hour` are currently equal but are separate business concepts. Keep them separate. Current rates live in the `rates` table, not in code.

## 3. Rules

Rule IDs are stable. Cite them in change-log entries and commit messages (for example "changes R3").

- **R1 Room type.** `room_type ∈ {'single', 'double'}`. A new stay, or a stay whose room changes, takes the room type of that room in the `rooms` table (R11). Agents cannot override it. Editing a stay without changing its room keeps its saved room type.
- **R2 Billed hours.** With `d = time_out − time_in` in milliseconds and `g = 14 × 60 000`:
  `billed_hours = floor(d / 3 600 000) + (d mod 3 600 000 > g ? 1 : 0)`.
  The comparison is strict `>` on exact milliseconds (seconds count): 14:00.000 extra → no extra hour; 14:00.001 → extra hour. The grace period applies to every hour, including the first, so `d ≤ 14 min` → 0 billed hours. No maximum duration; crossing midnight changes nothing.

  Procedure (do these steps in order; do not shortcut):
  1. `d` = check-out minus check-in, using full dates (add one day to check-out when it is after midnight).
  2. `full` = whole hours in `d`.
  3. `leftover` = `d − full × 1 h`.
  4. `billed_hours` = `full + 1` if `leftover > 14 min 0 s`, else `full`.

  Worked example: check-in 22:50:00, check-out 01:04:30 next day → `d` = 2 h 14 min 30 s → `full` = 2 → `leftover` = 14 min 30 s > 14 min → `billed_hours` = **3** (not 2).
- **R3 Room charge.** `h = billed_hours`, `r = rateAt(rates, room_type, time_in)` (R12):
  `h = 0 → 0`; `h = 1 → r.one_hour`; `h ≥ 2 → r.first_hour + (h − 1) × r.additional_hour`.
- **R4 Folio total.** `total = room charge + surcharge`, unless an agreed total is set (R13). `surcharge` (incidentals) is an integer, `0 ≤ surcharge ≤ 2147483647`, default 0. A 0-hour stay can still have a non-zero total.
- **R5 Open stay.** `time_out = null` means in-house. `priceStay()` returns `null`, and the stored `billed_hours`, `room_price`, `total_price` are `NULL`. An open stay never has a total.
- **R6 Order.** `time_out < time_in` is invalid and rejected (`CHECKOUT_BEFORE_CHECKIN`; the `stays` table also has `check (time_out is null or time_out >= time_in)`). `time_out = time_in` is valid (0 billed hours in hourly mode).
- **R7 Authoritative pricing.** Clients never set room types, default rates or calculated prices. `db.mjs` computes `rate_id`, billed units, `room_price` and `total_price` on every create and update. An edit reprices the stay with the rate in force at check-in, using any explicit overrides (R20).
- **R8 Audit trail.** Every create and actual change appends a `stay_events` row with session identity, time, action, `source` and `{ field: { from, to } }` for editable and computed fields. Updates also record the rate ID even if unchanged, as an anchor for replaying older histories. Every account, room, rate and hotel change appends an `admin_events` row. No-op saves do not count. Audit rows, rate rows and reviews cannot be edited or deleted. Staff do not see the audit trail (silent audit); the manager does.
- **R9 Access.** Staff must sign in before seeing the workspace. All active staff share stays. One session at a time: signing in ends the previous session. Employee sessions expire 10 hours after sign-in; manager sessions after 5 minutes. Only the manager can manage employees, rooms, rates and hotel details, see edit history and flagged changes, and download the support file. Staff identities persist; employees are disabled, never deleted.
- **R10 Retention.** Open and completed stays and all audit rows stay in SQLite across day changes, restarts and app updates. The app does not delete them.
- **R11 Room list.** Rooms are chosen from the `rooms` table, managed by the manager: add a room with its type, change its type, or mark it not in use. Room numbers are unique (case-insensitive), cannot be renamed or deleted. A room not in use cannot receive new stays, but its existing stays can still be edited. A room can have at most one open stay (`ROOM_OCCUPIED`). The Rooms tab shows each room as vacant or occupied from its open stay.
- **R12 Rate history.** The manager changes a room type's three rates on the **Rates** tab, with an optional reason. Each change appends a `rates` row effective from the moment it is saved (`RATE_UNCHANGED` if nothing changed) and is recorded as a high-risk `rate_changed` admin event. `rateAt()` gives every stay the latest rate with `effective_from ≤ time_in`, so a stay keeps its check-in rate forever.
- **R13 Price adjustment.** Any signed-in staff member may set an **agreed total** (`adjusted_total`, whole VND) on a checked-out stay, with a required reason (≤ 200 characters). Then `total_price = adjusted_total`; `room_price` still shows the calculated charge. Every adjustment is flagged high risk (`price_adjusted`).
- **R14 Flagging.** Creating a stay is flagged only with an adjustment. Checking out an open stay (only `time_out` and computed prices change) is routine and not flagged. Every other stay edit is flagged and is high risk if any reason applies: `price_adjusted`, `total_decreased`, `checkout_earlier`, `checkin_later`, `cheaper_room` (double → single), `reopened`, `after_review` (the stay has a reviewed event), `late_edit` (more than 24 hours after checkout). All admin events are flagged; `rate_changed`, `manager_recovered` and changing a room from double to single are high risk. Events from before schema version 3 are not flagged.
- **R15 Review.** The manager marks each flagged event reviewed once, with an optional note. Reviews cannot be changed or deleted. The tab badge counts unreviewed events.
- **R16 Manager security.** The first person to open a new installation creates the manager: name, 6-digit PIN twice, authenticator (TOTP, RFC 6238, SHA-1, 6 digits, 30 s, ±1 step), and a one-time recovery code they confirm they wrote down. Nothing is saved until all steps finish. Manager sign-in needs PIN and a code not used before. "Forgot the manager PIN or lost the phone?" takes the recovery code and then requires a new PIN, new authenticator and new recovery code; the old ones stop working and a high-risk `manager_recovered` event is recorded. A manager without an authenticator (terminal setup or older version) must add one at the next sign-in. Wrong PINs, codes and recovery codes count toward the lockout.
- **R17 Hotel details.** The manager sets the hotel name (≤ 100 characters) and address (≤ 200), shown in the header and at the top of every report, recorded as `hotel_updated` admin events.
- **R18 Night rate.** Use the **Night Rate** tab to create `pricing_mode = 'night'` stays; existing stays and unqualified creates are hourly. The mode cannot change after saving. In Vietnam time, charge at least one night: `nights = max(1, checkout date − check-in date)` in calendar days. Start the included block at noon on the check-in date and end it `nights` days later. Charge time before that first noon and after that final noon separately; round any partial hour up without a grace period. Room charge is nights × nightly rate + early hours × early rate + late hours × late rate. R4–R6 still apply.
- **R19 Night rate cards.** The manager sets the base nightly amount and two hourly fees separately for each room type on **Rates**. All three fields start blank and must be entered before saving the first card. Changes append to rate history and are high-risk admin events (R12). The first configured card is also the fallback for earlier check-ins, and later changes do not change the rate for those stays.
- **R20 Night-rate overrides.** On a closed night stay, staff can replace the suggested nightly, early, and late rates individually (whole VND, 0 to `maxRate`). Empty means use the suggestion. The server independently determines the suggestion and logs each changed override field, including the suggested amount, on the saved event, even at initial creation. Overrides are high-risk `price_adjusted` events (R14); no audit line is written before save.

## 4. Boundary cases (expected outputs, starting rates)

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

Composite example: room `302` (double in the room list); 2 h 15 min → 3 billed hours → 130000 + 2 × 40000 = 210000; surcharge 25000 → total 235000.

Composite example crossing midnight: single room; 22:50:00 → 01:04:30 → 3 billed hours (R2 worked example) → 100000 + 2 × 30000 = 160000; surcharge 15000 → total 175000.

Night-rate example: a noon check-in to noon the next day bills one night with no early or late hours. An 11:30 check-in to 13:15 the next day bills one night, one early hour and two late hours at the configured prices.

## 5. Validation and error codes

Errors are `AppError(code, params)` from `public/i18n.mjs`. The server returns `{ error, code, params }`; the UI shows `error.<code>` in the chosen language. `test/auth.test.mjs` fails if a code used in code has no English text, or if the Vietnamese and English dictionaries differ.

| Code | Condition |
| --- | --- |
| `BAD_RATE` | Rate missing, not an integer, or outside 0–100,000,000 |
| `BAD_SURCHARGE` | Incidentals not an integer in range |
| `BAD_CHECKIN` / `BAD_CHECKOUT` / `BAD_TIMES` | Unparseable or non-canonical times |
| `CHECKOUT_BEFORE_CHECKIN` | `timeOut < timeIn` |
| `ROOM_REQUIRED`, `ROOM_UNKNOWN`, `ROOM_INACTIVE`, `ROOM_OCCUPIED` | Room missing, not in the list, not in use, or already has an open stay |
| `ADJUST_NEEDS_REASON`, `ADJUST_NEEDS_CHECKOUT`, `BAD_ADJUSTMENT` | Agreed total without reason, on an open stay, or not a whole amount |
| `PIN_FORMAT`, `WRONG_CREDENTIALS`, `LOCKED`, `WRONG_RECOVERY`, `BAD_CODE` | Sign-in and enrollment |

`server.mjs` `validateStay()` additionally requires: `room` 1–30 characters after trim; `notes` ≤ 500 characters; `time_in`/`time_out` as exact UTC ISO strings `YYYY-MM-DDTHH:mm:ss.sssZ`.

## 6. Stay lifecycle

```
(none) --POST /api/stays, time_out=null--> OPEN --PATCH, time_out set (routine checkout)--> CLOSED
(none) --POST /api/stays, time_out set---> CLOSED
OPEN   --PATCH (incidentals, notes, room, time_in)--> OPEN         (flagged)
CLOSED --PATCH (any editable field)--> CLOSED                      (flagged; repriced by db.mjs)
CLOSED --PATCH time_out=null--> OPEN                               (flagged high risk: reopened)
```

Editable fields: `room`, `time_in`, `time_out`, `surcharge`, `notes`, `adjusted_total`, `adjustment_reason`. A room change also updates the derived `room_type`. Every transition appends a `stay_events` row (R8).

UI mapping (`public/index.html`): check-in = tap a vacant room tile (check-in = now) or choose a room on **Stays**, then **Save stay**; check-out = tap the occupied tile (checkout = now), then **Save stay**. **Saved stays** lists all stays for all staff. The manager sees **Edit history** under the form.

### Stay report

`GET /api/report?from=&to=&lang=` (UI: **Report** → **Download CSV**) exports, as CSV, every stay whose current `time_out` is in `[from, to)` — revenue is counted at check-out. The file starts with the hotel name and address, then lists each stay (including stay ID, rate ID, times in Vietnam time, charges, notes, and staff) and totals, plus the number of open stays at export time, which are not included. Headers follow the UI language. Periods are at most 366 days. The manager also receives the change section below; staff receive only current values.

### Change report

The manager's stay report appends the original and one numbered row for each `updated` event of every stay in its revenue section, including edits made outside the selected checkout period. Versions are grouped by stay and ordered by event ID; stay ID links them to the revenue section. A stay with no edits still has an original row. Logged values are replayed from creation; fields missing from older histories or a missing original are marked unavailable, and detected inconsistent history is flagged with uncertain fields unavailable. Flag, risk reasons (R14), reviewer (R15), and edit totals are included. `GET /api/report/changes?from=&to=&lang=` is a manager-only alias for the combined report. A stay currently reopened or moved outside the period is not listed.

## 7. Not implemented — do not guess

The original rate card names these, but has no amounts or complete rules. If a request depends on one, ask the user for the exact rates and rules. Do not invent values or infer them from the hourly rates.

| ID | Item | What is known |
| --- | --- | --- |
| U1 | Removed: night pricing for both room types (R18–R19). | — |
| U2 | Weekend overnight rate (Saturday and Sunday nights) | Exists as a category; no amount. |
| U3 | Removed: noon cutoff (R18). | The incomplete spreadsheet's 10-minute grace is not used. |
| U4 | Removed: the rate card is editable (R12). | — |
| U5 | AI or other automated clients | Planned later (for example an MCP server that signs in as an employee or manager). The server already enforces every rule and audit rows carry `source`; do not add a bypass. |

Hourly-mode stays, including those crossing midnight, still use R2–R4.

## 8. Intentional differences from the spreadsheet script

| ID | Spreadsheet behavior | App behavior | Reason |
| --- | --- | --- | --- |
| D1 | Double rate chosen by which stay log tab the row was on; double-room tab missing from the sheet | R1 + R11 take the room type from the room list | No working double-room path existed in the sheet |
| D2 | Open stay showed `#NUM!` | R5: no price | Error value is not a price |
| D3 | Reversed times billed 0 | R6: rejected | Prevents silent zero charges |
| D4 | Audit time on unticking a box or typing a time | R8, R14: full change history with staff, old/new values and risk flags | The hotel needs to detect changed records |
| D5 | Editing the rate card repriced every row | R12: each stay keeps the rate in force at check-in | Past records must not change |

Verification already done: `priceStay()` and the former SQL pricing functions matched a direct port of the original script for every second from 0 to 30 hours, both room types (216 002 cases each, 0 mismatches). Re-run an equivalent comparison when R2 or R3 changes.

## 9. Known limitations (open product questions)

| ID | Limitation | Where | Change needed if the user wants otherwise |
| --- | --- | --- | --- |
| L1 | Removed: stays are shared by all staff (R9). | — | — |
| L2 | Removed: rates are editable (R12). | — | — |
| L3 | Removed: the room list is editable (R11). | — | — |
| L4 | UTC+7 is hard-coded | `toUtc()` / `toLocal()` and `timeFormat` in `public/app.mjs`, `vietnamTime()` in `server.mjs` | Configurable time zone |
| L5 | Data lives on one PC; there is no sync or automatic backup (the hotel accepted losing data if the PC is lost). Only schema upgrades write a backup copy. | `hourly.db` | Scheduled backup copy, or a hosted database |
| L6 | PINs and the authenticator protect the app, not the database file; anyone with access to the Windows account can change it outside the app | `db.mjs`, Windows permissions | Encrypted storage or a server the staff cannot access |
| L7 | Whoever completes first-run setup becomes the manager | `/api/setup/start` | Setup code printed in the console window |

## 10. Decision rules for agents

- "Change a rate" → the manager does this in the app (R12); no code change. "Change the starting rates for new installations" → edit `defaultRates` in `public/rates.mjs` and update the tables above.
- "Change the grace period or rounding" → change R2/R3 in `priceStay()`, then update everything below. Full procedure: `.github/instructions/pricing.instructions.md`.
  1. `public/pricing.mjs`: `graceMinutes` or the formula.
  2. Decide with the user whether already-saved stays keep their stored price (default, R7).
  3. `test/pricing.test.mjs`: expected amounts.
  4. This file: section 2 and section 4 tables (regenerate from `priceStay()`), composite examples.
  5. `docs/architecture/pricing.architecture.md`, the rate text in `README.md`, `glossary.md`.
  6. `docs/architecture/change-log.md`: entry citing the rule IDs.
- "Change a night rate" → use **Rates** (R19); weekend-specific rates remain unspecified (U2).
- "Who changed this stay?" → R8; `GET /api/stays/:id/history` (manager) or **Flagged changes**. Never add a way to edit or delete audit rows.
- "Add a room / mark a room as double" → the manager uses **Room list** (R11).
- "Add a UI string" → both dictionaries in `public/i18n.mjs`.
- "Let an AI enter data" → U5; build it as a client of the existing API so R8–R16 still apply, and set `source`.
- Any change to rules here → update this file, keep rule IDs stable (mark removed rules "Removed", do not renumber), and add a `docs/architecture/change-log.md` entry citing the IDs.
