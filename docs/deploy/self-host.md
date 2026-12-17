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
| Backup | one file: **Download backup** in the admin page, or `node src/cli.ts backup` | `pg_dump` |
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
as in Option 1, in that pattern: `stop server`, then `-f compose.pglite.yaml run --rm server` instead of
`exec server`, then `up -d`.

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
  URL (below), and keep `DATABASE_POOL_MAX` small. Read the URL at a prompt so that it stays out of your shell
  history; `-e DATABASE_URL` without a value passes it on from there:

  ```sh
  read -rs DATABASE_URL && export DATABASE_URL      # paste the direct URL; it is not shown
  docker compose -f compose.external.yaml run --rm -e DATABASE_URL server node src/cli.ts migrate
  unset DATABASE_URL
  ```

Without containers: `pnpm install --prod --filter @thoth/server...` in a checkout, export the same variables, then
`node apps/server/src/main.ts`.

## HTTPS

The server speaks plain HTTP on `127.0.0.1:8080`. Put a reverse proxy in front of it, and set:

- `PUBLIC_URL=https://thoth.example.org`, the address people use. Share and invite links, sign-in and the admin
  page's cookies and form checks are built from it.
- `TRUST_PROXY=true`, so the per-IP limits see the real client, and the admin page trusts the proxy's
  `X-Forwarded-Proto: https` for its cookies. Set it only when a proxy you run is the only way in.

With `compose.yaml` or `compose.pglite.yaml`, put them in the `.env` file next to it as `THOTH_PUBLIC_URL` and
`THOTH_TRUST_PROXY`; they are passed on as `PUBLIC_URL` and `TRUST_PROXY`. With `compose.external.yaml`, they go
in `server.env`. Apply a change with `docker compose up -d` (add your `-f` file), which recreates the container;
`restart` keeps the old environment.

Live updates use server-sent events; the server already sends `X-Accel-Buffering: no` for nginx. With
[Caddy](https://caddyserver.com), which gets the certificate itself and sends `X-Forwarded-Proto` and
`X-Forwarded-For` on its own:

```caddyfile
thoth.example.org {
	reverse_proxy 127.0.0.1:8080
}
```

With nginx, send the headers yourself, and keep live updates open:

```nginx
location / {
	proxy_pass http://127.0.0.1:8080;
	proxy_set_header Host $host;
	proxy_set_header X-Forwarded-Proto $scheme;
	proxy_set_header X-Forwarded-For $remote_addr;   # the client, not a list the client could add to
	proxy_buffering off;
	proxy_read_timeout 1h;
}
```

## The admin page

`/admin` is a page for server admins: users (create, disable, delete, make admin), workspaces, access tokens,
limits that apply without a restart, feedback, maintenance and backup. Being a server admin gives no access to
workspace content, and the page never shows page text or attachments. Two exceptions: the backup holds every
workspace, and an admin can create an access token for another account, which can read whatever that account
can. The page warns about the token, and the audit log records each backup download and which admin made a token
for whom.

It is on by default. To turn it off, set `ADMIN_PAGE=off` in the server's environment: with `compose.yaml` or
`compose.pglite.yaml`, `THOTH_ADMIN_PAGE=off` in `.env`; with `compose.external.yaml`, `ADMIN_PAGE=off` in
`server.env`. Then `docker compose up -d` (with your `-f` file). Every `/admin` address is then a plain 404. Behind
a proxy, set `PUBLIC_URL` (see HTTPS). Over plain HTTP the page works only on `127.0.0.1` or `localhost`; from any
other address it asks for HTTPS.

**The first admin**, either way:

- **The setup link.** While no account is a server admin, the server writes a one-time link to its log at start, at
  `warn` level: `docker compose -f compose.pglite.yaml logs server | grep "admin setup link"` (or your compose file). Open it within an hour and sign in, or
  paste an access token of the account that should be admin. It works once; a restart makes a new one while there
  is still no admin. Like the admin page, it works over HTTPS, or over plain HTTP only on `127.0.0.1` or `localhost`.
  Whoever can read the server's log can use the link, so treat the log as private while there is no admin.
- **The CLI.** With PostgreSQL, `docker compose exec server node src/cli.ts make-admin --user <user-id>`. With
  PGlite, stop the server first, then
  `docker compose -f compose.pglite.yaml run --rm server node src/cli.ts make-admin --user <user-id>` and `up -d`.
  `remove-admin` takes it away; the last admin cannot be removed. On a serverless host there is no setup link, so
  the CLI is the only way.

**Upgrading a server that has no admin yet:** the admin page is on by default from this release, so the first start
after the upgrade writes a setup link to the log, and anyone who can read that log can make an account the server
admin within the hour. Before you upgrade, make your own account the admin with `make-admin` (above), or set
`ADMIN_PAGE=off` first and turn it on once you have.

Sign in at `https://<your server>/admin` with a sign-in provider or a pasted access token. The admin session lasts
an hour and stays in the browser only as a cookie.

## Maintenance

Prunes old revisions (only with `REVISION_RETENTION_DAYS`), purges workspaces deleted more than 30 days ago,
deletes accounts with no sign-in for `INACTIVE_ACCOUNT_DAYS` days with the workspaces they alone own (only when set;
off by default), deletes feedback older than 90 days, and clears expired sign-in and rate-limit rows. Nothing runs it on its own; schedule it daily, for example with cron:

```sh
# PostgreSQL: runs next to the live server
15 3 * * *  cd /srv/thoth && docker compose exec -T server node src/cli.ts maintenance
```

With PGlite, the CLI cannot open the folder while the server runs. Run it from the admin page instead
(**Maintenance → Run maintenance**), or stop the server for it:

```sh
15 3 * * *  cd /srv/thoth && docker compose -f compose.pglite.yaml stop server && docker compose -f compose.pglite.yaml run --rm -T server node src/cli.ts maintenance; docker compose -f compose.pglite.yaml up -d
```

## Backups

Two things hold data: the database, and the `blobs` volume (attachments; not used with `BLOB_STORE=postgres`).

Backups hold every workspace, so keep them as safe as the server. The recipes below make them private to you
(`umask 077`) and write each run into its own folder, which gets its final name only once every part is complete.

```sh
# Back up (Option 1; with your own database, use your provider's backups or pg_dump against it)
umask 077; b=thoth-$(date +%F-%H%M%S); mkdir "$b.partial"
docker compose exec -T postgres pg_dump -U thoth -Fc thoth > "$b.partial/thoth.dump" &&
docker compose exec -T server tar -C /data -cz blobs > "$b.partial/blobs.tar.gz" &&
mv "$b.partial" "$b"

# Restore into a fresh install, before anyone uses it (b= the backup folder)
docker compose up -d postgres
docker compose exec -T postgres pg_restore -U thoth -d thoth --clean --if-exists < "$b/thoth.dump"
docker compose up -d server
docker compose exec -T server tar -C /data -xz < "$b/blobs.tar.gz"
```

Attachments are stored by content hash, so a blobs backup taken after the database backup is always complete.

**With PGlite** (`compose.pglite.yaml`), a backup is one `.tar.gz` file with the database and every attachment.
The easy way: **Backup → Download backup** in the admin page, while the server runs. It asks you to sign in again
when your admin session is more than 5 minutes old, and changes on the server wait for the few seconds the database
part takes. The server holds the database part in memory until the download ends, so it needs free memory about
twice the size of its data folder (`docker compose -f compose.pglite.yaml exec server du -sh /data/db`), and one backup
runs at a time: a second is refused until the first has finished. Restoring needs the same. A backup fails, rather
than leaving anything out, when an attachment the database names is missing from the attachments folder. For a
script or cron, the CLI writes the same file; stop the server for it, since the folder is locked
while the server runs. The file is written inside a one-off container and streamed out, so nothing is left in the
volume:

```sh
umask 077; f=thoth-$(date +%F-%H%M%S).tar.gz
docker compose -f compose.pglite.yaml stop server
docker compose -f compose.pglite.yaml run --rm -T server sh -c 'node src/cli.ts backup --out /tmp/backup.tar.gz >&2 && cat /tmp/backup.tar.gz' > "$f.partial" &&
mv "$f.partial" "$f"
docker compose -f compose.pglite.yaml up -d
```

Check that `$f` exists (not `$f.partial`) before you rely on it. To restore, stream the file into a one-off
container. It unpacks the database and the attachments into new folders, checks them (every attachment the database
names must be in the file), then swaps them in. This works on a fresh install too: create the volume with `up -d`
once, then stop it.

```sh
f=thoth-2026-12-16-031500.tar.gz        # the backup file
docker compose -f compose.pglite.yaml stop server &&
docker compose -f compose.pglite.yaml run --rm -T server sh -ec '
  for d in db-old blobs-old db-new blobs-new; do if [ -e /data/$d ]; then echo "/data/$d is left from an earlier restore; see the guide" >&2; exit 1; fi; done
  cat > /tmp/backup.tar.gz
  node src/cli.ts restore --from /tmp/backup.tar.gz --into /data/db-new --blobs-into /data/blobs-new
  touch /data/db-new/.thoth-restore-incomplete
  mkdir -p /data/db /data/blobs
  # The swap: the old folders aside, then the new ones in. If a step fails, every move done is put back.
  if mv -T /data/db /data/db-old && mv -T /data/blobs /data/blobs-old && mv -T /data/db-new /data/db && mv -T /data/blobs-new /data/blobs; then
    rm /data/db/.thoth-restore-incomplete
  else
    echo "the swap failed; putting back what it moved" >&2
    [ -e /data/blobs-new ] || mv -T /data/blobs /data/blobs-new || echo "put back by hand: mv /data/blobs /data/blobs-new" >&2
    [ -e /data/db-new ] || mv -T /data/db /data/db-new || echo "put back by hand: mv /data/db /data/db-new" >&2
    [ ! -e /data/blobs-old ] || mv -T /data/blobs-old /data/blobs || echo "put back by hand: mv /data/blobs-old /data/blobs" >&2
    [ ! -e /data/db-old ] || mv -T /data/db-old /data/db || echo "put back by hand: mv /data/db-old /data/db" >&2
    exit 1
  fi' < "$f" &&
docker compose -f compose.pglite.yaml up -d
```

`restore` refuses a damaged or incomplete backup and a folder that is not empty, and leaves nothing behind when it
fails. Every step stops the command before the swap when it fails, and nothing starts the server again: read the
error, then start it with `docker compose -f compose.pglite.yaml up -d`. When the swap itself fails, it puts back each
folder it moved, trying every one even when one fails, and prints `put back by hand: mv …` for any it could not. Do
those moves (in a one-off container: `docker compose -f compose.pglite.yaml run --rm server sh`) before you start the
server. Until the swap has finished, the new database folder holds the file `.thoth-restore-incomplete`, and the
server refuses to start on a folder that holds it, with a message that says so: a restore cut short (the machine
stopped part-way) never starts half-restored. If `/data/db` is missing, do not start the server (it would start a new,
empty database there): move `/data/db-old` back first.

The command also stops when `db-old`, `blobs-old`, `db-new` or `blobs-new` from an earlier restore are still there.
After a restore that worked, delete the old folders once the restored server works:
`docker compose -f compose.pglite.yaml exec server sh -c 'rm -r /data/db-old /data/blobs-old'`. After a swap that was put
back, `db-new` and `blobs-new` hold the restored copy: delete them before you try again.

A backup from 0.17.0 is a folder with two files, `db.tar.gz` and `blobs.tar.gz`. Stream both into the one-off
container as one tar; `restore` reads the database (without `--blobs-into`) and the attachments are unpacked beside it:

```sh
b=thoth-2026-12-01-031500                # the 0.17.0 backup folder
docker compose -f compose.pglite.yaml stop server &&
tar -C "$b" -c db.tar.gz blobs.tar.gz | docker compose -f compose.pglite.yaml run --rm -T server sh -ec '
  for d in db-old blobs-old db-new blobs-new; do if [ -e /data/$d ]; then echo "/data/$d is left from an earlier restore; see the guide" >&2; exit 1; fi; done
  mkdir /tmp/old
  tar -C /tmp/old -x
  node src/cli.ts restore --from /tmp/old/db.tar.gz --into /data/db-new
  mkdir /data/blobs-new
  tar -C /data/blobs-new -xzf /tmp/old/blobs.tar.gz
  touch /data/db-new/.thoth-restore-incomplete
  mkdir -p /data/db /data/blobs
  # The swap: the old folders aside, then the new ones in. If a step fails, every move done is put back.
  if mv -T /data/db /data/db-old && mv -T /data/blobs /data/blobs-old && mv -T /data/db-new /data/db && mv -T /data/blobs-new /data/blobs; then
    rm /data/db/.thoth-restore-incomplete
  else
    echo "the swap failed; putting back what it moved" >&2
    [ -e /data/blobs-new ] || mv -T /data/blobs /data/blobs-new || echo "put back by hand: mv /data/blobs /data/blobs-new" >&2
    [ -e /data/db-new ] || mv -T /data/db /data/db-new || echo "put back by hand: mv /data/db /data/db-new" >&2
    [ ! -e /data/blobs-old ] || mv -T /data/blobs-old /data/blobs || echo "put back by hand: mv /data/blobs-old /data/blobs" >&2
    [ ! -e /data/db-old ] || mv -T /data/db-old /data/db || echo "put back by hand: mv /data/db-old /data/db" >&2
    exit 1
  fi' &&
docker compose -f compose.pglite.yaml up -d
```

## Upgrades

Read the [changelog](../../CHANGELOG.md), back up, then, with your compose file:

```sh
docker compose -f compose.pglite.yaml pull && docker compose -f compose.pglite.yaml up -d    # or compose.yaml, compose.external.yaml
```

The server applies new database migrations at start (all so far are additive). With `MIGRATE_ON_START=false`, run
`migrate` with the direct URL first (see Option 2). A pinned `THOTH_VERSION` moves only when you change it.

**More than one server instance** (PostgreSQL only). An instance still on the old version does not know the new
rules: for example, an account an admin disabled could still use its tokens there. So:

1. Back up.
2. Migrate once with the new image and the direct URL. The old instances keep serving; migrations are additive.
3. Replace **every** instance with the new version. If no old instance may serve even briefly under the new rules,
   take them all out of your load balancer first and accept a short outage.
4. Only then rely on what the release adds, and send traffic to the new instances.

Some updates also ask you to run a command once after the migration; `migrate` prints a hint when one applies. From
0.7.0, `node src/cli.ts backfill-tags` fills in the tags and dates of pages written earlier, for workspace Timelines
(`docker compose exec server node src/cli.ts backfill-tags`; safe to repeat and to run while the server is serving).
A PGlite database is newer than those updates, so it never needs one.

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
