# Wrappy

Wish lists you can share without spoiling the surprise, plus Secret Santa.

SvelteKit (Svelte 5) · Bun · MariaDB + Drizzle · Better Auth (email codes + passkeys).
UI follows the "Notebook" design in `design/` — see `design/DESIGN.md`.

## Develop

```sh
cp .env.example .env
bun install          # also points git at .githooks (version bump prompt on main)
bun run db:up        # MariaDB on :3313, Mailpit on :8028
bun run db:migrate
bun run dev          # http://localhost:5182
```

Sign-in codes land in Mailpit at http://localhost:8028.

## Test

```sh
bun run test         # unit + database tests (needs `bun run db:up`)
bun run test:unit    # pure logic only, no database
bun run test:db      # server code, routes and form actions against MariaDB
bun run test:e2e     # browser tests (Playwright); first time: bunx playwright install chromium
```

- **Unit** tests (`src/**/*.test.ts`) cover parsing, formatting, URL safety, email rendering and hooks.
- **Database** tests (`*.db.test.ts`, in `src/lib/server/` and `tests/routes/`) call loads, form actions and
  endpoints directly. They run against a separate `<DB_NAME>_test` database, created and migrated
  automatically (using `DB_ROOT_PASSWORD`). Rows are uniquely named, so the database is kept between
  runs; set `TEST_DB_RESET=1` to rebuild it. Helpers live in `tests/helpers/`.
- **Browser** tests (`tests/e2e/`) start a dev server on :5183 against the test database and read
  sign-in codes from Mailpit.

### CI

GitHub Actions (`.github/workflows/ci.yml`) runs on every push to `main` and every pull request:
type check + production build, unit + database tests, and browser tests, each against MariaDB
(and Mailpit for the browser tests) set up as in `docker-compose.yml` with `.env.example`.
Traces from failed browser tests (including ones that passed on a retry) are kept as a `playwright-traces` artifact for a week.
Coolify deploys `main` on push without waiting for CI, so fix a red run straight away.

## Database

Edit `src/lib/server/db/app.schema.ts`, then `bun run db:generate` and `bun run db:migrate`.
Production applies `drizzle/` migrations on boot (`scripts/migrate.js`).

## Deploy

Coolify, built from the `Dockerfile`. Domain: wrappy.gift.
Set `DATABASE_URL`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `RESEND_API_KEY`, `EMAIL_FROM` and the `R2_*` vars.

The app is stateless, so you can run as many instances as you like behind a load balancer:
sessions, OTPs, passkey challenges and rate limits all live in MariaDB, and images in R2
(production won't start without R2 unless `ALLOW_LOCAL_UPLOADS=true`). Every instance runs
migrations on start; a database lock makes them take turns. Point health checks at `/healthz`,
and size `DB_POOL_SIZE` so instances × pool stays under MariaDB's `max_connections`.
`/version` returns the running version and, when Coolify passed `SOURCE_COMMIT` to the build, its
commit: `{ "version": "1.0.0", "commit": "…" }`.
`/healthz` is a [@devotion/monitor](https://github.com/devotion-software/monitor) endpoint: anyone gets
`{ "ok": true, "status": "ok" }` (503 when the database is unreachable), and the devotion.software admin
monitor, sending `Authorization: Bearer $MONITOR_TOKEN`, also gets the version, commit, uptime and db
check. Set `MONITOR_TOKEN` (`openssl rand -hex 32`) and paste the same value into Wrappy's "Health
token" in the admin monitor.

### Notifications

People can turn on phone and desktop notifications for each device on their account page
(`src/lib/server/push.ts`). They hear when a list is shared with them, when names are drawn in a
Secret Santa, and when their Santa (or the person they're buying for) sends a note. Items added to
lists they can see come as one notification per hourly round, using What's new's own rules. The wording
never includes what a note says, who anyone is buying for, or anything about reservations, because
notifications can show on a locked screen.

To switch it on, run `bunx web-push generate-vapid-keys` once and set `VAPID_PUBLIC_KEY`,
`VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` (a `mailto:` address) in Coolify. Keep the same keys for good:
new ones stop every existing subscription working. On iPhone and iPad, notifications only work once
Wrappy has been added to the home screen.

### Error reporting

Errors always go to the container's logs. To have them sent to Sentry too, create a project there
(the free plan is plenty), copy its DSN and set `SENTRY_DSN` in Coolify. That covers unexpected
server errors (`handleError` in `src/hooks.server.ts`) and failures in the hourly reminder and
price-check runs (`src/lib/server/errors.ts`). Events carry the route pattern and user id, never the
URL, an email address or a name. The same error is sent at most once a minute per instance. If Coolify
sets `SOURCE_COMMIT`, it is used as the release.

### Reminder emails

Every instance runs `src/lib/server/reminders.ts` hourly (a MariaDB lock lets one do the work, and
`reminder_sent` makes each email go out once):

- people who can see a list get a nudge 14 and 3 days before its date, if they haven't claimed anything;
- anyone who said "I'll get it" two weeks ago and hasn't marked it bought gets one reminder;
- Secret Santa givers get a reminder a week before the swap;
- price drops: each run re-reads up to 40 shop links (one per shop, each at most daily) for items still
  wanted on a live list, keeps a price history, and on a drop of 5% or more emails whoever reserved it
  and, while it's unclaimed, people who can see it (`src/lib/server/priceWatch.ts`, `PRICE_ALERTS=off`
  turns it off).

Owners never get emails about their own lists. Each email has an unsubscribe link, and people pick
which reminders they want on their account page. Set `REMINDERS=off` to stop them, or `REMINDERS=on`
to try them in dev (`REMINDER_INTERVAL_MINUTES` changes how often it checks).
