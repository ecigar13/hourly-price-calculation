---
applyTo:
  - "main.mjs"
  - "scripts/build-exe.mjs"
  - ".github/workflows/release.yml"
---

# Packaging, Startup and Releases

Read "Where data lives" in `docs/architecture/overview.md` first.

## Invariants

- The hotel runs `HourlyPriceCalculation.exe`, a Node.js Single Executable Application built by `scripts/build-exe.mjs` with `node --build-sea`, `mainFormat: "module"` and `useVfs: true` (Node.js 26.9+). Every runtime module and `public/` file must be in its assets; files are read relative to `import.meta.url`.
- Data never lives inside the `.exe`: packaged builds use `%LOCALAPPDATA%\HourlyPriceCalculation\hourly.db` (or `DATABASE_PATH`) and keep logs next to it. Replacing the `.exe` must keep all data, and an older database must upgrade in place after its backup copy.
- Package `hotel-config.mjs` with the executable. On startup the store applies any newer room and rate configuration revision to the database without replacing it.
- Startup must not need a terminal or the developer: double-click starts the server and opens the browser; a second launch opens the running app (`/api/about`) instead of failing; port 3000 is tried first, then the next ones.
- Startup errors are explained in Vietnamese and English with the data and log locations, and the window waits for Enter.
- The workflow tests on Windows and builds the `.exe` on `main` pushes and pull requests without uploading build artifacts. Only `v*` tags publish the `.exe`. Add code signing to the release job (SignPath Foundation for this open-source project) without committing secrets.
- `dist/` is git-ignored; never commit built executables.

## Docs to update

When you change startup, data location or the release process, update the install section and "Where the data is stored" in `README.md`, "Where data lives" and the source file map in `overview.md`, and add a change-log entry.
