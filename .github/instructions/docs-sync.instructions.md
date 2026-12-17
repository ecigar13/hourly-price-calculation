---
applyTo:
  - "scripts/check-docs.mjs"
  - ".githooks/**"
  - ".github/hooks/**"
  - ".github/instructions/**"
  - ".github/copilot-instructions.md"
  - "test/architecture-docs.test.mjs"
  - "docs/architecture/**"
---

# Architecture Docs Sync

Read `docs/architecture/architecture-sync.architecture.md` first; it is the contract this area enforces.

## How the trigger works

1. **Scoped instructions** (this folder): every source file matches the `applyTo` of at least one instruction, so an AI editing that file is told which docs to update. `test/architecture-docs.test.mjs` fails when a source file is not covered; when you add a file in a new area, extend an `applyTo` or add an instruction.
2. **Copilot CLI hooks** (`.github/hooks/architecture-docs.json` → `scripts/check-docs.mjs --hook-prompt` / `--hook-tool`): add context for the model once per session. They must stay fast (under a second) and must never fail or block the session.
3. **Git pre-commit hook** (`.githooks/pre-commit` → `--staged`) and **CI** (`release.yml` → `--range`): block changes without a new change-log entry, or with added/removed/renamed non-doc files and no `overview.md` update.

## Invariants

- `scripts/check-docs.mjs` stays dependency-free and works with plain `git`; the rules live in `findProblems()`, which `test/architecture-docs.test.mjs` covers.
- Keep the rules simple and predictable. The checks only prove that docs changed; accuracy comes from the scoped instructions and review.
- The change-log heading format (`## YYYY-MM-DD — title`) is parsed by the check and the session hook; change both if it changes.
- Keep `.github/copilot-instructions.md` short: it is loaded in every session. Put detail in `docs/architecture/`.

## Docs to update

When you change the checks, hooks or instructions: `architecture-sync.architecture.md` (Enforcement), the source file map in `overview.md`, "Keeping the docs in step with the code" in `README.md`, and a change-log entry.
