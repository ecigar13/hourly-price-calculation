---
applyTo:
  - "auth.mjs"
  - "qr.mjs"
  - "log.mjs"
  - "test/auth.test.mjs"
---

# Sign-in Security, Authenticator and Logs

Read R9 and R16 in `docs/project/hotel-room-rates.md` and "Trust boundaries" in `docs/architecture/overview.md` first.

## Invariants

- PINs and recovery codes are hashed with scrypt (`hashSecret()`) and compared with `secretMatches()` (constant time). Never store or log them in plain text.
- TOTP follows RFC 6238 (SHA-1, 6 digits, 30 seconds). `verifyTotp()` accepts ±1 step and refuses any step at or before the last accepted one; the store saves the accepted step (`useTotpStep()`) so a code works once. Keep the RFC test vectors in `test/auth.test.mjs`.
- The manager account is created or changed only after the authenticator code is verified and the recovery code has been shown; `/api/enroll/finish` commits everything in one transaction.
- A recovery replaces the PIN, authenticator secret and recovery code together and is recorded as a high-risk `manager_recovered` admin event.
- `qr.mjs` must stay dependency-free; if you change it, re-check generated codes with a QR decoder for every supported version.
- `log.mjs` writes JSON lines locally only. Callers must never pass PINs, codes, secrets, tokens or request bodies. Nothing is sent over the network; the manager downloads the support file and sends it manually.
- Do not add dependencies for security features without recording the decision in the change log.

## Docs to update

When you change sign-in, enrollment or logging behavior, update "Trust boundaries" and the sign-in routes in `overview.md`, R16 in `docs/project/hotel-room-rates.md`, `README.md`, the tests, and add a change-log entry.
