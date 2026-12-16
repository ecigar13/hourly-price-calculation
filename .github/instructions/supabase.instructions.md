---
applyTo:
  - "supabase/**"
---

# Supabase Database

Read the "Database" section of `docs/architecture/overview.md` first. Pricing functions are also governed by `pricing.instructions.md`.

## Invariants

- `public.hourly_stays` has Row Level Security enabled; every policy restricts rows to `auth.uid() = user_id`.
- `anon` has no access. `authenticated` may select, and may insert/update **only** the editable columns. Computed columns (`billed_hours`, `room_price`, `total_price`), `user_id`, and the `*_edited_at` audit columns must not become client-writable.
- `time_in_edited_at` / `time_out_edited_at` are set by the `hourly_record_time_edits` trigger; they replace the sheet's Y/Z edit-check columns.
- Functions use `set search_path = ''` and fully qualified names.

## Changing the schema

`supabase/schema.sql` creates the schema from scratch. Once a real database exists, add numbered migration files (for example `supabase/migrations/0002_<change>.sql`) rather than relying on edits to `supabase/schema.sql` alone. Describe each table, column, policy, or function change in `docs/architecture/overview.md`, and add a change-log entry.
