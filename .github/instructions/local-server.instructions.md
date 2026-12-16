---
applyTo:
  - "server.mjs"
  - "test/server.test.mjs"
  - ".env.example"
  - "package.json"
---

# Local Server and API

Read the "Local server" and "Trust boundaries" sections of `docs/architecture/overview.md` first.

## Invariants

- The server listens only on `127.0.0.1` and rejects requests whose `Host`/`Origin` is not its own address.
- It accepts only a Supabase **publishable** key (`sb_publishable_...`). Never add a secret or service-role key; every database call must carry the signed-in user's bearer token so Row Level Security applies.
- Writes send only the editable columns (`room`, `room_type`, `time_in`, `time_out`, `surcharge`, `notes`). Prices, `user_id`, and edit timestamps are computed by Postgres.
- Validate every request body before it reaches Supabase (`validateStay()` plus `priceStay()`), and keep the 8 KB body limit, JSON-only content type, 10-second upstream timeout, and generic error messages that do not leak Supabase responses.
- Static files are served only from the explicit `assets` map; adding a browser file means adding it there.

## When you change routes or data shape

Update the route table and request flow in `docs/architecture/overview.md`, cover the behavior in `test/server.test.mjs` (it uses a fake `request` function, not a live Supabase), and add a change-log entry.
