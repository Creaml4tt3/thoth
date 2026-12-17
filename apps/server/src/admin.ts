import { randomBytes } from "node:crypto";
import { chmod, link, open, unlink } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { generateToken, hashToken } from "./auth.ts";
import { txRetry, type Database, type Queryable, type Tx } from "./db.ts";
import { assertCanAddMember, assertCanCreateAccount, assertCanOwnAnotherWorkspace, type Quotas } from "./quota.ts";
import { opaqueId } from "./ids.ts";

export type Role = "owner" | "manager" | "editor" | "viewer";
export const ROLES: readonly Role[] = ["owner", "manager", "editor", "viewer"];

export class AdminError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AdminError";
  }
}

/** Who made a change, for its audit event: the admin page passes the admin's account (ADR-0065 rule 7); the CLI none. */
export interface ActorOptions {
  actorId?: string;
}

/**
 * Creates an account. The account quota (`MAX_ACCOUNTS`) is enforced here, in the one function every
 * account creation goes through, so later sign-in code reuses it. A full server throws `ApiError("quota_exceeded")`
 * (the CLI maps it to exit 2).
 */
export async function createUser(db: Database, input: { name: string; email?: string }, quotas: Quotas = {}, options: ActorOptions = {}): Promise<{ id: string }> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 200) throw new AdminError("name must be 1 to 200 characters");
  const id = opaqueId("usr");
  await txRetry(db, async (tx) => {
    await assertCanCreateAccount(tx, quotas);
    await tx.query("INSERT INTO users (id, display_name, email) VALUES ($1, $2, $3)", [id, name, input.email ?? null]);
    await tx.query("INSERT INTO audit_events (actor_id, action, detail) VALUES ($2, 'user.created', $1)", [JSON.stringify({ userId: id }), options.actorId ?? null]);
  });
  return { id };
}

/**
 * Creates a workspace. With `ownerId` the owner's membership is created in the same transaction and the
 * per-account workspace quota applies; without one (an unowned workspace) there is no account to count.
 */
export async function createWorkspace(db: Database, input: { name: string; exportRestricted: boolean; ownerId?: string }, quotas: Quotas = {}): Promise<{ id: string }> {
  return db.tx((tx) => createWorkspaceIn(tx, input, quotas));
}

/**
 * `createWorkspace` inside the caller's transaction (the sign-in broker creates a new account's first workspace with the
 * account; `createWorkspace` of ADR-0025 one more, with the account as `actorId` in the audit trail).
 */
export async function createWorkspaceIn(tx: Queryable, input: { name: string; exportRestricted: boolean; ownerId?: string }, quotas: Quotas = {}, options: { actorId?: string } = {}): Promise<{ id: string }> {
  const name = input.name.trim();
  if (name.length < 1 || name.length > 200) throw new AdminError("name must be 1 to 200 characters");
  const id = opaqueId("ws");
  if (input.ownerId !== undefined) {
    if ((await tx.query("SELECT 1 FROM users WHERE id = $1", [input.ownerId])).rowCount === 0) throw new AdminError("no such user");
    await assertCanOwnAnotherWorkspace(tx, quotas, input.ownerId);
  }
  await tx.query("INSERT INTO workspaces (id, name, export_restricted) VALUES ($1, $2, $3)", [id, name, input.exportRestricted]);
  if (input.ownerId !== undefined) await tx.query("INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, 'owner')", [id, input.ownerId]);
  await tx.query("INSERT INTO audit_events (actor_id, workspace_id, action, detail) VALUES ($3, $1, 'workspace.created', $2)", [id, JSON.stringify({ exportRestricted: input.exportRestricted }), options.actorId ?? null]);
  return { id };
}

const NAME_MAX = 200;

/**
 * The name of a new account's first workspace: "<display name>'s workspace", or "My workspace" when there is no
 * name. A name that is an email address (providers fall back to it) is not used: members would see it.
 */
export function firstWorkspaceName(displayName: string | undefined): string {
  const name = displayName?.trim();
  if (!name || /^[^\s@]+@[^\s@]+$/.test(name)) return "My workspace";
  const suffix = "'s workspace";
  // Cut by code point, so a long name never splits a surrogate pair.
  return `${[...name].slice(0, NAME_MAX - suffix.length).join("").trimEnd()}${suffix}`;
}

/**
 * Adds a member or changes a role. A NEW membership counts against the member quota (a role change does not),
 * and an `owner` membership counts against the account's workspace quota. The last owner cannot be demoted. The workspace row is locked like
 * every other write, so concurrent additions cannot overshoot.
 */
export async function addMember(db: Database, input: { workspaceId: string; userId: string; role: string }, quotas: Quotas = {}): Promise<void> {
  if (!(ROLES as readonly string[]).includes(input.role)) throw new AdminError(`role must be one of ${ROLES.join(", ")}`);
  await db.tx(async (tx) => {
    const ws = await tx.query("SELECT 1 FROM workspaces WHERE id = $1 AND deleted_at IS NULL FOR NO KEY UPDATE", [input.workspaceId]);
    if (ws.rowCount === 0) throw new AdminError("no such workspace");
    const user = await tx.query("SELECT 1 FROM users WHERE id = $1", [input.userId]);
    if (user.rowCount === 0) throw new AdminError("no such user");
    const existing = (await tx.query<{ role: string }>("SELECT role FROM memberships WHERE workspace_id = $1 AND user_id = $2", [input.workspaceId, input.userId])).rows[0];
    if (!existing) await assertCanAddMember(tx, quotas, input.workspaceId);
    // ADR-0024: a workspace always keeps at least one owner, also through the CLI.
    if (existing?.role === "owner" && input.role !== "owner") {
      const owners = Number((await tx.query<{ n: string }>("SELECT count(*) AS n FROM memberships WHERE workspace_id = $1 AND role = 'owner'", [input.workspaceId])).rows[0]!.n);
      if (owners <= 1) throw new AdminError("that user is the workspace's last owner; make another member an owner first");
    }
    if (input.role === "owner" && existing?.role !== "owner") await assertCanOwnAnotherWorkspace(tx, quotas, input.userId);
    await tx.query("INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, $3) ON CONFLICT (workspace_id, user_id) DO UPDATE SET role = EXCLUDED.role", [input.workspaceId, input.userId, input.role]);
    await tx.query("INSERT INTO audit_events (actor_id, workspace_id, action, detail) VALUES (NULL, $1, 'member.set', $2)", [input.workspaceId, JSON.stringify({ userId: input.userId, role: input.role })]);
  });
}

export async function revokeToken(db: Queryable, tokenId: string, options: ActorOptions = {}): Promise<boolean> {
  const { rowCount } = await db.query("UPDATE access_tokens SET revoked_at = now() WHERE id = $1 AND revoked_at IS NULL", [tokenId]);
  if ((rowCount ?? 0) > 0) await db.query("INSERT INTO audit_events (actor_id, action, detail) VALUES ($2, 'token.revoked', $1)", [JSON.stringify({ tokenId }), options.actorId ?? null]);
  return (rowCount ?? 0) > 0;
}

/**
 * Writes `contents` to `path` with mode 0600, atomically, refusing to overwrite an existing file.
 * The temporary file is created with 0600 from the start, so the secret is never readable by others.
 */
export async function writeSecretFile(path: string, contents: string | Uint8Array): Promise<void> {
  const target = resolve(path);
  const temp = join(dirname(target), `.${randomBytes(6).toString("hex")}.tmp`);
  const handle = await open(temp, "wx", 0o600);
  try {
    await handle.writeFile(contents);
    await handle.sync();
  } catch (error) {
    await handle.close();
    await unlink(temp).catch(() => undefined);
    throw error;
  }
  await handle.close();
  try {
    // link + unlink instead of rename: fails if the target exists rather than replacing it.
    await link(temp, target);
  } catch (error) {
    await unlink(temp).catch(() => undefined);
    if ((error as NodeJS.ErrnoException).code === "EEXIST") throw new AdminError(`${path} already exists; refusing to overwrite it`);
    throw error;
  }
  await unlink(temp);
  await chmod(target, 0o600);
}

/**
 * Creates a personal access token for a user. The token is written ONLY to `outFile`; the database
 * receives its SHA-256. Returns the token ID (not secret) so the token can be revoked.
 */
export async function createToken(db: Queryable, input: { userId: string; outFile: string; label?: string; expiresInDays?: number }): Promise<{ tokenId: string }> {
  const user = await db.query("SELECT 1 FROM users WHERE id = $1", [input.userId]);
  if (user.rowCount === 0) throw new AdminError("no such user");
  const token = generateToken();
  // The file is written first: if it cannot be written, no token exists. If the insert then fails, the file holds a dead token.
  await writeSecretFile(input.outFile, `${token}\n`);
  try {
    return await storeToken(db, token, input);
  } catch (error) {
    await unlink(input.outFile).catch(() => undefined);
    throw error;
  }
}

/**
 * Stores `token` (its SHA-256 only) for a live account, with its audit event. The admin page shows the token once in
 * its answer and nowhere else (ADR-0065 rule 6.4); the CLI writes it to a file first.
 */
export async function storeToken(db: Queryable, token: string, input: { userId: string; label?: string; expiresInDays?: number }, options: ActorOptions = {}): Promise<{ tokenId: string }> {
  const tokenId = opaqueId("tok");
  const expires = input.expiresInDays === undefined ? null : new Date(Date.now() + input.expiresInDays * 86_400_000);
  const { rowCount } = await db.query("INSERT INTO access_tokens (id, user_id, token_hash, label, expires_at) SELECT $1, id, $3, $4, $5 FROM users WHERE id = $2 AND deleted_at IS NULL", [tokenId, input.userId, hashToken(token), input.label ?? null, expires]);
  if (rowCount === 0) throw new AdminError("no such user");
  await db.query("INSERT INTO audit_events (actor_id, action, detail) VALUES ($2, 'token.created', $1)", [JSON.stringify({ tokenId, userId: input.userId }), options.actorId ?? null]);
  return { tokenId };
}

// ------------------------------------------------------------------ server admins (ADR-0065 rules 3, 4 and 7)

/** The setup link's lifetime (ADR-0065 rule 4). */
export const SETUP_LINK_TTL_SECONDS = 3600;
/** Its own prefix, so a setup token is never mistaken for a personal access token (`thoth_pat_`). */
const SETUP_TOKEN_PREFIX = "thoth_setup_";

/** No admin who can sign in: a disabled one does not count, like `lockAdmins`. */
export const NO_ADMIN = "NOT EXISTS (SELECT 1 FROM users WHERE is_server_admin AND disabled_at IS NULL)";

/** `make-admin`: false when the account already is one (no second audit event). The CLI's event has no actor (rule 7). */
export async function makeAdmin(db: Database, userId: string, options: ActorOptions = {}): Promise<boolean> {
  return txRetry(db, async (tx) => {
    // The account first, then the setup link's lock: the order of the bootstrap and of an account deletion (review B1).
    // The lock makes a link used at the same moment see this admin and refuse, so there is one first admin.
    const user = (await tx.query<{ is_server_admin: boolean; disabled: boolean }>("SELECT is_server_admin, disabled_at IS NOT NULL AS disabled FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [userId])).rows[0];
    if (!user) throw new AdminError("no such user");
    await tx.query("LOCK TABLE admin_setup_tokens IN EXCLUSIVE MODE");
    if (user.is_server_admin) return false;
    // A disabled admin could not sign in, yet would stop the setup link from being made.
    if (user.disabled) throw new AdminError("this account is disabled; enable it first");
    await tx.query("UPDATE users SET is_server_admin = true WHERE id = $1", [userId]);
    await tx.query("INSERT INTO audit_events (actor_id, action, detail) VALUES ($2, 'admin.granted', $1)", [JSON.stringify({ userId, via: via(options) }), options.actorId ?? null]);
    return true;
  });
}

const via = (options: ActorOptions) => (options.actorId === undefined ? "cli" : "page");

/**
 * Locks every admin row, in id order, and returns the admins that can still sign in (not disabled). Removing, disabling
 * and deleting an admin all start here: a concurrent one waits, then counts what this one left, so the last usable admin
 * always stays. FOR NO KEY UPDATE, not FOR UPDATE: it serializes these paths the same, but leaves alone the key lock a
 * foreign key check takes, so an admin's own workspace writes (deleted_by, created_by, ...) never wait on an admin's
 * reset (review round 4). A deletion takes its target FOR UPDATE after this.
 */
export async function lockAdmins(tx: Queryable): Promise<string[]> {
  return (await tx.query<{ id: string; active: boolean }>("SELECT id, disabled_at IS NULL AS active FROM users WHERE is_server_admin ORDER BY id FOR NO KEY UPDATE")).rows.filter((r) => r.active).map((r) => r.id);
}

/** True when `userId` is one of `active` and the only one: removing, disabling or deleting it would leave no admin. */
export const isLastAdmin = (active: string[], userId: string) => active.length <= 1 && active.includes(userId);

/** `remove-admin`: false when the account is not one. The last admin cannot be removed (ADR-0065 rule 6.2). */
export async function removeAdmin(db: Database, userId: string, options: ActorOptions = {}): Promise<boolean> {
  return txRetry(db, async (tx) => {
    const active = await lockAdmins(tx);
    const user = (await tx.query<{ is_server_admin: boolean }>("SELECT is_server_admin FROM users WHERE id = $1 AND deleted_at IS NULL", [userId])).rows[0];
    if (!user) throw new AdminError("no such user");
    if (!user.is_server_admin) return false;
    if (isLastAdmin(active, userId)) throw new AdminError("the last server admin cannot be removed");
    await tx.query("UPDATE users SET is_server_admin = false WHERE id = $1", [userId]);
    // Its admin sessions end now: granted again later, it signs in again.
    await tx.query("DELETE FROM admin_sessions WHERE user_id = $1", [userId]);
    await tx.query("INSERT INTO audit_events (actor_id, action, detail) VALUES ($2, 'admin.removed', $1)", [JSON.stringify({ userId, via: via(options) }), options.actorId ?? null]);
    return true;
  });
}

/**
 * Disables or enables an account (ADR-0065 rule 6.2); false when it already is. Disabling ends its sign-in sessions and
 * admin sessions at once; its personal access tokens stop working while it is disabled and work again once enabled.
 * Neither the last admin nor the acting admin's own account can be disabled.
 */
export async function setDisabled(db: Database, userId: string, disabled: boolean, options: ActorOptions = {}): Promise<boolean> {
  return txRetry(db, async (tx) => {
    const active = await lockAdmins(tx);
    const user = (await tx.query<{ disabled: boolean }>("SELECT disabled_at IS NOT NULL AS disabled FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [userId])).rows[0];
    if (!user) throw new AdminError("no such user");
    if (user.disabled === disabled) return false;
    if (disabled) {
      if (options.actorId === userId) throw new AdminError("you cannot disable your own account");
      if (isLastAdmin(active, userId)) throw new AdminError("the last server admin cannot be disabled");
      await tx.query("UPDATE sessions SET revoked_at = now() WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
      await tx.query("UPDATE access_tokens SET revoked_at = now() WHERE user_id = $1 AND session_id IS NOT NULL AND revoked_at IS NULL", [userId]);
      await tx.query("DELETE FROM admin_sessions WHERE user_id = $1", [userId]);
    }
    await tx.query("UPDATE users SET disabled_at = $2 WHERE id = $1", [userId, disabled ? new Date() : null]);
    await tx.query("INSERT INTO audit_events (actor_id, action, detail) VALUES ($2, $3, $1)", [JSON.stringify({ userId }), options.actorId ?? null, disabled ? "user.disabled" : "user.enabled"]);
    return true;
  });
}

/** Refuses deleting `userId` from the admin page while `active` is the locked admin list (ADR-0065 rule 6.2). */
export function assertMayDelete(active: string[], userId: string, actorId: string): void {
  if (actorId === userId) throw new AdminError("you cannot delete your own account");
  if (isLastAdmin(active, userId)) throw new AdminError("the last server admin cannot be deleted");
}

/**
 * At start, while no account is a server admin: replaces any unused setup link with a new one and returns its token
 * (only the SHA-256 is stored); `null` once an admin exists. The caller writes the link to the log and nowhere else.
 */
export async function issueSetupLink(db: Database): Promise<string | null> {
  return txRetry(db, async (tx) => {
    // Serializes with a grant (and with other instances starting): the last link issued is the one that works.
    await tx.query("LOCK TABLE admin_setup_tokens IN EXCLUSIVE MODE");
    if ((await tx.query(`SELECT 1 WHERE ${NO_ADMIN}`)).rowCount === 0) return null;
    await tx.query("DELETE FROM admin_setup_tokens WHERE used_at IS NULL");
    const token = SETUP_TOKEN_PREFIX + randomBytes(32).toString("base64url");
    await tx.query("INSERT INTO admin_setup_tokens (id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3))", [opaqueId("ast"), hashToken(token), SETUP_LINK_TTL_SECONDS]);
    return token;
  });
}

/** The ID of the setup link `token` names, while it is unused and unexpired and no admin exists; otherwise `null`. */
export async function liveSetupLink(db: Queryable, token: string): Promise<string | null> {
  const { rows } = await db.query<{ id: string }>(`SELECT id FROM admin_setup_tokens WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() AND ${NO_ADMIN}`, [hashToken(token)]);
  return rows[0]?.id ?? null;
}

/** A bootstrap that found the code dead or an admin already there; thrown inside the transaction to roll it back. */
class BootstrapRefused extends Error {
  readonly reason: "admin_exists" | "code_invalid";
  constructor(reason: "admin_exists" | "code_invalid") {
    super(reason);
    this.reason = reason;
  }
}

/**
 * ADR-0067 rule 18: the first admin, in one transaction under the grant lock. With `setupId` (the setup page) the code
 * must be unused and live by `clock_timestamp()`; then no active admin may exist (`NO_ADMIN`); then `create(tx)` makes or
 * finds the account, which becomes the admin, the code is burned and `admin.bootstrapped` written. Any refusal rolls all
 * of it back, so of two bootstraps at once exactly one wins and the other leaves nothing behind. `existing(tx)` names an
 * account that already exists (the pasted token's, the provider identity's), locked before the grant lock.
 */
export async function bootstrapAdmin(db: Database, input: { setupId?: string; via: "env" | "setup-code"; existing?: (tx: Tx) => Promise<string | undefined>; create: (tx: Tx) => Promise<string> }): Promise<{ ok: true; userId: string } | { ok: false; reason: "admin_exists" | "code_invalid" }> {
  try {
    const userId = await txRetry(db, async (tx) => {
      // An existing account's row first, then the grant lock: the order of an account deletion, whose SET NULL on
      // admin_setup_tokens.used_by needs that table while it holds the account (review: setup vs deletion).
      const first = await input.existing?.(tx);
      if (first !== undefined) await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [first]);
      await tx.query("LOCK TABLE admin_setup_tokens IN EXCLUSIVE MODE");
      if (input.setupId !== undefined && (await tx.query("SELECT 1 FROM admin_setup_tokens WHERE id = $1 AND used_at IS NULL AND expires_at > clock_timestamp()", [input.setupId])).rowCount === 0) throw new BootstrapRefused("code_invalid");
      if ((await tx.query(`SELECT 1 WHERE ${NO_ADMIN}`)).rowCount === 0) throw new BootstrapRefused("admin_exists");
      const id = await input.create(tx);
      // Re-checked under the locks: the account resolved now is the one locked first (or a new one when none existed).
      if (input.existing !== undefined && first !== undefined && id !== first) throw new BootstrapRefused("code_invalid");
      const granted = await tx.query("UPDATE users SET is_server_admin = true WHERE id = $1 AND deleted_at IS NULL AND disabled_at IS NULL", [id]);
      if (granted.rowCount === 0) throw new BootstrapRefused("code_invalid");
      if (input.setupId !== undefined) await tx.query("UPDATE admin_setup_tokens SET used_at = now(), used_by = $2 WHERE id = $1", [input.setupId, id]);
      await tx.query("INSERT INTO audit_events (actor_id, action, detail) VALUES ($1, 'admin.bootstrapped', $2)", [id, JSON.stringify({ userId: id, via: input.via })]);
      return id;
    });
    return { ok: true, userId };
  } catch (error) {
    if (error instanceof BootstrapRefused) return { ok: false, reason: error.reason };
    throw error;
  }
}

/** Maintenance: setup links used or expired more than a day ago. */
export async function purgeAdminSetupTokens(db: Queryable): Promise<number> {
  return (await db.query("DELETE FROM admin_setup_tokens WHERE coalesce(used_at, expires_at) <= now() - interval '1 day'")).rowCount ?? 0;
}
