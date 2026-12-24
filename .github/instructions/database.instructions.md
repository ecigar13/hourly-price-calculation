---
applyTo:
  - "db.mjs"
  - "hotel-config.mjs"
---

# Local Database

Read the "Database" section of `docs/architecture/overview.md` first. Pricing is also governed by `pricing.instructions.md`.

## Invariants

- Use only Node's built-in `node:sqlite` (`DatabaseSync`); do not add a database package without recording the decision in the change log.
- Every write to `stays` happens through `createStay()` / `updateStay()`, which price the stay with `rateAt()` + `priceStay()`, decide flags and risk reasons, and append a `stay_events` row in the same transaction. Never write prices or audit rows any other way.
- Every settings change (rooms, rates, hotel) appends an `admin_events` row in the same transaction via `logAdmin()`, with a `source`.
- Only startup applies room and rate changes, from `hotel-config.mjs`. Apply each newer revision atomically and record changes with `source: 'config'`. Preserve unlisted rooms, existing night cards that are not supplied, and rate history.
- `stay_events`, `admin_events`, `rates` and `reviews` are append-only; `stays`, `staff` and `rooms` cannot be deleted. Keep the triggers and never bypass them (R8, R10).
- Keep existing `staff` rows for historical attribution. New requests use the fixed local workspace actor, never a name supplied by the client. The v5 migration retires all former accounts and clears their credentials from the active database without rewriting audit events.
- Use prepared statements with bound parameters; never build SQL from user input.
- Times are UTC ISO strings (`YYYY-MM-DDTHH:mm:ss.sssZ`) so text comparison orders them correctly.

## Changing the schema

Schema version 5 lives in `db.mjs`. Add a transactional `user_version` upgrade step in `openDatabase()` for each schema change, keep the backup copy written before upgrading a file database, and preserve data. Refuse databases newer than the code (`DB_NEWER`). Cover the upgrade in `test/server.test.mjs` with a fixture of the previous version.

## Docs to update

When tables, columns, triggers, flagging rules or staff rules change, update "Database" (and "Trust boundaries" if access changes) in `docs/architecture/overview.md`, the rules in `docs/project/hotel-room-rates.md`, and add a change-log entry.
