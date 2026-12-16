import { AdminError, bootstrapAdmin, createWorkspaceIn, firstWorkspaceName, lockAdmins, NO_ADMIN } from "./admin.ts";
import { ConfigError, type ServerConfig } from "./config.ts";
import { txRetry, type Database, type Queryable } from "./db.ts";
import { audit } from "./http.ts";
import { opaqueId } from "./ids.ts";
import { hashPassword, normalizeUsername, passwordProblem, temporaryPassword } from "./password.ts";
import { assertCanCreateAccount, type Quotas } from "./quota.ts";
import { forgetPasswordListing } from "./signin/origin.ts";
import { revokeSession } from "./signin/sessions.ts";
import { sha256Hex } from "./signin/secrets.ts";

/** Rule 7: a temporary password lives 72 hours. */
const TEMP_HOURS = 72;
const USERNAME_RULE = "a username is 3 to 64 characters of a-z, 0-9, dot, underscore and hyphen, starting with a letter or digit";

/** Runs before the commit with the new password (the CLI writes its file there, rule 9); a throw changes nothing. */
export interface BeforeCommit {
  beforeCommit?: (password: string) => Promise<void>;
}

/**
 * ADR-0067 rules 8 and 9: after a password change or reset, the account's sign-in sessions (with their access and refresh
 * tokens) and its admin sessions end. Personal access tokens are not sessions and keep working.
 */
export async function endAccountSessions(tx: Queryable, userId: string, reason: string): Promise<void> {
  const { rows } = await tx.query<{ id: string }>("SELECT id FROM sessions WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
  for (const { id } of rows) await revokeSession(tx, id, reason);
  await tx.query("DELETE FROM admin_sessions WHERE user_id = $1", [userId]);
}

/**
 * Inside the caller's transaction: an account with a username and a password hash, and its first workspace (rule 7, and
 * the first admin of rules 19 and 20). The account quota applies; a taken username is an AdminError.
 */
export async function insertPasswordAccount(tx: Queryable, input: { username: string; displayName: string; email?: string; hash: string; mustChange: boolean; temporary: boolean; actorId: string | null }, quotas: Quotas = {}): Promise<string> {
  const username = normalizeUsername(input.username) ?? fail(USERNAME_RULE);
  const displayName = input.displayName.trim();
  if (displayName.length < 1 || [...displayName].length > 200) fail("name must be 1 to 200 characters");
  await assertCanCreateAccount(tx, quotas);
  if ((await tx.query("SELECT 1 FROM password_credentials WHERE username = $1", [username])).rowCount !== 0) fail("this username is taken");
  const userId = opaqueId("usr");
  await tx.query("INSERT INTO users (id, display_name, email) VALUES ($1, $2, $3)", [userId, displayName, input.email ?? null]);
  try {
    // A temporary password lives 72 hours; ADMIN_PASSWORD's and one the person chose have no deadline.
    await tx.query(
      `INSERT INTO password_credentials (user_id, username, hash, must_change, temp_expires_at, updated_by)
       VALUES ($1, $2, $3, $4, CASE WHEN $5 THEN clock_timestamp() + make_interval(hours => $6) END, $7)`,
      [userId, username, input.hash, input.mustChange, input.temporary, TEMP_HOURS, input.actorId],
    );
  } catch (error) {
    // Two creates of one username at once: the unique index decides.
    if ((error as { code?: string }).code === "23505") fail("this username is taken");
    throw error;
  }
  await createWorkspaceIn(tx, { name: firstWorkspaceName(displayName), exportRestricted: false, ownerId: userId }, quotas, input.actorId === null ? {} : { actorId: input.actorId });
  await audit(tx, { actorId: input.actorId, action: "password.created", detail: { userId } });
  return userId;
}

/**
 * Rule 7: an account with a username and a temporary password (must be changed, 72 hours), and its first workspace, in
 * one transaction. The password is returned once; only its hash is stored.
 */
export async function createPasswordAccount(db: Database, input: { username: string; displayName: string; email?: string; actorId: string | null }, quotas: Quotas = {}, options: BeforeCommit = {}): Promise<{ userId: string; temporaryPassword: string }> {
  if (normalizeUsername(input.username) === null) fail(USERNAME_RULE);
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  await options.beforeCommit?.(password);
  const userId = await txRetry(db, (tx) => insertPasswordAccount(tx, { ...input, hash, mustChange: true, temporary: true }, quotas));
  forgetPasswordListing(db);
  return { userId, temporaryPassword: password };
}

export type ResetResult = { ok: true; userId: string; username: string; temporaryPassword: string } | { ok: false; reason: "not_found" | "is_admin" | "not_admin" };

/**
 * Rules 9 and 10: a new temporary password for an account that has a password. Hashed first, then `beforeCommit`, then one
 * transaction under the account row lock (`FOR UPDATE`, the lock `makeAdmin()` takes): the admin flag is re-read there,
 * so a Grant admin that commits first makes a page reset (`allowAdmin: false`) refuse. Raises `version`, ends the sign-in
 * and admin sessions, and clears the per-username throttle counter (not the per-IP one).
 */
export async function resetPassword(db: Database, input: { userId?: string; username?: string; actorId: string | null; allowAdmin: boolean }, options: BeforeCommit = {}): Promise<ResetResult> {
  const username = input.username === undefined ? undefined : normalizeUsername(input.username);
  if (input.username !== undefined && username === null) return { ok: false, reason: "not_found" };
  const password = temporaryPassword();
  const hash = await hashPassword(password);
  await options.beforeCommit?.(password);
  return txRetry(db, async (tx) => {
    // The acting admin first, through the admins' lock that disabling and deleting an account take, then the target: the
    // two never wait on each other in a circle, and an admin removed, disabled or deleted meanwhile cannot reset (review B3).
    const admins = await lockAdmins(tx);
    if (input.actorId !== null && !admins.includes(input.actorId)) return { ok: false, reason: "not_admin" } as const;
    const target = (await tx.query<{ user_id: string }>("SELECT user_id FROM password_credentials WHERE user_id = $1 OR username = $2", [input.userId ?? null, username ?? null])).rows;
    const userId = target.length === 1 ? target[0]!.user_id : undefined;
    if (userId === undefined) return { ok: false, reason: "not_found" } as const;
    const user = (await tx.query<{ is_server_admin: boolean }>("SELECT is_server_admin FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [userId])).rows[0];
    if (!user) return { ok: false, reason: "not_found" } as const;
    if (user.is_server_admin && !input.allowAdmin) return { ok: false, reason: "is_admin" } as const;
    const updated = await tx.query<{ username: string }>(
      `UPDATE password_credentials SET hash = $2, version = version + 1, must_change = true, temp_expires_at = clock_timestamp() + make_interval(hours => $3), updated_at = now(), updated_by = $4
        WHERE user_id = $1 RETURNING username`,
      [userId, hash, TEMP_HOURS, input.actorId],
    );
    const row = updated.rows[0];
    if (!row) return { ok: false, reason: "not_found" } as const;
    await endAccountSessions(tx, userId, "password_reset");
    await tx.query("DELETE FROM rate_limits WHERE key = $1", [`pw-name:${sha256Hex(row.username)}`]);
    await audit(tx, { actorId: input.actorId, action: "password.reset", detail: { userId } });
    return { ok: true, userId, username: row.username, temporaryPassword: password } as const;
  });
}

/**
 * ADR-0067 rules 19 and 21, before the server listens: `ADMIN_PASSWORD` makes the password account `ADMIN_USERNAME` the
 * first admin (must change, no deadline). Returns the start log line, or undefined when the variable is unset. A bad value
 * fails the start with an error that names the variable, never its value.
 */
export async function adminFromEnv(db: Database, config: Pick<ServerConfig, "adminBootstrap" | "profile" | "passwordSignIn" | "publicUrl"> & Quotas): Promise<string | undefined> {
  const env = config.adminBootstrap;
  if (env === undefined) return undefined;
  if (config.profile === "trial") return "ADMIN_PASSWORD and ADMIN_USERNAME are ignored on the trial.";
  const ignored = "ADMIN_PASSWORD is ignored: an admin exists. Remove it.";
  if ((await db.query(`SELECT 1 WHERE ${NO_ADMIN}`)).rowCount === 0) return ignored;
  if (!config.passwordSignIn) throw new ConfigError("ADMIN_PASSWORD needs password sign-in: remove PASSWORD_SIGNIN=off, or remove ADMIN_PASSWORD");
  const username = normalizeUsername(env.username);
  if (username === null) throw new ConfigError(`ADMIN_USERNAME is not a valid username: ${USERNAME_RULE}`);
  const problem = passwordProblem(env.password, { username, ...(config.publicUrl ? { host: new URL(config.publicUrl).hostname } : {}) });
  if (problem !== null) throw new ConfigError(`ADMIN_PASSWORD does not meet the password rules: ${problem}`);
  // No username check before the locked bootstrap: an instance started at the same moment with the same ADMIN_PASSWORD
  // may make this account first, and then this start finds an admin and goes on (review B5).
  const taken = new ConfigError("ADMIN_USERNAME names an existing account; choose another username, or remove ADMIN_PASSWORD");
  const hash = await hashPassword(env.password);
  let result: Awaited<ReturnType<typeof bootstrapAdmin>>;
  try {
    result = await bootstrapAdmin(db, { via: "env", create: (tx) => insertPasswordAccount(tx, { username, displayName: username, hash, mustChange: true, temporary: false, actorId: null }, config) });
  } catch (error) {
    if (error instanceof AdminError && error.message.includes("username is taken")) throw taken;
    throw error;
  }
  // Another instance made an admin first.
  if (!result.ok) return ignored;
  forgetPasswordListing(db);
  return `Created the admin account "${username}" from ADMIN_PASSWORD. Sign in to set its password, then remove ADMIN_PASSWORD from your env file and run "docker compose up -d".`;
}

/** Rule 10: an operator who forgot their username. A display name that looks like an email address is not printed. */
export async function listAdmins(db: Queryable): Promise<{ id: string; displayName: string; username: string | null }[]> {
  const { rows } = await db.query<{ id: string; display_name: string; username: string | null }>(
    "SELECT u.id, u.display_name, c.username FROM users u LEFT JOIN password_credentials c ON c.user_id = u.id WHERE u.is_server_admin AND u.deleted_at IS NULL ORDER BY u.created_at, u.id",
  );
  return rows.map((r) => ({ id: r.id, displayName: shownName(r.display_name), username: r.username }));
}

/** `displayNameOf` falls back to the email for OIDC accounts made before ADR-0067, so a name with `@` is hidden. */
export const shownName = (displayName: string): string => (displayName.includes("@") ? "(hidden: looks like an email address)" : displayName);

const fail = (message: string): never => {
  throw new AdminError(message);
};
