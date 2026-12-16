# Hotel Room Rates: How This Project Works

This document explains the business behind the app: the rate card, how a stay is charged, how front-desk agents use it, and what is still open. For how the code is built, see `docs/architecture/overview.md`. For definitions of the terms used here, see `glossary.md`.

## Background

The hotel sells rooms on an **hourly rate** (short stays, also called day-use). Front-desk agents used to track each stay in a spreadsheet:

- A **rate card** tab held the room rates and the grace period.
- A **stay log** tab for single rooms had one row per stay: room number, check-in and check-out tick boxes, check-in and check-out times, billed hours, room charge, incidentals, folio total, and notes.
- A spreadsheet script stamped the time when a box was ticked, calculated the charge, and kept an audit time whenever a recorded time was edited.

This app does the same job on the front-desk PC and saves stays to a Supabase database instead of the spreadsheet, so the records are safe, consistent, and ready to move to a hosted web app later.

## Rate card

| | Single room | Double room |
| --- | ---: | ---: |
| One-hour rate (stay of 1 billed hour) | 100,000 VND | 130,000 VND |
| First-hour rate (longer stays) | 100,000 VND | 130,000 VND |
| Additional-hour rate | 30,000 VND | 40,000 VND |

- **Room types:** rooms 302 and 402 are double rooms; every other room is a single room. The front-desk agent can override the room type for a stay.
- **Grace period:** 14 minutes.

## How a stay is charged

1. **Billed hours.** Count the full hours between check-in and check-out. If the remaining time is **more than the 14-minute grace period**, bill one more hour.
2. **Room charge.** One billed hour is charged at the one-hour rate. Two or more billed hours are charged at the first-hour rate plus the additional-hour rate for each hour after the first.
3. **Folio total.** Add incidentals (minibar, drinks, and other surcharges) to the room charge.

The grace period applies to the first hour too: a guest who checks out within 14 minutes pays no room charge, only incidentals.

### Worked examples (room charge, before incidentals)

| Length of stay | Billed hours | Single room | Double room |
| --- | ---: | ---: | ---: |
| 10 min | 0 | 0 | 0 |
| 14 min | 0 | 0 | 0 |
| 15 min | 1 | 100,000 | 130,000 |
| 1 h | 1 | 100,000 | 130,000 |
| 1 h 14 min | 1 | 100,000 | 130,000 |
| 1 h 15 min | 2 | 130,000 | 170,000 |
| 2 h | 2 | 130,000 | 170,000 |
| 3 h 30 min | 4 | 190,000 | 250,000 |
| 5 h | 5 | 220,000 | 290,000 |
| 10 h (for example 22:00 → 08:00) | 10 | 370,000 | 490,000 |

Example with incidentals: room 302 (double), 2 h 15 min, 25,000 VND of drinks → 3 billed hours → 130,000 + 2 × 40,000 = 210,000 room charge → **235,000 VND** folio total.

These figures were produced by the app's own pricing code (`public/pricing.mjs`), so they match what the app charges.

## Front-desk workflow

1. **Check-in.** Enter the room number (302 and 402 switch the room type to double automatically), press **Check in now**, add notes if needed, and **Save stay**. The guest is now *in-house* and the stay is open.
2. **During the stay.** Open stays are listed under **Saved stays** as "Open". Use **Edit** to post incidentals at any time.
3. **Check-out.** Choose **Edit** on the open stay, press **Check out now**, enter any incidentals, and **Save stay**. The app shows the billed hours, room charge, and folio total to collect.
4. **Corrections.** Edit the check-in or check-out time and save. The database keeps an audit trail of when a saved time was changed.

Without signing in, the page still works as a rate calculator: enter two times to preview a charge.

## Not covered yet

The original rate card lists these, but without complete rates or rules, so the app does not apply them. Stays that cross midnight are charged at the hourly rate.

- **Overnight rate** for double rooms.
- **Weekend overnight rate** (Saturday and Sunday nights).
- **Noon check-in/check-out cutoff** with a 10-minute grace period (the rule text in the rate card is incomplete).

## Known limitations and open questions

- **Each front-desk account sees only its own stays.** A stay checked in under one account cannot be checked out under another. If open stays are handed over between shifts, the database access rules need to change to a shared front-desk model.
- **Rates are fixed in the code.** In the spreadsheet the owner could edit the rate card directly. Changing a rate in the app is a code and database change (see `.github/instructions/pricing.instructions.md`).
- **Room type is chosen by room number** (302, 402). The original script chose double-room rates by which stay log tab was used, and the current spreadsheet has no double-room stay log tab.
- **All times are Vietnam time (UTC+7).**

## Where to go next

- Install and connect to Supabase: `README.md`.
- How the app is built: `docs/architecture/overview.md`.
- Every pricing rule and how it differs from the original script: `docs/architecture/pricing.architecture.md`.
- Hotel terms used in this project: `glossary.md`.
