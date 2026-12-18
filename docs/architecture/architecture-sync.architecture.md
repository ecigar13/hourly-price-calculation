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
| Table, column, index, or trigger changed | Update "Database" in `overview.md`; add a `user_version` upgrade step in `db.mjs` (databases already exist on front-desk PCs). |
| Rate, grace minutes, rounding, room type, or time zone changed in code | Starting rates and rate selection are in `rates.mjs`; the billing formula is in `pricing.mjs`. Update `pricing.architecture.md`, the constants and boundary tables in `docs/project/hotel-room-rates.md`, `docs/project/glossary.md`, `README.md`, and pricing tests as applicable. (Live rate amounts are data the manager edits in the app.) |
| User-facing text added or changed | Add the key to both `messages.en` and `messages.vi` in `public/i18n.mjs`. |
| Startup, data location, `.exe` build or release changed | Update "Where data lives" in `overview.md`, the install section of `README.md`, and `packaging.instructions.md`. |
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

The obligations above are checked automatically at five points, so a change made by a person or an AI cannot silently skip the docs:

| When | Mechanism | Effect |
| --- | --- | --- |
| An AI opens or edits a file | Scoped instructions in `.github/instructions/` (matched by `applyTo`) | The instruction for that area is loaded and its "Docs to update" section names the exact docs and sections to change. `test/architecture-docs.test.mjs` fails if any source file is not covered by an `applyTo`, so the trigger exists for all code. |
| While an AI works (Copilot CLI) | `.github/hooks/architecture-docs.json` runs `scripts/check-docs.mjs` | On the first prompt of a session the AI receives the newest change-log titles, so it catches up without reading code or git history. After it edits files or runs a command, it is reminded once of any missing change-log entry or file-map update. Repository hooks run only after the folder is trusted in Copilot CLI. |
| `git commit` | `.githooks/pre-commit` runs `check-docs.mjs --staged` | Blocks the commit when there is no new dated change-log entry, or when a non-doc file was added, removed or renamed without updating `overview.md`. Enabled by `npm install` (or `git config core.hooksPath .githooks`). Bypassing it with `--no-verify` is still caught by CI. |
| Push to `main` and pull requests | `release.yml` runs `check-docs.mjs --range` over the pushed or proposed commits | The same rules, for everyone, including commits made on github.com or without the hook. |
| `npm test` | `test/architecture-docs.test.mjs` | Fails when a source file is missing from the `overview.md` file map or from every `applyTo`, when a path referenced in the docs does not exist, or when the change log has no entries. |

The checks cannot judge whether an entry is accurate, so in addition:

- The pull request template asks the author (human or AI) to confirm the change-log entry and doc updates.
- The coding agent's final reply must briefly explain the architectural effect and list the docs it updated.

A change to the change log alone (for example a typo fix) needs no new entry.
