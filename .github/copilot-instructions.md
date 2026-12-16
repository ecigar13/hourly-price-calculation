# Copilot Instructions

<!-- Always-loaded AI entry point for this repository. Keep it short; put detail in the files it points to. -->

## What this repo is

A local web app for a Windows PC that replaces the "Da Lan 1" Google Sheets room timesheet. Staff enter a room, check-in and checkout times, and drinks/surcharges; the app calculates the hourly room price and saves stays to Supabase. No build step and no runtime npm dependencies — plain Node.js (>= 22.9) and browser ES modules.

- Run: `npm.cmd start` → http://127.0.0.1:3000
- Test: `npm.cmd test` (Node's built-in `node --test`)

## Read before changing code

1. `docs/project/hotel-room-rates.md` — authoritative business rules with stable IDs (R* rules, U* unimplemented items, D* differences from the spreadsheet, L* limitations), exact formulas, boundary cases, and decision rules. Terms and identifiers are in `docs/project/glossary.md`; use those canonical English terms in docs, comments, and UI text.
2. `docs/architecture/overview.md` — components, request/data flow, trust boundaries, and a map of every source file.
3. The scoped instruction for the area you touch (in `.github/instructions/`, matched by `applyTo`):
   - Pricing rules (`public/pricing.mjs`, SQL pricing functions) → `pricing.instructions.md`
   - Local server/API (`server.mjs`) → `local-server.instructions.md`
   - Browser UI (`public/`) → `browser-ui.instructions.md`
   - Database (`supabase/`) → `supabase.instructions.md`
4. `docs/architecture/pricing.architecture.md` whenever a price, rounding rule, room type, or time zone is involved.

## Record and explain every change (required)

Every change to this repository must leave the architecture documentation accurate, in the same commit or PR. Follow `docs/architecture/architecture-sync.architecture.md`. In short:

- **Always** add an entry to the top of `docs/architecture/change-log.md` that explains what changed, why, and how it affects the architecture (or states "No architecture impact" with a reason).
- Update `docs/architecture/overview.md` when you add, remove, rename, or change the responsibility of a file, route, table, column, or data flow.
- Update `docs/architecture/pricing.architecture.md` and `README.md` when pricing behavior changes.
- Update or add the scoped instruction (and its `applyTo`) when a new area or file appears.
- In your final reply to the user, briefly explain the architectural effect of the change and list the docs you updated.

`test/architecture-docs.test.mjs` fails if a source file is not described in `overview.md` or a documented path does not exist, so run `npm.cmd test` before finishing.

## Conventions

- Instructions for AI agents live under `.github/instructions/` (see `copilot.instructions.md` there).
- Keep the app dependency-free unless a dependency is clearly justified; record that decision in the change log.
- User-facing text is English; amounts are whole VND; times are entered in Vietnam time (UTC+7).
- Never commit `.env`, Supabase secret/service-role keys, or user tokens.
