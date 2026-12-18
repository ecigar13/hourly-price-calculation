# Glossary — Canonical Terms for AI Agents

Use the **canonical term** in docs, comments, commit messages, and new UI text. Map user wording through the "Also called" column. Identifiers are exact. Rule IDs refer to `hotel-room-rates.md`. UI labels are the English text in `public/i18n.mjs`; the Vietnamese text is in the same file.

| Canonical term | Definition | Code / data identifier | Current UI label (English) | Also called (map to canonical) |
| --- | --- | --- | --- | --- |
| Stay | One guest occupancy of one room, check-in to check-out. | Row in `stays`; `id` (UUID text) | Saved stays list item | booking, visit, session, row, transaction, entry |
| Open stay | Stay with no check-out yet; guest is in-house. No total (R5). | `time_out IS NULL` | "Open" | in-house, active, ongoing |
| Closed stay | Stay with a check-out time; priced. | `time_out IS NOT NULL` | — | completed, checked out |
| Room | A room in the manager's room list; staff choose it, never type it (R11). | `rooms.number`; `stays.room` | "Room", **Room list** | room number |
| Room status | Whether a room has an open stay. | `listRooms()` → `stay` | **Rooms**: "Vacant" / "Occupied" | full / not full, availability |
| Room not in use | Room that cannot receive new stays. | `rooms.active = 0` | "Not in use" | disabled, closed room |
| Room type | Rate category of a room: `single` or `double` (R1). | `room_type` | "Single room" / "Double room" | room category |
| Check-in | Start of a stay. | `time_in` (UTC ISO text) | "Check-in (Vietnam time)", **Now** | arrival, time in |
| Check-out | End of a stay. | `time_out` (UTC ISO text, nullable) | "Checkout (Vietnam time)", **Now** | departure, time out |
| Hourly rate | Pricing by billed hours. | `pricing_mode = 'hourly'` | **Stays** | day-use, short stay |
| Rate | One row of the rate history for a pricing mode and room type, effective from a time (R12, R19). | `rates` table; `rateAt()`; `rate_id` on stays | **Rates** | price, rate card |
| Rate history | All rates ever saved; append-only. | `rates` | "Rate history" | price changes |
| One-hour rate | Charge when billed hours = 1. | `one_hour` | "Stay of 1 hour" | single-hour price |
| First-hour rate | First-hour charge when billed hours ≥ 2. | `first_hour` | "First hour of a longer stay" | base rate |
| Additional-hour rate | Charge per billed hour after the first. | `additional_hour` | "Each additional hour" | extra-hour rate |
| Grace period | Leftover minutes not billed (14 minutes, strict `>`) (R2). | `graceMinutes` | — | adjust time, tolerance, free minutes |
| Billed hours | Hours charged after the grace period (R2). | `hours` (JS), `billed_hours` (DB) | "Billed hours" | total hours |
| Room charge | Price of billed hours or nights plus early and late hours (R3, R18). | `roomPrice` (JS), `room_price` (DB) | "Room charge" | room price |
| Incidentals | Extra charges added to a stay: drinks, minibar, surcharges (R4). | `surcharge` (integer VND) | "Drinks / surcharges (VND)" | extras, drinks, surcharge |
| Agreed total | Total entered by staff instead of the calculated total, with a reason (R13). | `adjusted_total`, `adjustment_reason` | **Adjust price**, "Agreed total", "Reason" | discount, override, price adjustment |
| Folio total | Amount to collect: room charge + incidentals, or the agreed total (R4, R13). | `total` (JS), `total_price` (DB) | "Total" | total, bill, grand total |
| Notes | Free text on a stay, ≤ 500 characters. | `notes` | "Notes" | comments, remarks |
| Front-desk agent | Signed-in employee; all agents share all stays (R9). | Row in `staff` with `admin = 0`; `created_by` / `updated_by` | "Name", "PIN", **Sign in** | staff, employee, receptionist, user |
| Manager | The one account that manages employees, rooms, rates and hotel details and reviews flagged changes (R9, R16). | `staff.admin = 1` | **Employees**, **Rates**, **Room list**, **Hotel**, **Flagged changes** | administrator, admin, owner, master user |
| PIN | 6-digit code everyone signs in with; stored only as a scrypt hash. Older 4–8 digit PINs must be changed at the next sign-in. | `pin_hash`; `pinPattern` | "PIN (6 digits)" | password, passcode |
| Authenticator | Phone app (for example Google or Microsoft Authenticator) that shows the manager's 6-digit sign-in code (R16). | `totp_secret`, `totp_step`; `auth.mjs` | "Code from authenticator app" | 2FA, OTP, TOTP, two-step code |
| Recovery code | One-time code shown once at setup, used if the manager forgets the PIN or loses the phone (R16). | `recovery_hash`; `newRecoveryCode()` | "Recovery code" | backup code, reset code |
| First-run setup | Screen that creates the manager on a new installation (R16). | `/api/setup/start`, `/api/enroll/*` | "Set up the manager account" | onboarding, initial setup |
| Audit trail | Append-only record of every change: who, when, old and new values (R8). | `stay_events`, `admin_events` | **Edit history** (manager) | audit log, edit log, change history |
| Flagged change | An audit event the manager should review (R14). | `stay_events.flagged = 1`, every `admin_events` row | **Flagged changes** | flag, alert, tagged change |
| High risk | Flagged change with a risk reason, highlighted (R14). | `risk = 'high'`, `reasons` | "High risk" | suspicious, fraud warning |
| Review | The manager's one-time acknowledgement of a flagged change (R15). | `reviews` | **Mark reviewed** | acknowledge, sign off |
| Hotel details | Hotel name and address shown in the header and reports (R17). | `settings` (`hotel_name`, `hotel_address`) | **Hotel** | property, branch |
| Stay report | CSV of stays checked out in a chosen period, with totals. | `GET /api/report`; `reportCsv()` | **Report**, **Download CSV**, **Today** | daily report, export |
| Change report | Manager-only section of the stay CSV containing the original and numbered versions of each reported stay. | `GET /api/report`; `reportHistory()` | **Download CSV** | audit report, diff, edit report |
| Support file | Text file with app version, counts and recent log lines for the developer. | `GET /api/support`; `log.mjs` | **Support**, **Download support file** | diagnostics, logs |
| Error ID | Code like `E-20261216-A1B2C3` shown with unexpected errors and written to the log. | `logger.error()` | "error E-…" | error number |
| Language | Vietnamese (`vi`) or English (`en`) UI text. | `public/i18n.mjs`; `localStorage` `lang` | "Tiếng Việt" / "English" | translation, i18n |
| Night rate | Noon-to-noon pricing, with a price per night and independently priced early and late hours. | `pricing_mode = 'night'`; `nightly`, `early_hour`, `late_hour` | **Night Rate** | overnight rate |
| Check-in/check-out cutoff | 12:00 noon Vietnam time (R18). | `priceStay()` | — | noon rule |
| Night-rate override | A unit rate entered for a night stay instead of the suggested rate (R20). | `override_nightly`, `override_early_hour`, `override_late_hour` | Nightly, early check-in or late checkout rate | manual rate |
| Stay log | All stays; the original spreadsheet tab. | `stays` table | **Saved stays** | timesheet |
| VND | Currency; integer amounts only. | `Intl.NumberFormat(localeFor(lang), { style: 'currency', currency: 'VND' })` in `public/app.mjs` | Formatted as currency | dong |

## Naming rules

- Code, columns, and API fields use the identifiers above. Do not add synonyms (for example, do not add `misc_price` alongside `surcharge`).
- The English UI says "Checkout" and "Drinks / surcharges". Keep these labels unless asked to change UI text; in docs use "check-out" and "incidentals".
- Room types are lowercase string literals `'single'` and `'double'` everywhere.
- Error codes are UPPER_SNAKE_CASE and each needs `error.<CODE>` in both dictionaries.
