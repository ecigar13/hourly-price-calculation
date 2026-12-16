# Architecture Change Log

Newest first. Every change to the repository adds an entry (format in `architecture-sync.architecture.md`).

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
