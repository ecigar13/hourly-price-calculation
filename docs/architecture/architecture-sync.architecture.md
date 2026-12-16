# Architecture Sync Contract

This contract keeps the documentation an accurate explanation of the code. The AI coding agent follows it on every change (it is referenced from the always-loaded `.github/copilot-instructions.md`), and reviewers use it to detect drift.

## Principle

Code and its explanation change together. A change is not complete until `docs/architecture/` describes the new state and `change-log.md` records what changed and why.

## Triggers and obligations

| Trigger | Obligations |
| --- | --- |
| **Any change** (code, config, docs, tests) | Add an entry to the top of `change-log.md`. |
| File added, removed, or renamed | Update the source file map in `overview.md`; update `applyTo` in the matching `.github/instructions/*.instructions.md`, or add a new instruction file. New `public/` files also go in the `assets` map in `server.mjs`. |
| Route, request/response shape, validation, or security header changed | Update the "Local server" route table and "Trust boundaries" in `overview.md`. |
| UI flow, fields, or saved-stay behavior changed | Update "Browser" in `overview.md` and usage in `README.md`. |
| Table, column, grant, policy, trigger, or function changed | Update "Database" in `overview.md`; add a migration once a real database exists. |
| Rate, grace minutes, rounding, room type, or time zone changed | Change `pricing.mjs` and the SQL functions together; update `pricing.architecture.md`, the rate constants and boundary tables in `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, the README rate table, the grace-period hint in `public/index.html`, and pricing tests. |
| Front-desk workflow or business rule changed (e.g. shared accounts, overnight rates) | Update `docs/project/hotel-room-rates.md` (keep rule IDs stable) and, for new terms, `docs/project/glossary.md`. |
| New dependency, runtime, hosting model (e.g. moving from the local PC to a hosted web app) | Update the big-picture diagram and trust boundaries in `overview.md`, and explain the decision in the change-log entry. |
| New convention for AI agents | Add or edit a file in `.github/instructions/` and point to it from `.github/copilot-instructions.md`. |

## Change-log entry format

Add new entries at the top of `change-log.md`:

```markdown
## YYYY-MM-DD — <short title>

- **What:** the change, in one or two sentences.
- **Why:** the reason or request behind it.
- **Architecture impact:** components, data flow, schema, or trust boundaries affected — or "None" with a reason.
- **Docs updated:** files changed to keep the explanation accurate.
```

## Enforcement

- `test/architecture-docs.test.mjs` (run by `npm.cmd test`) fails when a source file is missing from the `overview.md` file map, when a path referenced in the docs does not exist, or when the change log has no entries.
- The pull request template asks the author (human or AI) to confirm the change-log entry and doc updates.
- The coding agent's final reply must briefly explain the architectural effect and list the docs it updated.
