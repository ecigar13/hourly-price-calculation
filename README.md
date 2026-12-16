# Hourly Price Calculation

A local web app for a Windows PC. Preview room prices without an account, then sign in to save check-ins, checkouts, drinks/surcharges, and notes to Supabase.

## Run on Windows

With Node.js 22.9 or newer, open a terminal in this folder and run:

```shell
npm.cmd start
```

Open http://127.0.0.1:3000 in a web browser. The app only listens on this PC. To check out an open stay, choose **Edit** under **Saved stays**, then **Check out now** (or enter the actual checkout time) and **Save stay**. You can also enter both times and save a completed stay in one step.

## Set up Supabase

1. Create or choose a Supabase project. Run [`supabase/schema.sql`](supabase/schema.sql) once in its SQL Editor.
2. Under **Authentication → Users**, create and confirm a staff email/password account. Disable public sign-ups if staff should be provisioned only by an administrator. Each account can read and edit only the stays it saves.
3. Run `Copy-Item .env.example .env`. In `.env`, set `SUPABASE_URL` to your HTTPS project URL and `SUPABASE_PUBLISHABLE_KEY` to your `sb_publishable_...` key from the project settings. Do not use a secret or service-role key.
4. Restart the local app and sign in. The token is kept in the tab only; reload or expiration requires signing in again.

Postgres calculates the saved totals and records changes to persisted check-in times and already-set checkout times. The browser preview uses the same rules. Times are entered in Vietnam time (UTC+7) and stored as timestamps with time zone. Enter the next calendar date for a checkout after midnight.

## How the spreadsheet prices a stay

Take the number of whole elapsed hours. Add one hour **only when the leftover time is more than 14 minutes**. That includes the first 14 minutes of a stay: at exactly 14 minutes the room charge is zero. At one billed hour, use the one-hour rate; at two or more, use the first-hour rate plus the additional-hour rate for each remaining billed hour.

| Room | One billed hour | First hour of a longer stay | Each additional billed hour |
| --- | ---: | ---: | ---: |
| Single | 100,000 VND | 100,000 VND | 30,000 VND |
| Double | 130,000 VND | 130,000 VND | 40,000 VND |

Rooms `302` and `402` default to double; other rooms default to single. The default can be overridden. Drinks and other surcharges are added after the room charge. For example, 1h 14m in a single room is 100,000 VND; 1h 15m is 130,000 VND before extras. A blank checkout keeps the stay open without showing a total, and reversed times are rejected.

The overnight and weekend notes in `BangGia` do not show complete rates and are not referenced by either supplied script. This app uses **hourly pricing only**, even for stays that cross midnight.

## Architecture and AI guidance

[`docs/project/hotel-room-rates.md`](docs/project/hotel-room-rates.md) explains the business: the rate card, how a stay is charged with worked examples, and the front-desk workflow ([glossary](docs/project/glossary.md)). [`docs/architecture/overview.md`](docs/architecture/overview.md) explains how the app works, and [`docs/architecture/pricing.architecture.md`](docs/architecture/pricing.architecture.md) explains the pricing rules. AI coding agents start at [`.github/copilot-instructions.md`](.github/copilot-instructions.md) (or `AGENTS.md`). Every change must add an entry to [`docs/architecture/change-log.md`](docs/architecture/change-log.md) explaining what changed and how it affects the architecture.

Run the Node tests with `npm.cmd test`. If you change rates, update both `public/pricing.mjs` and the database functions in `supabase/schema.sql`; an existing database needs a migration that also decides whether to recalculate stored totals.
