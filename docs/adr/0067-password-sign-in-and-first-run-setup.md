# ADR-0067: Built-in username and password sign-in, and a first-run setup

- **Status:** Proposed. Design only, waiting for the owner's approval; nothing is built until then.
- **Date:** 2026-12-16
- **Deciders:** owner (2026-12-16: a self-hoster signs in the first time without Google, GitHub or OIDC; password is one
  more method on the server's own sign-in page; `PASSWORD_SIGNIN=off`, always off on the trial; `ADMIN_PASSWORD` for
  the first admin, or a first-visit setup page); the details are this ADR's.
- **Amends:** ADR-0014 (the broker exists without an upstream provider; a second kind of identity), ADR-0024 (invite
  pages offer the password form too), ADR-0065 rule 4 (the setup link also creates a password admin) and rule 6.2 (the
  admin page creates password users and resets passwords).

## Context

A new self-hoster today gets a server that only takes pasted personal access tokens: the published compose files set
no sign-in provider, and setting one up (an OAuth app at Google or GitHub, or an OIDC server) is the hardest step of
self-hosting. The desktop app's "Sign in" needs `capabilities.signIn`, which a server has only when a provider is set.
The first admin comes from a setup link in the log or from `make-admin` on the command line.

How sign-in works now (ADR-0014, `docs/protocol/sign-in.md`): the server is an OAuth 2.0 authorization server for its
own clients (`thoth-desktop`, `thoth-web`) and a client of upstream providers. `/auth/authorize?provider=<id>` sends
the browser upstream; the callback finds or creates the account by `(provider, subject)` in `identities`, never by
email, and returns a code. Server pages (invite pages, the admin page and its setup link) start the same sign-in with
their own client IDs and get the account back through a hook instead of a code. The desktop app reads
`capabilities.signIn.providers`, shows one button per entry, sends `provider=<id>` and checks `iss` against the origin
the user typed (`crates/thoth-host/src/remote/mod.rs`).

## Decision

### Password is a provider of the broker

1. **One more provider, `password`, served by the server itself.** `capabilities.signIn.providers` lists
   `{ "id": "password", "name": "Username and password" }` next to any upstream provider. `/auth/authorize` with
   `provider=password` stores the auth request as today (state, browser-binding cookie, PKCE challenge, client) and,
   instead of redirecting upstream, answers with the server's own sign-in form. `POST /auth/password` checks the form
   and continues exactly where the upstream callback continues today: a code for `thoth-desktop` and `thoth-web`, the
   hook for the invite page, the admin page and the setup link. Nothing after that point changes: codes, sessions,
   refresh, revocation, disabled accounts.
   - *Why a provider and not a new endpoint:* the desktop app (including every released version), the web client, the
     invite pages and the admin page already list providers and need no change. The protocol member is already an
     open list, so this is additive (`protocolVersion` stays 1.x).
2. **The broker exists without any upstream provider.** `config.signIn` is built when at least one upstream provider
   is set **or** password sign-in is on. `PASSWORD_SIGNIN` is `on` by default and `off` turns it off. With
   `THOTH_PROFILE=trial` it is always off, whatever the variable says (the demo keeps Google and GitHub), and
   `ADMIN_PASSWORD` is ignored there with a warning.
3. **`PUBLIC_URL` stays required for the broker**, because `iss`, the token endpoints and the redirect URIs are built
   from it. The published compose files default it to `http://127.0.0.1:${THOTH_PORT:-8080}` (plain http is accepted
   on a loopback host, as today), so a new install works out of the box from the same machine; behind a proxy the
   self-hoster sets `THOTH_PUBLIC_URL` as the guide already says. A server without `PUBLIC_URL` and without a provider
   keeps today's behavior (tokens only) and says so in its start log.
4. **Password sign-in only over HTTPS or loopback.** The form and `POST /auth/password` answer "needs HTTPS" (as the
   admin page does, ADR-0065 rule 5) on plain http to any host that is not loopback. With `TRUST_PROXY`, the proxy's
   `X-Forwarded-Proto: https` counts as HTTPS.

### Accounts and passwords

5. **A password account is an ordinary account** (`users` row, display name, optional email) with one row in a new
   table `password_credentials`: a unique username, the password hash, `must_change`, when and by whom it was last
   set. Usernames are 3 to 64 characters of `a-z 0-9 . _ -`, starting with a letter or digit, compared in lower case.
   No self sign-up: only an admin creates password accounts (or the first-run setup creates the first one).
6. **Admins create users with a temporary password.** The admin page's "Create a user" gets an optional username. With
   it, the server makes a random temporary password (20 characters, shown once like a new token, never stored or
   logged), sets `must_change`, and gives the account its first workspace, as a first sign-in through a provider does.
   The CLI gets the same: `create-user --username <name> --out <file>` writes the temporary password to a 0600 file.
7. **Changing and resetting.** After a correct temporary password (`must_change`), the form asks for a new password
   before it finishes the sign-in. The admin page's Users section gets "Reset password": a new temporary password
   shown once, `must_change` set, and that account's sign-in sessions and admin sessions ended (its personal access
   tokens keep working; revoking them is a separate action). `node src/cli.ts reset-password --user <id> --out
   <file>` does the same, for an admin who is locked out. Signed-in users change their own password from the sign-in
   page's "Change password" link (current password, new password twice).
8. **Password rules:** 12 to 256 characters, not the username, no composition rules (NIST SP 800-63B). Hashed with
   Node's built-in `crypto.scrypt` (N = 2^15, r = 8, p = 1, 16-byte random salt, 32-byte key), stored as
   `scrypt$<N>$<r>$<p>$<salt>$<key>` so the parameters can be raised later and old hashes upgraded at the next
   sign-in. Compared with `timingSafeEqual`. An unknown username is checked against a fixed dummy hash, so the answer
   takes the same time. No new dependency. At most two hashes run at once (each takes 32 MiB), so a flood of attempts
   cannot use up a small server's memory.
9. **Attempt limits are always on**, even though the server has no limits by default (ADR-0065 rule 12): they are
   not stored settings. Failed attempts count per client IP (20 per 15 minutes) and per account (10 per 15 minutes);
   past either, the form answers "Too many attempts, try again in N minutes" without checking the password. A correct
   password does not reset the per-IP count. Counted with the existing `rate_limits` table and `hit()`, keys
   `pw-ip:<sha256>` and `pw-user:<id>`. The per-account limit means a stranger can keep an account from signing in
   with its password for a while; the admin still has a personal access token, another provider, or the CLI.
10. **One form, one answer.** A wrong username and a wrong password get the same message ("The username or password
    is wrong"). A disabled account gets the same refusal as through a provider. The submitted username is never logged
    or audited when it matches no account: people type passwords into the username field.
11. **CSRF:** the form carries the auth request's state, the browser-binding cookie must match (as on the upstream
    callback), and the POST must come from this origin. Every admin page form already carries its CSRF value.
12. **Audit events** (`audit_events`, no secret in any of them): `password.set` (actor: the user, at a change),
    `password.reset` (actor: the admin, detail: the account), `password.created` (with a new user), `admin.bootstrapped`
    (detail `via`: `env`, `setup-page` or `setup-link`), and `signin.failed` (detail: `method: "password"`, `reason`:
    `wrong-password`, `unknown-user`, `limited`, `disabled`, with the account ID only when the username matched one).

### The first admin

13. **Path A, `ADMIN_PASSWORD`.** At start, when no account is an active server admin and password sign-in is on, the
    server creates a password account named `ADMIN_USERNAME` (default `admin`), makes it the admin, and sets
    `must_change`, so its first sign-in sets a new password. When any admin exists the variables are ignored (the start
    log says so, without the value). Because the last admin cannot be removed, disabled or deleted (ADR-0065 rule 6.2),
    the value can never create a second admin later. The value is read once, never logged, and only its scrypt hash is
    stored; after the first sign-in it no longer works. The guide tells the self-hoster to remove it from `.env` then.
14. **Path B, first-visit setup**, when `ADMIN_PASSWORD` is not set and no admin exists. `/admin/setup` shows "Create
    the admin account" (display name, username, password twice). It is open to anyone for **15 minutes after this
    server process starts**; after that it says to open the one-time link from the log, or restart the server for a new
    15 minutes. Creating the account and making it the admin happen in one transaction under the admins' lock, so of
    two browsers at once exactly one wins, and the page closes for good once any admin exists. Each instance counts its
    own 15 minutes from its own start. Serverless hosts never open it (they have no start, as for the setup link today).
15. **One mechanism, not two: the setup link is the fallback.** The existing setup link (`/admin/setup/<token>`, one
    use, one hour, ADR-0065 rule 4) shows the same page: today's "Sign in with …" and "paste a token", plus "Create a
    username and password" when password sign-in is on. The 15-minute window is only the way in without a token. So
    after the window, on a public server, only someone who can read the log can create the admin.
    - *The risk taken:* someone who finds a fresh public server within 15 minutes of its start, before its owner, can
      make themselves admin, as with Portainer. The owner then sees that the setup page is closed and their own account
      is not admin; the guide says to stop the server, delete the volume and start over (nothing is in it yet), or set
      `ADMIN_PASSWORD` before the first start to skip the window entirely. Over plain http the window works only on
      loopback (rule 4), so a fresh server on a LAN address cannot be claimed by a neighbor without HTTPS.
16. **The server says which path applies**, in one `warn` line at start, besides today's setup-link line:
    - no admin, no `ADMIN_PASSWORD`: `No admin yet. Open <PUBLIC_URL>/admin/setup within 15 minutes, or the setup link
      below, or set ADMIN_PASSWORD.`
    - created from `ADMIN_PASSWORD`: `Created the admin account "<username>" from ADMIN_PASSWORD. Sign in at
      <PUBLIC_URL>/admin to set its password, then remove ADMIN_PASSWORD.`
    - password sign-in off or no `PUBLIC_URL`: today's line only.

### Where password accounts meet the rest

17. **Invite pages (ADR-0024)** list "Username and password" with the other providers. Someone without an account
    cannot sign up there and is told to ask the server's admin for one. A password user who opens an invite link signs
    in with the form and joins as today.
18. **The desktop app** finds the option in `capabilities.signIn.providers` and needs no change: its "Sign in"
    opens the browser at `/auth/authorize?provider=password`, the user signs in on the server's page, and the loopback
    redirect finishes as for any provider. The app's own text can later say "Username and password" more nicely; that
    is an app change for the Head of Development, not needed for this.
19. **Adding Google, GitHub or OIDC later: separate accounts in this ADR.** An account is found by `(provider,
    subject)`, never by email (ADR-0014), and that stays: a first Google sign-in makes a new account, even with the
    same email as a password account. The owner who set up `admin` by password and later adds Google signs in with
    Google, then gives that account admin from the admin page (or keeps using the password account). Linking a second
    sign-in method to an existing account ("Add Google to this account", proven by signing in with both) is a
    follow-up: it needs a signed-in account page that the server does not have yet. See Open questions.

### Data

20. **Migration 024, additive only**, on PostgreSQL and PGlite (ADR-0065 rule 20):

    ```sql
    CREATE TABLE IF NOT EXISTS password_credentials (
      user_id     text PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
      username    text NOT NULL UNIQUE CHECK (username ~ '^[a-z0-9][a-z0-9._-]{2,63}$'),
      hash        text NOT NULL CHECK (hash LIKE 'scrypt$%'),
      must_change boolean NOT NULL DEFAULT true,
      updated_at  timestamptz NOT NULL DEFAULT now(),
      updated_by  text REFERENCES users (id) ON DELETE SET NULL
    );
    ```

    `identities`, `auth_requests`, `auth_codes` and `sessions` already keep the provider as free text, so `password` needs
    no change there. Rate-limit rows use the existing table. No backfill. The demo has password sign-in off, so the
    table stays empty there, but it is applied to Neon first (`scripts/prod-db.sh migrate`) before the server build
    that reads it is deployed, as `docs/deploy/release.md` requires.

## Consequences

- Positive: a new self-hoster runs one compose file, opens `http://127.0.0.1:8080/admin/setup`, creates the admin, and
  signs in from the desktop app with a username and password. No OAuth app, no token pasting.
- Positive: no app release is needed; every released desktop app shows the new option.
- Negative: the server now holds password hashes, which a backup contains too. scrypt makes them slow to guess; the
  backup is already treated as holding everything (ADR-0065 rule 17).
- Negative: a public server is claimable for 15 minutes after its first start (rule 15). `ADMIN_PASSWORD` avoids it.
- Negative: per-account limits let a stranger slow one account's password sign-in (rule 9).
- Follow-up, in this order, each its own pull request: migration 024 and `password.ts` (hash, verify, limits); the
  broker's `password` provider and form, with must-change; the admin page's username, temporary password and reset,
  and the CLI commands; `ADMIN_PASSWORD` and the first-visit setup on the setup page; compose defaults
  (`PUBLIC_URL`), `self-host.md` and `self-host.th.md` ("Your first sign-in"), CHANGELOG.

## Test plan

On PostgreSQL and on PGlite (`THOTH_TEST_DB=pglite`), test-first:

- **Hashing (unit):** the hash format and parameters; a wrong password, a changed salt or key, and an unknown format
  are refused; the dummy hash takes the same path; at most two hashes run at once.
- **Sign-in (test-db):** desktop and web clients get a code through `provider=password` with PKCE, state, `iss` and
  the binding cookie checked as for an upstream provider; the same refusal text for a wrong username and a wrong
  password; disabled accounts refused; per-IP and per-account limits reached and released, with no limit settings set;
  plain http to a LAN Host refused and loopback accepted; a form from another origin refused; must-change asks for a
  new password before any code is issued and the temporary password stops working; audit events written and no
  password, hash or unknown username in any audit row or log line.
- **Config:** `PASSWORD_SIGNIN` on by default, `off` honored, always off with `THOTH_PROFILE=trial`;
  `capabilities.signIn` present with only password; `ADMIN_PASSWORD` ignored on the trial with a warning.
- **First admin:** `ADMIN_PASSWORD` creates the admin once with must-change, is ignored when an admin exists, and
  never works after the first change; the setup page is open within 15 minutes of start and closed after (a test clock
  for the start time), reachable through the setup link after; two browsers at once make exactly one admin; the start
  log names the right path.
- **Admin page:** create a user with a username shows the temporary password once (never stored or logged); reset
  ends that account's sessions and is audited; the last admin rules still hold.
- **Invite pages:** a password user joins through an invite link; someone without an account is told to ask the admin.
- **End to end:** the published `compose.pglite.yaml` on a built image: first start, setup page, desktop-style sign-in
  through the loopback redirect (the e2e harness's fake client), as in the step-5 image runs.

## Alternatives considered

- **A separate password endpoint for the desktop app** (no broker). Needs an app release and a second code path for
  every server page; the provider shape needs neither.
- **Open self sign-up with a password.** Anyone who finds the server gets an account; this server has no email
  verification or abuse handling for that. Admin-created accounts only.
- **Linking accounts by email.** Rejected in ADR-0014: an upstream provider may not verify the email, and an admin can
  type any email into a password account, so linking by email would hand accounts over.
- **A setup page with no time window** (first visitor wins, forever). Too easy to claim a public server that its owner
  started and forgot. **No setup page at all** (log link only). Safer, but the owner chose a first-visit page; the
  window plus the link keeps both.
- **argon2id.** Better against GPUs, but needs a native dependency; scrypt is built into Node and the hash format
  leaves room to change later.

## Open questions

- **Linking a second sign-in method** to an existing account (rule 19): where it lives (a server account page, or the
  desktop app's account settings through a new API) and whether to build it with this ADR or after.
- **Changing a username.** Not in this ADR; an admin can create a new account instead.
- **Desktop text.** Whether the app should show password sign-in differently from the provider buttons (Head of
  Development's call; works unchanged).
