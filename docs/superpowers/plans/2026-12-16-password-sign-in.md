# Password sign-in and first-run setup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or
> superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A self-hoster signs in to their own server with a username and password, and creates the first admin from a
one-time setup code or `ADMIN_PASSWORD`, without any OAuth app.

**Architecture:** `password` becomes one more provider of the existing sign-in broker (`signin/routes.ts`). Instead of
redirecting upstream, `/auth/authorize?provider=password` answers with the server's own form, and a correct password
continues exactly where the upstream callback continues (a code, or a page hook). A new `brokerOrigin()` decides per
request whether the broker serves and at which origin, so the broker also works without `PUBLIC_URL` at a loopback
`Host`. Hashing (`crypto.scrypt`), rules, the blocklist and admission live in one module, `password.ts`.

**Tech Stack:** Fastify 5, Node 24 (type stripping), `pg` and PGlite 0.6.3, Vitest, Playwright (Chromium), Podman
(and Docker for acceptance).

**Spec:** `docs/adr/0067-password-sign-in-and-first-run-setup.md` (Accepted 2026-12-16, on PR #165; rule numbers
below are the ADR's). `docs/protocol/sign-in.md` for the broker as it is.

## Global Constraints

- Every rule number below refers to ADR-0067. When this plan and the ADR differ, the ADR wins; say so in the PR.
- `protocolVersion` stays 1.x. No desktop, `packages/app-ui` or `crates` change (rule 24).
- `PASSWORD_SIGNIN` = `on` (default) | `off`; always off with `THOTH_PROFILE=trial`.
- Usernames: `^[a-z0-9][a-z0-9._-]{2,63}$`, compared in lower case. No self sign-up.
- Passwords: 15–256 code points after NFC; NFC is what is hashed; no composition rules; blocklist compares the whole
  password after NFC + lower-case.
- scrypt N = 2^16, r = 8, p = 2, 16-byte salt, 32-byte key, `maxmem = 2 * 128 * N * r`; stored as
  `scrypt$<N>$<r>$<p>$<salt>$<key>` (base64url salt and key); accepted tuples exactly (2^16,8,2) and (2^15,8,3).
- Hash queue: 2 running, 16 waiting; past that 503 "The server is busy, try again in a minute", before any write.
  Never hash inside a transaction.
- Limits (not settings, always on): `pw-ip:<sha256(ip)>` 20/900 s; `pw-name:<sha256(lower username)>` 10/900 s; form
  starts 60/900 s per IP; `setup-ip:<sha256(ip)>` 10/900 s. Answer: "Too many attempts, try again in N minutes".
- One public answer for every credential failure: "The username or password is wrong". An unknown username is never
  logged or audited.
- Temporary password: 20 characters from `abcdefghijkmnpqrstuvwxyz23456789`, 72 hours, `must_change`.
- Every expiry check in the password flow uses `clock_timestamp()`.
- Credential form pages send `Referrer-Policy: same-origin` (header and meta). Every other sign-in/admin/setup page and
  every code-carrying 302 keeps `no-referrer`.
- Form bodies on setup, change step and change page: 16 KiB (16,384 bytes); larger answers 413 before parsing.
- Audit actions: `password.set`, `password.reset`, `password.created`, `admin.bootstrapped` (`via`: `env` |
  `setup-code`), `signin.failed` (`method: "password"`, `reason`), `signin.limited`. No secret in any.
- Blocklist: `apps/server/assets/password-blocklist.txt`, 171,648 bytes, SHA-256
  `ed009713c0e43fc92e7866f61c583d0bdf2ba655ed1c844fcff264a1f669d2c7`, 9,728 entries, line 1 is the pointer line
  (skipped by position). Source SHA-256 `1843265e3860a97f417b2236dfa332a0d93b38efef0fee1a0a291fdba5458478`, SecLists
  commit `2d5dc7504a40962c53f932a6d9d5ece4b213dfc6`.
- Migration 024 goes to Neon first (`scripts/prod-db.sh migrate`), by the Head of Development, before any deploy that
  reads it. This plan never touches the production database.
- Tests: TDD, RED shown before GREEN. Both `pnpm test:server` and `THOTH_TEST_DB=pglite pnpm test:server`. Races are
  PostgreSQL-only (`describe.skipIf(pglite)`), with a barrier, as `test-db/concurrency.test.ts` does.
- Every `hit()`-based test calls `windowRoom()` (PR #167) before its first hit.
- Commits: `git commit -s` with the `Co-Authored-By` line; CHANGELOG lines only under Unreleased, EN and TH (TH lines
  marked `<!-- REVIEW -->`).
- Test configs: the shared test-db config helper sets `PASSWORD_SIGNIN=off` by default so unrelated tests keep their
  capabilities and 404s; password tests opt in with `passwordSignIn: true`. The default in `config.ts` stays `on`, and
  `test/config.test.ts` pins that.

## Review Focus

1. **Host spellings the desktop sends.** `LOCALHOST:8080`, `127.0.0.1:80` (default port), `[::1]` with no port,
   `localhost.` (trailing dot). Expect: the first three serve with `iss` byte-equal to `new URL("http://"+host).origin`;
   the trailing dot is not loopback and gets no broker. Test in Task 3.
2. **A password typed in another normalization form.** Set with NFC "café…" and typed as NFD (macOS input) must sign
   in; length counts code points after NFC, so 15 NFD code points that compose to 14 are refused. Test in Task 1.
3. **Double submit, reload and back button.** A second POST of the same form after success, or a reload of the change
   step after it completed, answers "This sign-in expired" (with Start again while the row lives), never a 500, a
   second code, or a counted failure. Test in Task 4.
4. **A burst on PGlite.** 20 parallel password POSTs on PGlite (one connection): 2 hash, 16 wait, 2 get 503, nothing
   deadlocks or times out, and the queue drains. Test in Task 4.
5. **A username typed with spaces or capitals.** `" Admin "` signs in as `admin`; the per-name throttle key uses the
   same trimmed, lower-cased form, so `Admin` and `admin` share one counter. Test in Task 4.

---

## Delivery

One branch, `feat/adr-0067-password-signin`, off `main` (24e25990), one draft PR, one commit (or a few) per task,
pushed after each task. The ADR says "each its own pull request"; the Head of Development ruled (2026-12-16) one draft
PR with per-task commits and no stack, so the PR body lists the tasks in the ADR's follow-up order. Rebase on `main`
after #165 merges (it adds `test/compose.test.ts` and the ADR text).

Tasks 1–2 = ADR follow-up 1; Tasks 3–5 = follow-up 2; Task 6 = follow-up 3; Task 7 = follow-up 4; Task 8 = follow-up
5; Tasks 9–10 = the real-browser and image acceptance from the Test plan.

---

### Task 1: `password.ts`: rules, blocklist, hashing, queue

**Files:**
- Create: `apps/server/src/password.ts`
- Create: `apps/server/assets/password-blocklist.txt`, `apps/server/assets/password-blocklist.LICENSE`
- Create: `scripts/password-blocklist.sh`
- Test: `apps/server/test/password.test.ts`

**Interfaces:**
- Produces:
  - `SCRYPT_PARAMS: { N: 65536; r: 8; p: 2 }`; `ALLOWED_SCRYPT: ReadonlyArray<readonly [number, number, number]>`
  - `normalizeUsername(raw: string): string | null` (trim, lower-case, regex; `null` when invalid)
  - `passwordProblem(password: string, context: { username?: string; displayName?: string; host?: string }): string | null`
    (the reason shown to the user, or `null`)
  - `hashPassword(password: string, queue?: HashQueue): Promise<string>`
  - `verifyPassword(password: string, stored: string | null, queue?: HashQueue): Promise<{ ok: boolean; rehash: boolean }>`
  - `class HashQueue { constructor(running = 2, waiting = 16); run<T>(fn: () => Promise<T>): Promise<T> }`, a shared
    `hashQueue` instance, and `class ServerBusy extends Error`
  - `temporaryPassword(): string`
  - `blocklist(): ReadonlySet<string>` (read once, lazily, from `assets/password-blocklist.txt`)

- [ ] **Step 1: Write the failing unit tests** in `test/password.test.ts`:
  - `hash format and parameters`: `hashPassword("correct horse battery staple")` matches
    `/^scrypt\$65536\$8\$2\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/`; `verifyPassword` of the same password is
    `{ ok: true, rehash: false }`, of another is `{ ok: false }`.
  - `explicit maxmem`: `crypto.scryptSync(pw, salt, 32, { N: 2**16, r: 8, p: 2 })` throws (default maxmem 32 MiB), so
    the module must pass `maxmem`; assert the throw, then that `hashPassword` succeeds.
  - `stored parameters capped`: a stored `scrypt$1048576$8$1$…` and `scrypt$65536$8$3$…` give `{ ok: false }` without
    running that cost (spy: `crypto.scrypt` called only with an allowed tuple); a valid (2^15,8,3) hash verifies with
    `rehash: true`.
  - `dummy path`: `verifyPassword(pw, null)` and `verifyPassword(pw, "garbage")` are `{ ok: false }` and call scrypt
    once with `SCRYPT_PARAMS`.
  - `queue`: with a `HashQueue(2, 16)` and 19 blocked jobs, the 19th rejects with `ServerBusy` immediately; releasing
    one lets a new job in.
  - `NFC` (Review Focus 2): hash `"café au lait, s'il vous plait"` and verify the NFC spelling, and the reverse;
    a 15-code-point NFD string that is 14 after NFC gets a length problem.
  - `whole-password blocklist`: an entry from the file is refused (`"password is too common"`-style reason); the same
    entry with ` and more words` appended is accepted.
  - `context entries` (a table test; each entry counts as itself, doubled, and either form followed by up to four
    digits or one of `! @ # .`), with `{ username: "alexander-hamilton", displayName: "Alexander Hamilton", host:
    "notes.example.org" }`: refused `"alexander-hamilton"`, `"alexander-hamilton2026"`, `"notes.example.org!"`,
    `"thothnotesthothnotes"`, `"thothnotesthothnotes1234"`, `"alexander hamilton"`; accepted
    `"alexander-hamilton12345"` (five digits) and `"my notes.example.org diary"` (not a whole-password derivative).
  - `one character repeated`: `"a".repeat(20)` refused; 256 accepted when not blocked; 257 refused.
  - `bundled list`: the whole file's SHA-256 equals the pinned digest and its size is 171,648; line 1 equals the pointer
    line; lines 2.. are 9,728 entries, sorted with JavaScript's default order, each `=== e.normalize("NFC")`, lower
    case, 15–256 code points; `password-blocklist.LICENSE` contains `Copyright (c) 2018 Daniel Miessler`.
  - `temporary password`: 20 characters from the alphabet; `passwordProblem(temp, {})` is `null`.
  - `usernames`: `normalizeUsername(" Admin ") === "admin"`; `"ab"`, `"-ab"`, `"a b"`, 65 characters give `null`.

- [ ] **Step 2: Run them to see them fail**
  Run: `cd apps/server && pnpm exec vitest run test/password.test.ts`
  Expected: FAIL, "Cannot find module '../src/password.ts'".

- [ ] **Step 3: Generate the blocklist.** Write `scripts/password-blocklist.sh` (bash, `set -euo pipefail`): download
  the raw file at the pinned commit with `curl -fsSL`, check its SHA-256, filter with
  `node -e` (NFC, lower-case, 15–256 code points via `[...s].length`, dedupe, `.sort()`), prepend the pointer line,
  write `apps/server/assets/password-blocklist.txt`, check the shipped SHA-256, and copy SecLists' `LICENSE` at the
  same commit. Run it once; commit both outputs. Downloading from GitHub is reading public data, not publishing.

- [ ] **Step 4: Implement `password.ts`** with the signatures above. `crypto.scrypt` via `promisify`; compare with
  `timingSafeEqual`. The dummy hash is a constant `scrypt$65536$8$2$…` made once at load. Context derivatives: for each
  entry `e` in [username, display name lower-cased, host, each host label, `thoth`, `thothnotes`]: `e`, `e+e`, and each
  of those followed by `/^(\d{1,4}|[!@#.])$/`. Check order: length, one repeated character, blocklist, context.

- [ ] **Step 5: Run the unit tests**: same command; Expected: PASS. Also `pnpm exec tsc -p tsconfig.json --noEmit`
  from the root: clean.

- [ ] **Step 6: Commit** `feat(server): password rules, blocklist and scrypt hashing (ADR-0067 rules 14, 15)`.

### Task 2: Migration 024, account rows, admission and the benchmark

**Files:**
- Create: `apps/server/migrations/024_password_signin.sql` (the ADR's rule 25 SQL verbatim)
- Modify: `apps/server/src/maintenance.ts:80` (`ACCOUNT_ROWS` gains `"password_credentials"`)
- Modify: `apps/server/src/password.ts` (admission)
- Create: `apps/server/scripts/bench-scrypt.ts`
- Modify: `docs/adr/0067-password-sign-in-and-first-run-setup.md` rule 15 (measured numbers)
- Test: `apps/server/test-db/migrate.test.ts`, `apps/server/test-db/password.test.ts` (new),
  `apps/server/test-db/inactive-accounts.test.ts`

**Interfaces:**
- Consumes: `hit()` (`ratelimit.ts`), `sha256Hex` (`signin/secrets.ts`).
- Produces:
  - `PASSWORD_LIMITS = { ip: { limit: 20, window: 900 }, name: { limit: 10, window: 900 }, starts: { limit: 60, window: 900 }, setup: { limit: 10, window: 900 } } as const`
  - `admitPassword(db: Queryable, input: { ip: string; username: string }): Promise<{ ok: true } | { ok: false; minutes: number; first: boolean }>`
    (`first` is true on the first refusal of the window, for the one `signin.limited` audit)
  - `admitStart(db: Queryable, ip: string): Promise<{ ok: true } | { ok: false; minutes: number }>`
  - `admitSetup(db: Queryable, ip: string): Promise<{ ok: true } | { ok: false; minutes: number }>`

- [ ] **Step 1: Failing tests.**
  - `migrate.test.ts`: the applied list ends with `"024_password_signin.sql"`, counts 24; an upgrade test builds a
    populated 023 database (a user, a session, an auth request, an invite ticket), applies 024, and checks the old rows
    have `origin IS NULL`, `password_attempts = 0`, and `password_credentials` exists with its CHECKs (an insert with
    username `"Bad"` or hash `"md5$x"` fails with code 23514).
  - `inactive-accounts.test.ts`: `"an account kept as Deleted account loses its password_credentials row"`.
  - `test-db/password.test.ts`:
    - `"admission limits reached and released with no limit settings"` (config with every rate-limit setting unset):
      20 `admitPassword` from one IP pass, the 21st is `{ ok: false }`; after `windowRoom` into the next window it passes.
    - `"the same answer at the limit for known, unknown and disabled names"`: 10 per name, then refused, identical result
      shape for the three.
    - `"parallel attempts never pass a limit"` (PostgreSQL): 40 concurrent `admitPassword` → exactly 20 `ok`.
    - `"form starts limited"`: 61st `admitStart` refused. `"setup budget"`: 11th `admitSetup` refused.
- [ ] **Step 2: Run and see them fail**: `THOTH_TEST_DB=pglite pnpm exec vitest run -c apps/server/test-db/vitest.config.ts apps/server/test-db/migrate.test.ts apps/server/test-db/password.test.ts apps/server/test-db/inactive-accounts.test.ts`. Expected: FAIL (24 vs 23, missing exports).
- [ ] **Step 3: Implement** the migration file, the `ACCOUNT_ROWS` entry, and the three admission functions over
  `hit()` with `sha256Hex` keys (`pw-ip:`, `pw-name:`, `pw-start:`, `setup-ip:`). `admitPassword` runs the IP hit first
  and does not count the name when the IP is refused.
- [ ] **Step 4: Run the tests on both engines** (`pnpm test:server` and `THOTH_TEST_DB=pglite pnpm test:server`):
  PASS.
- [ ] **Step 5: Benchmark.** `scripts/bench-scrypt.ts` hashes 10 times serially and 2 at once, printing ms per hash and
  `process.memoryUsage().rss` peak. Run it in the server image limited to one CPU and 1 GiB
  (`podman run --rm --cpus=1 --memory=1g … node scripts/bench-scrypt.ts`) as the VPS stand-in. *Provisional ruling
  (Head of Development, 2026-12-16): the stand-in counts until the owner decides on a Raspberry Pi 4 run; install
  nothing.* If one hash takes over 1 s, switch
  `SCRYPT_PARAMS` to (2^15,8,3) and keep both tuples allowed. Record the numbers in rule 15.
- [ ] **Step 6: Commit** `feat(server): migration 024 and password admission (ADR-0067 rules 11, 25)`; push; open the
  draft PR.

### Task 3: `brokerOrigin`, `exactOrigin`, config and capabilities

**Files:**
- Create: `apps/server/src/signin/origin.ts`
- Modify: `apps/server/src/config.ts` (`passwordSignIn`, `SignInConfig.publicUrl?: string`, `signInFrom`)
- Modify: `apps/server/src/app.ts:166-201`, `apps/server/src/routes/core.ts:81`, `apps/server/src/signin/routes.ts`
  (`signInCapability`, `registerSignInRoutes` registration condition, `config.publicUrl` uses)
- Modify: `apps/server/test-db/helpers.ts` (config default `PASSWORD_SIGNIN=off`, `passwordSignIn` option)
- Test: `apps/server/test/config.test.ts`, `apps/server/test-db/password-origin.test.ts` (new)

**Interfaces:**
- Consumes: `isLoopbackHost` (`config.ts`).
- Produces:
  - `loopbackOrigin(host: string | undefined): string | undefined`: `new URL("http://"+host).origin` when `host`
    parses as an authority with no userinfo or path and its hostname is exactly `127.0.0.1`, `[::1]` or `localhost`.
  - `brokerOrigin(request: FastifyRequest, config: ServerConfig): string | undefined`: `PUBLIC_URL`'s origin when set;
    else `loopbackOrigin(Host)` when `trustProxy` is off; else `undefined`. Also `undefined` when `config.signIn` is.
  - `exactOrigin(request: FastifyRequest, origin: string): boolean`: the `Origin` header byte-equal to `origin`;
    missing or `"null"` is false; never reads `Sec-Fetch-Site`.
  - `storedOrigin(origin: string, config: ServerConfig): string | null` (`null` when it is `PUBLIC_URL`'s origin) and
    `originMatches(stored: string | null, origin: string, config: ServerConfig): boolean` (`null` matches only
    `PUBLIC_URL`'s origin as configured now).
  - `passwordProviderListed(db: Queryable, config: ServerConfig): Promise<boolean>`: `passwordSignIn` and (a
    `password_credentials` row exists or no active admin exists); cached 60 s per process.
  - `ServerConfig.passwordSignIn: boolean`; `SignInConfig.publicUrl: string | undefined`; `config.signIn` is defined
    when an upstream provider is configured (needs `PUBLIC_URL`, as today) or `passwordSignIn` is on.
  - `signInCapability(config, origin: string, password: boolean)`: endpoints at `origin`, `password` entry
    `{ id: "password", name: "Username and password" }` appended when listed.

- [ ] **Step 1: Failing tests.**
  - `config.test.ts`: `PASSWORD_SIGNIN` defaults on, `off` turns it off, `THOTH_PROFILE=trial` forces off, any other
    value fails startup; no providers and no `PUBLIC_URL` with password on gives a `signIn` with `publicUrl` undefined;
    a provider without `PUBLIC_URL` still throws.
  - `password-origin.test.ts` (server without `PUBLIC_URL`, `passwordSignIn: true`, no admin):
    - `"present at loopback Hosts"`: for `127.0.0.1:8080`, `[::1]:8080`, `localhost:8080`, `LOCALHOST:8080`,
      `127.0.0.1:80`, `[::1]`: capabilities has `signIn` with `authorizationEndpoint` starting with the canonical
      origin (`http://localhost:8080` for `LOCALHOST:8080`, `http://127.0.0.1` for `127.0.0.1:80`), and
      `/auth/authorize?...provider=password` answers 200.
    - `"absent elsewhere"`: `192.168.1.5:8080`, `127.0.0.2:8080`, `user@127.0.0.1:8080`, `localhost.:8080`, and
      `127.0.0.1:8080` with `TRUST_PROXY=true`: no `signIn`, `/auth/authorize` 404.
    - `"only password without PUBLIC_URL"`: no upstream provider is listed.
    - `"listed only when useful"`: with an admin and no password account, no `password` entry (and with no other
      provider, no `signIn`); after a password account exists (cache bypassed by a fresh app), listed.
    - `"exactOrigin fails closed"`: unit cases for missing, `null`, a different port, and a matching `Origin` with
      `Sec-Fetch-Site: same-origin` vs without.
- [ ] **Step 2: Run, see them fail** (pglite single-file command as in Task 2).
- [ ] **Step 3: Implement** `origin.ts` and the config changes; make every `config.publicUrl` use in
  `signin/routes.ts` read the per-request origin (upstream providers still use `PUBLIC_URL`, which they require).
  `app.ts`'s `config.signIn !== undefined && isAuthPath(path)` checks become `brokerOrigin(request, config) !==
  undefined`, so `/auth/*` 404s at other Hosts.
- [ ] **Step 4: Run both suites**: PASS; existing signin, invite and admin tests still pass unchanged (the helper's
  `PASSWORD_SIGNIN=off` keeps their capabilities).
- [ ] **Step 5: Commit** `feat(server): brokerOrigin and exactOrigin (ADR-0067 rules 2-4)`; push.

### Task 4: The password form, retries, change step and start again

**Files:**
- Create: `apps/server/src/signin/password-flow.ts`, `apps/server/src/signin/password-html.ts`
- Modify: `apps/server/src/signin/routes.ts` (authorize branch for `password`, `AUTH_PATHS`, code issuance with origin
  and `credential_version`, page hooks get `credentialVersion`)
- Test: `apps/server/test-db/password-signin.test.ts` (new)

**Interfaces:**
- Consumes: Task 1 (`verifyPassword`, `hashPassword`, `passwordProblem`, `normalizeUsername`, `hashQueue`,
  `ServerBusy`), Task 2 (`admitPassword`, `admitStart`), Task 3 (`brokerOrigin`, `exactOrigin`, `storedOrigin`).
- Produces:
  - `AUTH_PATHS.password = "/auth/password"`, `AUTH_PATHS.changeStep = "/auth/password/change-step"`,
    `AUTH_PATHS.change = "/auth/password/change"`.
  - `passwordTransportOk(request: FastifyRequest, config: ServerConfig, origin: string, post: boolean): boolean`
    (in `origin.ts`): proxied HTTPS (`trustProxy` and last `x-forwarded-proto` is `https`) and, on a POST,
    `exactOrigin(request, origin)`; or `trustProxy` off, loopback `Host`, and on a POST `exactOrigin`.
  - `credentialFormHeaders(formAction: string | null): Record<string, string>` (in `password-html.ts`): the HTML
    security headers with `referrer-policy: same-origin` and CSP `form-action 'self'` plus `formAction` when given.
  - `issueCode(tx: Queryable, input: { userId; clientId; redirectUri; codeChallenge; provider; origin: string | null; credentialVersion: number | null }): Promise<string>`
    (the existing insert, moved into a function the upstream callback also uses).
  - `SignInHooks` callbacks receive `account: { userId: string; credentialVersion?: number; … }`.

- [ ] **Step 1: Failing tests** (a `thoth-desktop` client with redirect `http://127.0.0.1:53682/callback`, Host
  `127.0.0.1:8080`, `Origin: http://127.0.0.1:8080`, binding cookie from the authorize answer):
  - `"the form"`: authorize with `provider=password` answers 200 HTML with `referrer-policy: same-origin` in the header
    and `<meta name="referrer" content="same-origin">`, CSP `form-action 'self' http://127.0.0.1:53682`, a hidden
    `state`, and stores `auth_requests.origin = 'http://127.0.0.1:8080'`.
  - `"a correct password issues a code"`: 303 to the redirect URI with `code`, `state`, `iss=http://127.0.0.1:8080`;
    `auth_codes.origin` and `credential_version` set; the code redeems at `/auth/token` on the same Host.
  - `"one public answer"`: unknown user, wrong password, disabled account, expired temporary password: same status and
    body text "The username or password is wrong"; no audit row names the unknown username.
  - `"the 5th failure consumes the request"`; `"parallel wrong attempts consume it exactly once"` (PostgreSQL, 8 at once:
    `password_attempts` ends at 5, one consumption).
  - `"a request expired or consumed during hashing makes the success refuse"` (stub the queue to pause after verify,
    expire the row, resume: "This sign-in expired").
  - `"a lock wait crosses the expiry"` (PostgreSQL): connection B holds `FOR UPDATE` on the request row past
    `expires_at`; the correct password waits, then is refused.
  - `"a correct password races the 5th failure"` × {no must_change, must_change} × {failure first, password first}
    (PostgreSQL, barrier): outcomes exactly as rule 12 step 3 states, and with must_change + password first the change
    step then completes.
  - `"a wrong password on a change pending request changes no row and shows the change step"`.
  - `"the proof expires at the earliest of its three bounds"`: three cases where each bound is the smallest;
    `"the ADMIN_PASSWORD account reaches the change step"` with `temp_expires_at` NULL (proof = least of 5 min and the
    request's expiry).
  - `"the change step"`: new password that verifies against the current hash is refused; a blocklisted one shows its
    reason; success raises `version`, clears `must_change`, ends the account's sessions and admin sessions, keeps its
    personal access tokens, issues a code with the new version.
  - `"two change steps at once"` and `"reset races the change step"` (PostgreSQL): exactly one wins; the loser gets
    "This sign-in expired".
  - `"start again"`: an exhausted request's page has a Start again link to `/auth/authorize` with `response_type=code`,
    the stored `client_id`, `redirect_uri`, `code_challenge`, `code_challenge_method`, `state`, `provider=password`, and
    the sentence "If nothing happens, go back to the app and choose Sign in again."; with the row deleted, only that
    sentence.
  - `"transport"` on every POST route here (`/auth/password`, change step, change page): a loopback `Host` with
    `Origin` missing, `null`, or `http://192.168.1.5:8080` is refused, also with `Sec-Fetch-Site: same-origin`; a
    loopback `Host` from a non-loopback socket (inject `remoteAddress: "10.88.0.1"`) is accepted (bridge case); with an
    https `PUBLIC_URL` and `TRUST_PROXY=true`, `X-Forwarded-Proto: https`, `Host: thoth.example.org` (port dropped),
    `Origin: https://thoth.example.org:8443` equal to `PUBLIC_URL` is accepted; a LAN `Host` with an https
    `PUBLIC_URL` and no `TRUST_PROXY` is refused.
  - `"admission before hashing"`: the 21st POST from one IP answers "Too many attempts, try again in 15 minutes" and
    the hash queue's run count did not grow; `signin.failed` rows stop at the limit and one `signin.limited` row exists;
    `X-Real-IP` is ignored without `TRUST_PROXY`.
  - `"the change page"` (`/auth/password/change`, GET then POST with double-submit cookie): username + current
    password + new twice; works without a session; an expired temporary password is refused there too.
  - `"16 KiB bodies"`: two 256-code-point passwords of 4-byte characters on the change page are accepted; 16,385 bytes
    answers 413.
  - Review Focus 3: `"a second submit after success"` and `"a reload of the change step after completion"` answer
    "This sign-in expired" with 200/400 HTML, issue no second code, and `password_attempts` does not move.
  - Review Focus 4: `"a burst on PGlite"` (PGlite only): 20 parallel POSTs with a slow stubbed scrypt: 2 answer 503
    "The server is busy, try again in a minute", 18 finish, the test ends within its timeout.
  - Review Focus 5: `"a username with spaces or capitals"`: `" Admin "` signs in as `admin`; 10 failures as `Admin`
    then the 11th as `admin` is limited.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** Authorize: for `provider=password`, `admitStart` first, store the request with `origin`,
  answer the form. `password-flow.ts` registers the three POSTs and the change page GET inside
  `registerSignInRoutes`. Order on each POST: transport, body cap, binding cookie + state, `admitPassword`, hash queue,
  then rule 12's SQL (the wrong-password `UPDATE` verbatim from the ADR, with `clock_timestamp()`). Completion: 303 to
  the redirect URI for desktop/web, the hook for page clients. Rehash after a correct sign-in when `rehash` is true.
  Audit as in the Global Constraints.
- [ ] **Step 4: Run both suites**: PASS.
- [ ] **Step 5: Commit** `feat(server): password provider form, change step and start again (ADR-0067 rule 12)`; push.

### Task 5: Origin through the token endpoint, and version checks

**Files:**
- Modify: `apps/server/src/signin/sessions.ts` (`redeemCode`, `refreshSession`)
- Modify: `apps/server/src/signin/routes.ts` (token endpoint passes `brokerOrigin`)
- Modify: `apps/server/src/routes/invite-pages.ts` (per-request origin and cookie `Secure`, join locks the account row
  `FOR SHARE` and compares `invite_tickets.credential_version`, the password option with "No account? Ask this
  server's admin for one")
- Modify: `apps/server/src/routes/admin-pages.ts:125` (`openSession` locks the account row and compares
  `credentialVersion`)
- Test: `apps/server/test-db/password-origin.test.ts`, `apps/server/test-db/password-versions.test.ts` (new),
  `apps/server/test-db/invites.test.ts`, `apps/server/test-db/share-links.test.ts`

**Interfaces:**
- Consumes: Task 3 (`originMatches`, `storedOrigin`), Task 4 (`issueCode`, hook `credentialVersion`).
- Produces: `redeemCode(db, config, input: { …; origin: string })` and `refreshSession(db, config, input: { …; origin: string })`;
  sessions insert `origin`.

- [ ] **Step 1: Failing tests.**
  - `"wrong origin changes no row"`: a code made at `localhost:8080` presented at `127.0.0.1:8080` answers
    `invalid_grant`; afterwards `used_at IS NULL`, no `auth.code_replay` audit, and the code redeems at `localhost`. The
    same for a refresh token: refused, then it still rotates at its own origin; no session revoked, no
    `auth.refresh_reuse`.
  - `"upgrade"`: a refresh token and a web refresh cookie inserted with `origin NULL` refresh with `PUBLIC_URL`
    unchanged; with `PUBLIC_URL` removed (new app, same DB, loopback Host) they are refused with no state change; with a
    changed `PUBLIC_URL` they refresh.
  - `password-versions.test.ts` (PostgreSQL, barrier), each named as the ADR names it: `"reset races code
    redemption"`, `"reset races invite join"`, `"reset races admin session creation"`: in both orders the later step
    refuses or the reset ends what the earlier one made.
  - `invites.test.ts`: `"a password user joins, including after the change step"`; `"the ask-your-admin text never
    depends on the typed username"`; `"invite pages offer sign-in only at a loopback origin without PUBLIC_URL"`.
  - `share-links.test.ts`: one test that a share link page answers the same with and without `passwordSignIn`.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** In `redeemCode`, select `origin` in the first `SELECT … FOR UPDATE` and return
  `{ ok: false, reason: "origin mismatch" }` before the replay branch and before `used_at` is set; for
  `provider = 'password'` compare `password_credentials.version` with `credential_version` after `activeAccount()`.
  In `refreshSession`, read `s.origin` in the unlocked owner lookup and return before `activeAccount()` and the reuse
  branch.
- [ ] **Step 4: Run both suites**: PASS.
- [ ] **Step 5: Commit** `feat(server): bind sign-in origin through the token endpoint; credential versions (ADR-0067 rules 3, 13)`; push.

### Task 6: Admin page and CLI

**Files:**
- Create: `apps/server/src/password-accounts.ts`
- Modify: `apps/server/src/routes/admin-pages.ts`, `apps/server/src/admin-page/html.ts`, `apps/server/src/http.ts`
  (`adminTransportAllowed` gains the POST `Origin` rule), `apps/server/src/cli.ts`
- Test: `apps/server/test-db/admin-page.test.ts`, `apps/server/test-db/cli.test.ts`,
  `apps/server/test-db/password-versions.test.ts`

**Interfaces:**
- Consumes: Task 1 (`hashPassword`, `temporaryPassword`, `normalizeUsername`), `createWorkspaceIn`,
  `firstWorkspaceName`, `assertCanCreateAccount`, `writeSecretFile`, `revokeSession`.
- Produces:
  - `createPasswordAccount(db: Database, input: { username: string; displayName: string; email?: string; actorId: string | null }, quotas: Quotas): Promise<{ userId: string; temporaryPassword: string }>`
  - `resetPassword(db: Database, input: { userId?: string; username?: string; actorId: string | null; allowAdmin: boolean }, options?: { beforeCommit?: (password: string) => Promise<void> }): Promise<{ ok: true; userId: string; temporaryPassword: string } | { ok: false; reason: "not_found" | "is_admin" }>`
  - `endAccountSessions(tx: Queryable, userId: string, reason: string): Promise<void>` (sign-in sessions and admin
    sessions)
  - `listAdmins(db: Queryable): Promise<{ id: string; displayName: string; username: string | null }[]>` and
    `shownName(displayName: string): string` (`(hidden: looks like an email address)` when it contains `@`)

- [ ] **Step 1: Failing tests.**
  - `admin-page.test.ts`: `"create a user with a username shows the temporary password once"`: the POST answer has it
    and `cache-control: no-store`; it is in no `admin_sessions.flash`, no audit detail, no log line (capture the
    logger); a reload of the users page does not show it. `"an admin's password cannot be reset from the page"`.
    `"reset shows the token notice with the count"` ("Personal access tokens of this account keep working (2 active)").
    `"admin POSTs need an exact Origin"`: a loopback POST with `Origin: null` + `Sec-Fetch-Site: same-origin` refused;
    credential form pages (create, reset) send `referrer-policy: same-origin`, other admin pages keep `no-referrer`.
  - `password-versions.test.ts`: `"web reset races Grant admin"` in both commit orders: grant first, the reset answers
    "This account is now an admin; reset its password on the host"; reset first, the grant succeeds.
  - `cli.test.ts`: `create-user --username bob --out <f>` writes mode 0600, `wx` (an existing file fails); `reset-password
    --username bob --out <unwritable>` exits non-zero and `version` is unchanged; a commit failure deletes the file
    (inject via a disabled-then-deleted target between hash and commit); `list-admins` prints IDs, names and usernames,
    and a legacy OIDC admin whose display name is an email prints `(hidden: looks like an email address)`; no email
    appears in stdout or stderr. A reset clears `pw-name:` for that username, not `pw-ip:`.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** `resetPassword`: hash first, run `beforeCommit`, then one transaction: lock the `users`
  row `FOR UPDATE`, re-read `is_server_admin` (refuse when `!allowAdmin`), update the credential (`version + 1`,
  `must_change`, `temp_expires_at = clock_timestamp() + 72 h`, `updated_by`), `endAccountSessions`, delete the
  `pw-name:` rate-limit row, audit `password.reset`. The CLI follows rule 9's five steps, deleting the file on a failed
  commit. Admin page forms follow the existing one-time token answer.
- [ ] **Step 4: Run both suites**: PASS.
- [ ] **Step 5: Commit** `feat(server): password users on the admin page and CLI (ADR-0067 rules 7-10)`; push.

### Task 7: First admin: bootstrap, `ADMIN_PASSWORD`, setup code page

**Files:**
- Modify: `apps/server/src/admin.ts` (`bootstrapAdmin`, `issueSetupLink` text and callers), `apps/server/src/config.ts`
  (`adminBootstrap`), `apps/server/src/app.ts` (`LOG_REDACT_PATHS` gains `adminBootstrap.password`),
  `apps/server/src/server.ts:60-86`
- Rewrite: `apps/server/src/routes/admin-setup.ts` (old `/:token` routes removed)
- Modify: `apps/server/src/signin/routes.ts` (`findOrCreateAccount` split into `findOrCreateAccountIn(tx, …)`; the
  setup client's callback runs one transaction through a new hook)
- Test: `apps/server/test-db/admin.test.ts`, `apps/server/test-db/admin-setup.test.ts` (new; moves the setup cases out
  of `admin-page.test.ts`), `apps/server/test/config.test.ts`

**Interfaces:**
- Consumes: Task 1 (`hashPassword`, `passwordProblem`, `normalizeUsername`), Task 2 (`admitSetup`), Task 4
  (`startPageSignIn` with `setupId`), Task 6 (`createPasswordAccount`'s insert, factored as
  `insertPasswordAccount(tx, …)`).
- Produces:
  - `ServerConfig.adminBootstrap?: { username: string; password: string }` (from `ADMIN_USERNAME`, default `admin`, and
    `ADMIN_PASSWORD`; `present()` makes empty unset; ignored with a warning on the trial).
  - `bootstrapAdmin(db: Database, input: { setupId?: string; via: "env" | "setup-code"; create: (tx: Tx) => Promise<string> }): Promise<{ ok: true; userId: string } | { ok: false; reason: "admin_exists" | "code_invalid" }>`:
    one transaction, `LOCK TABLE admin_setup_tokens IN EXCLUSIVE MODE`, setup token unused and live by
    `clock_timestamp()` when `setupId` is given, `NO_ADMIN`, `create(tx)`, grant, burn, audit `admin.bootstrapped`.
  - `SignInHooks.adminSetupProvider(request, reply, input: { providerId: string; identity: UpstreamIdentity; setupId: string; ip: string }): Promise<FastifyReply>`.

- [ ] **Step 1: Failing tests.**
  - `admin.test.ts`: `"ADMIN_PASSWORD creates the admin before listen"` (`startServer` with the variables: the account
    exists, `must_change`, `temp_expires_at IS NULL`, before the first request); `"fails startup for each bad case
    without printing the value"` (blocklisted value, 14 characters, invalid username, username taken by a non-admin,
    `PASSWORD_SIGNIN=off`: the error names `ADMIN_PASSWORD` or `ADMIN_USERNAME`, and the captured log and error contain
    no part of the value); `"ignored when an admin exists"` (log line `ADMIN_PASSWORD is ignored: an admin exists.
    Remove it.`); `"Grant admin and make-admin still work while admins exist"`; `"two processes bootstrap at once"`
    (PostgreSQL, two apps on one database: env+code and code+code make one admin, no orphan user, identity or
    workspace).
  - `admin-setup.test.ts`: `"the setup page always asks for the code, on loopback too"`; `"the old token routes answer
    404"` (`/admin/setup/thoth_setup_x`, `/admin/setup/thoth_setup_x/sign-in`); `"password setup"` (code + display
    name + username + password twice makes the admin in one transaction, `admin.bootstrapped` `via: setup-code`);
    `"token setup"`; `"provider setup stores the setup ID server-side"` (the authorize redirect URL and every `Location`
    lack the code and the setup ID; `auth_requests.admin_setup_id` holds it); `"provider callback races a password
    setup"` (PostgreSQL: the provider transaction loses with no account, identity or workspace written), the same
    `"after a restart replaced the code"` and `"after the code expired"`; `"the setup budget refuses the 11th POST
    before any lookup"` for each method (spy on `liveSetupLink`); `"a wrong or used code gets one answer"`; `"16 KiB"`
    (two 256-code-point 4-byte passwords accepted; 16,385 bytes 413); transport as in Task 4 for its POST.
  - `"the start log names the right path"` for the four cases of rule 21, exact strings.
- [ ] **Step 2: Run, see them fail.**
- [ ] **Step 3: Implement.** `server.ts`: before `listen()`, when `adminBootstrap` is set and no active admin: validate
  (startup error naming the variable), hash, `bootstrapAdmin({ via: "env" })`; then the setup code only when still no
  admin and no `adminBootstrap`; then the rule 21 line. The setup POST: transport, 16 KiB cap (413), `admitSetup`,
  then the code under the lock for password and token, or `startPageSignIn` with the setup ID for a provider. The
  provider callback for the setup client calls `adminSetupProvider`, which runs `bootstrapAdmin` with
  `findOrCreateAccountIn` as `create`.
- [ ] **Step 4: Run both suites**: PASS.
- [ ] **Step 5: Commit** `feat(server): first admin from ADMIN_PASSWORD or the setup code (ADR-0067 rules 18-21)`;
  push.

### Task 8: Compose, guide and CHANGELOG

**Files:**
- Modify: `compose.yaml`, `compose.pglite.yaml` (server `environment:` gains `PASSWORD_SIGNIN: ${THOTH_PASSWORD_SIGNIN:-}`,
  `ADMIN_USERNAME: ${THOTH_ADMIN_USERNAME:-}`, `ADMIN_PASSWORD: ${THOTH_ADMIN_PASSWORD:-}`); `server.env.example`
  (commented lines); `.env.example` if present
- Modify: `docs/deploy/self-host.md`, `docs/deploy/self-host.th.md`, `CHANGELOG.md` (Unreleased, EN and TH)
- Modify: `docs/backlog.md` (delete the password sign-in line if one exists)
- Test: `apps/server/test/compose.test.ts` (from #165)

- [ ] **Step 1: Failing tests** in `compose.test.ts`: `"both published compose files pass the password variables
  through"` (parsed YAML: the three keys with exactly those values); `"the nginx sample redirects to the PUBLIC_URL
  authority"` (reads the fenced nginx block under the proxy section of both guides: a `listen 80` server whose only
  directive is `return 301 https://<PUBLIC_URL host and port>$request_uri;`, no `$host` anywhere, and `proxy_set_header
  Host $http_host;`).
- [ ] **Step 2: Run, see them fail**: `cd apps/server && pnpm exec vitest run test/compose.test.ts`.
- [ ] **Step 3: Write** the compose lines and the guide sections: "Your first sign-in" (setup code, `grep "admin setup
  code"`, `THOTH_PORT`), `ADMIN_PASSWORD` and removing it (the three steps and the check command, verbatim from rule
  19), proxies that terminate TLS and redirect HTTP, `TRUST_PROXY=true`, what a `PUBLIC_URL` change does to sign-ins,
  recovery (rule 10's steps), and the upgrade note about re-adding a saved server (rule 24). TH mirrors EN. CHANGELOG
  EN + TH lines.
- [ ] **Step 4: Run** the compose test and `pnpm exec vitest run tests/release/release-notes.test.ts`: PASS.
- [ ] **Step 5: Commit** `docs(self-host): password sign-in, first sign-in, proxies (ADR-0067 follow-up 5)`; push.

### Task 9: Real browser (Chromium e2e)

**Files:**
- Create: `tests/e2e/password-signin.e2e.ts`
- Modify: `tests/e2e/reference-server.ts` only if it cannot start without `PUBLIC_URL` (an `env: { PUBLIC_URL: "" }`
  override should already work through `present()`)

- [ ] **Step 1: Write the test** (no scripted `fetch` for the forms; Playwright fills and clicks the served pages so the
  browser sends its own `Origin`, `Sec-Fetch-*` and referrer policy):
  - start the reference server without `PUBLIC_URL`, `PASSWORD_SIGNIN=on`, and create `bob` with a known temporary
    password through `createPasswordAccount`;
  - start a loopback listener on another port (`node:http` at `127.0.0.1:<free>/callback`) that records the query;
  - open `/auth/authorize?response_type=code&client_id=thoth-desktop&redirect_uri=<listener>&code_challenge=…&code_challenge_method=S256&state=s1&provider=password`;
  - wrong password once (the form shows the public answer and keeps the same state), then the temporary password, then
    the change step twice, then expect the listener to receive `code`, `state=s1`, `iss=http://127.0.0.1:<port>` (this
    proves `form-action` allows the redirect);
  - exhaust a second request with 5 wrong passwords, click Start again, sign in, and expect the listener to get a code.
- [ ] **Step 2: Run it** against the code from Tasks 1–8: `pnpm e2e password-signin.e2e.ts`. It is written after the
  code, so it should pass at once; prove it can fail by temporarily dropping the redirect origin from `form-action`
  (Chromium blocks the redirect, the test fails), then restore.
- [ ] **Step 3: Commit** `test(e2e): password sign-in in Chromium (ADR-0067 test plan)`; push.

### Task 10: Acceptance on images (Docker and Podman)

**Files:**
- Create: `apps/server/scripts/acceptance-password.sh` (drives one compose file end to end with an engine argument)
- PR body: the results table

- [ ] **Step 1: Build the image locally** (`podman build -t localhost/thoth-server:adr0067 -f apps/server/Containerfile .`)
  and point the compose files at it with `THOTH_IMAGE` (or an override file under `.tmp/`). No image is published;
  publishing needs the Head of Development's OK.
- [ ] **Step 2: Run, per engine.** *Provisional ruling (Head of Development, 2026-12-16): Podman only until the owner
  decides on Docker (it is not installed here); install nothing.* Runs: `compose.yaml`, `compose.pglite.yaml` from their
  documented defaults, `compose.external.yaml` with `server.env.example`, and a `THOTH_PROFILE=trial` run. Each checks:
  the setup code in the log; setup from the host's browser (Chromium through the script, against
  `http://127.0.0.1:${THOTH_PORT}`); `ADMIN_PASSWORD` sign-in; the blocklist and its LICENSE in the image; the variables
  passed through (`compose config`); on the trial, no `password` provider and `ADMIN_PASSWORD` ignored with a warning.
- [ ] **Step 3: A released desktop build** (the latest release from the website, not a dev build) signs in at
  `http://127.0.0.1:${THOTH_PORT}` with the password account; an old saved entry from before the upgrade shows tokens
  only, and a re-added one shows "Sign in". Record the app version.
- [ ] **Step 4: Fill the PR body's acceptance table** (engine × file × check, pass/fail, the app version, the
  benchmark numbers), mark the PR ready only when the Head of Development says so, and send them the head SHA for the
  Codex review.
