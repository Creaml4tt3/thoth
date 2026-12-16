# ADR-0067: Built-in username and password sign-in, and a first-run setup

- **Status:** Proposed. Design only, waiting for the owner's approval; nothing is built until then. Revision 2
  (2026-12-16) answers the design review of revision 1: no tokenless window open to the network, one lock for every way
  to the first admin, credential versions, and admission before hashing.
- **Date:** 2026-12-16
- **Deciders:** owner (2026-12-16: a self-hoster signs in the first time without Google, GitHub or OIDC; password is one
  more method on the server's own sign-in page; `PASSWORD_SIGNIN=off`, always off on the trial; `ADMIN_PASSWORD` for
  the first admin, or a first-visit setup page); the details are this ADR's. Four choices are marked **proposed, pending
  owner** with the Head of Development's proposed default: (a) rule 19, (b) rule 4, (c) rule 9, (d) rule 22.
- **Amends:** ADR-0014 (the broker exists without an upstream provider; a second kind of identity), ADR-0024 (invite
  pages offer the password form too), ADR-0065 rule 4 (the setup link also creates a password admin, and takes a code)
  and rule 6.2 (the admin page creates password users and resets passwords).

## Context

A new self-hoster today gets a server that only takes pasted personal access tokens: the published compose files set
no sign-in provider, and setting one up (an OAuth app at Google or GitHub, or an OIDC server) is the hardest step of
self-hosting. The desktop app's "Sign in" needs `capabilities.signIn`, which a server has only when a provider and
`PUBLIC_URL` are set. The first admin comes from a setup link in the log or from `make-admin` on the command line.

How sign-in works now (ADR-0014, `docs/protocol/sign-in.md`): the server is an OAuth 2.0 authorization server for its
own clients (`thoth-desktop`, `thoth-web`) and a client of upstream providers. `/auth/authorize?provider=<id>` stores an
auth request (state, a browser-binding cookie, PKCE) and sends the browser upstream; the callback consumes the auth
request on arrival, finds or creates the account by `(provider, subject)` in `identities`, never by email, and returns a
code. Server pages (invite pages, the admin page and its setup link) start the same sign-in with their own client IDs
and get the account back through a hook instead of a code. The desktop app reads `capabilities.signIn.providers`,
shows one button per entry, sends `provider=<id>` and checks `iss` against the origin the user typed
(`crates/thoth-host/src/remote/mod.rs`). It accepts only `https`, or `http` on `127.0.0.1`, `[::1]` or `localhost`, and
refuses `http://192.168.x.x` before it fetches anything (`crates/thoth-host/src/remote/address.rs`).

## Decision

### Password is a provider of the broker

1. **One more provider, `password`, served by the server itself.** `capabilities.signIn.providers` lists
   `{ "id": "password", "name": "Username and password" }` next to any upstream provider. `/auth/authorize` with
   `provider=password` stores the auth request as today and, instead of redirecting upstream, answers with the server's
   own form. Rule 11 has the steps. When the form succeeds, the server continues exactly where the upstream callback
   continues today: a code for `thoth-desktop` and `thoth-web`, the hook for the invite page, the admin page and the
   setup link. Codes, sessions, refresh, revocation and disabled accounts work as before, plus the credential version
   check (rule 12).
   - *Why a provider and not a new endpoint:* the desktop app (including every released version), the web client, the
     invite pages and the admin page already list providers and need no change. The protocol member is already an
     open list, so this is additive (`protocolVersion` stays 1.x).
2. **When `password` is listed.** `PASSWORD_SIGNIN` is `on` by default and `off` turns it off. With
   `THOTH_PROFILE=trial` it is always off, whatever the variable says (the demo keeps Google and GitHub). While it is
   on, `password` is listed only when at least one password account exists or no admin exists yet. So a server
   upgraded from 0.17 shows no button nobody can use: the button appears with the first password account an admin
   creates. One indexed query, cached for 60 seconds.
3. **`PUBLIC_URL` is not needed on the same machine.** With `PUBLIC_URL` set, the broker works as today (`iss`,
   endpoints and redirect URIs from it). Without it, which is what the published compose files do, the broker serves
   only `password`, and only to a request whose `Host` is loopback (`127.0.0.1`, `[::1]` or `localhost` with a port).
   For that request, `iss` and the endpoints are built from the request's own `Host`, so a desktop app that typed
   `http://127.0.0.1:8080` gets back `iss` `http://127.0.0.1:8080`. A request with any other `Host` gets today's
   answer: no `capabilities.signIn`, tokens only.
   - Revision 1 defaulted `PUBLIC_URL` to a loopback address in compose. That is dropped. Share links and invite links
     use `PUBLIC_URL` when set and the request's host otherwise (`routes/shares.ts`, `routes/members.ts`), so a
     loopback default would have broken them on every deployment that reaches the server through a proxy and never
     set `PUBLIC_URL`. The compose files keep `PUBLIC_URL: ${THOTH_PUBLIC_URL:-}`.
4. **Password pages only over HTTPS or on the same machine (proposed, pending owner: decision b).** The promise is
   same-machine setup, plus HTTPS for every other device. A household laptop or phone on the LAN uses the documented
   HTTPS proxy, because released desktop apps refuse plain `http` to a LAN address anyway (Context). Every password
   form and every password POST checks the transport of the request itself. That covers the sign-in form, the change
   form, both setup paths, the admin page's create and reset, and the invite page's form. A request is accepted when
   either:
   - it is **local**: the socket address is loopback, the `Host` is loopback, and `TRUST_PROXY` is off; or
   - it is **proxied HTTPS**: `TRUST_PROXY` is on and the last `X-Forwarded-Proto` is `https`.

   Anything else gets "Password sign-in needs HTTPS here". An `https` `PUBLIC_URL` alone is **not** proof: the backend
   might also be reachable directly over plain http. Today the admin page treats an https `PUBLIC_URL` as proof (its
   `secureFor`, ADR-0065 rule 5); the follow-up applies this stricter check there too.
   - *Proxies:* the guide's proxy section keeps the backend private: the compose files already publish on
     `127.0.0.1:${THOTH_PORT}` only, and the guide says not to change that. It shows Caddy and nginx snippets that set
     `X-Forwarded-Proto` and **overwrite** `X-Real-IP` with the peer address, because `clientIp()` takes `X-Real-IP` as
     is once `TRUST_PROXY` is on. The snippets also drop the setup link's path from the access log (a `log` filter in
     Caddy, a `map` plus `access_log ... if=` in nginx), since that path holds the token.

### Accounts and passwords

5. **A password account is an ordinary account** (`users` row, display name, optional email) with one row in a new
   table `password_credentials`, holding:
   - a unique username;
   - the hash;
   - `version`, raised at every set, change and reset;
   - `must_change`;
   - `temp_expires_at`, the end of a temporary password's life;
   - when and by whom the password was last set.

   Usernames are 3 to 64 characters of `a-z 0-9 . _ -`, start with a letter or digit, and are compared in lower case.
   There is no self sign-up: only an admin creates password accounts, or the first-run setup creates the first one.
6. **Admins create users with a temporary password.** The admin page's "Create a user" gets an optional username.
   - The temporary password is 20 random characters from a 32-character alphabet. It is valid for 72 hours
     (`temp_expires_at`) and must be changed at first sign-in.
   - The new account gets its first workspace in the same transaction, as a first sign-in through a provider does.
   - The page shows the temporary password once, in the answer to the POST itself with `cache-control: no-store`.
     That is the existing one-time answer used for a new token (`routes/admin-pages.ts`, "the token is in this answer
     only"). It is never put in the session's `flash` column, which the database keeps.
   - The CLI has the same command, `create-user --username <name> --out <file>`, which follows rule 8's order for the
     file.
7. **Changing a password.**
   - **After a temporary password:** the change step of rule 11.
   - **Signed-in users:** "Change password" on the sign-in form opens `/auth/password/change`. This is a sign-in of its
     own and needs no session. Identity is proved by username plus current password. It counts toward the same limits,
     goes through the same hashing queue, and carries a double-submit CSRF cookie like the admin page's pre-session
     form.
   - **Either way:** the new password must differ from the current one (checked against the stored hash). The change
     raises `version`, which ends the account's sign-in sessions and admin sessions. Its personal access tokens keep
     working; the confirmation says so and links to where they are revoked.
8. **Resetting a password.** A reset sets a new temporary password (rule 6) and `must_change`, and raises `version`.
   That one step invalidates everything in flight for the old password (rule 12). It also:
   - ends the account's sign-in sessions and admin sessions;
   - clears the account's per-username throttle counter (rule 10), so the owner can sign in at once. The per-IP
     counter is not cleared.

   The reset form says, before and after, "Personal access tokens of this account keep working (N active); revoke
   them on the Tokens page", with a link. `node src/cli.ts reset-password --user <id> --out <file>` does the same, in
   this order:
   1. Generate and hash the password.
   2. Open the file with `wx` and mode 0600; if it cannot be written, stop with nothing changed.
   3. Write and `fsync` the file.
   4. Commit the reset.
   5. If the commit fails, delete the file.

   So a reset never commits a password that nobody has.
9. **Who may reset whom (proposed, pending owner: decision c).**
   - On the admin page, an admin resets the passwords of **accounts that are not admins**.
   - Another admin's password, and the sole admin's own, are reset only with `reset-password` on the host. Reading the
     log or running the CLI already means owning the server, so a stolen admin session cannot take over the other
     admins.
   - Sole-admin recovery is that CLI command. On PGlite the server must be stopped first, because only one process can
     open the database. The guide's steps:
     1. `docker compose stop server`.
     2. `docker compose run --rm server node src/cli.ts reset-password --user <id> --out /data/reset.txt`.
     3. Read the file and delete it.
     4. `docker compose start server`.

     On PostgreSQL, the server can keep running.
10. **Admission before hashing; limits always on.** The server has no limits by default (ADR-0065 rule 12), but these
    are not stored settings and cannot be turned off. Every POST that would hash passes these steps first, in order:
    1. **Per-IP admission:** an atomic `hit()` on `pw-ip:<sha256(client IP)>`, 20 per 15 minutes. It counts attempts,
       not failures, so two requests can never both read "19".
    2. **Per-username admission:** `hit()` on `pw-name:<sha256(lower-cased submitted username)>`, 10 per 15 minutes.
       It is keyed by what was typed, whether or not the account exists, so the answer to the 11th attempt is the same
       for a real username, an unknown one and a disabled account. No per-account 429 reveals a username.
    3. **A bounded hash queue:** at most 2 hashes run at once and at most 16 wait. Past that, the answer is 503 "The
       server is busy, try again in a minute", for everyone alike, before any database write.

    Either limit gives "Too many attempts, try again in N minutes" without hashing. A correct password does not refund
    the count. Form starts (`/auth/authorize?provider=password` and the GET of the change and setup pages) are limited
    to 60 per 15 minutes per IP, so nobody can fill `auth_requests`. The client IP is `clientIp()`: the socket address,
    or with `TRUST_PROXY` the `X-Real-IP`, which the guide's proxy snippets overwrite (rule 4). A spoofed `X-Real-IP`
    behind a misconfigured proxy only escapes the per-IP count; the per-username count and the queue still hold. The
    per-username limit lets a stranger delay one account's password sign-in for 15 minutes at a time; the owner still
    has a personal access token, another provider, an admin reset (which clears it, rule 8) or the CLI.
11. **The sign-in flow and its lifetime.** The auth request that `/auth/authorize` stores keeps today's 10-minute life.
    - **The form.** It carries the state, and the binding cookie must match. Only the password pages send
      `form-action 'self'`; every other sign-in page keeps `form-action 'none'`.
    - **A wrong password** does not consume the auth request. It counts `password_attempts` on it, so retries keep the
      same state and binding cookie. The 5th wrong attempt consumes it, and the next GET starts a new one.
    - **A correct password, no change needed:** the server consumes the request (as the upstream callback does on
      arrival), records the account's credential `version`, and continues (rule 1).
    - **A correct temporary password:** the request is not consumed. It records `password_user_id`,
      `password_version` and `password_proof_until` (5 minutes, never past the request's own expiry), and the form
      asks for a new password twice. `POST /auth/password/change-step` needs:
      - the same state and binding cookie;
      - a live proof;
      - `UPDATE password_credentials SET ..., version = version + 1, must_change = false WHERE user_id = $1 AND version
        = $2 AND must_change` to change exactly one row.

      Zero rows means a reset or another change won: "This sign-in expired, start again". The new password must not
      verify against the temporary hash. Only then is the request consumed and the sign-in continued.
    - **An expired proof or request** gives the existing "This sign-in link expired" page with a "Start again" link.
      In the browser, a must-change step left open lasts at most 5 minutes.
12. **Credential versions close the in-flight gaps.** Three things carry the `version` they were made with:
    - `auth_codes.credential_version` (password sign-ins only);
    - `invite_tickets.credential_version`;
    - the must-change proof of rule 11.

    `redeemCode()` already locks the code row and checks the account is active. For `provider = 'password'` it also
    requires `password_credentials.version` to equal the code's, read in the same transaction. The invite page's join
    does the same check with its ticket. So after a reset or change, a code not yet redeemed, a pending join ticket or
    a half-finished change step fails. A session made before the reset is ended by the reset itself (rule 8).
13. **Password rules: NIST SP 800-63B-4**, chosen over OWASP's 12-character floor because password is the only factor
    here.
    - 15 to 256 characters, counted in code points after NFKC normalization, which is also what is hashed.
    - No composition rules and no periodic expiry.
    - Refused, with the reason shown:
      - the username or the server's host name inside the password;
      - one repeated character;
      - an entry of a bundled blocklist of common and breached passwords of 15 or more characters, compared in lower
        case. The list ships as a text file in `apps/server`; nothing is fetched at run time.
    - The 20-character temporary passwords and a valid `ADMIN_PASSWORD` meet these rules.
14. **Hashing: Node's built-in `crypto.scrypt`, OWASP parameters, explicit `maxmem`.**
    - **Parameters:** N = 2^16, r = 8, p = 2 (64 MiB per hash, one row of the OWASP Password Storage Cheat Sheet's
      equal-cost table), 16-byte random salt, 32-byte key. Revision 1's N = 2^15, r = 8, p = 1 is dropped: it needs 32
      MiB plus overhead and fails under Node's default `maxmem` of 32 MiB.
    - **`maxmem`** is passed as 2 × 128 × N × r (128 MiB). With the queue of rule 10, scrypt never takes more than
      about 128 MiB at once.
    - **Benchmark first:** the first implementation PR benchmarks on the smallest host the guide will name (1 vCPU /
      1 GiB VPS) and on a Raspberry Pi 4. If one hash takes over 1 second there, it drops to the table's next row
      (N = 2^15, r = 8, p = 3) and records the numbers here.
    - **Stored format:** `scrypt$<N>$<r>$<p>$<salt>$<key>`, compared with `timingSafeEqual`. Parameters read from a
      stored hash are capped (N ≤ 2^17, r = 8, p ≤ 4); anything else counts as an unknown format and is refused, so a
      bad row cannot make the server allocate gigabytes. A hash made with older parameters is rehashed after a correct
      sign-in.
    - **Unknown and disabled accounts** take the same path against a fixed dummy hash, so the answer takes the same
      time.
    - **Never inside a transaction:** the server reads the hash, releases the connection, hashes, then opens the
      transaction that checks `version` (rules 11 and 12). PGlite has one connection, and a hash held inside a
      transaction would stall the whole server.
    - **One queue:** the cap of rule 10 covers every scrypt call: sign-in, the dummy verification, rehash, change,
      reset, create-user, both setup paths and `ADMIN_PASSWORD`. No new dependency.
15. **One public answer.** A wrong username, a wrong password, an expired temporary password and a disabled account all
    get "The username or password is wrong", after the same work. The submitted username is never logged or audited
    when it matches no account: people type passwords into the username field.
16. **Audit events** (`audit_events`, no secret in any of them):
    - `password.set`: actor the user, at a change;
    - `password.reset`: actor the admin, or none from the CLI; detail: the account;
    - `password.created`: with a new user;
    - `admin.bootstrapped`: detail `via` is `env`, `setup-local` or `setup-code`;
    - `signin.failed`: detail `method: "password"` and `reason` (`wrong-password`, `unknown-user`, `expired-temporary`,
      `disabled`). The account ID is included only when the username matched one.

    To keep a flood from filling the table, `signin.failed` is written only while that IP's admission count is within
    its limit. Past it, one `signin.limited` per key per window records the flood instead.

### The first admin

17. **One lock for every way to the first admin.** Today `make-admin`, `issueSetupLink` and `grantAdminWithSetupLink`
    take `LOCK TABLE admin_setup_tokens IN EXCLUSIVE MODE`. `lockAdmins()` does not, and it locks only existing admin
    rows: with no admin there is nothing to lock, and two PostgreSQL transactions could both see zero admins. So every
    bootstrap path starts with the table lock: `ADMIN_PASSWORD` (rule 18), both setup paths (rules 19 and 20) and
    `make-admin`. Under the lock each one re-checks "no active admin" (`NO_ADMIN` in `admin.ts`), then commits, in that
    one transaction:
    - the `users` row;
    - `password_credentials`;
    - the first workspace;
    - `is_server_admin`;
    - the burned setup token, if any;
    - the audit events.

    The password is hashed before the transaction (rule 14). Of two requests at once exactly one wins; the other gets
    "An admin already exists" with nothing written, not even an account.
18. **Path A, `ADMIN_PASSWORD`, resolved before the server listens.**
    - **At start, before `listen()`** and before the setup link is issued, while password sign-in is on and no active
      admin exists:
      - the server creates the password account `ADMIN_USERNAME` (default `admin`) under rule 17's lock;
      - it makes that account the admin with `must_change`;
      - it logs that it did, without the value.
      Setup traffic therefore never races it.
    - **Startup fails**, with the variable's name and never its value, when `ADMIN_PASSWORD` is set, no admin exists,
      and any of these holds:
      - the value breaks rule 13;
      - `ADMIN_USERNAME` is not a valid username or is taken by an account that is not an admin;
      - `PASSWORD_SIGNIN=off` (not on the trial, where both are ignored with a warning).
    - **An admin already exists:** the variables are ignored and not checked, so a value left behind never blocks a
      start. The log says so.
    - **The value** has no 72-hour life, since the owner may sign in days later. It stops working at the first change
      because `version` moves.
    - **With `ADMIN_PAGE=off`**, Path A still makes the admin (an ordinary account that can sign in to the apps, and
      the admin page works once it is turned on). The setup pages (rules 19 and 20) do not exist then, as today
      (`app.ts` registers them only with the admin page).
    - **Removing it afterwards:** the guide says to delete the line from `.env` or `server.env`, then run
      `docker compose up -d`, which recreates the container. `restart` keeps the old environment. Then check with
      `docker compose exec server printenv ADMIN_PASSWORD`, which must print nothing.
19. **Path B1, tokenless setup on the same machine, only on an empty server (proposed, pending owner: decision a).**
    `/admin/setup` shows "Create the admin account" (display name, username, password twice) without a code only when
    the request is **local** in rule 4's sense (loopback socket, loopback `Host`, `TRUST_PROXY` off), none of
    `Forwarded`, `X-Forwarded-For`, `X-Forwarded-Proto` or `X-Real-IP` is present, and the server has **no accounts
    at all**. On every other request the page asks for the setup code (rule 20).
    - **No time window.** Revision 1's 15 minutes after start is dropped, so restarts, deploys and replicas reopen
      nothing.
    - **Upgraded servers** that have users and workspaces but no admin never get the tokenless form. An admin can mint
      a token for any account, so there it needs the code.
    - *The limit:* a reverse proxy on the same host that adds none of those headers and rewrites `Host` to the backend
      looks exactly like a local browser. nginx's bare `proxy_pass` does both. Such a proxy, on a fresh server, would
      let the first visitor create the admin. The guide's proxy snippets always set the headers, and its first-sign-in
      section says to create the admin before putting a proxy in front, or to use the code. On container engines,
      host connections can reach the container from the bridge gateway rather than loopback; then the form simply asks
      for the code. The test plan finds out which engines see loopback.
20. **Path B2, the setup code: the existing setup link, typed or opened.** At start, while no admin exists, the log
    line gives both `<url>/admin/setup` and the one-time code: the token of today's setup link (one use, one hour,
    replaced at every start, ADR-0065 rule 4). Opening `/admin/setup/<token>` still works, and on the page the code can
    be pasted into a field. The field is the path the guide shows, so the token goes in a POST body, not in a proxy's
    access log. The setup page offers:
    - "Create a username and password" (when password sign-in is on);
    - today's "Sign in with …";
    - "Paste a token".

    So: one setup page, one code, no window. Serverless hosts never issue a code (as today); there `make-admin`, or
    `create-user` then `make-admin`, is the way.
21. **The server says which path applies**, in one `warn` line at start, which replaces today's setup-link line:
    - no admin, no `ADMIN_PASSWORD`:
      - `No admin yet. Open <url>/admin/setup and enter the setup code <code> (single use, 1 hour).`
      - plus, when the server has no accounts: `From this machine, http://127.0.0.1:<port>/admin/setup needs no code.`
    - created from `ADMIN_PASSWORD`: `Created the admin account "<username>" from ADMIN_PASSWORD. Sign in to set its
      password, then remove ADMIN_PASSWORD from your env file and run "docker compose up -d".`
    - `ADMIN_PASSWORD` set but an admin exists: `ADMIN_PASSWORD is ignored: an admin exists. Remove it.`
    - password sign-in off: today's line only.

    The code appears in the log only, as the link does today.

### Where password accounts meet the rest

22. **Adding Google, GitHub or OIDC later: separate accounts, no linking in this release (proposed, pending owner:
    decision d).**
    - An account is found by `(provider, subject)`, never by email (ADR-0014), and that stays: a first Google sign-in
      makes a new account, even with the same email as a password account.
    - The owner who set up `admin` by password and later adds Google can give the Google account admin from the admin
      page. **Workspace ownership stays with the original password account's user ID:** granting admin moves no
      workspace. The owner shares the workspaces with the new account, or keeps signing in by password for them.
    - Linking a second sign-in method to one account is left for a later ADR.
23. **Invite pages (ADR-0024)** list "Username and password" with the other providers.
    - The form always shows "No account? Ask this server's admin for one", whether or not the typed username exists.
    - A password user who signs in there, including through the must-change step, gets the existing join ticket and
      nothing more. The ticket carries the credential version (rule 12).
24. **The desktop app** finds the option in `capabilities.signIn.providers` and needs no change: its "Sign in" opens the
    browser at `/auth/authorize?provider=password`, the user signs in on the server's page, and the loopback redirect
    finishes as for any provider.
    - **A saved server keeps the provider list it fetched when it was added.** On a server upgraded from tokens only,
      the user removes and re-adds the server to see "Sign in". The guide's upgrade notes say so.
    - The app's own text can later present password sign-in differently; that is the Head of Development's call.

### Data

25. **Migration 024, additive only**, on PostgreSQL and PGlite (ADR-0065 rule 20):

    ```sql
    CREATE TABLE IF NOT EXISTS password_credentials (
      user_id         text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
      username        text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
      hash            text NOT NULL CHECK (hash LIKE 'scrypt$%'),
      version         bigint NOT NULL DEFAULT 1,
      must_change     boolean NOT NULL DEFAULT true,
      temp_expires_at timestamptz,
      updated_at      timestamptz NOT NULL DEFAULT now(),
      updated_by      text REFERENCES users (id) ON DELETE SET NULL
    );
    ALTER TABLE auth_requests ADD COLUMN IF NOT EXISTS password_attempts integer NOT NULL DEFAULT 0;
    ALTER TABLE auth_requests ADD COLUMN IF NOT EXISTS password_user_id text REFERENCES users (id) ON DELETE CASCADE;
    ALTER TABLE auth_requests ADD COLUMN IF NOT EXISTS password_version bigint;
    ALTER TABLE auth_requests ADD COLUMN IF NOT EXISTS password_proof_until timestamptz;
    ALTER TABLE auth_codes    ADD COLUMN IF NOT EXISTS credential_version bigint;
    ALTER TABLE invite_tickets ADD COLUMN IF NOT EXISTS credential_version bigint;
    ```

    - **No CHECK changes:** `identities`, `auth_requests`, `auth_codes` and `sessions` keep the provider as free text,
      so `password` needs no change there.
    - **Rate limits** use the existing table. No backfill.
    - **Account deletion:** `removeAccountIn` keeps the `users` row as "Deleted account" when history still names it,
      so `ON DELETE CASCADE` never fires. `password_credentials` is added to `ACCOUNT_ROWS` in `maintenance.ts` so a
      deleted account's username and hash go too, and the username becomes free again.
    - **Neon first:** the demo has password sign-in off, so the new table stays empty there. Migration 024 is still
      applied to Neon (`scripts/prod-db.sh migrate`) before the server build that reads it is deployed, as
      `docs/deploy/release.md` requires.
    - **The migration test** lists migrations by name and count (`test-db/migrate.test.ts`: 23); it gains
      `024_password_sign_in.sql` and 24.

### Fresh install and upgrade

- **Fresh install from the published compose file**, no settings:
  - the broker serves `password` to `http://127.0.0.1:<port>` only (rule 3);
  - `/admin/setup` from this machine creates the admin with no code (rule 19);
  - from anywhere else the page asks for the code in the log (rule 20);
  - the desktop app on the same machine signs in at `http://127.0.0.1:<port>`.
- **Fresh install with `ADMIN_PASSWORD`:** the admin exists before the first request; the first sign-in sets its
  password.
- **Upgrade with an admin:** nothing changes for anyone:
  - no button until an admin creates a password account (rule 2);
  - `ADMIN_PASSWORD` ignored with a warning.
- **Upgrade without an admin, with users:** the log gives the code; there is no tokenless form (rule 19).
- **Trial (`THOTH_PROFILE=trial`):** password sign-in off; `ADMIN_PASSWORD` ignored with a warning; the demo's admin is
  unchanged.
- **Order with PR #164:** both compose files on `main` still say `ADMIN_PAGE: ${THOTH_ADMIN_PAGE:-off}`. PR #164
  changes that to on unless `THOTH_ADMIN_PAGE=off`, and the setup pages exist only with the admin page. So #164 lands
  before the compose and guide part of this ADR, and this ADR's guide text assumes #164.

## Consequences

- Positive: a new self-hoster runs one compose file, opens `http://127.0.0.1:8080/admin/setup` on the same machine (or
  types the code from the log), creates the admin, and signs in from the desktop app with a username and password. No
  OAuth app, no token pasting.
- Positive: no app release is needed; released desktop apps show the option once the saved server is re-added.
- Positive: nothing is open to the network without a code: no window that restarts or replicas reopen.
- Negative: the server now holds password hashes, which a backup contains too. scrypt makes them slow to guess; the
  backup is already treated as holding everything (ADR-0065 rule 17).
- Negative: other devices in a household need HTTPS (rule 4); plain-http LAN use stays tokens-only.
- Negative: a stranger can delay one account's password sign-in for 15 minutes at a time (rule 10).
- Negative: a same-host proxy that hides itself can make a fresh server's tokenless setup reachable from outside
  (rule 19); the guide's snippets avoid it.
- Follow-up, in this order, each its own pull request, after PR #164:
  1. Migration 024, `password.ts` (rules, hash, verify, queue, admission), `ACCOUNT_ROWS`, the migration test, and the
     scrypt benchmark.
  2. The broker's `password` provider without `PUBLIC_URL`, the form, retries, the must-change step, and the version
     checks in `redeemCode()` and the invite join.
  3. The admin page: username, one-time temporary password, reset with the token notice, the stricter transport check
     (also for the admin page itself); the CLI `create-user` and `reset-password`.
  4. Rule 17's lock in every bootstrap path, `ADMIN_PASSWORD`, and the setup page's local form and code field.
  5. `self-host.md` and `self-host.th.md` ("Your first sign-in", proxy snippets, recovery, removing `ADMIN_PASSWORD`),
     CHANGELOG.

## Test plan

On PostgreSQL and on PGlite (`THOTH_TEST_DB=pglite`), test-first:

- **Hashing (unit):**
  - the format and parameters, with an explicit `maxmem` (a test that fails under the default);
  - refusal of a wrong password, a changed salt or key, an unknown format and parameters over the cap;
  - the dummy hash takes the same path;
  - 2 hashes at once and 16 waiting, then 503 before any write;
  - the NIST rules and the blocklist, with NFKC.
- **Admission:**
  - per-IP and per-username limits reached and released, with no limit settings set;
  - the same answer at the limit for a known, an unknown and a disabled username;
  - concurrent attempts never pass the limit (parallel requests on PostgreSQL);
  - form starts limited;
  - `signin.failed` rows bounded during a flood;
  - `X-Real-IP` ignored without `TRUST_PROXY`.
- **Sign-in:**
  - desktop and web clients get a code through `provider=password`, with PKCE, state, `iss` and the binding cookie
    checked;
  - with no `PUBLIC_URL`, served on a loopback `Host` only, with `iss` from that `Host`, and no `capabilities.signIn`
    on another `Host`;
  - retries keep the state until the 5th wrong attempt;
  - the same refusal for a wrong username, a wrong password, an expired temporary password and a disabled account;
  - transport: plain http to a LAN `Host` refused on every password route, including both setup paths, even with an
    https `PUBLIC_URL`; loopback and proxied HTTPS accepted;
  - a form from another origin refused;
  - no password, hash or unknown username in any audit row or log line.
- **Must-change and versions:**
  - the change step expires after 5 minutes;
  - the temporary password is refused as the new one;
  - a reset during the change step makes it fail;
  - a code issued before a reset is refused by `redeemCode()`;
  - a join ticket issued before a reset is refused;
  - two change steps at once: one wins.
- **Config:**
  - `PASSWORD_SIGNIN` on by default, `off` honored, always off with `THOTH_PROFILE=trial`;
  - `password` listed only with a password account or no admin;
  - `ADMIN_PASSWORD` startup failures (weak value, bad or taken username, password sign-in off), each naming the
    variable and never the value.
- **First admin:**
  - `ADMIN_PASSWORD` creates the admin once before `listen()`, is ignored when an admin exists, and stops working after
    the first change;
  - the tokenless form only for a local request with no forwarding header on a server with no accounts;
  - the code accepted from the field and the link;
  - the race: two server processes against one PostgreSQL database, each running a different bootstrap path at once
    (env and code, code and code, local form and `make-admin`), make exactly one admin and no orphan account;
  - the start log names the right path.
- **Admin page and CLI:**
  - a created user's temporary password appears once, with `no-store`, never in `admin_sessions.flash` or a log;
  - reset ends sessions, shows the token notice and is audited;
  - an admin's password cannot be reset from the page;
  - the CLI writes the file before committing, and commits nothing when the file cannot be written;
  - the last-admin rules still hold.
- **Deletion:** deleting an account kept as "Deleted account" removes its `password_credentials` row.
- **Migration:** an upgrade from a populated 023 database (accounts, workspaces, sessions, codes, invite tickets) on
  both engines; the migration test's list and count.
- **Invite pages:** a password user joins through an invite link, including after the change step; the "ask your admin"
  text is the same for any username.
- **Real browser:** the e2e suite's browser runs the form, a wrong-password retry, the change step and the CSP
  (`form-action 'self'` on password pages only).
- **Images and compose:** on a built image, `compose.yaml` and `compose.pglite.yaml` from their documented defaults,
  and `compose.external.yaml` with `server.env.example`:
  - first start, the setup log line, setup from the host (and the code when the engine shows the bridge address);
  - desktop-style sign-in through the loopback redirect (the e2e harness's fake client);
  - a run with `THOTH_PROFILE=trial`;
  - which of Docker and Podman show a host request as loopback.
- **Released app:** a released desktop build against an upgraded server that used to be token-only: the old saved
  entry shows tokens only, and a re-added entry shows "Sign in".

## Alternatives considered

- **A separate password endpoint for the desktop app** (no broker). Needs an app release and a second code path for
  every server page; the provider shape needs neither.
- **Open self sign-up with a password.** Anyone who finds the server gets an account; this server has no email
  verification or abuse handling for that. Admin-created accounts only.
- **Linking accounts by email.** Rejected in ADR-0014: an upstream provider may not verify the email, and an admin can
  type any email into a password account, so linking by email would hand accounts over.
- **A tokenless setup window open to the network** (revision 1: 15 minutes after start). The first visitor can own the
  server, including an upgraded server full of other people's notes. Every restart, deploy or replica reopens it.
  Dropped for rules 19 and 20.
- **A loopback `PUBLIC_URL` default in compose** (revision 1). Breaks share and invite links on deployments that
  relied on the request's host. Dropped for rule 3.
- **OWASP's 12-character minimum.** Fine with a second factor; password is the only factor here, so NIST's 15 applies.
- **argon2id.** Better against GPUs, but needs a native dependency; scrypt is built into Node and the hash format leaves
  room to change later.

## Open questions

- The four **proposed, pending owner** choices: (a) rule 19, (b) rule 4, (c) rule 9, (d) rule 22.
- **Changing a username.** Not in this ADR; an admin can create a new account instead.
- **Desktop text.** Whether the app should show password sign-in differently from the provider buttons (Head of
  Development's call; works unchanged).
