import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { txRetry, type Queryable } from "../db.ts";
import type { Deps } from "../deps.ts";
import { audit, bodyOf, headerOf } from "../http.ts";
import { endAccountSessions } from "../password-accounts.ts";
import { ServerBusy, admitPassword, admitStart, hashPassword, normalizeUsername, passwordProblem, verifyAccountPassword, verifyPassword, type Admission } from "../password.ts";
import { clientIp } from "../ratelimit.ts";
import { DESKTOP, WEB } from "./clients.ts";
import { sendHtml } from "./html.ts";
import { originMatches, passwordTransportOk, servedSignIn, storedOrigin } from "./origin.ts";
import { changePasswordPage, changeStepPage, expiredPage, messagePage, passwordChangedPage, passwordFormPage, sendCredentialPage } from "./password-html.ts";
import { randomSecret, safeEqual, sha256Hex } from "./secrets.ts";
import { issueCode } from "./sessions.ts";

/**
 * ADR-0067 rule 12: the `password` provider. `/auth/authorize?provider=password` (and a page client's start) stores the
 * auth request and answers this form; a correct password continues where an upstream callback does: a code for the
 * desktop and web clients, the page hook for the invite, admin and setup pages.
 */

export const PASSWORD_PATHS = { password: "/auth/password", changeStep: "/auth/password/change-step", change: "/auth/password/change" } as const;

const AUTH_REQUEST_TTL_SECONDS = 600;
/** Rule 20: two passwords at rule 14's limit, percent-encoded, with room; the change page holds three. */
export const PASSWORD_FORM_LIMIT = 16_384;
const MAX_ATTEMPTS = 5;
const STATE_SHAPE = /^[A-Za-z0-9_-]{43}$/;

const WRONG = "The username or password is wrong";
/** Inside a statement on `password_credentials`, aliased or named in full, with the user ID as $1: the account may sign in. */
const ACTIVE_ACCOUNT = "EXISTS (SELECT 1 FROM users u WHERE u.id = $1 AND u.disabled_at IS NULL AND u.deleted_at IS NULL)";
const NOT_FOUND = () => messagePage("Sign-in is unavailable", "This server offers no password sign-in at this address.");

export interface PasswordFlowContext {
  deps: Deps;
  bindingCookie(origin: string, value: string, maxAge: number): string;
  bindingCookieName(origin: string): string;
  cookieValue(header: string | undefined, name: string): string | undefined;
  clientRedirect(redirectUri: string, params: Record<string, string | undefined>): string;
  /** Fixed text under the form for a page client (the invite page's "ask the admin"), shown on every render. */
  noteFor(clientId: string): string | undefined;
  /** Finishes a page client's sign-in through its hook (invite, admin, setup), or answers expired without one. */
  pageDone(request: FastifyRequest, reply: FastifyReply, row: { client_id: string; invite_id: string | null; admin_setup_id: string | null }, account: { userId: string; credentialVersion: number }): Promise<FastifyReply>;
}

export interface FormStart {
  clientId: string;
  redirectUri: string;
  codeChallenge: string;
  clientState: string;
  inviteId?: string | null;
  setupId?: string | null;
}

interface PwRequest {
  binding_hash: string;
  client_id: string;
  redirect_uri: string;
  code_challenge: string;
  client_state: string;
  invite_id: string | null;
  admin_setup_id: string | null;
  origin: string | null;
  consumed: boolean;
  live: boolean;
  password_user_id: string | null;
  proof_live: boolean | null;
}

interface Credential {
  user_id: string;
  hash: string;
  version: number;
  must_change: boolean;
  temp_live: boolean;
  active: boolean;
  display_name: string;
  username: string;
}

const isCodeClient = (clientId: string) => clientId === DESKTOP || clientId === WEB;

export function registerPasswordRoutes(app: FastifyInstance, ctx: PasswordFlowContext): { startForm(request: FastifyRequest, reply: FastifyReply, origin: string, start: FormStart): Promise<FastifyReply> } {
  const { deps } = ctx;
  const { db, config } = deps;
  const ipOf = (request: FastifyRequest) => clientIp(request.headers, request.socket.remoteAddress, config.trustProxy);
  const formActionOf = (row: { client_id: string; redirect_uri: string }) => (isCodeClient(row.client_id) ? new URL(row.redirect_uri).origin : null);

  const refused = (reply: FastifyReply) => sendHtml(reply, 403, messagePage("Password sign-in needs HTTPS here", "Open this server over HTTPS (behind your TLS proxy, with TRUST_PROXY=true), or from this machine at http://127.0.0.1."));
  const limited = (reply: FastifyReply, minutes: number) => {
    reply.header("retry-after", String(minutes * 60));
    return sendHtml(reply, 429, messagePage("Too many attempts", `Too many attempts, try again in ${minutes} minute${minutes === 1 ? "" : "s"}.`));
  };
  const busy = (reply: FastifyReply) => {
    reply.header("retry-after", "60");
    return sendHtml(reply, 503, messagePage("The server is busy", "The server is busy, try again in a minute."));
  };

  /** The origin this request is served at, when the password provider is served here and the transport allows it. */
  async function originFor(request: FastifyRequest, reply: FastifyReply, post: boolean): Promise<string | FastifyReply> {
    const served = await servedSignIn(request, deps);
    if (served === undefined || !served.password) return sendHtml(reply, 404, NOT_FOUND());
    if (!passwordTransportOk(request, config, served.origin, post)) return refused(reply);
    return served.origin;
  }

  /** The urlencoded body (16 KiB at most), or the reply already sent. */
  function formOf(request: FastifyRequest, reply: FastifyReply): URLSearchParams | FastifyReply {
    const body = bodyOf(request);
    if (body.length > PASSWORD_FORM_LIMIT || Number(headerOf(request, "content-length")) > PASSWORD_FORM_LIMIT) return sendHtml(reply, 413, messagePage("The form is too large", "The form is too large."));
    const type = (headerOf(request, "content-type") ?? "").split(";")[0]!.trim().toLowerCase();
    if (type !== "application/x-www-form-urlencoded") return sendHtml(reply, 400, messagePage("Invalid form", "The form could not be read."));
    return new URLSearchParams(body.toString("utf8"));
  }
  const one = (form: URLSearchParams, name: string): string | undefined => {
    const values = form.getAll(name);
    return values.length === 1 ? values[0] : undefined;
  };

  function startAgainOf(row: PwRequest): string | null {
    if (!isCodeClient(row.client_id)) return null;
    return `/auth/authorize?${new URLSearchParams({ response_type: "code", client_id: row.client_id, redirect_uri: row.redirect_uri, code_challenge: row.code_challenge, code_challenge_method: "S256", state: row.client_state, provider: "password" })}`;
  }
  const expired = (reply: FastifyReply, row: PwRequest | null) => sendHtml(reply, 400, expiredPage({ startAgain: row === null ? null : startAgainOf(row), pageClient: row !== null && !isCodeClient(row.client_id) }));

  async function readRequest(stateHash: string): Promise<PwRequest | undefined> {
    return (
      await db.query<PwRequest>(
        `SELECT binding_hash, client_id, redirect_uri, code_challenge, client_state, invite_id, admin_setup_id, origin,
                consumed_at IS NOT NULL AS consumed, expires_at > clock_timestamp() AS live, password_user_id,
                password_proof_until > clock_timestamp() AS proof_live
           FROM auth_requests WHERE state_hash = $1 AND provider = 'password'`,
        [stateHash],
      )
    ).rows[0];
  }

  /**
   * The auth request a POST names, bound to this browser and origin; or the reply already sent. A request that is gone,
   * from another browser or another origin is expired without Start again (its parameters stay with its own browser).
   */
  async function boundRequest(request: FastifyRequest, reply: FastifyReply, origin: string, form: URLSearchParams): Promise<{ row: PwRequest; stateHash: string; bindingHash: string } | FastifyReply> {
    const state = one(form, "state");
    if (state === undefined || !STATE_SHAPE.test(state)) return expired(reply, null);
    const stateHash = sha256Hex(state);
    const row = await readRequest(stateHash);
    const binding = ctx.cookieValue(headerOf(request, "cookie"), ctx.bindingCookieName(origin));
    if (row === undefined || binding === undefined || !safeEqual(sha256Hex(binding), row.binding_hash) || !originMatches(row.origin, origin, config)) return expired(reply, null);
    return { row, stateHash, bindingHash: row.binding_hash };
  }

  async function credentialOf(typed: string): Promise<Credential | undefined> {
    const username = normalizeUsername(typed);
    if (username === null) return undefined;
    return (
      await db.query<Credential>(
        `SELECT p.user_id, p.hash, p.version::int AS version, p.must_change, p.username,
                (p.temp_expires_at IS NULL OR p.temp_expires_at > clock_timestamp()) AS temp_live,
                (u.disabled_at IS NULL AND u.deleted_at IS NULL) AS active, u.display_name
           FROM password_credentials p JOIN users u ON u.id = p.user_id WHERE p.username = $1`,
        [username],
      )
    ).rows[0];
  }

  /** Admission (rule 11), with `signin.limited` once per key and window. */
  async function admitted(request: FastifyRequest, reply: FastifyReply, username: string): Promise<FastifyReply | null> {
    const admission: Admission = await admitPassword(db, { ip: ipOf(request), username });
    if (admission.ok) return null;
    if (admission.first) await audit(db, { actorId: null, action: "signin.limited", detail: { method: "password" } });
    return limited(reply, admission.minutes);
  }

  /** Checks a typed password against the account (or the dummy), through the one queue; null when the queue is full. */
  async function check(credential: Credential | undefined, password: string): Promise<{ ok: boolean; matched: boolean; rehash: boolean } | null> {
    try {
      const verified = await verifyAccountPassword(password, credential);
      return { ok: verified.ok && credential !== undefined && credential.active && credential.temp_live, matched: verified.ok, rehash: verified.rehash };
    } catch (error) {
      if (error instanceof ServerBusy) return null;
      throw error;
    }
  }

  const failReason = (credential: Credential | undefined, verified: boolean) => (credential === undefined ? "unknown_user" : !credential.active ? "disabled" : verified && !credential.temp_live ? "temporary_expired" : "wrong_password");

  /** After a successful step: the code for the desktop and web clients (303 to the client), or the page hook. */
  async function finish(request: FastifyRequest, reply: FastifyReply, origin: string, row: PwRequest, result: { code?: string; userId: string; version: number }): Promise<FastifyReply> {
    if (result.code === undefined) return ctx.pageDone(request, reply, row, { userId: result.userId, credentialVersion: result.version });
    reply.header("referrer-policy", "no-referrer");
    reply.header("cache-control", "no-store");
    reply.header("location", ctx.clientRedirect(row.redirect_uri, { code: result.code, state: row.client_state, iss: origin }));
    return reply.code(303).send();
  }

  /** Consumes the request and, for the desktop and web clients, issues the code with the version (inside `tx`). */
  async function consume(tx: Queryable, stateHash: string, row: PwRequest, origin: string, userId: string, version: number): Promise<string | undefined> {
    await tx.query("UPDATE auth_requests SET consumed_at = clock_timestamp() WHERE state_hash = $1", [stateHash]);
    if (!isCodeClient(row.client_id)) return undefined;
    return issueCode(tx, { userId, clientId: row.client_id, redirectUri: row.redirect_uri, codeChallenge: row.code_challenge, provider: "password", origin: storedOrigin(origin, config), credentialVersion: version });
  }

  // ---- the form (from /auth/authorize or a page client) -----------------------------------------------------------
  async function startForm(request: FastifyRequest, reply: FastifyReply, origin: string, start: FormStart): Promise<FastifyReply> {
    if (!passwordTransportOk(request, config, origin, false)) return refused(reply);
    const admission = await admitStart(db, ipOf(request));
    if (!admission.ok) return limited(reply, admission.minutes);
    const state = randomSecret();
    const binding = randomSecret();
    await db.query(
      `INSERT INTO auth_requests (state_hash, binding_hash, provider, client_id, redirect_uri, code_challenge, client_state, invite_id, admin_setup_id, origin, expires_at)
       VALUES ($1, $2, 'password', $3, $4, $5, $6, $7, $8, $9, clock_timestamp() + make_interval(secs => $10))`,
      [sha256Hex(state), sha256Hex(binding), start.clientId, start.redirectUri, start.codeChallenge, start.clientState, start.inviteId ?? null, start.setupId ?? null, storedOrigin(origin, config), AUTH_REQUEST_TTL_SECONDS],
    );
    reply.header("set-cookie", ctx.bindingCookie(origin, binding, AUTH_REQUEST_TTL_SECONDS));
    return sendCredentialPage(reply, 200, passwordFormPage({ state, note: ctx.noteFor(start.clientId) }), formActionOf({ client_id: start.clientId, redirect_uri: start.redirectUri }));
  }

  // ---- POST /auth/password ----------------------------------------------------------------------------------------
  app.post(PASSWORD_PATHS.password, { bodyLimit: PASSWORD_FORM_LIMIT }, async (request, reply) => {
    const origin = await originFor(request, reply, true);
    if (typeof origin !== "string") return origin;
    const form = formOf(request, reply);
    if (!(form instanceof URLSearchParams)) return form;
    const bound = await boundRequest(request, reply, origin, form);
    if (!("row" in bound)) return bound;
    const { row, stateHash, bindingHash } = bound;
    const formAction = formActionOf(row);
    const state = one(form, "state")!;
    if (!row.consumed && row.live && row.password_user_id !== null) return sendCredentialPage(reply, 200, changeStepPage({ state }), formAction);
    if (row.consumed || !row.live) return expired(reply, row);
    const typed = one(form, "username") ?? "";
    const password = one(form, "password") ?? "";
    const limitedReply = await admitted(request, reply, typed);
    if (limitedReply) return limitedReply;

    // Rule 15: hashed outside any transaction, through the one queue.
    const credential = await credentialOf(typed);
    const verified = await check(credential, password);
    if (verified === null) return busy(reply);

    if (!verified.ok) {
      await audit(db, { actorId: credential?.user_id ?? null, action: "signin.failed", detail: { method: "password", reason: failReason(credential, verified.matched) } });
      const counted = await db.query(
        `UPDATE auth_requests
            SET password_attempts = password_attempts + 1,
                consumed_at = CASE WHEN password_attempts + 1 >= ${MAX_ATTEMPTS} THEN clock_timestamp() END
          WHERE state_hash = $1 AND binding_hash = $2 AND consumed_at IS NULL AND password_user_id IS NULL
            AND expires_at > clock_timestamp()
          RETURNING password_attempts`,
        [stateHash, bindingHash],
      );
      const attempts = (counted.rows[0] as { password_attempts: number } | undefined)?.password_attempts;
      if (attempts === undefined) {
        const now = await readRequest(stateHash);
        if (now !== undefined && !now.consumed && now.live && now.password_user_id !== null) return sendCredentialPage(reply, 200, changeStepPage({ state }), formAction);
        return expired(reply, now ?? null);
      }
      if (attempts >= MAX_ATTEMPTS) return expired(reply, row);
      return sendCredentialPage(reply, 400, passwordFormPage({ state, error: WRONG, note: ctx.noteFor(row.client_id) }), formAction);
    }

    const account = credential!;
    const outcome = await txRetry(db, async (tx) => {
      // The account row, then the request row: the order deleting an account takes them (the users row, then the cascade
      // into auth_requests), so the two never deadlock (review I5). Locked first and re-read after: a locking SELECT
      // computes its columns before it waits, so a clock_timestamp() there would be the time before the wait.
      await tx.query("SELECT 1 FROM users WHERE id = $1 FOR SHARE", [account.user_id]);
      await tx.query("SELECT 1 FROM auth_requests WHERE state_hash = $1 FOR UPDATE", [stateHash]);
      const locked = (await tx.query<{ ok: boolean }>("SELECT consumed_at IS NULL AND password_user_id IS NULL AND expires_at > clock_timestamp() AND binding_hash = $2 AS ok FROM auth_requests WHERE state_hash = $1", [stateHash, bindingHash])).rows[0];
      if (!locked?.ok) return { kind: "expired" as const };
      const now = (
        await tx.query<{ active: boolean; version: number; must_change: boolean; temp_live: boolean }>(
          `SELECT (u.disabled_at IS NULL AND u.deleted_at IS NULL) AS active, p.version::int AS version, p.must_change,
                  (p.temp_expires_at IS NULL OR p.temp_expires_at > clock_timestamp()) AS temp_live
             FROM users u JOIN password_credentials p ON p.user_id = u.id WHERE u.id = $1`,
          [account.user_id],
        )
      ).rows[0];
      if (!now?.active || now.version !== account.version || !now.temp_live) return { kind: "expired" as const };
      if (now.must_change) {
        await tx.query(
          `UPDATE auth_requests SET password_user_id = $2, password_version = $3,
                  password_proof_until = least(clock_timestamp() + interval '5 minutes', expires_at, (SELECT temp_expires_at FROM password_credentials WHERE user_id = $2))
            WHERE state_hash = $1`,
          [stateHash, account.user_id, account.version],
        );
        return { kind: "change" as const };
      }
      return { kind: "done" as const, code: await consume(tx, stateHash, row, origin, account.user_id, account.version) };
    });
    if (outcome.kind === "expired") return expired(reply, row);
    if (outcome.kind === "change") return sendCredentialPage(reply, 200, changeStepPage({ state }), formAction);
    if (verified.rehash) await rehash(account, password);
    return finish(request, reply, origin, row, { ...(outcome.code === undefined ? {} : { code: outcome.code }), userId: account.user_id, version: account.version });
  });

  /** Rule 15: a hash with older parameters is rewritten after a correct sign-in; the version stays (same password). */
  async function rehash(account: Credential, password: string): Promise<void> {
    try {
      await db.query("UPDATE password_credentials SET hash = $3 WHERE user_id = $1 AND hash = $2", [account.user_id, account.hash, await hashPassword(password)]);
    } catch (error) {
      if (!(error instanceof ServerBusy)) throw error;
    }
  }

  /** Rule 14's checks of a new password, or the reason shown. */
  async function newPasswordProblem(origin: string, account: { username: string; display_name: string }, password: string, again: string | undefined): Promise<string | null> {
    if (password !== again) return "The two passwords do not match.";
    return passwordProblem(password, { username: account.username, displayName: account.display_name, host: new URL(origin).hostname });
  }

  // ---- POST /auth/password/change-step ----------------------------------------------------------------------------
  app.post(PASSWORD_PATHS.changeStep, { bodyLimit: PASSWORD_FORM_LIMIT }, async (request, reply) => {
    const origin = await originFor(request, reply, true);
    if (typeof origin !== "string") return origin;
    const form = formOf(request, reply);
    if (!(form instanceof URLSearchParams)) return form;
    const bound = await boundRequest(request, reply, origin, form);
    if (!("row" in bound)) return bound;
    const { row, stateHash, bindingHash } = bound;
    const state = one(form, "state")!;
    const formAction = formActionOf(row);
    const userId = row.password_user_id;
    if (row.consumed || !row.live || userId === null || !row.proof_live) return expired(reply, row);
    const account = (await db.query<{ username: string; display_name: string; hash: string }>("SELECT p.username, u.display_name, p.hash FROM password_credentials p JOIN users u ON u.id = p.user_id WHERE p.user_id = $1", [userId])).rows[0];
    if (account === undefined) return expired(reply, row);
    const password = one(form, "password") ?? "";
    const problem = await newPasswordProblem(origin, account, password, one(form, "password2"));
    if (problem !== null) return sendCredentialPage(reply, 400, changeStepPage({ state, error: problem }), formAction);
    const limitedReply = await admitted(request, reply, account.username);
    if (limitedReply) return limitedReply;
    let hash: string;
    try {
      // Rule 8: the new password must not verify against the current hash.
      if ((await verifyPassword(password, account.hash)).ok) return sendCredentialPage(reply, 400, changeStepPage({ state, error: "Choose a password different from your current one." }), formAction);
      hash = await hashPassword(password);
    } catch (error) {
      if (error instanceof ServerBusy) return busy(reply);
      throw error;
    }
    const outcome = await txRetry(db, async (tx) => {
      // Both locks first, account then request (see above), then the re-read against a fresh clock.
      await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
      await tx.query("SELECT 1 FROM auth_requests WHERE state_hash = $1 FOR UPDATE", [stateHash]);
      const locked = (await tx.query<{ ok: boolean; version: number }>("SELECT consumed_at IS NULL AND password_user_id = $3 AND password_proof_until > clock_timestamp() AND binding_hash = $2 AS ok, password_version::int AS version FROM auth_requests WHERE state_hash = $1", [stateHash, bindingHash, userId])).rows[0];
      if (!locked?.ok) return null;
      const changed = (await tx.query<{ version: number }>(`UPDATE password_credentials SET hash = $3, version = version + 1, must_change = false, temp_expires_at = NULL, updated_at = now(), updated_by = $1
          WHERE user_id = $1 AND version = $2 AND must_change AND ${ACTIVE_ACCOUNT} RETURNING version::int AS version`, [userId, locked.version, hash])).rows[0];
      if (changed === undefined) return null;
      await endAccountSessions(tx, userId, "password_changed");
      await audit(tx, { actorId: userId, action: "password.set", detail: { userId, via: "change-step" } });
      return { version: changed.version, code: await consume(tx, stateHash, row, origin, userId, changed.version) };
    });
    if (outcome === null) return expired(reply, row);
    return finish(request, reply, origin, row, { ...(outcome.code === undefined ? {} : { code: outcome.code }), userId, version: outcome.version });
  });

  // ---- GET and POST /auth/password/change (rule 8: a sign-in of its own, no session) ------------------------------
  const changeCookieName = (origin: string) => (origin.startsWith("https:") ? "__Host-thoth_pwchange" : "thoth_pwchange");
  const changeCookie = (origin: string, value: string) => `${changeCookieName(origin)}=${value}; Max-Age=900; Path=/; HttpOnly; SameSite=Strict${origin.startsWith("https:") ? "; Secure" : ""}`;

  app.get(PASSWORD_PATHS.change, async (request, reply) => {
    const origin = await originFor(request, reply, false);
    if (typeof origin !== "string") return origin;
    const admission = await admitStart(db, ipOf(request));
    if (!admission.ok) return limited(reply, admission.minutes);
    const csrf = randomSecret();
    reply.header("set-cookie", changeCookie(origin, csrf));
    return sendCredentialPage(reply, 200, changePasswordPage({ csrf }), null);
  });

  app.post(PASSWORD_PATHS.change, { bodyLimit: PASSWORD_FORM_LIMIT }, async (request, reply) => {
    const origin = await originFor(request, reply, true);
    if (typeof origin !== "string") return origin;
    const form = formOf(request, reply);
    if (!(form instanceof URLSearchParams)) return form;
    const csrf = one(form, "csrf");
    const cookie = ctx.cookieValue(headerOf(request, "cookie"), changeCookieName(origin));
    if (csrf === undefined || cookie === undefined || !safeEqual(csrf, cookie)) return sendHtml(reply, 403, messagePage("This form expired", "Open the change password page again."));
    const page = (status: number, error: string) => sendCredentialPage(reply, status, changePasswordPage({ csrf, error }), null);
    const typed = one(form, "username") ?? "";
    const current = one(form, "current") ?? "";
    const limitedReply = await admitted(request, reply, typed);
    if (limitedReply) return limitedReply;
    const credential = await credentialOf(typed);
    const verified = await check(credential, current);
    if (verified === null) return busy(reply);
    if (!verified.ok) {
      await audit(db, { actorId: credential?.user_id ?? null, action: "signin.failed", detail: { method: "password", reason: failReason(credential, verified.matched), via: "change" } });
      return page(400, WRONG);
    }
    const account = credential!;
    const password = one(form, "password") ?? "";
    const problem = await newPasswordProblem(origin, account, password, one(form, "password2"));
    if (problem !== null) return page(400, problem);
    // The current password verified, so the new one verifies against the current hash exactly when it is the same.
    if (password.normalize("NFC") === current.normalize("NFC")) return page(400, "Choose a password different from your current one.");
    let hash: string;
    try {
      hash = await hashPassword(password);
    } catch (error) {
      if (error instanceof ServerBusy) return busy(reply);
      throw error;
    }
    const changed = await txRetry(db, async (tx) => {
      await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [account.user_id]);
      // Re-read under the lock against a fresh clock (review I2): a temporary password that expired while this request
      // hashed or waited, or an account disabled meanwhile, gets the public answer; a version that moved, its own text.
      const now = (await tx.query<{ ok: boolean; version: number }>(`SELECT ${ACTIVE_ACCOUNT} AND (p.temp_expires_at IS NULL OR p.temp_expires_at > clock_timestamp()) AS ok, p.version::int AS version FROM password_credentials p WHERE p.user_id = $1`, [account.user_id])).rows[0];
      if (!now?.ok) return "refused" as const;
      if (now.version !== account.version) return "moved" as const;
      await tx.query("UPDATE password_credentials SET hash = $3, version = version + 1, must_change = false, temp_expires_at = NULL, updated_at = now(), updated_by = $1 WHERE user_id = $1 AND version = $2", [account.user_id, account.version, hash]);
      await endAccountSessions(tx, account.user_id, "password_changed");
      await audit(tx, { actorId: account.user_id, action: "password.set", detail: { userId: account.user_id, via: "change" } });
      return "changed" as const;
    });
    if (changed === "refused") return page(400, WRONG);
    if (changed === "moved") return page(400, "Your password was changed or reset elsewhere just now. Sign in again.");
    reply.header("set-cookie", changeCookie(origin, "").replace("Max-Age=900", "Max-Age=0"));
    return sendHtml(reply, 200, passwordChangedPage());
  });

  return { startForm };
}
