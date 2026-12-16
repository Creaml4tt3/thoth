# ADR-0067: Built-in username and password sign-in, and a first-run setup

- **Status:** Accepted 2026-12-16 (the owner approved revision 4 at fa64d09e: "approve, plan and build"). The
  implementation follows the order under Consequences.
  - Revision 4 (2026-12-16) answers the third design review:
    - a threat model for plain-HTTP proxies, with three mitigations (the Head of Development's ruling);
    - `Referrer-Policy: same-origin` on the credential forms, and the external authority compared behind TLS;
    - an upstream setup that is one transaction after the provider exchange, and one POST budget for setup;
    - legacy origins resolve only to `PUBLIC_URL`, and the origin is checked before any code or token changes state;
    - restart, expiry and lock-wait details of the flow; reset against Grant admin;
    - the pinned blocklist, the allowed hash parameters, `list-admins` redaction and the form body cap.
    - After the final check: a YAML-parsing compose test, the nginx redirect to `PUBLIC_URL`'s authority, the change
      pending state, and the digest of the whole shipped blocklist file.
  - Revision 3 (2026-12-16) writes in the owner's four decisions of 2026-12-16 and answers the second design review:
    - one origin rule for a server without `PUBLIC_URL`;
    - a transport rule based on the browser's view, which works behind a Docker or Podman bridge;
    - the zero-admin check only for bootstrap;
    - credential versions serialized on the account row;
    - NIST blocklist rules;
    - exact state transitions;
    - the completion redirect under `form-action`.
  - Revision 2 answered the first review.
- **Date:** 2026-12-16
- **Deciders:** owner.
  - 2026-12-16, first: a self-hoster signs in the first time without Google, GitHub or OIDC. Password is one more
    method on the server's own sign-in page. `PASSWORD_SIGNIN=off` turns it off, and it is always off on the trial.
    `ADMIN_PASSWORD` sets up the first admin.
  - 2026-12-16, later:
    - **(A)** with `ADMIN_PASSWORD`, sign in with it; without it, the setup page always asks for the one-time code from
      the server log, with no tokenless setup on any listener;
    - **(B)** plain-HTTP password sign-in only on the same machine, HTTPS for other devices;
    - **(C)** sole-admin recovery with `reset-password` on the host, and the web resets non-admin accounts only;
    - **(D)** no account linking for now.
  - The details are this ADR's.
- **Amends:**
  - ADR-0014: the broker can exist without `PUBLIC_URL` or an upstream provider, and there is a second kind of
    identity.
  - ADR-0024: invite pages offer the password form too.
  - ADR-0065 rule 4: the setup link becomes a setup code typed into the page, and it can also create a password admin.
  - ADR-0065 rule 6.2: the admin page creates password users and resets passwords.

## Context

Today a new self-hoster gets a server that only takes pasted personal access tokens. The published compose files set
no sign-in provider, and setting one up (an OAuth app at Google or GitHub, or an OIDC server) is the hardest step of
self-hosting. The desktop app's "Sign in" needs `capabilities.signIn`, which a server has only when a provider and
`PUBLIC_URL` are set. The first admin comes from a setup link in the log or from `make-admin` on the command line.

How sign-in works now (ADR-0014, `docs/protocol/sign-in.md`):

- The server is an OAuth 2.0 authorization server for its own clients (`thoth-desktop`, `thoth-web`), and a client of
  upstream providers.
- `/auth/authorize?provider=<id>` stores an auth request (state, a browser-binding cookie, PKCE) and sends the browser
  upstream.
- The callback consumes the auth request on arrival. It finds or creates the account by `(provider, subject)` in
  `identities`, never by email, and returns a code.
- Server pages (invite pages, the admin page and its setup link) start the same sign-in through `startPageSignIn()`
  with their own client IDs. They get the account back through a hook instead of a code.
- The desktop app reads `capabilities.signIn.providers`, shows one button per entry, and sends `provider=<id>`.
  - It accepts only `https`, or `http` on `127.0.0.1`, `[::1]` or `localhost`, and refuses `http://192.168.x.x` before
    it fetches anything (`crates/thoth-host/src/remote/address.rs`).
  - It compares `iss` exactly with the origin it saved (`remote/loopback.rs`, `check`).
  - Its loopback listener waits 5 minutes.

The published compose files publish the server on `127.0.0.1:${THOTH_PORT}` only. With Docker or Podman, a browser on
the host reaches the container from a bridge peer address, not from loopback. So a check on the socket address
refuses the server's own operator.

## Decision

### Password is a provider of the broker

1. **One more provider, `password`, served by the server itself.**
   - `capabilities.signIn.providers` lists `{ "id": "password", "name": "Username and password" }` next to any
     upstream provider.
   - `/auth/authorize` with `provider=password` stores the auth request as today. Instead of redirecting upstream, it
     answers with the server's own form (rule 12).
   - When the form succeeds, the server continues exactly where the upstream callback continues today: a code for
     `thoth-desktop` and `thoth-web`, the hook for the invite page, the admin page and the setup page.
   - *Why a provider:* the desktop app (every released version), the web client and the server pages already list
     providers and need no change. The protocol member is an open list, so `protocolVersion` stays 1.x.
2. **When `password` is listed.**
   - `PASSWORD_SIGNIN` is `on` by default; `off` turns it off. With `THOTH_PROFILE=trial` it is always off.
   - While it is on, `password` is listed only when at least one password account exists or no admin exists yet. So a
     server upgraded from 0.17 shows no button that nobody can use. One indexed query, cached for 60 seconds.
3. **One origin rule.** One function, `brokerOrigin(request)`, decides whether the broker serves a request and at
   which origin. Every caller uses it: capabilities, `/auth/*`, the password form and its POSTs, `startPageSignIn()`,
   the token endpoint, and the invite and admin pages' cookies and links.
   - **With `PUBLIC_URL`:** its origin, for every request (today's behavior).
   - **Without `PUBLIC_URL`** (the published compose files), the origin comes from the request:
     - **Conditions:** only when `TRUST_PROXY` is off, and only for a `Host` that parses as an authority with no
       userinfo or path whose host is exactly `127.0.0.1`, `[::1]` or `localhost`.
     - **Canonical form:** `new URL("http://" + host).origin`. That lower-cases the host, drops a default port and
       brackets IPv6. The desktop's `server_origin` uses the same WHATWG serialization, so `iss` matches what the app
       saved byte for byte.
     - **Scheme:** always `http`. The server terminates no TLS itself, and with `TRUST_PROXY` off no proxy is trusted
       to say otherwise.
     - **Providers:** only `password` is served; upstream providers need a fixed redirect URI, so they need
       `PUBLIC_URL`.
   - **Any other request:** no broker. No `capabilities.signIn`, `/auth/*` answers 404, and the server pages offer no
     sign-in, as on a server without providers today.
   - **Bound to the flow:** the origin is stored on the auth request (`auth_requests.origin`) and copied to the code
     (`auth_codes.origin`) and the session (`sessions.origin`).
     - **What is stored:** `NULL` when the origin is `PUBLIC_URL`'s, which is also what every row written before
       migration 024 holds; the canonical request origin otherwise. `NULL` resolves only to the `PUBLIC_URL` configured
       now, never to the request: with `PUBLIC_URL` unset, a `NULL` row matches no origin.
     - The form's POSTs must arrive with that canonical `Host` (without `PUBLIC_URL`) and an `Origin` header equal to
       that origin (rule 4).
     - The redirect carries `iss` = that origin.
     - `/auth/token` refuses a code or a refresh token whose origin differs from its own `brokerOrigin`. **That check
       comes first**, before anything changes: before the code is burned or a replayed code revokes its session in
       `redeemCode()`, and before a refresh token is rotated or its reuse revokes the session in `refreshSession()`
       (`signin/sessions.ts`). A wrong origin answers `invalid_grant` and changes no row, so a request at the wrong
       origin can neither use nor destroy a token.
     - **When `PUBLIC_URL` changes:** `NULL` rows follow it, as sessions do today; rows that hold a loopback origin no
       longer match (with `PUBLIC_URL` set, `brokerOrigin` is its origin for every request), so those clients sign in
       again. **When `PUBLIC_URL` is removed:** `NULL` rows match nothing, so every client signed in at the old
       `PUBLIC_URL` signs in again at a loopback origin. Access tokens already issued live out their short lifetime
       (`accessTokenTtlSeconds`); personal access tokens are not sign-in sessions and keep working.

     `http://localhost:8080` and `http://127.0.0.1:8080` are two origins; each flow works for the one the user typed.
   - **With `PUBLIC_URL` unset, what works:**
     - **The desktop app** on the same machine at `http://127.0.0.1:<port>` or `http://localhost:<port>`.
     - **The admin page and the setup page** on the same machine.
     - **Invite pages:** only when opened at a loopback origin. Elsewhere they show today's text without sign-in.
       Today `registerInvitePages` reads `signIn.publicUrl` and the web redirect once, at registration
       (`invite-pages.ts`); the follow-up makes it take the origin, and the ticket cookie's `Secure` flag, from
       `brokerOrigin` per request.
     - **Not available:** the web client and its "open the web app" link, which still need `PUBLIC_URL` and a web
       redirect URI.
     - **Share links** are unaffected.
4. **Password traffic stays off plain HTTP on a network (decision B).** Every password form and every password POST
   checks the browser's view of the request: the sign-in form, the change step, the change page, the setup page, the
   admin page's create and reset, and the invite page's form. A request is accepted when either:
   - **proxied HTTPS:** `TRUST_PROXY` is on and the last `X-Forwarded-Proto` is `https`. An `https` `PUBLIC_URL` alone
     is not proof, because the backend may also be reached directly over plain http. The guide therefore says:
     behind a TLS proxy, set `TRUST_PROXY=true`; or
   - **same machine:** `TRUST_PROXY` is off, the `Host` is a loopback authority (rule 3), and on a POST the `Origin`
     header is present and equals that canonical origin.

   **The `Origin` check is its own function, `exactOrigin(request, origin)`,** separate from `sameOrigin()`'s CSRF
   check (`http.ts`):
   - It compares the `Origin` header byte for byte with the flow's origin (rule 3). Behind TLS that is `PUBLIC_URL`'s
     origin, never the backend's `Host`: a proxy may rewrite `Host` (nginx's `$host` drops a non-default port), and
     the browser's `Origin` is what the user typed.
   - A missing `Origin`, or `Origin: null`, fails closed. `sameOrigin()` falls back to `Sec-Fetch-Site: same-origin`
     in that case; `exactOrigin` never does, and `Sec-Fetch-Site` is never evidence of loopback or of TLS.
   - **So the browser sends `Origin`:** every page that holds a credential form (the sign-in form, the change step and
     page, the setup page, the admin page's create and reset, the invite page's password form) sends
     `Referrer-Policy: same-origin`, in the header and in `<meta name="referrer">`, as the invite join form does
     (`FORM_REFERRER_POLICY`, `invite/html.ts`). With today's `no-referrer`, Fetch serializes a form POST's `Origin`
     as `null`. Every other sign-in, admin and setup page keeps `no-referrer`, and so do the 302s that carry codes.

   The socket's peer address is **not** checked. Rule 4's only job is to keep a password from crossing a network in
   plain text, and the peer address is the wrong evidence for that: a host browser behind a Docker or Podman bridge
   arrives from a bridge address. Proving that the operator is present is not this rule's job; decision A does that
   with the setup code. Why nothing worse gets through:
   - A browser on another device that opened the server by its LAN address sends that address as `Host`, and is
     refused. The desktop app refuses such an address before it even asks.
   - A client that forges a loopback `Host` over the network exposes only its own traffic.
   - DNS rebinding puts the attacker's host name in `Host`, and is refused.
   - A same-host proxy with no TLS that rewrites `Host` to `127.0.0.1` (nginx's bare `proxy_pass`) passes the remote
     browser's `Origin` through unchanged. That `Origin` is not loopback, so every password POST from outside is
     refused, but only after the browser has sent it in plain text. That case is outside this ADR (see "Threat model:
     plain-HTTP proxies" below).

   The admin page's existing transport check (`adminTransportAllowed`, PR #164) gets the same `Origin` rule on POSTs
   in the follow-up.
5. **Proxies.** The guide keeps the backend private: the compose files publish on `127.0.0.1:${THOTH_PORT}` only, and
   the guide says not to change that. Its Caddy and nginx snippets set `X-Forwarded-Proto` and **overwrite**
   `X-Real-IP` with the peer address, because `clientIp()` takes `X-Real-IP` as is once `TRUST_PROXY` is on. No setup
   token appears in any URL any more (rule 21), so access logs need no filtering.
   - **A proxy must terminate TLS and redirect HTTP to HTTPS before it forwards anything.** Caddy does both by default.
     The nginx sample gets a `listen 80` server that only answers
     `return 301 https://<PUBLIC_URL host and port>$request_uri;`, a placeholder the operator replaces with
     `PUBLIC_URL`'s authority, written out (for example `https://thoth.example.org$request_uri`, or
     `https://thoth.example.org:8443$request_uri`). It never redirects to `$host`, which drops the port and would send
     a server on a non-default HTTPS port to 443. Its TLS server passes `proxy_set_header Host $http_host;` (the
     authority the browser sent, port included) instead of `$host`.

#### Threat model: plain-HTTP proxies

*The Head of Development's ruling (2026-12-16), from the third review's Critical finding.* A same-host proxy that
serves plain HTTP to the network and rewrites `Host` to a loopback address passes rule 4's GET check. The browser then
sends the password or the setup code across the network in clear text, and the server refuses the POST only after it
has arrived. **This is out of scope**, as it is for the existing OIDC flow: an operator who puts a plain-HTTP public
proxy in front of the server already exposes every bearer token, refresh cookie and page in clear text. Mitigations:

- **(a) Local HTTP mode relies on loopback publishing.** The published compose files publish the server on
  `127.0.0.1:${THOTH_PORT:-8080}` only. `apps/server/test/compose.test.ts` (added with revision 4) parses all three
  files as YAML and requires every service's published ports to be exactly that one mapping on the server, so a second
  mapping, one on every address, or a long-syntax entry without `host_ip` fails it.
- **(b) The guide's proxies terminate TLS and redirect HTTP to HTTPS** before forwarding (rule 5). Caddy does both by
  default; the nginx sample is changed to do both in follow-up step 5.
- **(c) Exact `Origin`, failing closed** (rule 4): a missing or `null` `Origin` is refused, and `Sec-Fetch-Site` is
  never taken as evidence of loopback.

*Cost if wrong:* someone who runs a plain-HTTP proxy leaks the password. That person already leaks everything else.

### Accounts and passwords

6. **A password account is an ordinary account** (`users` row, display name, optional email) with one row in
   `password_credentials`. That row holds:
   - a unique username;
   - the hash;
   - `version`, raised at every set, change and reset;
   - `must_change`;
   - `temp_expires_at`, the end of a temporary password's life;
   - when the password was last set, and by whom.

   Usernames are 3 to 64 characters of `a-z 0-9 . _ -`, start with a letter or digit, and are compared in lower case.
   There is no self sign-up.
7. **Admins create users with a temporary password.**
   - The admin page's "Create a user" gets an optional username. With one, the server makes a temporary password of 20
     random characters from a 32-character alphabet, valid for 72 hours, with `must_change` set.
   - The account's first workspace is made in the same transaction.
   - The temporary password is shown once, in the POST's own answer with `cache-control: no-store`: the existing
     one-time answer for a new token. It never goes in the session's `flash`, which the database keeps.
   - The CLI has the same: `create-user --username <name> --out <file>`, written in rule 9's order.
8. **Changing a password.**
   - **After a temporary password:** the change step of rule 12.
   - **Signed-in users:** "Change password" on the sign-in form opens `/auth/password/change`. This is a sign-in of its
     own and needs no session.
     - Identity is proved by username plus current password.
     - It counts toward the same admission (rule 11) and goes through the same hashing queue.
     - Its CSRF protection is a double-submit cookie like the admin page's pre-session form.
     - A temporary password whose `temp_expires_at` has passed does not work here either: the same "wrong" answer. A
       `NULL` `temp_expires_at` (the `ADMIN_PASSWORD` account, rule 19) has no deadline.
   - **Either way:** the new password must not verify against the current hash, and the change runs under rule 13's
     lock and raises `version`. It ends the account's sign-in and admin sessions. Its personal access tokens keep
     working, and the confirmation says so and links to where they are revoked.
9. **Resetting a password.**
   - Under rule 13's lock, a reset sets a new temporary password (rule 7) and `must_change`, and raises `version`, which
     invalidates everything in flight (rule 13). It also ends the account's sign-in and admin sessions, and clears its
     per-username throttle counter (rule 11) but not the per-IP one.
   - The reset form says, before and after: "Personal access tokens of this account keep working (N active); revoke
     them on the Tokens page", with the link.
   - `node src/cli.ts reset-password (--user <id> | --username <name>) --out <file>` does the same, in this order:
     1. Generate and hash the new password.
     2. Open the file with `wx` and mode 0600. If it cannot be written, stop with nothing changed.
     3. Write the file and `fsync` it.
     4. Commit the reset.
     5. If the commit fails, delete the file.
10. **Who may reset whom (decision C).**
    - On the admin page, an admin resets only accounts that are not admins. The reset re-reads the target's
      `is_server_admin` inside its own transaction, under the `users` row lock it takes for rule 13 (`FOR UPDATE`), the
      same row lock `makeAdmin()` takes (`admin.ts`). A **Grant admin** that commits first makes the reset refuse
      ("This account is now an admin; reset its password on the host"); one that commits after finds a non-admin's
      reset already done. The reset takes no table lock, so the two never wait on each other in a circle.
    - Another admin's password, and the sole admin's own, are reset only on the host:
      `reset-password --username <name>`.
    - An operator who forgot their username runs `node src/cli.ts list-admins`, which prints each admin's ID, display
      name and username, never an email. An OIDC account made before this ADR may have its email as display name
      (`displayNameOf` falls back to it, `signin/providers.ts`), so a display name that contains `@` prints as
      `(hidden: looks like an email address)`.
    - The guide's recovery steps:
      - **PGlite** (only one process can open the folder):
        1. `docker compose stop server`
        2. `docker compose run --rm server node src/cli.ts list-admins`
        3. `docker compose run --rm server node src/cli.ts reset-password --username <name> --out /data/reset.txt`
        4. Read the file, then delete it.
        5. `docker compose start server`
      - **PostgreSQL:** the same commands with `exec` while the server runs.
11. **Admission before hashing; limits always on.** These limits are not stored settings and cannot be turned off.
    Every POST that would hash passes these steps first, in order:
    1. **Per-IP admission:** an atomic `hit()` on `pw-ip:<sha256(client IP)>`, 20 per 15 minutes. It counts attempts,
       not failures.
    2. **Per-username admission:** `hit()` on `pw-name:<sha256(lower-cased typed username)>`, 10 per 15 minutes. The
       answer is the same for a real username, an unknown one and a disabled account.
    3. **A bounded hash queue:** 2 running, 16 waiting. Past that, 503 "The server is busy, try again in a minute",
       before any database write.

    Either limit answers "Too many attempts, try again in N minutes" without hashing.
    - Form starts are limited to 60 per 15 minutes per IP, always on: `/auth/authorize?provider=password` and the GETs
      of the change and setup pages. The limit is applied in the broker, where a password sign-in starts, so the admin
      page's and the invite page's password starts count too, not only the desktop's and the web's.
    - **Setup POSTs** have one always-on budget for every method (password, provider, token): 10 per 15 minutes per
      IP, a `hit()` on `setup-ip:<sha256(client IP)>`, checked before the code is looked up and before rule 18's lock
      is taken. A refused POST reads nothing and locks nothing.
    - Page sign-in starts already count against the per-IP limit inside `startPageSignIn()` (PR #164).
    - The client IP is `clientIp()`.
    - The per-username limit lets a stranger delay one account's password sign-in, 15 minutes at a time. The owner
      still has a token, another provider, an admin reset (which clears the counter) or the CLI.
12. **The sign-in flow, state by state.** The auth request keeps today's 10-minute life and stores the client's OAuth
    parameters (client, redirect URI, PKCE challenge, client state) and the origin (rule 3).
    - **The form** carries the state, and the binding cookie must match on every POST.
    - **States of an auth request** (password provider):
      - **awaiting password:** `consumed_at` and `password_user_id` are `NULL`. Only here does a wrong password count.
      - **change pending:** `consumed_at` is `NULL` and `password_user_id` is set. A correct password on a
        `must_change` account moves the request here, under the request row lock (step 5 below). Failures no longer
        count against it, and only the change step continues it.
      - **consumed:** `consumed_at` is set, by a code, by the 5th failure, or by the change step.
    - **A wrong password** is one atomic statement, bound to the browser:
      ```sql
      UPDATE auth_requests
      SET password_attempts = password_attempts + 1,
          consumed_at = CASE WHEN password_attempts + 1 >= 5 THEN clock_timestamp() END
      WHERE state_hash = $1 AND binding_hash = $2 AND consumed_at IS NULL AND password_user_id IS NULL
        AND expires_at > clock_timestamp()
      RETURNING password_attempts
      ```
      Retries keep the same state and cookie. The 5th failure consumes the request. No row back means the request is
      expired, gone, consumed, or change pending; the answer re-reads the row and shows the change step for a change
      pending request, "This sign-in expired" otherwise.
    - **A fresh clock.** Every expiry check in this flow uses `clock_timestamp()`, never `now()`: in PostgreSQL `now()`
      is the transaction's start, and a transaction that waited for a lock would judge expiry by the time before it
      waited.
    - **A correct password.**
      1. The hash and its `version` are read first, and the hash is checked outside any transaction (rule 15).
      2. Then one transaction locks the auth request (`FOR UPDATE`) and the account row (rule 13).
      3. After both locks are held, it re-reads and re-checks, against `clock_timestamp()`: the request is unconsumed,
         live and bound to this cookie; the account is not disabled; `version` is still the one read before hashing;
         and a temporary password is still within `temp_expires_at`. If anything changed, the answer is "This sign-in
         expired". The wrong-password statement takes the same request row lock, so a correct password and a 5th
         failure at the same moment serialize, and whichever commits first wins: a 5th failure first leaves a consumed
         request, which the correct password then refuses; a correct password first leaves a code issued (consumed)
         or, on a `must_change` account, a change pending request, which the failure's `WHERE` no longer matches.
      4. When no change is needed, it consumes the request and issues the code, carrying `credential_version` and the
         origin.
      5. For an account with `must_change`, it moves the request to **change pending** instead, in the same
         transaction under the same lock: it records `password_user_id`, `password_version`, and
         `password_proof_until = least(clock_timestamp() + 5 minutes, the request's expiry, temp_expires_at)`. `least()` skips a `NULL`, so the `ADMIN_PASSWORD` account (`must_change`, no
         `temp_expires_at`, rule 19) gets the earlier of the first two. The form then asks for a new password twice.
    - **The change step** (`POST /auth/password/change-step`).
      1. Same state, cookie and origin.
      2. The new password is hashed first.
      3. One transaction locks the request and the account row. After the locks, it re-reads the request and requires
         a live proof (`password_proof_until > clock_timestamp()`), then runs
         `UPDATE password_credentials SET … , version = version + 1, must_change = false WHERE user_id = $1 AND version
         = $2 AND must_change`. That must change exactly one row.
      4. Only then is the request consumed and the code issued, with the new version.
      5. Zero rows means a reset or another change won: "This sign-in expired".
    - **Starting again.** An expired, consumed or exhausted request shows "This sign-in expired".
      - **While its row still exists**, the page adds a **Start again** link: `/auth/authorize` with
        `response_type=code` (required, `signin/routes.ts`), the stored `client_id`, `redirect_uri`, `code_challenge`,
        `code_challenge_method`, `state` and `provider=password`, so it makes a new auth request with the client's own
        parameters.
      - **The row may be gone** (maintenance deletes expired auth requests), and the server cannot know whether the
        desktop app's 5-minute loopback listener is still alive. So the page always also says: "If nothing happens,
        go back to the app and choose Sign in again." Without the row, that sentence is the whole page.
      - Page clients (invite, admin, setup) start again from their own page.
    - **Completion under `form-action`.** A successful POST answers 303 to the client's redirect URI. Chromium applies
      `form-action` to the redirects that follow a form POST. So the password pages send
      `form-action 'self' <origin of this request's redirect URI>`, computed per request. For the desktop that is its
      exact loopback origin, for example `http://127.0.0.1:53682`; page clients get `'self'` only. Every other sign-in
      page keeps `form-action 'none'`.
13. **Credential versions, serialized on the account row.** Every step that changes or relies on a password's
    `version` locks the `users` row in the same transaction:
    - **Reset and change** lock it `FOR UPDATE`, then raise `version`.
    - **`redeemCode()`** already locks the row through `activeAccount()`. For `provider = 'password'` it compares
      `password_credentials.version` with the code's `credential_version` under that lock.
    - **The invite join** today locks only the ticket. It also locks the account row (`FOR SHARE`) and compares the
      ticket's `credential_version`.
    - **The page hooks** (`adminSignedIn`, `adminSetupSignedIn`, `inviteSignedIn`) receive the verified
      `credentialVersion` from the broker for password sign-ins. The admin page's `openSession` locks the account row
      and compares it before it creates an admin session. So after a reset, nothing can make a session from a bare
      user ID that was checked earlier.

    A reset that commits first makes each of these refuse. One that commits after finds the session or join already
    made, and ends the sessions itself (rule 9).
14. **Password rules: NIST SP 800-63B-4 §3.1.1.2.**
    - **Length:** 15 to 256 characters, counted in code points after **NFC** normalization, which is also what is
      hashed. Any printable character, spaces and Unicode included.
    - **No composition rules and no periodic expiry.**
    - **The blocklist compares the whole password, never a substring**, after NFC and lower-casing. Entries come from:
      - **the bundled list** `apps/server/assets/password-blocklist.txt`:
        - Source: SecLists (MIT, "Copyright (c) 2018 Daniel Miessler"),
          `Passwords/Common-Credentials/10-million-password-list-top-1000000.txt` at commit
          `2d5dc7504a40962c53f932a6d9d5ece4b213dfc6` (2025-05-08). That file's SHA-256 is
          `1843265e3860a97f417b2236dfa332a0d93b38efef0fee1a0a291fdba5458478` (999,998 lines).
        - Filtered to 15–256 code points after NFC, lower-cased, deduplicated and sorted in JavaScript's default string
          order: **9,728 entries**.
        - **The shipped file** is one pointer line, then the entries, one per line, with a final newline. The pointer
          line is exactly
          `# SecLists 2d5dc7504a40962c53f932a6d9d5ece4b213dfc6, Passwords/Common-Credentials/10-million-password-list-top-1000000.txt; MIT, see password-blocklist.LICENSE`.
          The reader skips line 1 only, by position; every other line is an entry.
        - **The pinned digest is the whole shipped file's**, pointer line included: 171,648 bytes (about 168 KiB),
          SHA-256 `ed009713c0e43fc92e7866f61c583d0bdf2ba655ed1c844fcff264a1f669d2c7` (computed for this revision).
        - **The MIT notice ships with the list:** `apps/server/assets/password-blocklist.LICENSE` is SecLists'
          `LICENSE` at the same commit.
        - `scripts/password-blocklist.sh` downloads that commit, checks the source file's SHA-256, regenerates the
          shipped file and checks its SHA-256. To update, bump the pinned commit and both hashes in the script, run it,
          and commit the list. A unit test hashes the whole shipped file and compares it with the pinned value, and
          checks that the entries are sorted, NFC and in range.
        - The Containerfile already copies `apps/server/assets`, and the image test checks the file is there.
      - **context entries:** the username, the display name, the server's host name and each of its labels, `thoth`
        and `thothnotes`. Each counts as itself, doubled, and followed by up to four digits or one of `! @ # .`.
      - **one character repeated.**

      A refused password gets the reason shown.
    - The 20-character temporary passwords and a valid `ADMIN_PASSWORD` meet these rules.
15. **Hashing: Node's built-in `crypto.scrypt`.**
    - **Parameters:** N = 2^16, r = 8, p = 2 (64 MiB per hash; a row of the OWASP cheat sheet's equal-cost table),
      16-byte salt, 32-byte key.
    - **`maxmem`** = 2 × 128 × N × r per call.
    - **Accepted stored hashes are an allow-list of exact tuples**, the parameter sets this server writes: (N, r, p) =
      (2^16, 8, 2), and (2^15, 8, 3) if the benchmark below chooses it. Any other tuple counts as an unknown format and
      takes the dummy path. A later release that changes the parameters adds its tuple in the same release, so no
      stored hash ever costs more than the server's own.
    - **Memory: a working-set estimate of 128 MiB**, 2 hashes at once × 128 × N × r = 64 MiB each. It is an estimate
      of scrypt's own buffers, not a measured process peak; the benchmark records the measured RSS beside it.
    - **Benchmark first:** the first implementation PR benchmarks on a 1 vCPU / 1 GiB VPS and a Raspberry Pi 4. If one
      hash takes over 1 second, it drops to N = 2^15, r = 8, p = 3 (32 MiB, 64 MiB peak) and records the numbers here.
    - **Stored format:** `scrypt$<N>$<r>$<p>$<salt>$<key>`, compared with `timingSafeEqual`.
    - **Unknown and disabled accounts** take the same path against a fixed dummy hash.
    - **Never inside a transaction** (PGlite has one connection).
    - **One queue** for every scrypt call.
    - Older parameters are rehashed after a correct sign-in.
16. **One public answer.** A wrong username, a wrong password, an expired temporary password and a disabled account all
    get "The username or password is wrong", after the same work. A username that matches no account is never logged
    or audited.
17. **Audit events** (no secret in any):
    - `password.set`;
    - `password.reset` (actor: the admin, or none from the CLI);
    - `password.created`;
    - `admin.bootstrapped` (`via`: `env` or `setup-code`);
    - `signin.failed` (`method: "password"`, plus a reason). It is written only while that IP's admission count is
      within its limit; past it, one `signin.limited` per key per window.

### The first admin (decision A)

18. **One lock; the zero-admin check only for bootstrap.**
    - **The lock:** every grant of server admin takes `LOCK TABLE admin_setup_tokens IN EXCLUSIVE MODE`, so a grant and
      a bootstrap never interleave. `makeAdmin()` and the setup link's grant already do.
    - **The zero-admin check:** only the bootstrap paths re-check "no active admin" (`NO_ADMIN`) under that lock:
      `ADMIN_PASSWORD` at start (rule 19) and the setup page (rule 20). `makeAdmin()` keeps no such precondition: it
      also backs the CLI's `make-admin` and the admin page's **Grant admin** (`routes/admin-pages.ts`, `grant-admin`),
      which run while admins exist.
    - **One transaction:** a bootstrap commits the `users` row, `password_credentials`, the first workspace,
      `is_server_admin`, the burned setup token and the audit events together. The password is hashed first. Of two
      bootstraps at once, exactly one wins; the other gets "An admin already exists" with nothing written.
    - **The provider path too.** Today `pageCallback()` resolves or creates the account in its own transaction
      (`findOrCreateAccount()`, `signin/routes.ts`) before the setup hook re-checks and burns the token, so an expired
      code, a restart that replaced it, or a lost race leaves an account and a workspace with no admin. For the setup
      client the order changes: the external exchange first (no transaction open), then **one** transaction that takes
      rule 18's lock and, in order: checks the setup token is unused and live (`clock_timestamp()`), checks no active
      admin exists, resolves or creates the account by `(provider, subject)` with its first workspace, grants admin,
      burns the token and writes the audit events. Any refusal rolls back all of it; nothing is left behind.
19. **Path A, `ADMIN_PASSWORD`, resolved before the server listens.**
    - **At start**, before `listen()` and before a setup code is issued, while password sign-in is on and no active
      admin exists: the server creates the password account `ADMIN_USERNAME` (default `admin`) as the admin, with
      `must_change`.
    - **Startup fails**, naming the variable and never its value, when the value breaks rule 14, or the username is
      invalid or taken by an account that is not an admin, or `PASSWORD_SIGNIN=off`. On the trial, both variables are
      ignored with a warning.
    - **An admin already exists:** the variables are ignored and not checked, and the log says so.
    - **The value** has no 72-hour life. It stops working at the first change, because `version` moves.
    - **With `ADMIN_PAGE=off`**, Path A still makes the admin; the setup page does not exist.
    - **Compose:**
      - `.env` only fills `${…}` in a compose file, so both published services pass the variables through explicitly:
        `compose.yaml` and `compose.pglite.yaml` gain `PASSWORD_SIGNIN: ${THOTH_PASSWORD_SIGNIN:-}`,
        `ADMIN_USERNAME: ${THOTH_ADMIN_USERNAME:-}` and `ADMIN_PASSWORD: ${THOTH_ADMIN_PASSWORD:-}`.
        `compose.external.yaml` passes everything in `server.env` already.
      - An empty value counts as unset (`present()` in `config.ts`).
    - **Afterwards:**
      1. Delete the line from `.env` or `server.env`.
      2. Run `docker compose up -d`, which recreates the container (`restart` keeps the old environment).
      3. Check without printing the value:
         `docker compose exec server sh -c '[ -z "${ADMIN_PASSWORD:-}" ] && echo "ADMIN_PASSWORD is not set" || echo "ADMIN_PASSWORD is still set"'`.
    - **Docker and Podman:** with rule 4's browser-view check, the admin made this way signs in from the host browser
      and from the desktop app on the host.
20. **Path B, the setup code; never tokenless.** Without `ADMIN_PASSWORD` and while no admin exists, `/admin/setup`
    always asks for the one-time setup code. It does so on every listener: loopback, LAN and proxy alike.
    - **The code** is today's setup token: one use, one hour, replaced at every start, stored as its SHA-256 (ADR-0065
      rule 4).
    - **The page** is one form: the code, then one of:
      - "Create a username and password" (display name, username, password twice), when password sign-in is on;
      - "Sign in with <provider>" (a submit button per upstream provider);
      - "Paste a token".
    - **`POST /admin/setup`** checks the code first, under rule 18's lock for the password and token paths. For a
      provider, the server starts the sign-in through `startPageSignIn()` with the setup token's ID in
      `auth_requests.admin_setup_id`. So the code travels in server-side state, never in a URL.
    - **The old routes go:** `GET /admin/setup/<token>` and `/admin/setup/<token>/sign-in` are removed. A code lives an
      hour and an upgrade restarts the server, which issues a new one, so no old link outlives the change.
    - **A wrong or used code** gets one answer. Every setup POST, whatever the method, first passes the setup budget
      (rule 11), before the code is looked up or the lock taken.
    - **Form size:** the setup form, the change step and the change page accept bodies up to **16 KiB**. Today's setup
      handler caps them at 4 KiB (`FORM_LIMIT`, `routes/admin-setup.ts`), which cannot hold two passwords at rule 14's
      limit: 256 code points × 4 UTF-8 bytes × 3 characters per percent-encoded byte = 3,072 bytes each, and the change
      page holds three. Anything larger answers 413 before parsing.
    - **The page** follows rule 4 (plain HTTP only on the same machine) and needs the admin page (`ADMIN_PAGE`).
    - **Serverless hosts** issue no code; there `create-user` and `make-admin`, or `ADMIN_PASSWORD`, are the way.
21. **The start log.** One `warn` line replaces today's setup-link line:
    - **No admin and no `ADMIN_PASSWORD`:**
      `admin setup code (single use, 1 hour): <code>. Open <url>/admin/setup and enter it.`
      - `<url>` is `PUBLIC_URL`, or `http://127.0.0.1:<PORT>`. With compose, the guide says to use `THOTH_PORT`.
      - The guide finds the line with `docker compose logs server | grep "admin setup code"`.
      - The code is in the message only, as the link is today.
    - **Created from `ADMIN_PASSWORD`:**
      `Created the admin account "<username>" from ADMIN_PASSWORD. Sign in to set its password, then remove ADMIN_PASSWORD from your env file and run "docker compose up -d".`
    - **`ADMIN_PASSWORD` set but an admin exists:**
      `ADMIN_PASSWORD is ignored: an admin exists. Remove it.`
    - **Password sign-in off:** today's line, with the code.

### Where password accounts meet the rest

22. **Adding Google, GitHub or OIDC later: separate accounts, no linking (decision D).**
    - An account is found by `(provider, subject)`, never by email (ADR-0014), so a first Google sign-in makes a new
      account.
    - The owner can give that account admin from the admin page. **Workspace ownership stays with the original password
      account's user ID**; the owner shares workspaces with the new account.
    - Linking waits for a later ADR.
23. **Invite pages (ADR-0024)** list "Username and password" wherever `brokerOrigin` serves the request (rule 3).
    - The form always shows "No account? Ask this server's admin for one", whatever the typed username.
    - A password user, including one who passes the change step, gets the existing join ticket and nothing more. The
      ticket carries `credential_version` (rule 13).
24. **The desktop app** needs no change.
    - It opens `/auth/authorize?provider=password` at the origin the user typed, and finishes through its loopback
      redirect (rule 12's completion path).
    - **A saved server keeps the provider list it fetched when it was added.** On a server upgraded from tokens only,
      remove and re-add it to see "Sign in"; the guide's upgrade notes say so.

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
    ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS origin text;
    ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS password_attempts integer NOT NULL DEFAULT 0;
    ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS password_user_id text REFERENCES users (id) ON DELETE CASCADE;
    ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS password_version bigint;
    ALTER TABLE auth_requests  ADD COLUMN IF NOT EXISTS password_proof_until timestamptz;
    ALTER TABLE auth_codes     ADD COLUMN IF NOT EXISTS origin text;
    ALTER TABLE auth_codes     ADD COLUMN IF NOT EXISTS credential_version bigint;
    ALTER TABLE sessions       ADD COLUMN IF NOT EXISTS origin text;
    ALTER TABLE invite_tickets ADD COLUMN IF NOT EXISTS credential_version bigint;
    ```

    - A `NULL` origin means `PUBLIC_URL`'s, which is every row written before this migration.
    - `password_credentials` joins `ACCOUNT_ROWS` in `maintenance.ts`: a "Deleted account" row is kept, so its cascade
      never fires.
    - Rate limits use the existing table. No backfill.
    - The migration test's list and count go to 24.
    - It is applied to Neon first (`scripts/prod-db.sh migrate`), before the build that reads it, even though the demo
      keeps password sign-in off.

### Fresh install and upgrade

- **Fresh install from the published compose file**, Docker or Podman, no settings:
  1. Find the code: `docker compose logs server | grep "admin setup code"`.
  2. Open `http://127.0.0.1:${THOTH_PORT}/admin/setup` in the host's browser, enter the code, and create the admin.
  3. The desktop app on the same machine signs in at `http://127.0.0.1:${THOTH_PORT}`.

  This works although the container sees a bridge address (rule 4).
- **Fresh install with `ADMIN_PASSWORD`** (as `THOTH_ADMIN_PASSWORD` in `.env`): the admin exists before the first
  request.
- **Other devices** need `PUBLIC_URL` with HTTPS behind the documented proxy and `TRUST_PROXY=true`.
- **Upgrade with an admin:** nothing changes for anyone. There is no button until an admin creates a password account
  (rule 2), and `ADMIN_PASSWORD` is ignored with a warning.
- **Upgrade without an admin:** the log gives a setup code, as today's link did. PR #164 already warns about that in the
  CHANGELOG and the guide.
- **Trial:** password sign-in off, `ADMIN_PASSWORD` ignored; the demo's admin is unchanged.
- **Order:** this lands after PR #164, which turns `ADMIN_PAGE` on by default in the compose files, gives the setup
  pages the admin page's transport rule, and counts page sign-in starts per IP.

## Consequences

- Positive: a new self-hoster runs one compose file, pastes the code from the log into the setup page on the same
  machine, and signs in from the desktop app with a username and password. No OAuth app, no token pasting.
- Positive: nothing on any listener makes an admin without the log's code or `ADMIN_PASSWORD`.
- Positive: no app release is needed. A released desktop app shows the option once the saved server is re-added.
- Negative: one more step on the first run (copy the code from the log), which `ADMIN_PASSWORD` skips.
- Negative: the server holds password hashes, and backups do too. They are slow to guess, and a backup is already
  treated as holding everything.
- Negative: other household devices need HTTPS; plain-HTTP LAN use stays tokens-only.
- Negative: a stranger can delay one account's password sign-in, 15 minutes at a time.
- Follow-up, in this order, each its own pull request, after #164:
  1. Migration 024, `password.ts` (rules, blocklist with its `LICENSE` and script, hash, verify, queue, admission),
     `ACCOUNT_ROWS`, the migration test, and the scrypt benchmark.
  2. `brokerOrigin`, `exactOrigin` and the `password` provider without `PUBLIC_URL`: form, retries, change step,
     start-again, per-request `form-action`, `Referrer-Policy: same-origin` on credential forms, origin binding through
     the token endpoint (checked first), and the version checks in `redeemCode()`, the invite join and the page hooks.
  3. The admin page (username, one-time temporary password, reset for non-admins with the token notice, the transport
     rule's `Origin` check on its own POSTs) and the CLI (`create-user --username`, `reset-password`, `list-admins`).
  4. Rule 18's bootstrap check, `ADMIN_PASSWORD`, the setup page with the code field (old token routes removed), the
     provider path's single transaction, the setup budget, the 16 KiB form cap, and the start log.
  5. The compose environment lines, `self-host.md` and `self-host.th.md` ("Your first sign-in", proxies that
     terminate TLS and redirect HTTP, the nginx sample with `$http_host`, `TRUST_PROXY`, what a `PUBLIC_URL` change
     does to sign-ins, recovery, removing `ADMIN_PASSWORD`), and the CHANGELOG.

## Test plan

On PostgreSQL and on PGlite (`THOTH_TEST_DB=pglite`), test-first:

- **Hashing and rules (unit):**
  - format, parameters and explicit `maxmem` (a test that fails under the default);
  - the cap on stored parameters;
  - the dummy path;
  - the queue: 2 running, 16 waiting, then 503 before any write;
  - NFC;
  - the blocklist matches whole passwords only (a list entry inside a longer password is accepted);
  - context entries and their derivatives;
  - the bundled file is sorted, NFC and within range, and the whole shipped file's SHA-256 is the pinned one.
- **Admission:**
  - limits reached and released with no limit settings;
  - the same answer at the limit for known, unknown and disabled names;
  - parallel attempts never pass a limit (PostgreSQL);
  - form starts limited;
  - `signin.failed` bounded during a flood;
  - `X-Real-IP` ignored without `TRUST_PROXY`.
- **Proxies and compose (threat model):**
  - `apps/server/test/compose.test.ts` (added in revision 4): every service of each published compose file, parsed as
    YAML, publishes exactly the server's loopback mapping; regression cases for a second mapping after a comment, one
    on every address, and the long syntax without `host_ip`;
  - the guide's nginx sample redirects port 80 to the `PUBLIC_URL` authority placeholder, never `$host`, and passes
    `$http_host` (a docs test that reads the sample).
- **Origin (rule 3):**
  - without `PUBLIC_URL`, capabilities and `/auth/*` answer the same way for each `Host`: present at
    `127.0.0.1:<port>`, `[::1]:<port>` and `localhost:<port>`; absent at a LAN address, at `127.0.0.2`, with userinfo,
    and with `TRUST_PROXY` on;
  - `iss` equals the canonical origin;
  - a code made at `localhost` refused at `/auth/token` on `127.0.0.1`, and the same for refresh, **with no state
    change**: the code is still unused and redeems at its own origin, the refresh token still rotates, and nothing is
    revoked or audited as a replay;
  - **upgrade:** a refresh token from a real pre-024 desktop sign-in and a web refresh cookie, both with `NULL` origin,
    still refresh after migration 024 with `PUBLIC_URL` unchanged; with `PUBLIC_URL` removed they are refused, and
    with a changed `PUBLIC_URL` they follow it;
  - invite pages served at a loopback origin only;
  - share links unchanged.
- **Transport (rule 4):**
  - a POST with a loopback `Host` but a non-loopback, missing or `null` `Origin` refused, on every password route,
    also with `Sec-Fetch-Site: same-origin`;
  - every credential form page sends `Referrer-Policy: same-origin` in the header and the meta tag; other sign-in
    pages keep `no-referrer`;
  - behind proxied HTTPS, `Origin` is compared with `PUBLIC_URL`'s origin, so a `Host` without its port is accepted;
  - a LAN `Host` refused, even with an https `PUBLIC_URL` and no `TRUST_PROXY`;
  - proxied HTTPS accepted;
  - a loopback `Host` from a non-loopback peer accepted (the bridge case).
- **Flow (rule 12):**
  - the 5th failure consumes the request, and parallel wrong attempts consume it exactly once;
  - a request expired or consumed during hashing makes the success refuse;
  - the proof expires at the earliest of its three bounds;
  - an expired temporary password is refused on the change page too;
  - start-again carries `response_type=code` and the client's parameters, and the app's listener receives the code;
  - with the expired row deleted, the page shows only "go back to the app";
  - "a correct password races the 5th failure", for an account without and with `must_change`, each in both commit
    orders: failure first leaves the request consumed and the correct password refused; correct password first issues
    the code, or (`must_change`) leaves the request change pending, the failure counts nothing, and the change step
    then completes;
  - a wrong password on a change pending request changes no row and shows the change step;
  - "a lock wait crosses the expiry": a correct password whose transaction waits on the request row past
    `expires_at` is refused (the `clock_timestamp()` check);
  - the `ADMIN_PASSWORD` account (`must_change`, no `temp_expires_at`) reaches the change step, and its proof ends
    at the earlier of 5 minutes and the request's expiry;
  - the CSP names exactly the redirect URI's origin.
- **Versions (rule 13),** each a named race between two PostgreSQL connections, with a barrier:
  - "reset races code redemption";
  - "reset races invite join";
  - "reset races admin session creation";
  - "reset races the change step";
  - "two change steps at once";
  - "web reset races Grant admin", in both commit orders: grant first makes the reset refuse; reset first, then the
    grant succeeds.

  In each, the later step refuses or the reset ends what the earlier one made.
- **First admin:**
  - `ADMIN_PASSWORD` creates the admin before `listen()`, fails startup for each bad case without printing the value,
    and is ignored when an admin exists;
  - the setup page always asks for the code, on loopback too;
  - the code's provider path stores the setup ID server-side, and no URL carries it;
  - the old token routes answer 404;
  - two server processes on one PostgreSQL database bootstrap at once (env and code, code and code) and make one admin
    with no orphan account;
  - "provider callback races a password setup": the provider path's one transaction loses cleanly, with no account,
    identity or workspace written; the same after a restart replaced the code, and after the code expired;
  - the setup budget refuses the 11th POST in 15 minutes for each method before any lookup;
  - a setup form with two 256-code-point passwords of 4-byte characters is accepted; a body over 16 KiB answers 413;
  - **Grant admin** and `make-admin` still work while admins exist (rule 18);
  - the start log names the right path.
- **Admin page and CLI:**
  - the temporary password appears once, with `no-store`, never in `flash` or a log;
  - an admin's password cannot be reset from the page;
  - `reset-password --username` and `list-admins` print no email, including for a legacy OIDC admin whose display
    name is an email;
  - the CLI commits nothing when the file cannot be written.
- **Deletion:** an account kept as "Deleted account" loses its `password_credentials` row.
- **Migration:** an upgrade from a populated 023 database on both engines; the list and count in the migration test.
- **Invite pages:** a password user joins, including after the change step; the "ask your admin" text never depends
  on the typed username.
- **Real browser:** the e2e suite's Chromium submits the served forms itself (no scripted `fetch`), so the request
  carries the browser's own `Origin`, `Sec-Fetch-*` and referrer policy. It runs the form, a wrong-password retry, the
  change step, start-again and the completion redirect to a loopback listener on another port, which proves
  `form-action`.
- **Acceptance on images:** the published `compose.yaml` and `compose.pglite.yaml` from their documented defaults, on
  **Docker and on Podman**, plus `compose.external.yaml` with `server.env.example`, and a `THOTH_PROFILE=trial` run.
  Each run checks:
  - the setup code from the log;
  - setup from the host's browser;
  - `ADMIN_PASSWORD` sign-in;
  - **a released desktop build signing in** at `http://127.0.0.1:${THOTH_PORT}`;
  - the blocklist file and its `LICENSE` present in the image;
  - the environment variables passed through by both compose files.
- **Released app:** against an upgraded server that used to be token-only, the old saved entry shows tokens only, and a
  re-added entry shows "Sign in".

## Alternatives considered

- **A separate password endpoint for the desktop app.** It would need an app release and a second code path for every
  server page.
- **Open self sign-up.** There is no email verification or abuse handling for it.
- **Linking accounts by email.** Rejected in ADR-0014.
- **Tokenless setup** (revision 1: 15 minutes after start; revision 2: loopback on an empty server). Rejected by the
  owner (decision A). The server cannot tell its operator from a stranger arriving through a same-host proxy.
- **A socket-address transport check** (revision 2). It refuses the operator behind a Docker or Podman bridge, while
  the `Origin` rule already stops a remote browser.
- **A loopback `PUBLIC_URL` default in compose** (revision 1). It breaks share and invite links on deployments that
  used the request's host.
- **OWASP's 12-character minimum.** Password is the only factor here, so NIST's 15 applies.
- **argon2id.** It needs a native dependency; the hash format leaves room to change later.

## Open questions

- **Changing a username.** Not in this ADR; an admin can create a new account instead.
- **Desktop text.** Whether the app should present password sign-in differently (the Head of Development's call; it
  works unchanged).
