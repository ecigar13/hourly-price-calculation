---
applyTo:
  - "log.mjs"
  - "test/i18n.test.mjs"
---

# Local Trust Boundary and Logs

Read R9 and R16 in `docs/project/hotel-room-rates.md` and "Trust boundaries" in `docs/architecture/overview.md` first.

## Invariants

- Keep the server on loopback with Host/Origin checks. The app has no roles or accounts; anyone who can reach it locally can use all features.
- `log.mjs` writes JSON lines locally only. Callers must never pass secrets or request bodies. Nothing is sent automatically; the user downloads the support file and sends it manually.
- Do not add dependencies for security features without recording the decision in the change log.

## Docs to update

When you change the trust boundary or logging behavior, update `overview.md`, `README.md`, the applicable rules in `docs/project/hotel-room-rates.md`, and the tests; add a change-log entry.
