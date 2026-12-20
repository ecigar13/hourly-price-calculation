# Hourly Price Calculation

A free, open-source app for a small hotel's front desk on one Windows PC. Staff sign in with their name and PIN, tap a room to check guests in and out, add drinks and surcharges, and the app calculates the hourly room price. The manager sets room rates, the room list and the hotel details, and sees every change staff make to saved stays. Everything stays on the PC; no internet connection is needed. The app is in Vietnamese and English.

## Install and start (hotel PC)

1. Download `HourlyPriceCalculation.exe` from the [Releases](https://github.com/ecigar13/hourly-price-calculation/releases) page.
2. Put it anywhere (for example on the desktop) and double-click it. A black window opens and the app opens in the web browser. **Keep the black window open** while using the app; close it to stop the app.
3. Double-clicking the `.exe` again while it is running just opens the app in the browser.

Windows may warn that the app is from an unknown publisher until the release is code-signed: choose **More info** → **Run anyway**.

GitHub Actions also checks that the `.exe` builds on pull requests and pushes to `main`, but those builds are not published. Use **Releases** for hotel installs.

Data is stored in `%LOCALAPPDATA%\HourlyPriceCalculation\hourly.db`, not inside the `.exe`, so you can replace the `.exe` with a newer version and keep every record. Before a newer version changes the database layout it saves a copy next to it (`hourly.db.before-v4-….db` for the night-rate upgrade). There is no automatic backup; copy that folder if you want one. See [Where the data is stored](#where-the-data-is-stored).

## Where the data is stored

When the app starts, `main.mjs` chooses the database file in this order and prints it in the console window (`Dữ liệu / Data: …`):

1. **`DATABASE_PATH` is set** (environment variable or `.env`): that path.
2. **Running `HourlyPriceCalculation.exe`:** `%LOCALAPPDATA%\HourlyPriceCalculation\hourly.db`, for example `C:\Users\<user>\AppData\Local\HourlyPriceCalculation\hourly.db`. It is outside the `.exe`, so deleting or replacing the `.exe` keeps the data. On the first start, if that file does not exist but `data\hourly.db` exists next to the `.exe`, it is copied there.
3. **Running from source (`npm.cmd start`):** `data\hourly.db` in the repository folder. The `data\` folder is git-ignored and is not included in CI or release builds.

The same folder also holds:

- `hourly.db-wal` and `hourly.db-shm`: SQLite working files. Recent changes may still be in the `-wal` file, so to copy the data, stop the app and copy all `hourly.db*` files together.
- `hourly.db.before-v4-<time>.db`: the automatic copy made before upgrading to database version 4.
- `logs\`: daily log files (`app-YYYY-MM-DD.log`, kept 14 days).

The manager's support file (**Support** → **Download support file**) also shows the data file and logs folder.

**Replacing the `.exe` keeps every sign-in working.** Staff names, PIN hashes, the manager's authenticator secret and the recovery code hash are all stored in `hourly.db`, not in the `.exe`. After an update, everyone signs in with the same PIN and the same authenticator app; only the current session ends, because restarting the app signs everyone out. This holds as long as the new `.exe` runs under the **same Windows user** (`%LOCALAPPDATA%` is per user). If you move to another Windows user or another PC, stop the app and copy the whole `HourlyPriceCalculation` folder to the new user's `%LOCALAPPDATA%` first. Otherwise the app starts empty and shows the manager setup screen again.

## First start: create the manager

The first time the app opens it asks for the manager account:

1. Enter the manager's name and a 6-digit PIN twice.
2. Install an authenticator app on the manager's phone (Google Authenticator, Microsoft Authenticator or similar), scan the QR code, and type the 6-digit code it shows.
3. The app shows a **recovery code** once. Write it on paper and keep it safe, tick the box, and choose **Finish**.

From then on the manager signs in with the PIN **and** the current code from the phone. If the manager forgets the PIN or loses the phone, choose **Forgot the manager PIN or lost the phone?** on the sign-in screen and enter the recovery code; the app then asks for a new PIN, a new authenticator and gives a new recovery code. Every recovery shows up in **Flagged changes**.

Then the manager:

- **Hotel:** enters the hotel name and address (shown at the top of the app and in every report).
- **Room list:** adds each room with its type (single or double). Rooms cannot be renamed or deleted; mark a room as not in use instead.
- **Employees:** adds each employee with their own 6-digit PIN, resets PINs, disables or re-enables employees.
- **Rates:** sets hourly and night rates separately for single and double rooms. Before staff use **Night Rate**, enter the nightly price, early check-in hourly fee, and late checkout hourly fee for each room type. All three are blank until configured; enter 0 for no charge.

Manager access ends after 5 minutes; employee access after 10 hours. Only one person is signed in at a time, so sign out at every handover. Five wrong PINs or codes lock that name for 5 minutes.

## Daily use

- The app opens in Vietnamese unless you have already chosen English. Use the language button in the header to switch; the browser remembers your choice.
- **Rooms** shows every room as vacant (green) or occupied (red, with check-in time and who checked in).
- **Check in:** tap a vacant room. Check-in is filled with the current time; add drinks or notes and choose **Save stay**. A blank checkout keeps the stay open.
- **Check out:** tap the occupied room. Checkout is filled with the current time; check the total and choose **Save stay**.
- **Adjust price:** if the agreed total differs from the calculated total, open **Adjust price** on a checked-out stay and enter the agreed total and a reason.
- **Stays** lists hourly stays; **Night Rate** creates and lists night stays. Choose **Edit** to correct a record. All staff share both lists. An occupied room tile opens the checkout on the stay's pricing tab.
- Once both times are entered on **Night Rate**, the app fills the nightly, early and late rates. Staff can edit any of them (clear a field to restore the suggestion). Saving flags any rate override for the manager with the field name, suggested rate and saved rate. Unsaved changes do not create audit entries.
- **Report:** choose **From** and **To** (Vietnam time), or **Today**, then **Download CSV**. The file lists every stay checked out in that period with prices, notes, who checked it in and who last edited it, then totals. It opens in Excel and uses the language currently chosen.
- **Tiếng Việt / English** in the top corner switches the language.

## What the manager sees

Staff are not told, but every change is recorded. **Flagged changes** lists every edit to a saved stay (except a normal checkout) and every manager change: who changed what, from what, to what, and when. Changes that may hide money are marked **High risk**: price adjusted by hand, total went down, checkout moved earlier, check-in moved later, cheaper room type, a checked-out stay reopened, an edit after the manager reviewed it, or an edit more than 24 hours after checkout. Rate changes and recovery-code use are also high risk. Choose **Mark reviewed** (with an optional note) once you have checked a change. Opening a stay as manager shows its full **Edit history**. Nothing in the history can be edited or deleted.

On **Report**, the manager's CSV also includes a change section with the **Original** row followed by **Version 1**, **Version 2**, and so on for each reported stay, including edits made outside the checkout period. The stay ID links each version to its revenue row. Old values that were never recorded are marked unavailable. Normal checkouts are listed but marked "No" under **Flagged**. Staff receive the revenue section only.

## When something goes wrong

Unexpected problems show a message with an error ID such as `E-20261216-A1B2C3`, and are written to the `logs` folder next to the database. The manager can open **Support** → **Download support file** and send that file to the developer. It contains the app version, record counts and recent error messages, never PINs, codes or stay details. Nothing is sent automatically.

## How prices are calculated

Take the number of whole elapsed hours. Add one hour **only when the leftover time is more than 14 minutes**. That includes the first 14 minutes of a stay: at exactly 14 minutes the room charge is zero. At one billed hour, use the one-hour rate; at two or more, use the first-hour rate plus the additional-hour rate for each remaining billed hour. Drinks and other surcharges are added after the room charge.

Starting rates (the manager can change them on **Rates**):

| Room | One billed hour | First hour of a longer stay | Each additional billed hour |
| --- | ---: | ---: | ---: |
| Single | 100,000 VND | 100,000 VND | 30,000 VND |
| Double | 130,000 VND | 130,000 VND | 40,000 VND |

For example, 1h 14m in a single room is 100,000 VND; 1h 15m is 130,000 VND before extras. Hourly stays continue to be priced hourly even across midnight. Rates are selected by room type and check-in time; later rate changes do not affect earlier check-ins. If a night stay is backdated before the first night rate, the earliest configured rate is used. A blank checkout keeps the stay open without a total, and reversed times are rejected.

**Night Rate** uses noon-to-noon in Vietnam time and charges at least one night. Each additional calendar day between check-in and checkout adds a night. Arrival before noon on the check-in date and departure after the included final noon are charged separately, rounding each partial hour up. An 11:30 check-in and a 13:15 checkout the next day add one early hour and two late hours at the configured fees. Reports include both pricing modes.

## Protecting the data

The PINs and the authenticator protect the app, not the database file. Anyone who can use the Windows account running the app can copy or change the file. If that matters, run the app under a separate Windows account and give employees a standard account without access to `%LOCALAPPDATA%\HourlyPriceCalculation` of the app's account.

## For developers

For future pricing changes, [`public/rates.mjs`](public/rates.mjs) owns starting rates and rate lookup; [`public/pricing.mjs`](public/pricing.mjs) owns the billing formula used by both the browser preview and the server. To change rates for an existing hotel, use the app's **Rates** tab instead.

Requires Node.js 22.13 or newer (Node.js 26.9 or newer to build the `.exe`). There are no npm dependencies.

```shell
npm.cmd start          # http://127.0.0.1:3000, data in data\hourly.db (see .env.example)
npm.cmd test           # Node's built-in test runner
npm.cmd run build:exe  # dist\HourlyPriceCalculation.exe
```

`npm.cmd run staff -- init "<name>"` creates the manager from a terminal instead of the first-run screen; the manager adds the authenticator at first sign-in.

On pull requests and pushes to `main`, `.github/workflows/release.yml` runs tests, checks architecture docs, and builds the `.exe` on a standard GitHub-hosted Windows runner. Pushing a `v*` tag such as `v2.0.0` tests the tagged code, then builds and publishes the `.exe` in a GitHub release.

**Code signing:** unsigned `.exe` files trigger Windows SmartScreen warnings. As an open-source project, this app can apply for a free certificate from [SignPath Foundation](https://signpath.org/); once approved, add their signing step to the release workflow.

[`docs/project/hotel-room-rates.md`](docs/project/hotel-room-rates.md) is the domain reference for AI agents: rules, formulas, boundary cases, and open questions ([glossary](docs/project/glossary.md)). [`docs/architecture/overview.md`](docs/architecture/overview.md) explains how the app works, and [`docs/architecture/pricing.architecture.md`](docs/architecture/pricing.architecture.md) explains the pricing rules. AI coding agents start at [`.github/copilot-instructions.md`](.github/copilot-instructions.md) (or `AGENTS.md`). Every change must add an entry to [`docs/architecture/change-log.md`](docs/architecture/change-log.md) explaining what changed and how it affects the architecture.

**Keeping the docs in step with the code** (details in [`docs/architecture/architecture-sync.architecture.md`](docs/architecture/architecture-sync.architecture.md)):

- Each area of the code has a scoped instruction in `.github/instructions/` whose `applyTo` matches its files. When an AI edits a file, the matching instruction is loaded and lists the docs it must update. A test fails if a source file has no scoped instruction.
- `npm.cmd install` turns on the git pre-commit hook (`.githooks/pre-commit`). It blocks a commit with no new change-log entry, or with files added, removed or renamed without updating the overview. CI runs the same check on every push and pull request.
- In GitHub Copilot CLI, the repository hooks (`.github/hooks/architecture-docs.json`) give the AI the latest change-log titles at the start of a session, and remind it after it edits code without updating the docs. Copilot CLI runs repository hooks only after you trust the folder.

## License

[MIT](LICENSE)
