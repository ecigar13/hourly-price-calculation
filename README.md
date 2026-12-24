# Hourly Price Calculation

A free, open-source app for a small hotel’s front desk on one Windows PC. Check guests in and out and review changes without accounts or sign-in. Rooms and rates are bundled with the app. Everything stays on the PC; the app is available in Vietnamese and English.

## Install and start (hotel PC)

1. Download `HourlyPriceCalculation.exe` from the [Releases](https://github.com/ecigar13/hourly-price-calculation/releases) page.
2. Put it anywhere (for example on the desktop) and double-click it. A black window opens and the app opens in the web browser. **Keep the black window open** while using the app; close it to stop the app.
3. Double-clicking the `.exe` again while it is running just opens the app in the browser.

Windows may warn that the app is from an unknown publisher until the release is code-signed: choose **More info** → **Run anyway**.

GitHub Actions also checks that the `.exe` builds on pull requests and pushes to `main`, but those builds are not published. Use **Releases** for hotel installs.

Data is stored in `%LOCALAPPDATA%\HourlyPriceCalculation\hourly.db`, not inside the `.exe`, so you can replace the `.exe` with a newer version and keep every record. Before a newer version changes the database layout it saves a copy next to it (`hourly.db.before-v5-….db` for the account-free upgrade). There is no automatic backup; copy that folder if you want one. See [Where the data is stored](#where-the-data-is-stored).

## Where the data is stored

When the app starts, `main.mjs` chooses the database file in this order and prints it in the console window (`Dữ liệu / Data: …`):

1. **`DATABASE_PATH` is set** (environment variable or `.env`): that path.
2. **Running `HourlyPriceCalculation.exe`:** `%LOCALAPPDATA%\HourlyPriceCalculation\hourly.db`, for example `C:\Users\<user>\AppData\Local\HourlyPriceCalculation\hourly.db`. It is outside the `.exe`, so deleting or replacing the `.exe` keeps the data. On the first start, if that file does not exist but `data\hourly.db` exists next to the `.exe`, it is copied there.
3. **Running from source (`npm.cmd start`):** `data\hourly.db` in the repository folder. The `data\` folder is git-ignored and is not included in CI or release builds.

The same folder also holds:

- `hourly.db-wal` and `hourly.db-shm`: SQLite working files. Recent changes may still be in the `-wal` file, so to copy the data, stop the app and copy all `hourly.db*` files together.
- `hourly.db.before-v5-<time>.db`: the automatic copy made before upgrading to database version 5.
- `logs\`: daily log files (`app-YYYY-MM-DD.log`, kept 14 days).

The support file (**Support** → **Download support file**) also shows the data file and logs folder.

**Replacing the `.exe` keeps your records.** Run the updated app under the same Windows user to keep using the same data folder. To move to another Windows user or PC, stop the app and copy the `HourlyPriceCalculation` folder into the new user's `%LOCALAPPDATA%` first. The v5 upgrade preserves historical names and clears old credentials from the active database. Pre-upgrade backups may still contain them; keep those files private.

## Front-desk setup

The app opens directly to **Rooms**. On a fresh install, rooms **302** and **402** are already set up as double rooms, with the hourly rates below. No night prices are bundled until the hotel's amounts are provided. If you already have a database, unlisted rooms and existing night cards are kept.

**Room list** and **Rates** are read-only. Staff can still record stays and edit the hotel name and address under **Hotel**.

## Daily use

- The app opens in Vietnamese unless you have already chosen English. Use the language button in the header to switch; the browser remembers your choice.
- **Rooms** shows every room as vacant (green) or occupied (red, with check-in time and who checked in).
- **Check in:** tap a vacant room. Check-in is filled with the current time; add drinks or notes and choose **Save stay**. A blank checkout keeps the stay open.
- **Check out:** tap the occupied room. Checkout is filled with the current time; check the total and choose **Save stay**.
- **Adjust price:** if the agreed total differs from the calculated total, open **Adjust price** on a checked-out stay and enter the agreed total and a reason.
- **Stays** lists hourly stays; **Night Rate** creates and lists night stays. Choose **Edit** to correct a record. Everyone shares both lists. An occupied room tile opens the checkout on the stay's pricing tab.
- Once both times are entered on **Night Rate**, the app fills the nightly, early and late rates. Staff can edit any of them (clear a field to restore the suggestion). Saving flags any rate override with the field name, suggested rate and saved rate. Unsaved changes do not create audit entries.
- **Report:** choose **From** and **To** (Vietnam time), or **Today**, then **Download CSV**. The file lists every stay checked out in that period with prices, notes, check-in and edit attribution, then totals. It opens in Excel and uses the language currently chosen.
- **Tiếng Việt / English** in the top corner switches the language.

## Change history

**Flagged changes** lists flagged stay edits and settings changes. A normal checkout is recorded in the stay's **Edit history** but is not flagged. Changes that can affect revenue, including manual adjustments, lower totals and rate changes, are marked **High risk**. Anyone can mark an event reviewed with an optional note. History and reviews cannot be edited or deleted through the app. New entries are attributed to **Local workspace**, not to a person.

The **Report** CSV includes each reported stay's **Original** row followed by numbered versions, including edits outside the checkout period. Stay IDs link the versions to their revenue rows. Old values that were never recorded are marked unavailable.

## When something goes wrong

Unexpected problems show a message with an error ID such as `E-20261216-A1B2C3`, and are written to the `logs` folder next to the database. Open **Support** → **Download support file** and send that file to the developer. It contains the app version, record counts and recent error messages, never PINs, codes or stay details. Nothing is sent automatically.

## How prices are calculated

Take the number of whole elapsed hours. Add one hour **only when the leftover time is more than 14 minutes**. That includes the first 14 minutes of a stay: at exactly 14 minutes the room charge is zero. At one billed hour, use the one-hour rate; at two or more, use the first-hour rate plus the additional-hour rate for each remaining billed hour. Drinks and other surcharges are added after the room charge.

Bundled starting hourly rates:

| Room | One billed hour | First hour of a longer stay | Each additional billed hour |
| --- | ---: | ---: | ---: |
| Single | 100,000 VND | 100,000 VND | 30,000 VND |
| Double | 130,000 VND | 130,000 VND | 40,000 VND |

For example, 1h 14m in a single room is 100,000 VND; 1h 15m is 130,000 VND before extras. Hourly stays continue to be priced hourly even across midnight. Rates are selected by room type and check-in time; later rate changes do not affect earlier check-ins. If a night stay is backdated before the first night rate, the earliest configured rate is used. A blank checkout keeps the stay open without a total, and reversed times are rejected.

**Night Rate** uses noon-to-noon in Vietnam time and charges at least one night. Each additional calendar day between check-in and checkout adds a night. Arrival before noon on the check-in date and departure after the included final noon are charged separately, rounding each partial hour up. An 11:30 check-in and a 13:15 checkout the next day add one early hour and two late hours at the configured fees. Reports include both pricing modes.

## Protecting the data

The app listens only on the hotel PC (`127.0.0.1`). Anyone who can access the running app can view records, make changes and download reports. Restrict access to the PC and protect the data and backup folders with Windows account permissions.

## For developers

To deploy room or price changes, edit [`hotel-config.mjs`](hotel-config.mjs), increase `revision`, rebuild with `npm.cmd run build:exe`, then replace the `.exe` while the app is stopped. Add room entries or set `active: false` to retire one; omitting a room leaves existing databases unchanged. Set whole-VND hourly rates in `hourly`, or add a `single` or `double` card with `nightly`, `early_hour`, and `late_hour` under `night`. An omitted night card leaves any existing card intact. The new executable applies the change once on startup and retains previous rates and stays. New prices apply to check-ins from the moment the new `.exe` first starts. Existing stays keep their rate if their room and check-in are unchanged.

[`public/rates.mjs`](public/rates.mjs) owns baseline rates and rate lookup; [`public/pricing.mjs`](public/pricing.mjs) owns the shared billing formula.

Requires Node.js 22.13 or newer (Node.js 26.9 or newer to build the `.exe`). There are no npm dependencies.

```shell
npm.cmd start          # http://127.0.0.1:3000, data in data\hourly.db (see .env.example)
npm.cmd test           # Node's built-in test runner
npm.cmd run build:exe  # dist\HourlyPriceCalculation.exe
```

On pull requests and pushes to `main`, `.github/workflows/release.yml` runs tests, checks architecture docs, and builds the `.exe` on a standard GitHub-hosted Windows runner. Pushing a `v*` tag such as `v2.0.0` tests the tagged code, then builds and publishes the `.exe` in a GitHub release.

**Code signing:** unsigned `.exe` files trigger Windows SmartScreen warnings. As an open-source project, this app can apply for a free certificate from [SignPath Foundation](https://signpath.org/); once approved, add their signing step to the release workflow.

[`docs/project/hotel-room-rates.md`](docs/project/hotel-room-rates.md) is the domain reference for AI agents: rules, formulas, boundary cases, and open questions ([glossary](docs/project/glossary.md)). [`docs/architecture/overview.md`](docs/architecture/overview.md) explains how the app works, and [`docs/architecture/pricing.architecture.md`](docs/architecture/pricing.architecture.md) explains the pricing rules. AI coding agents start at [`.github/copilot-instructions.md`](.github/copilot-instructions.md) (or `AGENTS.md`). Every change must add an entry to [`docs/architecture/change-log.md`](docs/architecture/change-log.md) explaining what changed and how it affects the architecture.

**Keeping the docs in step with the code** (details in [`docs/architecture/architecture-sync.architecture.md`](docs/architecture/architecture-sync.architecture.md)):

- Each area of the code has a scoped instruction in `.github/instructions/` whose `applyTo` matches its files. When an AI edits a file, the matching instruction is loaded and lists the docs it must update. A test fails if a source file has no scoped instruction.
- `npm.cmd install` turns on the git pre-commit hook (`.githooks/pre-commit`). It blocks a commit with no new change-log entry, or with files added, removed or renamed without updating the overview. CI runs the same check on every push and pull request.
- In GitHub Copilot CLI, the repository hooks (`.github/hooks/architecture-docs.json`) give the AI the latest change-log titles at the start of a session, and remind it after it edits code without updating the docs. Copilot CLI runs repository hooks only after you trust the folder.

## License

[MIT](LICENSE)
