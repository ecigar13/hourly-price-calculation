# Copilot Instructions

<!-- Always-loaded AI entry point for this repository. Keep it short; put detail in the files it points to. -->

## What this repo is

An open-source (MIT) offline app for one Windows PC that replaces the "Da Lan 1" Google Sheets room timesheet. Staff sign in with their name and 6-digit PIN (the manager also uses an authenticator code), pick rooms from a room list, record check-in/checkout and drinks/surcharges; the app calculates the hourly room price from the manager's rate history, stores everything in a local SQLite file, records every change silently and flags it for the manager, and exports CSV reports. The UI is Vietnamese and English. The hotel runs a single `HourlyPriceCalculation.exe` (Node.js Single Executable Application). No npm dependencies — plain Node.js (>= 22.13 to run, 26.9+ to build the `.exe`) and browser ES modules.

- Run: `npm.cmd start` → http://127.0.0.1:3000 (data in `data/hourly.db`). The first start shows the manager setup screen.
- Test: `npm.cmd test` (Node's built-in `node --test`)
- Build the `.exe`: `npm.cmd run build:exe` → `dist/HourlyPriceCalculation.exe`; a `v*` tag publishes it through `.github/workflows/release.yml`.

## Catch up quickly (new session)

Understand the repository from the docs first; read code only for the files you will change.

1. This file gives the whole picture.
2. The top 3–5 entries of `docs/architecture/change-log.md` (newest first) say what changed recently and why. The Copilot CLI hook in `.github/hooks/architecture-docs.json` also lists their titles at the start of a session.
3. In `docs/architecture/overview.md`, open only the section you need: **Source file map** (which file does what), **Local server** (routes), **Database** (tables and audit), **Where data lives**, **Trust boundaries**.
4. Business rules by ID in `docs/project/hotel-room-rates.md`; the scoped instruction for the area you touch (below).

## Read before changing code

1. `docs/project/hotel-room-rates.md` — authoritative business rules with stable IDs (R* rules, U* unimplemented items, D* differences from the spreadsheet, L* limitations), exact formulas, boundary cases, and decision rules. Terms and identifiers are in `docs/project/glossary.md`; use those canonical English terms in docs, comments, and UI text.
2. `docs/architecture/overview.md` — components, request/data flow, trust boundaries, and a map of every source file.
3. The scoped instruction for the area you touch (in `.github/instructions/`, matched by `applyTo`):
   - Rates and pricing (`public/rates.mjs`, `public/pricing.mjs`, pricing in `db.mjs`) → `pricing.instructions.md`
   - Local server/API (`server.mjs`) → `local-server.instructions.md`
   - Browser UI and languages (`public/`) → `browser-ui.instructions.md`
   - Database, audit log, and staff (`db.mjs`, `staff.mjs`) → `database.instructions.md`
   - Sign-in security, authenticator, QR and logs (`auth.mjs`, `qr.mjs`, `log.mjs`) → `security.instructions.md`
   - Startup, `.exe` packaging and releases (`main.mjs`, `scripts/build-exe.mjs`, the release workflow) → `packaging.instructions.md`
   - Docs checks, hooks and AI instructions (`scripts/check-docs.mjs`, `.githooks/`, `.github/hooks/`, `docs/architecture/`) → `docs-sync.instructions.md`
4. `docs/architecture/pricing.architecture.md` whenever a price, rounding rule, room type, or time zone is involved.

## Record and explain every change (required)

Every change to this repository must leave the architecture documentation accurate, in the same commit or PR. Follow `docs/architecture/architecture-sync.architecture.md`. In short:

- **Always** add an entry to the top of `docs/architecture/change-log.md` that explains what changed, why, and how it affects the architecture (or states "No architecture impact" with a reason).
- Update `docs/architecture/overview.md` when you add, remove, rename, or change the responsibility of a file, route, table, column, or data flow.
- Update `docs/architecture/pricing.architecture.md` and `README.md` when pricing behavior changes.
- Update or add the scoped instruction (and its `applyTo`) when a new area or file appears.
- In your final reply to the user, briefly explain the architectural effect of the change and list the docs you updated.

`test/architecture-docs.test.mjs` fails if a source file is not described in `overview.md` or a documented path does not exist, so run `npm.cmd test` before finishing. The git pre-commit hook and CI run `scripts/check-docs.mjs`, which rejects a change without a new change-log entry, or with added/removed/renamed files but no `overview.md` update.

## Conventions

- Instructions for AI agents live under `.github/instructions/` (see `copilot.instructions.md` there).
- Keep the app dependency-free unless a dependency is clearly justified; record that decision in the change log.
- Code, identifiers, logs and docs are English. Every user-facing string goes in both dictionaries of `public/i18n.mjs`; errors are `AppError` codes. Amounts are whole VND; times are entered in Vietnam time (UTC+7).
- Business rules and permissions are enforced on the server, never only in the UI (future AI clients will use the same API).
- Never commit `.env`, the `data/` folder (the live database), `dist/`, staff PINs, authenticator secrets or recovery codes.
