# Architecture Change Log

Newest first. Every change to the repository adds an entry (format in `architecture-sync.architecture.md`).

## 2026-12-24 — Deploy rooms and rates with the executable

- **What:** Bundled the documented double rooms (302 and 402) and established hourly rates. Room List and Rates are read-only; future builds can configure more rooms, hourly rates, and night cards (R7, R9, R11–R12, R19).
- **Why:** The front desk should start with usable room and rate records and receive later changes by replacing the executable, without editing configuration in the app.
- **Architecture impact:** Startup applies only newer configuration revisions to SQLite. Room and price updates are audited, changed rate cards append to history, and saved stays keep their recorded rate if their room and check-in are unchanged. Unlisted rooms and night cards from an existing database are preserved. No new schema version is needed.
- **Docs updated:** `README.md`, `overview.md`, `pricing.architecture.md`, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, Copilot and scoped instructions, this log.

## 2026-12-24 — Open the workspace without accounts

- **What:** Removed account setup, sign-in, recovery and employee management. Anyone with access to the local app can use all tabs and edit stays, rooms, rates and hotel details (R8–R9, R11–R17, R19–R20).
- **Why:** The front desk wants to open the app and make changes without creating accounts.
- **Architecture impact:** Loopback binding and Host/Origin checks remain; there is no per-user authorization. Schema v5 backs up existing data, clears obsolete credentials from the active database, preserves named history and attributes new changes and reviews to the local workspace. Pricing and append-only audit rules are unchanged. Reports include change history for all users.
- **Docs updated:** `README.md`, `overview.md`, `pricing.architecture.md`, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, Copilot and scoped instructions, this log.

## 2026-12-18 — Default the app to Vietnamese

- **What:** The browser UI uses Vietnamese unless a supported language choice is already saved. The English toggle remains available, and source code and logs stay in English.
- **Why:** The front desk should see Vietnamese on first use even if Windows or the browser prefers English.
- **Architecture impact:** Browser language selection no longer reads browser preferences. The saved choice, translation dictionaries, API and database are unchanged.
- **Docs updated:** `README.md`, `overview.md`, `browser-ui.instructions.md`, this log.

## 2026-12-18 — Build the Windows executable in CI

- **What:** The GitHub Actions Windows job now runs `npm run build:exe` after tests and the architecture docs check on pull requests and pushes to `main`.
- **Why:** Catch packaging failures before cutting a release.
- **Architecture impact:** CI validates the existing SEA build on the standard hosted Windows runner without uploading an artifact. Only `v*` tags publish a release; no runtime or data changes.
- **Docs updated:** `README.md`, `overview.md`, `packaging.instructions.md`, this log.

## 2026-12-18 — Leave initial night rate amounts blank

- **What:** Removed the initial early check-in and late checkout fee suggestions. The manager enters all three amounts on the first night rate card for each room type (R19).
- **Why:** The hotel wants explicitly configured rates, not placeholder charges.
- **Architecture impact:** The form no longer reads initial night fee constants, and the first rate audit records all three amounts as previously unset. The formula, schema and saved rates are unchanged.
- **Docs updated:** `README.md`, `overview.md`, `pricing.architecture.md`, `docs/project/hotel-room-rates.md`, this log.

## 2026-12-18 — Add noon-to-noon night rates

- **What:** Added a Night Rate tab, separate single/double nightly rate cards with early/late hourly fees, and editable suggestions with a field-level audit notice on save (R18–R20).
- **Why:** Front-desk agents need overnight pricing without changing the existing hourly workflow, and the manager needs to see differences from the suggested rates.
- **Architecture impact:** Schema v4 stores the pricing mode, night units and overrides. The shared pricing module calculates both modes; the local server selects rates by room type and check-in and appends flagged overrides in the same transaction as the stay. The existing room occupancy and CSV workflows handle both modes.
- **Docs updated:** `README.md`, `overview.md`, `pricing.architecture.md`, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, `database.instructions.md`, `local-server.instructions.md`, this log.

## 2026-12-18 — Show sequential stay versions in reports

- **What:** Replaced before/after pairs in the manager's combined CSV with an original row followed by one numbered row per edit, grouped by stay. Stays without edits still have an original row (R8, R9).
- **Why:** The manager wants to follow the record through its versions without repeated before/after rows.
- **Architecture impact:** `reportHistory()` replays existing SQLite events in ID order per stay; `reportCsv()` localizes version labels and retains event, flag, and review information. Missing creation events and unrecorded fields are marked unavailable. No schema or pricing change.
- **Docs updated:** `README.md`, `overview.md`, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, this log.

## 2026-12-18 — Bundle revenue and change history

- **What:** The manager's localized stay report includes paired before/after rows for every edit to its reported stays. Each section carries the stay ID, and histories include edits outside the checkout period. Employees still receive only the stay report (R8, R9).
- **Why:** The manager reviews revenue and its changes together and must always find the revenue row for an edit.
- **Architecture impact:** `reportHistory()` replays indexed per-stay audit entries, indicates detected inconsistencies and leaves unknown fields unavailable. New events anchor the rate ID for legacy histories. The manager's `/api/report` CSV combines both sections; the existing manager-only change-report route returns the same combined CSV. No schema or pricing change.
- **Docs updated:** `README.md`, `overview.md`, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, `local-server.instructions.md`, this log.

## 2026-12-18 — Manager change report (before/after for every stay edit)

- **What:** Added a manager-only **Download change report** button on the Report tab and `GET /api/report/changes`. It exports every stay edit in the chosen period as CSV, one row per changed field: when, who, room, check-in, field, value before, value after, flag (No / Yes / High risk), risk reasons and reviewer, then totals (R8, R14, R15).
- **Why:** The user wanted to see, for each change, what the record was before and after. The stay report shows only current values plus "last edited by/at".
- **Architecture impact:** New read-only query `changeReport()` in `db.mjs` over the existing `stay_events` diffs; new `changeReportCsv()` in `server.mjs` sharing the stay report's CSV encoding, formula neutralization and range limits. Manager-only (`requireAdmin()`), so the stay report, which all staff can download, still does not reveal the silent audit. No schema change.
- **Docs updated:** `overview.md` (file map, Browser, route table), `docs/project/hotel-room-rates.md` (Change report), `docs/project/glossary.md`, `README.md` (What the manager sees), `local-server.instructions.md`, this log.

## 2026-12-18 — Separate rate data from the billing formula

- **What:** Moved the starting rate card, validation and rate lookup to `public/rates.mjs`. Kept the billing formula in `public/pricing.mjs` and made its final-total calculation shared by the browser and the store (R2–R5, R7, R12–R13).
- **Why:** Rate defaults and billing rules may change independently. Future formula edits should not require parallel changes in the preview and the save path.
- **Architecture impact:** Both runtime paths import the same rate and pricing modules. The new rates module is served as a static asset and included in the Windows executable. No change to rates, charges, API payloads, database schema or saved stays.
- **Docs updated:** `README.md`, `overview.md`, `pricing.architecture.md`, `architecture-sync.architecture.md`, `docs/project/hotel-room-rates.md`, the Copilot entry point and scoped pricing/browser instructions, the PR template, and this log.

## 2026-12-18 — Automatic architecture-docs triggers and fast AI catch-up

- **What:** Added `scripts/check-docs.mjs` and four triggers that keep the docs in step with every change by a person or an AI:
  - **Scoped instructions:** every source file must now match a scoped instruction's `applyTo` (new test), and each instruction ends with a "Docs to update" section. New `docs-sync.instructions.md` covers the checks, hooks and docs.
  - **Git pre-commit hook:** `.githooks/pre-commit`, enabled by `npm install` through `prepare`.
  - **CI step:** in `release.yml`, it fails a push or pull request without a new change-log entry, or with added/removed/renamed files and no `overview.md` update.
  - **Copilot CLI repository hooks:** `.github/hooks/architecture-docs.json` gives a new session the latest change-log titles and reminds the AI of missing doc updates after it edits code.
  - **Catch-up path:** `.github/copilot-instructions.md` gained "Catch up quickly", a docs-first reading path.
- **Why:** The user asked for a trigger so that every change documents the architecture, and so that a new AI session can understand the repository quickly from the docs instead of the code. The model is the scoped-instruction pattern (`applyTo` globs that point the AI at the docs for the area it edits), with automated checks added.
- **Architecture impact:** No change to the app at run time. Adds a developer-time tool (`scripts/check-docs.mjs`, dependency-free) and enforcement at four points: editing, commit, CI and tests. CI now checks out the full history (`fetch-depth: 0`) to compare commits.
- **Docs updated:** `architecture-sync.architecture.md` (Enforcement), `overview.md` (file map), `.github/copilot-instructions.md`, all scoped instructions, new `docs-sync.instructions.md`, `README.md` (For developers), this log.

## 2026-12-17 — Document where the database is stored

- **What:** Added a "Where the data is stored" section to the README and made the database lookup order explicit in the overview.
- **Why:** The user asked to record where the app keeps its database at run time.
- **Architecture impact:** None; documentation of existing behavior in `main.mjs`.
- **Docs updated:** `README.md`, `overview.md`, this log.

## 2026-12-16 — Fix the first CI run

- **What:** The overview no longer backticks the generated SEA config path, and the workflow uses `actions/checkout@v5` and `actions/setup-node@v5`.
- **Why:** On a clean checkout the git-ignored dist folder does not exist, so the docs path test failed in GitHub Actions; the v4 actions run on the deprecated Node.js 20.
- **Architecture impact:** None; documentation wording and CI action versions only.
- **Docs updated:** `overview.md`, this log.

## 2026-12-16 — Version 2.0: manager security, room list, rate history, silent audit, two languages, Windows .exe

- **What:** Rebuilt the app around the agreed design:
  - First-run setup creates the manager with a 6-digit PIN, an authenticator app (TOTP) and a one-time recovery code; manager sign-in needs PIN plus code; the recovery code replaces a forgotten PIN or lost phone (R16).
  - All PINs are 6 digits; older 4–8 digit employee PINs must be changed at the next sign-in.
  - Manager-edited room list with a room status screen (vacant/occupied) and one open stay per room (R11); rooms are picked, not typed.
  - Rate history edited on a Rates screen; each stay keeps the rate in force at check-in (R12; removes U4, L2, L3).
  - Price adjustment with a required reason (R13).
  - Silent audit of every edit with risk reasons, a manager-only Flagged changes screen and one-time reviews (R8, R14, R15).
  - Hotel name and address editable by the manager, shown in the header and reports (R17).
  - Vietnamese and English UI and reports (`public/i18n.mjs`).
  - Error IDs, daily log files and a downloadable support file.
  - `main.mjs` launcher and a Windows `.exe` built with Node's Single Executable Application support, published by a GitHub Actions release workflow.
  - MIT license; the repository is public.
- **Why:** The user asked for these features after the design discussion: no involvement from the developer after installation, manager control over rates, rooms and hotel details, fraud detection through silent audit, two languages, double-click start, and an open-source release eligible for free code signing (SignPath Foundation).
- **Architecture impact:**
  - **New components:** `main.mjs` (startup, data location, port, browser), auth.mjs (scrypt, TOTP, recovery codes; since removed), qr.mjs (QR encoder; since removed), `log.mjs` (logs), `public/i18n.mjs` (texts and `AppError`), `scripts/build-exe.mjs`, `.github/workflows/release.yml`.
  - **Server:** routes for setup/recovery/enrollment, rooms, rates, hotel, flags, support, client errors and about. Errors are now stable codes translated in the browser, and unexpected errors are logged with IDs. Edit history became manager-only.
  - **Database:** schema version 3 adds `rooms`, `rates`, `settings`, `admin_events`, `reviews`, manager security columns, stay adjustment and `rate_id`, and event flag/risk/source columns. The upgrade writes a backup copy first, seeds rooms from saved stays and rates from the old constants, and refuses databases from newer versions.
  - **Pricing:** `priceStay()` now takes a rate object; `rateAt()` selects it; `roomTypeFor()` and the hard-coded double-room list are gone.
  - **Trust boundaries:** the manager account now needs a second factor. Whoever completes first-run setup becomes the manager (new L7). Logs stay local.
  - **Packaging:** the packaged app keeps its data in `%LOCALAPPDATA%\HourlyPriceCalculation`, so replacing the `.exe` keeps data.
  - **Dependencies:** still none.
- **Docs updated:** `README.md`, `overview.md`, `pricing.architecture.md`, `architecture-sync.architecture.md`, this log, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, `.github/copilot-instructions.md`, the browser UI, database, local server and pricing instructions, new `security.instructions.md` and `packaging.instructions.md`, `LICENSE`.

## 2026-12-16 — Require sign-in and derive room type from room number

- **What:** The stay workspace requires staff sign-in, employee sessions expire after 10 hours, and the room type is read-only and determined by the room number (R1, R9).
- **Why:** Staff must sign in before entering rooms, and the correct room rate should not depend on a manual selection.
- **Architecture impact:** The server sends the session expiry to the browser; it still enforces expiry itself and keeps administrator sessions at 5 minutes. The browser and SQLite store share the room-type resolver; existing stays retain their saved type unless the room changes. No schema migration or change to the rates.
- **Docs updated:** `README.md`, `overview.md`, `pricing.architecture.md`, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, `.github/instructions/browser-ui.instructions.md`, `.github/instructions/local-server.instructions.md`, this log.

## 2026-12-16 — Keep completed stays and their audit history

- **What:** Removed automatic stay and audit expiry (R10). Past days remain available for review and CSV export.
- **Why:** The front desk wants to keep records locally without adding backups or recovery tooling.
- **Architecture impact:** Startup and Vietnam midnight no longer delete data or bypass the SQLite delete guards. Schema, pricing, and employee permissions are unchanged.
- **Docs updated:** `README.md`, `overview.md`, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, `.github/copilot-instructions.md`, `.github/instructions/database.instructions.md`, this log.

## 2026-12-16 — One-day retention and administrator-only employee management

- **What:** Added one-time admin setup, in-app employee management, single-session handover, full price deltas and second-level history for all retained stays. Added automatic Vietnam-midnight expiry (R8–R10).
- **Why:** Keep only a day's completed work on the shared PC while keeping corrections attributable and overnight stays usable.
- **Architecture impact:** SQLite v2 preserves existing employee identities, guards against reassignment and enables secure deletion. Only the server's daily transaction can retire stays with their events through the app. No remote service or backup process. Windows file permissions remain essential.
- **Docs updated:** README, `overview.md`, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, Copilot entry point, database and local-server instructions, this log.

## 2026-12-16 — Local SQLite database, staff PINs, audit log, and stay reports

- **What:** Replaced Supabase with a local SQLite file (`data/hourly.db`) through Node's built-in `node:sqlite` (new `db.mjs`). Introduced staff sign-in with a name and 4–8 digit PIN and the staff.mjs CLI (both since removed). Every create and edit appends a row to an append-only `stay_events` audit log, which the UI shows as **Edit history**. Added a CSV **Report** of stays checked out in any chosen period (`GET /api/report`). Removed the Supabase schema file (supabase/schema.sql) and renamed the Supabase instruction file to `database.instructions.md`.
- **Why:** The user asked to drop hosted databases, embed a SQL database locally, let staff export a daily report with a custom time period, and keep an audit log of who edited which stay.
- **Architecture impact:**
  - **Data flow:** browser → local server → `db.mjs` → SQLite file. There is no network dependency and no external service.
  - **Pricing:** now a single implementation. `db.mjs` stores `priceStay()` results; the SQL pricing functions are gone. Stored prices are kept when rates change (R7).
  - **Identity:** server-side sessions with random 32-byte tokens, scrypt-hashed PINs, and a lockout of 5 wrong PINs → 5 minutes per name. Replaces Supabase Auth and RLS.
  - **Sharing:** all staff share all stays (R9), which removes limitation L1.
  - **Audit:** R8 now records every change with staff, old and new values, and time. Triggers block edits and deletes of `stay_events` and deletes of `stays`.
  - **Trust boundaries:** the database file is now the trust boundary. New limitations L5 (no sync or automatic backup) and L6 (PINs do not protect the file) are documented. The minimum Node version is now 22.13 (`node:sqlite`).
  - **Dependencies:** still none.
- **Docs updated:** `overview.md`, `pricing.architecture.md`, `architecture-sync.architecture.md`, this log, `README.md`, `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, `.github/copilot-instructions.md`, all four scoped instructions in `.github/instructions/`, `.github/pull_request_template.md`.

## 2026-12-15 — Project docs for hotel room rates

- **What:** Added `docs/project/hotel-room-rates.md` (AI-oriented domain reference: source-of-truth order, constants with code identifiers, rules R1–R9 with exact formulas and a step-by-step billed-hours procedure, boundary cases, error messages, stay lifecycle, unimplemented items U1–U4, spreadsheet differences D1–D4, limitations L1–L4, decision rules) and `docs/project/glossary.md` (canonical terms → identifiers → UI labels → synonyms).
- **Why:** Give AI agents an unambiguous, English-only business reference. Two fresh agents answered pricing and change-impact questions from these docs alone; their mistakes (a missed extra billed hour, an incomplete file list) were fixed by adding the R2 procedure, a worked example crossing midnight, and explicit file lists.
- **Architecture impact:** None; documentation only. The sync contract and pricing instruction now require these docs to be updated when rates or business rules change.
- **Docs updated:** the two new files, `architecture-sync.architecture.md`, `.github/copilot-instructions.md`, `.github/instructions/pricing.instructions.md`, `README.md`, this log.

## 2026-12-15 — AI entry point and architecture docs

- **What:** Added `.github/copilot-instructions.md` and `AGENTS.md` as AI entry points, scoped instructions in `.github/instructions/`, architecture docs in `docs/architecture/`, a pull request template, and `test/architecture-docs.test.mjs`.
- **Why:** So any AI agent working here learns the architecture first, then records and explains each change.
- **Architecture impact:** None to the runtime. Adds a documentation contract enforced by the test suite.
- **Docs updated:** `overview.md`, `pricing.architecture.md`, `architecture-sync.architecture.md`, this log, `README.md`.

## 2026-12-15 — Initial hourly price calculator

- **What:** Local Node.js server and browser UI that price hourly room stays and save them to Supabase.
- **Why:** Replace the "Da Lan 1" Google Sheet and its `onEdit.gs` / `onOpen.gs` Apps Script.
- **Architecture impact:** Established the browser → local server (`127.0.0.1`) → Supabase design, duplicated pricing in JS (preview/validation) and SQL (authoritative totals), RLS per staff account, and the edit-audit trigger.
- **Docs updated:** `README.md`.
