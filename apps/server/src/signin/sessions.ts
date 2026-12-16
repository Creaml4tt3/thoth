import type { SignInConfig } from "../config.ts";
import { retryOnDeadlock, txRetry, type Database, type Queryable, type Tx } from "../db.ts";
import { audit } from "../http.ts";
import { opaqueId } from "../ids.ts";
import type { ClientId } from "./clients.ts";
import { originMatches } from "./origin.ts";
import { ACCESS_TOKEN_PREFIX, REFRESH_TOKEN_PREFIX, pkceMatches, randomSecret, sha256Hex } from "./secrets.ts";

/** What a successful grant hands back. `refreshToken` goes to the body (desktop) or a cookie (web), never both. */
export interface IssuedTokens {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  refreshExpiresIn: number;
}

export type GrantResult = { ok: true; tokens: IssuedTokens } | { ok: false; reason: string };

/** Last activity, for the inactivity rule; at most one write per account per hour. */
export async function touchUser(q: Queryable, userId: string): Promise<void> {
  await q.query("UPDATE users SET last_seen_at = now() WHERE id = $1 AND (last_seen_at IS NULL OR last_seen_at < now() - interval '1 hour')", [userId]);
}

/**
 * The account exists and is not disabled, with its row locked for the grant (disabling takes FOR UPDATE and waits).
 * NO KEY UPDATE, not SHARE: the grant then updates `last_seen_at`, and two grants each holding SHARE would deadlock there.
 */
async function activeAccount(tx: Queryable, userId: string): Promise<boolean> {
  return ((await tx.query("SELECT 1 FROM users WHERE id = $1 AND disabled_at IS NULL AND deleted_at IS NULL FOR NO KEY UPDATE", [userId])).rowCount ?? 0) > 0;
}

/** Revokes a session and every access token of it. Refresh tokens die with it (they are checked against the session). */
export async function revokeSession(q: Queryable, sessionId: string, reason: string): Promise<boolean> {
  const { rows } = await q.query<{ user_id: string }>("UPDATE sessions SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL RETURNING user_id", [sessionId]);
  await q.query("UPDATE access_tokens SET revoked_at = now() WHERE session_id = $1 AND revoked_at IS NULL", [sessionId]);
  const row = rows[0];
  if (row) await audit(q, { actorId: row.user_id, action: "auth.session_revoked", detail: { sessionId, reason } });
  return row !== undefined;
}

/** A new access token and refresh token for a session. Neither outlives the session. Only their hashes are stored. */
async function issueTokens(tx: Tx, config: SignInConfig, session: { id: string; userId: string; clientId: string }): Promise<IssuedTokens> {
  const accessToken = ACCESS_TOKEN_PREFIX + randomSecret();
  const refreshToken = REFRESH_TOKEN_PREFIX + randomSecret();
  const { rows } = await tx.query<{ access_in: number; refresh_in: number }>(
    `WITH s AS (SELECT expires_at FROM sessions WHERE id = $1),
          a AS (INSERT INTO access_tokens (id, user_id, token_hash, label, expires_at, session_id)
                SELECT $2, $3, $4, $5, least(now() + make_interval(secs => $6), s.expires_at), $1 FROM s
                RETURNING expires_at),
          r AS (INSERT INTO refresh_tokens (token_hash, session_id, expires_at)
                SELECT $7, $1, least(now() + make_interval(days => $8), s.expires_at) FROM s
                RETURNING expires_at)
     SELECT ceil(extract(epoch FROM a.expires_at - now()))::int AS access_in, ceil(extract(epoch FROM r.expires_at - now()))::int AS refresh_in FROM a, r`,
    [session.id, opaqueId("tok"), session.userId, sha256Hex(accessToken), `sign-in ${session.clientId}`, config.accessTokenTtlSeconds, sha256Hex(refreshToken), config.refreshTokenTtlDays],
  );
  const row = rows[0];
  if (!row) throw new Error("session vanished while issuing tokens");
  return { accessToken, expiresIn: Math.max(1, row.access_in), refreshToken, refreshExpiresIn: Math.max(1, row.refresh_in) };
}

const CODE_TTL_SECONDS = 60;

/**
 * Stores a new authorization code (60 s, single use) and returns it. `origin` is the flow's stored origin (NULL for
 * PUBLIC_URL's, ADR-0067 rule 3); `credentialVersion` the password version it was issued for (rule 13), else NULL.
 */
export async function issueCode(q: Queryable, input: { userId: string; clientId: string; redirectUri: string; codeChallenge: string; provider: string; origin: string | null; credentialVersion: number | null }): Promise<string> {
  const code = randomSecret();
  await q.query(
    "INSERT INTO auth_codes (code_hash, user_id, client_id, redirect_uri, code_challenge, provider, origin, credential_version, expires_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, now() + make_interval(secs => $9))",
    [sha256Hex(code), input.userId, input.clientId, input.redirectUri, input.codeChallenge, input.provider, input.origin, input.credentialVersion, CODE_TTL_SECONDS],
  );
  return code;
}

/**
 * `grant_type=authorization_code`. The code row is locked and burned on every attempt, success or not. A code that
 * was already used is a replay: the session its first use created is revoked (RFC 6749 section 4.1.2).
 */
export async function redeemCode(db: Database, config: SignInConfig, input: { code: string; clientId: ClientId; redirectUri: string; verifier: string | undefined; origin: string }): Promise<GrantResult> {
  return txRetry(db, async (tx) => {
    // The account's row first, as deleting or disabling it does (user, then its codes and sessions): the two never wait on
    // each other in a circle (review N2). Unlocked lookup of whose code it is; the code is locked and re-read below.
    const owner = (await tx.query<{ user_id: string }>("SELECT user_id FROM auth_codes WHERE code_hash = $1", [sha256Hex(input.code)])).rows[0];
    if (!owner) return { ok: false, reason: "unknown code" };
    await tx.query("SELECT 1 FROM users WHERE id = $1 FOR NO KEY UPDATE", [owner.user_id]);
    const { rows } = await tx.query<{ user_id: string; client_id: string; redirect_uri: string; code_challenge: string; provider: string; used: boolean; live: boolean; session_id: string | null; origin: string | null; credential_version: number | null }>(
      "SELECT user_id, client_id, redirect_uri, code_challenge, provider, used_at IS NOT NULL AS used, expires_at > now() AS live, session_id, origin, credential_version::int AS credential_version FROM auth_codes WHERE code_hash = $1 FOR UPDATE",
      [sha256Hex(input.code)],
    );
    const code = rows[0];
    if (!code) return { ok: false, reason: "unknown code" };
    // ADR-0067 rule 3: first, before anything changes. A code at the wrong origin is neither used nor burned nor a replay.
    if (!originMatches(code.origin, input.origin, { signIn: config })) return { ok: false, reason: "origin mismatch" };
    if (code.used) {
      if (code.session_id !== null) await revokeSession(tx, code.session_id, "code_replay");
      await audit(tx, { actorId: code.user_id, action: "auth.code_replay", detail: { clientId: code.client_id, ...(code.session_id ? { sessionId: code.session_id } : {}) } });
      return { ok: false, reason: "code replayed" };
    }
    await tx.query("UPDATE auth_codes SET used_at = now() WHERE code_hash = $1", [sha256Hex(input.code)]);
    if (!code.live) return { ok: false, reason: "code expired" };
    if (code.client_id !== input.clientId) return { ok: false, reason: "client mismatch" };
    if (code.redirect_uri !== input.redirectUri) return { ok: false, reason: "redirect_uri mismatch" };
    if (!pkceMatches(input.verifier, code.code_challenge)) return { ok: false, reason: "PKCE mismatch" };
    // Disabled after the code was issued (ADR-0065 rule 6.2): no session. Locked above, so a disable at the same moment waits.
    if (!(await activeAccount(tx, code.user_id))) return { ok: false, reason: "account disabled" };
    // ADR-0067 rule 13: a reset or change since the code was issued (the account row is locked above, as they lock it).
    if (code.provider === "password") {
      const version = (await tx.query<{ v: number }>("SELECT version::int AS v FROM password_credentials WHERE user_id = $1", [code.user_id])).rows[0]?.v;
      if (version === undefined || version !== code.credential_version) return { ok: false, reason: "credential changed" };
    }

    const sessionId = opaqueId("ses");
    await tx.query("INSERT INTO sessions (id, user_id, client_id, provider, origin, expires_at) VALUES ($1, $2, $3, $4, $5, now() + make_interval(days => $6))", [sessionId, code.user_id, code.client_id, code.provider, code.origin, config.sessionMaxDays]);
    await tx.query("UPDATE auth_codes SET session_id = $2 WHERE code_hash = $1", [sha256Hex(input.code), sessionId]);
    const tokens = await issueTokens(tx, config, { id: sessionId, userId: code.user_id, clientId: code.client_id });
    await touchUser(tx, code.user_id);
    await audit(tx, { actorId: code.user_id, action: "auth.session_created", detail: { sessionId, clientId: code.client_id, provider: code.provider } });
    return { ok: true, tokens };
  });
}

/**
 * `grant_type=refresh_token`. The token row and its session are locked. A token presented a second time is reuse:
 * the whole session (every refresh and access token of the family) is revoked and `auth.refresh_reuse` audited.
 * Two refreshes racing with one token therefore revoke the session; clients refresh one at a time.
 */
export async function refreshSession(db: Database, config: SignInConfig, input: { refreshToken: string; clientId: ClientId; origin: string }): Promise<GrantResult> {
  return txRetry(db, async (tx) => {
    const hash = sha256Hex(input.refreshToken);
    // The account's row first, as disabling it does (user, then its sessions): the two never wait on each other in a
    // circle. Unlocked lookup of whose token it is; everything is re-read under the locks below.
    const owner = (await tx.query<{ user_id: string; origin: string | null }>("SELECT s.user_id, s.origin FROM refresh_tokens r JOIN sessions s ON s.id = r.session_id WHERE r.token_hash = $1", [hash])).rows[0];
    if (!owner) return { ok: false, reason: "unknown refresh token" };
    // ADR-0067 rule 3: first, before rotation or reuse detection. A session's origin never changes, so no lock is needed.
    if (!originMatches(owner.origin, input.origin, { signIn: config })) return { ok: false, reason: "origin mismatch" };
    const active = await activeAccount(tx, owner.user_id);
    // Then the session, then its refresh token: the order of the cleanup, whose session delete cascades to the token
    // (review B4). The joined re-read below sees what committed while this waited.
    await tx.query("SELECT 1 FROM sessions s JOIN refresh_tokens r ON r.session_id = s.id WHERE r.token_hash = $1 FOR UPDATE OF s", [hash]);
    const { rows } = await tx.query<{ session_id: string; user_id: string; client_id: string; used: boolean; token_live: boolean; session_live: boolean }>(
      `SELECT r.session_id, s.user_id, s.client_id, r.used_at IS NOT NULL AS used, r.expires_at > now() AS token_live,
              (s.revoked_at IS NULL AND s.expires_at > now()) AS session_live
         FROM refresh_tokens r JOIN sessions s ON s.id = r.session_id
        WHERE r.token_hash = $1
          FOR UPDATE OF r, s`,
      [hash],
    );
    const row = rows[0];
    if (!row) return { ok: false, reason: "unknown refresh token" };
    if (row.client_id !== input.clientId) return { ok: false, reason: "client mismatch" };
    if (row.used) {
      await revokeSession(tx, row.session_id, "refresh_reuse");
      await audit(tx, { actorId: row.user_id, action: "auth.refresh_reuse", detail: { sessionId: row.session_id, clientId: row.client_id } });
      return { ok: false, reason: "refresh token reused" };
    }
    if (!row.session_live) return { ok: false, reason: "session revoked or expired" };
    if (!row.token_live) return { ok: false, reason: "refresh token expired" };
    if (!active) return { ok: false, reason: "account disabled" };
    await tx.query("UPDATE refresh_tokens SET used_at = now() WHERE token_hash = $1", [hash]);
    const tokens = await issueTokens(tx, config, { id: row.session_id, userId: row.user_id, clientId: row.client_id });
    await touchUser(tx, row.user_id);
    return { ok: true, tokens };
  });
}

/**
 * RFC 7009. The token may be a refresh token or a session access token; its session is revoked when it was
 * issued to `clientId`. Unknown tokens, personal access tokens and other clients' tokens change nothing.
 */
export async function revokeByToken(db: Database, input: { token: string; clientId: ClientId }): Promise<void> {
  const hash = sha256Hex(input.token);
  await txRetry(db, async (tx) => {
    const { rows } = await tx.query<{ session_id: string; client_id: string }>(
      `SELECT s.id AS session_id, s.client_id FROM refresh_tokens r JOIN sessions s ON s.id = r.session_id WHERE r.token_hash = $1
       UNION ALL
       SELECT s.id, s.client_id FROM access_tokens t JOIN sessions s ON s.id = t.session_id WHERE t.token_hash = $1`,
      [hash],
    );
    const row = rows[0];
    if (row && row.client_id === input.clientId) await revokeSession(tx, row.session_id, "sign_out");
  });
}

/** Removes what has expired (sign-in.md section 8). Returns the number of rows deleted. */
export async function purgeSignIn(db: Queryable): Promise<number> {
  let total = 0;
  for (const sql of [
    "DELETE FROM auth_requests WHERE expires_at <= now()",
    "DELETE FROM auth_codes WHERE expires_at <= now()",
    "DELETE FROM refresh_tokens WHERE expires_at <= now() - interval '1 day'",
    "DELETE FROM access_tokens WHERE session_id IS NOT NULL AND expires_at <= now() - interval '1 day'",
    // Cascades to the session's remaining refresh and access tokens.
    "DELETE FROM sessions WHERE revoked_at IS NOT NULL OR expires_at <= now()",
    "DELETE FROM sign_ups WHERE created_at <= now() - interval '1 day'",
    // ADR-0024: join tickets of invite pages, once expired (used or not).
    "DELETE FROM invite_tickets WHERE expires_at <= now()",
  ]) {
    // Each statement on its own, retried after a deadlock (a bulk delete can meet an account deletion's cascade in the
    // other order, review round 4). One that still loses is left for the next run; only deletions that commit count.
    try {
      total += (await retryOnDeadlock(() => db.query(sql))).rowCount ?? 0;
    } catch (error) {
      if ((error as { code?: unknown }).code !== "40P01") throw error;
    }
  }
  return total;
}
