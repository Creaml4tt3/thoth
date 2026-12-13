# Hosting your own Thoth server

<!-- repo-only:start -->
**English** · [ภาษาไทย](self-host.th.md)
<!-- repo-only:end -->

A Thoth server holds the shared workspaces. The desktop app works without one; you need a server only to work with
others. It is one container (Node.js 24) and a database: PostgreSQL 14 or newer, or PGlite, which is PostgreSQL
running inside the server process with its data in a folder. Every setting is listed in
[`apps/server/README.md`](../../apps/server/README.md).

Docker and Podman both work. Every command below says `docker compose`; with Podman, type `podman compose`.

## Choose a setup

| You have | Use | Sign-in |
| --- | --- | --- |
| A household or a small team, and you want the least to look after | [`compose.pglite.yaml`](../../compose.pglite.yaml): one container, one volume, no database password | Access tokens from the admin CLI, or any provider below |
| A team, or you want to grow later | [`compose.yaml`](../../compose.yaml): the server and its own PostgreSQL | Access tokens from the admin CLI, or any provider below |
| Your own PostgreSQL (managed or not) and an OpenID Connect provider | [`compose.external.yaml`](../../compose.external.yaml): the server alone | Your provider (Keycloak, Authentik, Zitadel, Entra ID...), Google or GitHub |
| A Node.js host and no containers | `node apps/server/src/main.ts` from a checkout | Same as above |

## The container image

`ghcr.io/creaml4tt3/thoth-server`, for `linux/amd64` and `linux/arm64`, published with every release:

| Tag | Follows |
| --- | --- |
| `0.2.7` | That release only. Best for production: you choose when to move. |
| `0.2` | The newest release of 0.2. |
| `latest` | The newest release. The default in the compose files. |

Set `THOTH_VERSION=0.2.7` (in your shell or in a `.env` file next to the compose file) to pin one. From a checkout,
`docker compose up --build -d` builds the image from the source instead.

### PGlite or PostgreSQL?

| | PGlite (`compose.pglite.yaml`) | PostgreSQL (`compose.yaml`, `compose.external.yaml`) |
| --- | --- | --- |
| Runs | inside the server process; `DATABASE_URL=pglite:///data/db` | as its own server |
| Looks after | one volume | a database, its password and its volume |
| Writes | one at a time | many at once |
| Server instances | exactly one per data folder | as many as you like |
| Backup | `node src/cli.ts backup` (below) | `pg_dump` |
| Good for | a household or a small team | a larger team, several instances, managed databases |

The SQL and the migrations are the same for both. **One process per PGlite folder:** the server holds the folder
with a lock file next to it (`/data/db.lock`), and a second server, or a CLI command, refuses to open it while the
first one runs (`the PGlite data folder is in use by process ...`). So every CLI command that opens the database
(`migrate`, `create-user`, `make-admin`, `backup`...) runs while the server is stopped, as below. Moving data
between PGlite and PostgreSQL needs a dump and restore that is not built yet: choose before you have data.

## Option 0: one container with PGlite

No checkout needed:

```sh
mkdir thoth && cd thoth
curl -fsSLO https://raw.githubusercontent.com/Creaml4tt3/thoth/main/compose.pglite.yaml
docker compose -f compose.pglite.yaml up -d
curl http://127.0.0.1:8080/api/v1/capabilities      # the server answers
```

The database, its lock file and the attachments are all in the `data` volume (`/data`). To create users and tokens
from the CLI, stop the server, run the command in a one-off container, and start it again:

```sh
docker compose -f compose.pglite.yaml stop server
docker compose -f compose.pglite.yaml run --rm server node src/cli.ts create-user --name "Ada"   # prints the user ID
docker compose -f compose.pglite.yaml up -d
```

Or turn on the admin page (below) and do it from a browser while the server runs. The other commands are the same
as in Option 1, with `-f compose.pglite.yaml` and `run --rm` instead of `exec`.

## Option 1: the server and its database

No checkout needed:

```sh
mkdir thoth && cd thoth
curl -fsSLO https://raw.githubusercontent.com/Creaml4tt3/thoth/main/compose.yaml
printf 'THOTH_DB_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .env && chmod 600 .env   # keep this file: the database is created with it
docker compose up -d
curl http://127.0.0.1:8080/api/v1/capabilities      # the server answers
```

Then create a user, a workspace and an access token:

```sh
docker compose exec server node src/cli.ts create-user --name "Ada"                 # prints the user ID
docker compose exec server node src/cli.ts create-workspace --name "Team"           # prints the workspace ID
docker compose exec server node src/cli.ts add-member --workspace <workspace-id> --user <user-id> --role owner
docker compose exec server node src/cli.ts create-token --user <user-id> --out /data/ada.token
docker compose cp server:/data/ada.token ./ada.token                                # give it to Ada privately
```

In the desktop app: **Settings → Servers → Add server**, the server's address, and the token. To let people sign
in with an account instead, add the sign-in settings from Option 2 to the `server` service's `environment:`.

## Option 2: your PostgreSQL and your sign-in provider

```sh
mkdir thoth && cd thoth
curl -fsSLO https://raw.githubusercontent.com/Creaml4tt3/thoth/main/compose.external.yaml
curl -fsSL https://raw.githubusercontent.com/Creaml4tt3/thoth/main/server.env.example -o server.env
chmod 600 server.env      # it holds the database password and the client secret
# edit server.env: DATABASE_URL, PUBLIC_URL, OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET
docker compose -f compose.external.yaml up -d
```

- **The database.** On its first start the server creates its tables and runs `CREATE EXTENSION pg_trgm` (search
  uses it). The user in `DATABASE_URL` needs that right, or an administrator runs the statement once. Add
  `?sslmode=require` for a managed database.
- **Your provider.** Create a confidential client (authorization code flow) and register the redirect URI
  `https://<PUBLIC_URL>/auth/callback/oidc`. Google and GitHub use `/auth/callback/google` and `/auth/callback/github`.
  The issuer must be `https`.
- **Accounts.** Anyone your provider lets sign in gets an account; a workspace owner then adds them to a workspace,
  or sends an invite link from the app.
- **A connection pooler** (PgBouncer, a `-pooler` host): set `MIGRATE_ON_START=false`, migrate once with a direct
  URL (`docker compose -f compose.external.yaml run --rm -e DATABASE_URL=<direct url> server node src/cli.ts migrate`),
  and keep `DATABASE_POOL_MAX` small.

Without containers: `pnpm install --prod --filter @thoth/server...` in a checkout, export the same variables, then
`node apps/server/src/main.ts`.

## HTTPS

The server speaks plain HTTP on `127.0.0.1:8080`. Put a reverse proxy in front of it, and set:

- `PUBLIC_URL=https://thoth.example.org`, the address people use. Share and invite links, sign-in and the admin
  page's cookies and form checks are built from it.
- `TRUST_PROXY=true`, so the per-IP limits see the real client, and the admin page trusts the proxy's
  `X-Forwarded-Proto: https` for its cookies. Set it only when a proxy you run is the only way in.

With `compose.pglite.yaml`, set `THOTH_PUBLIC_URL` in `.env` instead; it is passed on as `PUBLIC_URL`. Live updates use server-sent events; the server already sends
`X-Accel-Buffering: no` for nginx. With [Caddy](https://caddyserver.com), which gets the certificate itself:

```caddyfile
thoth.example.org {
	reverse_proxy 127.0.0.1:8080
}
```

With nginx, also set `proxy_buffering off;` and `proxy_read_timeout 1h;` for `/api/v1/workspaces/*/events` (or the whole site).

## The admin page

`/admin` is a page for server admins: users (create, disable, delete, make admin), workspaces, access tokens,
limits that apply without a restart, feedback and maintenance. Being a server admin gives no access to workspace
content, and the page never shows page text or attachments. One exception: an admin can create an access token
for another account, which can read whatever that account can. The page warns about it, and the audit log records
which admin made it for whom.

It is off by default for now. Turn it on with `ADMIN_PAGE=on` in the server's environment (with
`compose.pglite.yaml`, `THOTH_ADMIN_PAGE=on` in `.env`) and restart. Behind a proxy, set `PUBLIC_URL` first
(see HTTPS).

**The first admin**, either way:

- **The setup link.** While no account is a server admin, the server writes a one-time link to its log at start, at
  `warn` level: `docker compose logs server | grep "admin setup link"`. Open it within an hour and sign in, or
  paste an access token of the account that should be admin. It works once; a restart makes a new one while there
  is still no admin.
- **The CLI.** `node src/cli.ts make-admin --user <user-id>` (with PGlite, while the server is stopped:
  `docker compose -f compose.pglite.yaml run --rm server node src/cli.ts make-admin --user <user-id>`).
  `remove-admin` takes it away; the last admin cannot be removed.

Sign in at `https://<your server>/admin` with a sign-in provider or a pasted access token. The admin session lasts
an hour and stays in the browser only as a cookie.

## Maintenance

Prunes old revisions (only with `REVISION_RETENTION_DAYS`), purges workspaces deleted more than 30 days ago,
deletes accounts with no sign-in for `INACTIVE_ACCOUNT_DAYS` days with the workspaces they alone own (only when set;
off by default), deletes feedback older than 90 days, and clears expired sign-in and rate-limit rows. Nothing runs it on its own; schedule it daily, for example with cron:

```sh
15 3 * * *  cd /srv/thoth && docker compose exec -T server node src/cli.ts maintenance
```

## Backups

Two things hold data: the database, and the `blobs` volume (attachments; not used with `BLOB_STORE=postgres`).

```sh
# Back up (Option 1; with your own database, use your provider's backups or pg_dump against it)
docker compose exec -T postgres pg_dump -U thoth -Fc thoth > thoth-$(date +%F).dump
docker compose exec -T server tar -C /data -cz blobs > blobs-$(date +%F).tar.gz

# Restore into a fresh install, before anyone uses it
docker compose up -d postgres
docker compose exec -T postgres pg_restore -U thoth -d thoth --clean --if-exists < thoth-2026-10-29.dump
docker compose up -d server
docker compose exec -T server tar -C /data -xz < blobs-2026-10-29.tar.gz
```

Attachments are stored by content hash, so a blobs backup taken after the database backup is always complete.

**With PGlite** (`compose.pglite.yaml`), `backup` writes the whole database as one `.tar.gz` (mode 0600). It holds
every workspace, so keep it as safe as the server. Stop the server for it; the folder is locked while it runs:

```sh
docker compose -f compose.pglite.yaml stop server
docker compose -f compose.pglite.yaml run --rm server node src/cli.ts backup --out /data/thoth-$(date +%F).tar.gz
docker compose -f compose.pglite.yaml run --rm server tar -C /data -cz blobs > blobs-$(date +%F).tar.gz
docker compose -f compose.pglite.yaml up -d
docker compose -f compose.pglite.yaml cp server:/data/thoth-$(date +%F).tar.gz .   # then delete it from /data
```

`restore` makes a new data folder from a backup; it refuses a folder that is not empty. Restore next to the old
folder, then point the server at the new one:

```sh
docker compose -f compose.pglite.yaml stop server
docker compose -f compose.pglite.yaml cp thoth-2026-12-13.tar.gz server:/data/
docker compose -f compose.pglite.yaml run --rm server node src/cli.ts restore --from /data/thoth-2026-12-13.tar.gz --into /data/db-restored
docker compose -f compose.pglite.yaml run --rm server sh -c 'mv /data/db /data/db-old && mv /data/db-restored /data/db'
docker compose -f compose.pglite.yaml run --rm -T server tar -C /data -xz < blobs-2026-12-13.tar.gz
docker compose -f compose.pglite.yaml up -d
```

Delete `/data/db-old` once the restored server works.

## Upgrades

Read the [changelog](../../CHANGELOG.md), back up, then:

```sh
docker compose pull && docker compose up -d     # add -f compose.external.yaml for Option 2
```

The server applies new database migrations at start (all so far are additive). With `MIGRATE_ON_START=false`, run
`node src/cli.ts migrate` with the direct URL first. A pinned `THOTH_VERSION` moves only when you change it.

**More than one server instance** (PostgreSQL only): migrate first, then replace **every** instance with the new
version, and only then rely on what the release adds. An instance still on the old version does not know the new
rules: for example, an account an admin disabled could still use its tokens there. Do not leave old and new
instances serving side by side.

Some updates also ask you to run a command once after the migration; `migrate` prints a hint when one applies. From
0.7.0, `node src/cli.ts backfill-tags` fills in the tags and dates of pages written earlier, for workspace Timelines
(`docker compose exec server node src/cli.ts backfill-tags`; safe to repeat and to run while the server is serving).

## A web client for your server

The web app on thothnotes.com talks only to the demo server. To serve one for yours, build it with your server's
address and serve `apps/web/dist` under `/app/` on your site:

```sh
VITE_DEFAULT_SERVER=https://thoth.example.org pnpm --filter @thoth/web build
```

Then set `WEB_REDIRECT_URIS=https://<your site>/app/callback` and `CORS_ORIGINS=https://<your site>` on the server.

## Security

- `server.env` and `.env` hold secrets: keep them `chmod 600` and out of git (the repository ignores `server.env`).
- The compose files publish the server on `127.0.0.1` only, and the bundled PostgreSQL not at all.
- The container runs as the unprivileged `node` user.
- Report a security problem to security@thothnotes.com ([`SECURITY.md`](../../SECURITY.md)), not in an issue.
