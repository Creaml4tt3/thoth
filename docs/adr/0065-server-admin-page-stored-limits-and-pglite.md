# ADR-0065: Server admin page, stored limits and PGlite

- **Status:** Accepted 2026-12-11 (owner decisions below, including the answers to the first drafts)
- **Date:** 2026-12-11
- **Deciders:** owner (an admin page at `/admin`, limits edited there with env variables as defaults only, test PGlite
  before SQLite, a server track that runs in parallel with the app; and on 2026-12-11 after the first draft: changes
  apply without a restart, a backup button in the page, the admin page on by default, no limits by default except
  the three size limits, the hosted demo keeping its trial limits for every account); the details are this ADR's.
- **Builds on:** ADR-0009 (authorization), ADR-0013 and ADR-0014 (sign-in, the hosted trial and its profile, inactive
  accounts), ADR-0023 (share links), ADR-0024 (members and invite links, server pages that sign in through the broker),
  ADR-0025 (deleting workspaces), ADR-0033 (feedback).

## Context

Anyone may host a full Thoth server; the hosted trial is only the owner's demo. Running one today means:

- **Everything is a command.** Users, workspaces, memberships and tokens are made with `node src/cli.ts` inside the
  container. Nothing shows who exists, which tokens are live, or how much storage is used.
- **Limits are fixed at start.** About 20 quotas and rate limits, and five on/off switches, are environment variables
  read once by `loadConfig` (`apps/server/src/config.ts`). Some are baked in when routes register: the Markdown,
  attachment and transfer sizes are Fastify body limits, and the switches decide which routes answer. Changing one
  means editing the compose file and restarting. Neither `compose.yaml` nor `compose.external.yaml` passes any of
  them, so a self-hoster must first learn to add them.
- **No one is in charge of the server.** Roles exist only inside a workspace (owner, manager, editor, viewer). There
  is no account that may manage the server itself.
- **PostgreSQL only.** A self-hoster runs two containers and keeps a database password. The server uses PostgreSQL
  features throughout: `LISTEN/NOTIFY` for change hints, `pg_trgm` for search, advisory locks, `FOR UPDATE`, `jsonb`
  and arrays; 20 migrations are written for it. `db.ts` is built on `pg.Pool`, and `migrate()` takes the pool itself.

The owner asked whether SQLite should be offered. Adding SQLite means a second SQL dialect for about 30 files, every
migration written twice, and a second search engine (FTS5 with its trigram mode for Thai), kept working forever.
**PGlite** is PostgreSQL compiled to WebAssembly that runs inside the Node process and keeps its data in one folder,
so the existing SQL could stay as it is.

**Spike, 2026-12-11** (PGlite 0.6.3, which reports PostgreSQL 19, and `@electric-sql/pglite-socket` 0.3.3, both
Apache-2.0; the unchanged reference server over the socket package):

- Works: all 20 migrations; `pg_trgm`, including Thai text; advisory locks; rollback; the conformance suite 66 of 66
  with `EVENTS=off`; three `kill -9` crashes in the middle of writes reopened with no lost or damaged rows; search
  about 10 ms; server start about 0.2 s.
- Fails through the socket package: transactions from different connections interleave. With the default pool of 10,
  5 parallel writers made 129 of 200 page writes fail with 500 errors ("portal does not exist"); a rerun on
  2026-12-11 gave the same 129. With one connection (`DATABASE_POOL_MAX=1`) and 20 parallel writers: 0 of 200 failed
  in both runs, 100 to 176 writes/s, 95th percentile 157 to 276 ms.
- Fails through the socket package: `NOTIFY` does not reach a `LISTEN` on another connection, so `ChangeHub` gets no
  hints. The conformance SSE checks still passed only because the events route sends the feed head when a stream
  opens. `PGlite.listen()` inside the same process does receive `NOTIFY`, including ones sent from a committed
  transaction.
- `CREATE DATABASE` succeeds but every connection still lands in the same database.

## Decision

### Track

1. **Server work is its own track**, in parallel with the app. It owns `apps/server/**`, the server's compose files
   and Containerfile, `docs/deploy/self-host*` and this ADR. It does not change the desktop app, `packages/app-ui`,
   `crates/` or the release process; the Head of Development thread keeps releases. The server image ships with the
   app's release tags, so work that is not finished stays unmerged or behind a switch that is off by default.

### Admin page

2. **The server serves an admin page at `/admin`**, HTML made by the server like the invite, share and feedback pages
   today. It works from any browser, without the desktop app. It sends a strict Content-Security-Policy, `no-store`
   and `frame-ancestors 'none'`, and every form posts with a CSRF token. It is **on by default** on every server,
   the hosted trial included; `ADMIN_PAGE=off` (environment only) turns it off. While it was being built the default
   was off; it turned on with the backup button, after 0.17.0 (owner, 2026-12-16).
3. **A server-admin flag on accounts** (`users.is_server_admin`, default false). It is separate from workspace roles:
   being a server admin gives no access to page content: the admin page never shows page text or attachments. There are
   two exceptions. The backup (rule 17) holds everything on the server. And an admin can create a personal access
   token for any account (rule 6.4), which reads whatever that account can: the page warns before it is made and
   where it is shown, and the `token.created` audit event names the admin as actor and the account as `userId`.
4. **The first admin.** `node src/cli.ts make-admin --user <id>` sets the flag. When no admin exists, the server also
   writes a one-time setup link to its log at start (single use, expires in 1 hour, stored as a SHA-256 like other
   tokens); opening it while signed in makes that account the admin. Once any admin exists, no setup link is made.
5. **Signing in to the admin page** uses the server's own sign-in (Google, GitHub or OIDC, ADR-0014), coming back to
   the page the way the invite pages do (ADR-0024), or a personal access token pasted once. A server with no sign-in
   provider, which is what the published compose files give, has only the token. Either way the page keeps its own
   short session cookie (HttpOnly, Secure outside loopback, SameSite=Strict); a pasted token is never stored in the
   browser. Requests from a non-admin are 403.
6. **What the page does:**
   1. *Overview:* server version, database kind (PostgreSQL or PGlite), accounts, workspaces, stored attachment bytes,
      which sign-in providers are set.
   2. *Users:* list, create, disable, delete, and grant or remove server admin. The last admin cannot be removed.
      Disabling is new (a `users.disabled_at` column; a disabled account's tokens and sessions stop working).
      Deleting uses the same rules as the inactive-account deletion of ADR-0014.
   3. *Workspaces:* list with member and page counts, create, delete (the same rules and restore window as ADR-0025).
   4. *Tokens:* list by ID, label, owner, created, last used and expiry; revoke; create. A new token is shown once,
      with a copy button, and never again.
   5. *Limits:* see rules 8 to 12.
   6. *Feedback* (ADR-0033) and the existing maintenance tasks.
   7. *Backup:* see rule 17.
7. **Every admin change is written to `audit_events`** with the admin's account ID as `actor_id`. (The CLI's admin
   commands write their events today with no actor; that stays.) Deleting a user or a workspace asks for its name to
   be typed, as the app's own delete does.

### Stored limits

8. **Limits live in a `server_settings` table** (`key text PRIMARY KEY`, `value jsonb`, `updated_at`, `updated_by`).
9. **Order of precedence:** a value saved in the admin page, else the environment variable, else the profile default
   (`THOTH_PROFILE=trial`), else the server default (rule 12). Environment variables are defaults only. "Reset"
   deletes the row, so the default applies again. The page shows where each value comes from.
10. **Which settings are stored:** every quota and rate limit that `loadConfig` reads today (pages, members,
    workspaces and workspace creations per day, attachment and Markdown sizes, transfer size, attachment bytes per
    workspace and in total, accounts, sign-ups per IP, the API rate limits and their window, share and invite links
    and their rates, revision retention, inactive accounts), plus the switches `PUBLIC_SHARE`, `INVITE_LINKS`,
    `WORKSPACE_MANAGEMENT` and `FEEDBACK`. Everything else stays environment-only: what is needed before the database
    opens, what decides how the process runs, and secrets. That includes `DATABASE_URL`, `DATABASE_POOL_MAX`,
    `MIGRATE_ON_START`, `THOTH_PROFILE`, `HOST`, `PORT`, `LOG_LEVEL`, `EVENTS`, `ADMIN_PAGE`, `BLOB_STORE`,
    `BLOB_DIR`, `PUBLIC_URL`, `TRUST_PROXY`, `CORS_ORIGINS`, `CRON_SECRET`, `WEB_REDIRECT_URIS`, the sign-in
    lifetimes, and every sign-in client ID and secret.
11. **Every stored setting applies without a restart.** A saved value goes through the same parser as its environment
    variable, so a bad value is refused in the form with the variable's own rule, and never stops the server. Code
    reads the current settings per request instead of a copy taken at start; each server instance re-reads
    `server_settings` at most every 30 s and at once after its own save, so a change reaches every instance within
    30 s and no request is dropped. Advertised limits and capabilities (`GET /capabilities`) follow. This needs two
    changes to how routes are built today:
    1. *Sizes.* Each upload route registers with the largest size its variable allows as its Fastify `bodyLimit`
       (the fixed outer bound), and a `preParsing` hook counts the bytes as they arrive and stops the request with 413
       as soon as it passes the current limit. A request already over the limit by its `Content-Length` is refused
       before any byte is read. Memory use stays bounded by the current limit, not the outer bound.
    2. *Switches.* The routes of `public-share`, `invite-links`, `workspace-management` and `feedback` are always
       registered and check the current switch per request, answering as they do today when the feature is off. A
       client that read `/capabilities` before the change finds out at its next call or its next capabilities read.
12. **No limits by default.** Without `THOTH_PROFILE=trial`, no quota or rate limit applies until an admin or an
    environment variable sets one. Most of them are already unset by default; the change is the invite pages and
    joins per client IP, which ADR-0024 set to 60 and 20 per window and which become unlimited too. An existing
    server that relied on those defaults keeps them only by setting `INVITE_OPENS_PER_IP` and
    `INVITE_ACCEPTS_PER_IP`; the release notes say so. The trial profile keeps every limit it has: it runs on a free
    database that must stay small. The three size limits are the exception and keep today's defaults (1 MiB of
    Markdown, 25 MiB per attachment, 32 MiB per transfer): request bodies are held in memory, so an unlimited size
    would let one signed-in account make a small server hold a 1 GiB upload and stop it. An admin can raise them at
    once, up to the largest the parsers allow (64 MiB, 1 GiB, 1 GiB).
    - *The hosted demo* runs with `THOTH_PROFILE=trial`, so every account there has the trial limits by default,
      exactly as today. The admin page is on there too (rule 2), so the owner can change the demo's limits from the
      page; a value saved there wins over the trial profile, as on any server (rule 9).

### PGlite

13. **A second database kind.** `DATABASE_URL=pglite:///data/db` runs PGlite inside the server process with its data in
    that folder; `postgres://` keeps working unchanged (`loadConfig` accepts only `postgres://` today). `pg_trgm` is
    loaded as a PGlite extension (`@electric-sql/pglite/contrib/pg_trgm`).
14. **In process, one connection.** PGlite sits behind the existing `Database` and `Queryable` interfaces in
    `apps/server/src/db.ts`; route code does not change. Queries and transactions are serialized through one session:
    `tx()` holds it from `BEGIN` to `COMMIT`. Results keep the shape route code expects (`rowCount`, `bigint` as a
    plain number). `migrate()` moves from `pg.Pool` to `Database`, and the `pool` field leaves the interface. The
    socket package is not used.
15. **Change hints in process.** With PGlite, `ChangeHub` subscribes through `PGlite.listen()` instead of a `LISTEN`
    connection. The `NOTIFY` trigger of migration 005 stays unchanged.
16. **One process only.** A PGlite server refuses to start if its data folder is held by another process (a lock
    file next to the folder, `<folder>.lock`). Several instances, serverless hosting and the hosted trial need
    PostgreSQL. The `migrate` command and the other CLI commands open the same folder, so they run while the server
    is stopped, or the server applies migrations at start (`MIGRATE_ON_START`, on by default).
17. **Backup from the page.** The admin page has a "Download backup" button; a CLI command makes the same file for
    scripts and cron. The file is one `.tar.gz` with the database and, with `BLOB_STORE=fs`, the attachments folder,
    so one file restores the whole server. With PGlite the database part comes from `dumpDataDir()`; it holds the
    single connection while it runs, so writes wait for those seconds. With PostgreSQL the page shows the `pg_dump`
    command to run instead, because the server image has no `pg_dump` (open question). The backup holds every
    workspace's pages, so the button asks the admin to sign in again if their admin session is older than
    5 minutes, and each download is written to `audit_events`. Restore is not in the page: replacing a live
    database from a browser is too easy to get wrong. A CLI command restores the file into an empty data folder
    while the server is stopped (`loadDataDir`), and `docs/deploy/self-host.md` documents it.
    *As built:* the file is a gzipped tar of `thoth-backup.json` (format, server version, whether attachments are in
    it), `db.tar` (the uncompressed `dumpDataDir`) and `blobs/aa/bb/<sha256>` (`apps/server/src/backup.ts`); the page
    streams it, so attachments are never held in memory. `restore --into <folder> --blobs-into <folder>` checks the
    gzip end and each attachment's SHA-256 and moves both folders in only when everything is whole. It also reads the
    0.17.0 file (the gzipped data folder alone). The audit event is `backup.downloaded` when the whole file was sent, `backup.failed` when it broke off or the browser went away. While a restore moves files in, `.thoth-restore-incomplete` in the data folder keeps a server from starting on it. A blob released by
    maintenance between the dump and the copy is missing from the file (a `shortcut:` in the code).
18. **The published compose file offers both.** The default stays PostgreSQL; a second file, `compose.pglite.yaml`,
    runs one container with one volume and no password.
19. **Tests run on both.** The `test-db` suite runs against PostgreSQL and against PGlite. With PGlite, each test file
    uses its own instance in a temporary folder, because separate databases in one instance are not real. Tests of
    PostgreSQL-only behavior (for example `edges.test.ts` ending backends with `pg_terminate_backend`) stay
    PostgreSQL-only.
20. **Every migration runs on both.** The hosted trial is PostgreSQL, so a migration that works only on PGlite is never
    written. Both test runs apply every migration from an empty database, and each new migration is applied to the
    demo database before merging, as `docs/deploy/release.md` requires.

## Consequences

- Positive: a self-hoster manages users, tokens and limits from a browser, changes any stored setting without a
  restart or a dropped request, and downloads a whole-server backup with one button.
- Positive: the smallest self-hosted server is one container and one folder, with no password, and runs the same SQL
  as PostgreSQL, so there is one dialect and one set of migrations.
- Positive: the admin role is separate from content access, so the admin page never shows a workspace's content. An
  admin who creates a token for another account can read what that account reads; that is warned about and audited
  (rule 3).
- Negative: PGlite writes one at a time. That suits a household or small team, not hundreds of people writing at once;
  `self-host.md` says so and points larger servers to PostgreSQL.
- Negative: PGlite is a 0.x release and runs PostgreSQL 19 while the published PostgreSQL image is 18. Moving data
  between the two kinds needs a dump and restore, which is not built yet.
- Negative: two database kinds double the server test run. CI keeps the PGlite run within the current time budget,
  or the Head of Development thread is asked first.
- Negative: a server admin who is not the host operator can read every workspace through the backup. Re-sign-in and
  the audit event make that visible, not impossible; an operator who does not want it sets `ADMIN_PAGE=off` or makes
  only themselves admin.
- Negative: with no limits by default, one account on an open server can fill the disk or send requests as fast as it
  likes until an admin sets a limit. `self-host.md` says which limits to set before opening sign-up to strangers.
- Negative: an admin page is a new attack surface on every self-hosted server. Rules 2 to 5, 7 and 17 are what keep it
  small.
- Follow-up, in this order: `pglite` in `db.ts`, `migrate.ts` and `changes.ts`, with the `test-db` suite on both
  kinds; migration 021 (`server_settings`), live settings (per-request reads, size checks while the body arrives,
  always-registered switch routes) and no limits by default; migration 022 (`users.is_server_admin`,
  `users.disabled_at`, `admin_setup_tokens`), `make-admin` and the setup link; the `/admin` routes and HTML; backup
  (button and CLI) and restore (CLI); `compose.pglite.yaml`; `self-host.md` in English and Thai. Each step is its
  own pull request and follows rule 20.

## Alternatives considered

- **SQLite.** One file and a familiar tool, but a second dialect, every migration twice, and FTS5 for search. Choose it
  instead if PGlite turns out unreliable under real use or stays without a stable release for too long.
- **PGlite through `pglite-socket`.** No change to `db.ts`, but it needs `DATABASE_POOL_MAX=1` to be safe and loses
  change hints across connections (the spike above). In process is the same work and has neither problem.
- **The admin UI inside the desktop app** (Settings → Servers). Needs the app and a release for every server change;
  the owner chose a page served by the server.
- **Read-only limits in the page, changed only by environment.** Simpler, but the owner wants them editable.
- **Size limits and switches applied at the next start.** Less code (routes stay as they are), but needs a restart;
  the owner asked for changes without downtime.
- **Restore from the page.** Convenient, but a wrong click replaces a live database; restore stays a CLI step.
- **Environment variables win over saved values.** Predictable for container setups, but then the page could not
  change what a self-hoster set once; the owner chose env as defaults only.

## Spec references

Section 2 (open protocol, reference server), 8 (server API: advertised limits keep their shape), 11 (deployment, rate
limits), 12 (secrets, abuse).

## Open questions

- **Server version and releases.** Whether server changes ship only with app releases or the server image gets its
  own version. Blocks nothing; the Head of Development decides.
- **Moving between PostgreSQL and PGlite.** A dump-and-restore command. Blocks nothing in this ADR; needed before a
  PGlite user can grow into PostgreSQL.
- **`pg_dump` in the server image.** Adding the PostgreSQL client (Alpine `postgresql18-client`) would let the
  backup button work with PostgreSQL too, at the cost of a larger image. Blocks nothing; PGlite backups work without
  it.
