# Architecture Overview

How the Hourly Price Calculation app is put together. Keep this file accurate: every source file, route, table, and data flow must be described here (see `architecture-sync.architecture.md`).

## Big picture

The app replaces the "Da Lan 1" Google Sheet and its Apps Script (`onEdit.gs`, `onOpen.gs`). It runs entirely on one Windows PC with no internet dependency: a small Node.js server serves a browser UI on `127.0.0.1` and stores everything in a local SQLite file through Node's built-in `node:sqlite` module. There are no npm dependencies. The hotel receives a single `HourlyPriceCalculation.exe` (a Node.js Single Executable Application); double-clicking it starts the server and opens the browser.

```mermaid
flowchart LR
  subgraph PC["Windows PC"]
    EXE["HourlyPriceCalculation.exe<br/>main.mjs"]
    UI["Browser UI<br/>index.html, app.mjs, style.css"]
    I["i18n.mjs<br/>vi / en text, AppError"]
    P["pricing.mjs<br/>priceStay()"]
    R["rates.mjs<br/>starting rates, rateAt()"]
    S["Local server<br/>server.mjs (127.0.0.1)"]
    L["log.mjs<br/>logs\\app-YYYY-MM-DD.log"]
    D["db.mjs<br/>node:sqlite"]
    F[("hourly.db<br/>staff, rooms, rates, stays,<br/>stay_events, admin_events, reviews, settings")]
    C["hotel-config.mjs<br/>revision, rooms, rates"]
    C -- "on startup" --> D
    EXE --> S
    UI -- preview --> P
    UI -- "select rate" --> R
    UI -- text --> I
    UI -- "/api/* (JSON)" --> S
    S --> L
    S --> D
    D -- "price on save" --> P
    D -- "select rate" --> R
    P -- "validate rate" --> R
    D --> F
  end
```

`rates.mjs` owns the starting hourly rate card and selects rates by room type, pricing mode and check-in. `pricing.mjs` applies hourly or noon-to-noon night pricing. The browser uses both for its preview; `db.mjs` uses both to compute and store the billed units, `room_price`, `total_price` and `rate_id`. Clients can submit explicit night-rate overrides, never computed amounts or audit metadata. Details: `pricing.architecture.md`.

Validation, audit and pricing rules are enforced by the server and store. The server assigns all local requests a fixed workspace actor; clients cannot provide attribution. Audit events carry a source (`ui` for the app; `config` for deployment; `cli` can appear in historical records).

## Source file map

| Path | Role |
| --- | --- |
| `main.mjs` | Entry point for `npm start` and the `.exe`: chooses the database path (LOCALAPPDATA when packaged), creates the logger, opens the database, finds a free port from 3000 (or opens the copy that is already running), starts the server and opens the browser. Explains startup failures in Vietnamese and English. |
| `server.mjs` | Account-free local HTTP API: static assets, validation, localized CSV reports with change history, support file, errors and security headers. |
| `db.mjs` | SQLite store (`openDatabase()`): schema upgrades with a backup copy first, historical identities and the workspace actor, rooms, rate history, hotel settings, stays priced with `rateAt()` + `priceStay()`, audit (`stay_events`, `admin_events`) with risk reasons, reviews, report query. |
| `hotel-config.mjs` | Deployment revision and bundled rooms plus hourly and optional night rate cards. Packaged inside the executable. |
| `log.mjs` | `createLogger()`: JSON-lines log files per day, 14 days kept, error IDs (`E-YYYYMMDD-XXXXXX`), recent lines for the support file. Never given PINs, codes, tokens or request bodies. |
| `scripts/build-exe.mjs` | `npm run build:exe`: writes a SEA config into the git-ignored dist folder and runs `node --build-sea` to produce `dist/HourlyPriceCalculation.exe` with every module and `public/` file in its virtual file system. |
| `.github/workflows/release.yml` | Tests, checks architecture docs and builds the Windows `.exe` on `main` pushes and pull requests without uploading it. On a `v*` tag it tests, then builds and attaches the `.exe` to a GitHub release (code signing step to be added). |
| `scripts/check-docs.mjs` | Architecture-docs check (see `architecture-sync.architecture.md`): fails when a change has no new `change-log.md` entry, or adds/removes/renames a non-doc file without updating this overview. Modes: `--staged` (git hook), `--range BASE HEAD` (CI), `--hook-prompt` / `--hook-tool` (Copilot CLI hooks, never fail). |
| `.githooks/pre-commit` | Git pre-commit hook that runs `scripts/check-docs.mjs --staged`; enabled by `npm install` (`prepare` sets `core.hooksPath`). |
| `.github/hooks/architecture-docs.json` | Copilot CLI repository hooks: on a prompt, gives the AI the newest change-log titles once per session (fast catch-up); after an edit or shell command, reminds it once of missing doc updates. |
| `public/index.html` | Workspace tabs: Rooms, Stays, Night Rate, Report, Flagged changes, Rates, Room list, Hotel and Support. Static text uses `data-i18n` keys. |
| `public/app.mjs` | Language and tabs, room tiles, stay form and preview, price adjustments, edit history, flags and reviews, rates, room list, hotel, report and support downloads, and browser error reporting. |
| `public/i18n.mjs` | Vietnamese and English dictionaries, `translate()`, `pickLanguage()`, `localeFor()`, and `AppError` (stable error code + English message) shared by browser and server. |
| `public/pricing.mjs` | Shared billing formula (`priceStay()`): hourly grace period or Vietnam noon-to-noon night units, room charge, and total with incidentals or an agreed total. |
| `public/rates.mjs` | Starting hourly rate card, room types and pricing modes, rate validation, and effective-date lookup (`rateAt()`). Live rates are stored in SQLite. |
| `public/style.css` | Styles. |
| `test/pricing.test.mjs` | Pricing boundaries, rate history selection, error codes. |
| `test/i18n.test.mjs` | Language dictionaries, error-code coverage, and logger. |
| `test/server.test.mjs` | Account-free API and first launch, occupancy, audit, flagging, rates, hotel details, reports, support, server errors, schema upgrades with backups, and append-only triggers. |
| `test/architecture-docs.test.mjs` | Fails when a source file is missing from this table or a documented path does not exist; tests the `scripts/check-docs.mjs` rules. |
| `package.json` | `npm start`, `npm test`, `npm run build:exe`, `npm run check:docs`; `prepare` enables `.githooks`; Node >= 22.13 to run (26.9+ to build the `.exe`); MIT license; no dependencies. |
| `.env.example` | Template for `PORT` and `DATABASE_PATH` (copied to the git-ignored `.env`). |
| `LICENSE` | MIT license. |

## Where data lives

`databasePath()` in `main.mjs` picks the database at startup, first match wins, and prints it to the console:

| Order | Condition | Database | Logs |
| --- | --- | --- | --- |
| 1 | `DATABASE_PATH` set (environment or `.env`) | That path | `logs\` next to it |
| 2 | Running as the `.exe` (`node:sea` `isSea()`) | `%LOCALAPPDATA%\HourlyPriceCalculation\hourly.db` (outside the `.exe`, so replacing the `.exe` keeps all data). On first start, a `data\hourly.db` found next to the `.exe` is copied there with `vacuum into`. | `logs\` next to the database |
| 3 | Running from source (`npm start`) | `data/hourly.db` in the repository (git-ignored; `defaultDatabasePath` in `db.mjs`) | `data/logs/` |

SQLite runs in WAL mode, so `hourly.db-wal` and `hourly.db-shm` sit next to the database and can hold recent changes; copy all `hourly.db*` files together with the app stopped.

CI and release builds package application files only, including the room/rate configuration; the database and logs are not build inputs or artifacts. On first launch and whenever the bundled revision increases, SQLite applies the configuration in a transaction. Unlisted rooms and night cards are left as-is.

Before a schema upgrade of a file database, `db.mjs` writes `hourly.db.before-v5-<time>.db` (for an upgrade to v5) next to it with `vacuum into`. A database from a newer app version is refused (`DB_NEWER`) and left unchanged.

## Browser

- `index.html` loads `app.mjs` as a module; no inline script or style (the CSP blocks them). New `public/` files must be added to the server's `assets` map.
- **Language:** `pickLanguage()` uses the saved choice (`localStorage` key `lang`, the only thing stored in the browser) if supported, otherwise Vietnamese regardless of browser language. The header button switches language; every `data-i18n` element and the dynamic lists are re-rendered. Server errors arrive as `{ error, code, params }` and are shown with `translate(lang, 'error.' + code, params)`.
- **Startup:** opens directly to Rooms. All tabs are available without account setup or sign-in. The header loads hotel details from `GET /api/hotel`.
- **Rooms:** tiles for active rooms (and inactive rooms with an open stay), green when vacant and red when occupied. A vacant tile starts an hourly stay with check-in = now; an occupied tile opens that stay on its pricing tab with checkout = now (saved only on **Save stay**).
- **Stays / Night Rate:** share a form and show saved stays for the selected pricing mode. Choose a room, enter Vietnam times, incidentals and notes, or enter an agreed total with a reason. Night Rate fills in three rate inputs once both times are entered; clear an override to restore its suggestion. The preview uses `rateAt()` + `priceStay()`. Saved stays have **Edit history** with risk reasons and suggested → overridden rates.
- **Flagged changes**: list of unreviewed flagged stay events and all settings changes, high-risk ones highlighted, with **Mark reviewed** (optional note) and **Open stay**. The tab badge shows the unreviewed count.
- **Rates** and **Room list** are read-only. Missing night cards are shown as not configured. **Hotel** has an edit form; changes appear in Flagged changes.
- **Report:** **From** / **To** (Vietnam time, **Today** default) → CSV in the current language. The CSV contains the original and numbered versions of each stay in that revenue report, including edits outside the checkout period; stay IDs link the sections. **Support**: downloads the support file.
- Uncaught browser errors are posted to `/api/client-error` and shown with the returned error ID.

## Local server

`buildServer({ store, clock, logger, version, dataPath })` returns an `http.Server`; `store` comes from `openDatabase()`, `clock` (default `Date.now`) and `logger` are injected in tests. `main.mjs` listens on `127.0.0.1` only.

| Method & path | Behavior |
| --- | --- |
| `GET /`, `/style.css`, `/app.mjs`, `/pricing.mjs`, `/rates.mjs`, `/i18n.mjs` | Serve files from the fixed `assets` map in `public/`. These public modules contain code and starting defaults only, not the live rate history served by the local API. |
| `GET /api/about` | `{ app: 'hourly-price-calculation', version }`; lets a second launch recognise the running app. |
| `GET /api/rooms` | List rooms with any open stay. Other methods return 405. |
| `GET /api/rates` | Read `{ rates, current, night_rates, current_night }` for display and previews. Other methods return 405. |
| `GET/POST /api/hotel` | Read or update `{ name, address }`. |
| `GET /api/flags?all=1` | `{ items, unreviewed }` — flagged stay events and all admin events, unreviewed only unless `all=1`. |
| `POST /api/flags/review` | `{ kind: 'stay' / 'admin', id, note }`. |
| `GET /api/stays` | Open stays, then completed stays, with `created_by` / `updated_by` names. |
| `POST /api/stays`, `PATCH /api/stays/:uuid` | Validate with `validateStay()`, then create or update in the store. Optional `pricing_mode` defaults to hourly on create and cannot change on edit. Finished night stays accept whole-VND `override_nightly`, `override_early_hour`, `override_late_hour`; null resets an override, and omission preserves it on edit. |
| `GET /api/stays/:uuid/history` | the stay's events with `flagged`, `risk`, `reasons`, review. |
| `GET /api/report?from=&to=&lang=` | CSV (UTF-8 with byte-order mark) of both modes of stays currently checked out in `[from, to)`, with hotel details, translated headers, night units and totals; at most 366 days. Also includes original and edited versions with field-specific override values. |
| `GET /api/report/changes?from=&to=&lang=` | the same combined CSV as `/api/report`, retained for the earlier change-report link; same range limits. |
| `GET /api/support` | plain-text support file (versions, Windows, hotel, data path, schema, record counts, last 300 log lines). Never PINs, codes, secrets or stay details. |
| `POST /api/client-error` | At most 20 per minute; logs a browser error and returns its ID. |

Every request: `Host`/`Origin` must equal the server's own address; responses carry `Cache-Control: no-store`, `X-Content-Type-Options: nosniff`, and a same-origin CSP. Bodies must be JSON, at most 8 KB. Errors are `AppError`s with a stable `code`; `statusFor` maps them to HTTP statuses (400 by default). Any other exception is logged with an error ID and returned as `SERVER_ERROR` (500) with that ID. Report cells that start with `=`, `+`, `-`, `@`, tab or carriage return are prefixed with `'`.

## Database

`db.mjs` upgrades SQLite transactionally (schema version 5; existing records and historical attribution are retained). Foreign keys, recursive triggers and secure deletion are on, trusted schema is off, and files use WAL. Times are UTC ISO text.

| Table | Purpose and rules |
| --- | --- |
| `staff` | Historical audit identities and the reserved local workspace actor. v5 clears old credentials and disables legacy rows without altering names or event references. The workspace actor is not an account. Identity updates and deletes remain blocked. |
| `rooms` | `number` (unique, fixed), `room_type`, `active`. Deployment inserts or updates listed rooms; retire a room with `active: false`. No deletes. A pre-v3 upgrade also seeds rooms used by saved stays. |
| `rates` | Append-only `pricing_mode` and `room_type` rate history. Hourly uses `one_hour`, `first_hour`, `additional_hour` (seeded effective 1970-01-01); night rows use `nightly`, `early_hour`, `late_hour`. Both carry `effective_from`, `created_by`, and `reason`. |
| `settings` | `hotel_name`, `hotel_address`, and `hotel_config_revision` (latest applied deployment). |
| `stays` | Stores `pricing_mode` and nullable night overrides (`override_nightly`, `override_early_hour`, `override_late_hour`) alongside existing stay details. The store resolves `room_type` and `rate_id`, computes `billed_hours` for hourly or `nights`, `early_hours`, `late_hours` for night stays, and sets `room_price` and `total_price` (agreed total when set). No deletes. |
| `stay_events` | Append-only: `action` (`created` / `updated`), `changes` JSON `{ field: { from, to } }`, `staff_id`, `at`, `source`, `flagged`, `risk`, and `reasons`. Night override diffs also record `suggested`, calculated by the store; replay uses the actual saved `from` and `to`. Updated events anchor the rate ID for legacy history. |
| `admin_events` | Append-only settings and historical account actions: `action`, `subject`, `changes`, `risk`, `reasons`, `source`. |
| `reviews` | One per flagged event: `kind`, `event_id`, `staff_id`, `note`, `at`. Cannot be changed or deleted. |

**Flagging:** creating a stay is flagged only with a price adjustment. Checking out an open stay (only the checkout and computed prices change) is routine and not flagged. Every other edit is flagged; it is high risk when it has a reason: `price_adjusted`, `total_decreased`, `checkout_earlier`, `checkin_later`, `cheaper_room`, `reopened`, `after_review`, `late_edit` (more than 24 hours after checkout). Every `admin_events` row is flagged; `rate_changed`, `manager_recovered` and changing a room from double to single are high risk. Events from before version 3 are not flagged.

**Report replay:** `reportHistory()` groups events by selected stay in revenue-report order, replays each stay's events by ID, and returns the original and sequentially numbered edited versions. Fields absent from historical events are unavailable, not blank. A missing creation event produces an unavailable original; a discrepancy between a known value and a later logged `from` value marks an inconsistency and clears uncertain fields. Undetectable missing entries cannot be identified. No old audit entries are modified.

## Trust boundaries

1. **Browser → local server:** untrusted input; Host/Origin checks block foreign websites and the server listens only on loopback. The server validates inputs, computes room type and pricing, and assigns audit attribution itself.
2. **Local access:** anyone who can reach the app on the PC can read and edit stays and hotel details, view and review audit history, and download reports or support files. Room and rate configuration is applied only at startup from the executable. No role, PIN or session is checked. A logged local workspace change does not identify a person.
3. **Database and backups:** protect these with Windows account permissions; app-level audit guards cannot stop edits made outside the app. Pre-v5 backups can still contain old credentials. The server trusts the PC clock.
4. **Logs and support file:** written locally and only sent manually. They contain diagnostic messages and counts, not credentials or stay records.

## Mapping from the Google Sheet

| Sheet | App |
| --- | --- |
| `BangGia` (price tab) | `rates` table, displayed on the **Rates** tab; deployed values come from `hotel-config.mjs`. |
| `PhongDon` / `PhongDoi` timesheet rows | Rows in `stays`; room type comes from the `rooms` table. |
| Columns A (room), B/C (check boxes), D/E (times) | Room list selection / room tiles, **Now** buttons, `time_in`/`time_out`. |
| F (hours), G (room price), I (drinks/surcharge), J (total), K (notes) | `billed_hours`, `room_price`, `surcharge`, `total_price`, `notes`. |
| Y/Z (edit checks) | `stay_events` and **Flagged changes**. |
| `onOpen.gs` validation and formats | HTML input types/limits, server validation, VND/date formatting in `app.mjs`. |
