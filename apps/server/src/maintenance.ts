import { timingSafeEqual, createHash } from "node:crypto";
import { AdminError, assertMayDelete, isLastAdmin, lockAdmins, purgeAdminSetupTokens } from "./admin.ts";
import { cleanupStatement, txRetry, type Database, type Queryable } from "./db.ts";
import { purgeFeedback } from "./feedback.ts";
import { purgeIdempotencyRecords } from "./idempotency.ts";
import { purgePresence } from "./presence.ts";
import { purgeRateLimits } from "./ratelimit.ts";
import { purgeSignIn } from "./signin/sessions.ts";
import { releaseBlobs, type BlobStore } from "./blob.ts";
import { audit } from "./http.ts";
import { purgeExpiredWorkspaces, purgeWorkspaceIn } from "./workspaces.ts";
import { purgeExpiredTrash } from "./trash.ts";

export interface MaintenanceResult {
  revisionsPruned: number;
  idempotencyRecordsDeleted: number;
  rateLimitRowsDeleted: number;
  /** Expired auth requests, codes, refresh and session access tokens, finished sessions, old sign-up counters, expired invite join tickets. */
  signInRowsDeleted: number;
  /** Workspaces deleted more than 30 days ago, purged with their pages, revisions and attachments (ADR-0025). */
  workspacesPurged: number;
  /** Pages in a Trash for more than 30 days, removed with their revisions (ADR-0043). */
  trashPagesPurged: number;
  /** Feedback older than 90 days, with its app log (ADR-0040). */
  feedbackDeleted: number;
  /** Page presence heartbeats past their 45-second lifetime (ADR-0041). */
  presenceRowsDeleted: number;
  /** Accounts unused for INACTIVE_ACCOUNT_DAYS, deleted with the workspaces they alone own (ADR-0014). */
  inactiveAccountsDeleted: number;
  /** Inactive accounts kept because a workspace they alone own has other members; the operator decides. */
  inactiveAccountsSkipped: number;
  /** Server admin setup links used or expired more than a day ago (ADR-0065). */
  adminSetupLinksDeleted: number;
  /** Admin page sessions past their hour (ADR-0065). */
  adminSessionsDeleted: number;
}

/**
 * Deletes revisions that are not current, older than `retentionDays`, and not pinned by a live transfer.
 *
 * Protected, always:
 *  - the current revision of every page (deleted pages too: their last revision stays);
 *  - a revision pinned by a `from_workspace` transfer that is not terminal (`done`, `failed`, `aborted`).
 *    Terminal-state transfers keep their `revision_id` as history only; they never read the revision again
 *    except `destination_committed_source_cleanup_pending`, which is not terminal here.
 *
 * Runs in one transaction with `thoth.pruning = on`, the only way past the immutability trigger (migration
 * 006). Surviving revisions are not modified: a revision whose parent was pruned keeps its `parentId`, which
 * then names a revision that answers 404. The revision list shows only what remains.
 */
export async function pruneRevisions(db: Database, retentionDays: number): Promise<number> {
  return db.tx(async (tx) => {
    await tx.query("SELECT set_config('thoth.pruning', 'on', true)");
    const { rowCount } = await tx.query(
      `DELETE FROM page_revisions r
        WHERE r.created_at < now() - make_interval(days => $1)
          AND NOT EXISTS (SELECT 1 FROM pages p WHERE p.workspace_id = r.workspace_id AND p.id = r.page_id AND p.current_revision_id = r.id)
          AND NOT EXISTS (SELECT 1 FROM transfer_items i JOIN transfers t ON t.operation_id = i.operation_id
                           WHERE i.revision_id = r.id AND t.state NOT IN ('done', 'failed', 'aborted'))`,
      [retentionDays],
    );
    return rowCount ?? 0;
  });
}

/**
 * No sign-in or token refresh (`last_seen_at`, bumped at most hourly) and no personal access token used
 * (`last_used_at`) for `$1` days. Sign-in access tokens live at most an hour, so any use of a session refreshes it.
 * A NULL `last_seen_at` (an account made with the CLI that never signed in) never matches.
 */
const INACTIVE = `u.last_seen_at < now() - make_interval(days => $1)
  AND NOT EXISTS (SELECT 1 FROM access_tokens t WHERE t.user_id = u.id AND t.last_used_at >= now() - make_interval(days => $1))`;

/** The account is the only owner of a workspace that has other members. */
const ALONE_OWNS_SHARED = `EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id AND m.role = 'owner'
  AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.workspace_id = m.workspace_id AND o.user_id <> u.id AND o.role = 'owner')
  AND EXISTS (SELECT 1 FROM memberships x WHERE x.workspace_id = m.workspace_id AND x.user_id <> u.id))`;

/** Rows that belong to the account alone and go with it (most would cascade, but a kept anonymous row needs them gone too). */
const ACCOUNT_ROWS = ["identities", "sessions", "auth_codes", "access_tokens", "invite_tickets", "team_members", "page_presence", "memberships", "admin_sessions", "password_credentials"];

/**
 * Deletes accounts inactive for `days` days (ADR-0014, privacy notice "Inactive accounts"), one transaction each,
 * re-checked under the account's row lock: a sign-in or refresh in flight holds a lock on it and wins. The workspaces
 * the account alone owns are purged with their attachments. An account that alone owns a workspace with other members
 * is skipped: handing that workspace over is the operator's call. When revisions or other history in workspaces that
 * stay still name the account, its row is kept as "Deleted account" without name, email, sign-in or tokens, marked by
 * `deleted_at` so that it no longer counts toward MAX_ACCOUNTS.
 */
export async function deleteInactiveAccounts(db: Database, blobs: BlobStore, days: number): Promise<{ deleted: number; skipped: number }> {
  let skipped = Number((await db.query<{ n: string }>(`SELECT count(*) AS n FROM users u WHERE ${INACTIVE} AND ${ALONE_OWNS_SHARED}`, [days])).rows[0]?.n ?? 0);
  const { rows } = await db.query<{ id: string }>(`SELECT u.id FROM users u WHERE ${INACTIVE} AND NOT ${ALONE_OWNS_SHARED} ORDER BY u.last_seen_at LIMIT 100`, [days]);
  let deleted = 0;
  for (const { id } of rows) {
    // Returns what happened instead of counting inside: the callback may run again after a deadlock.
    const hashes = await txRetry(db, async (tx) => {
      // The admins' lock first, like the admin page's delete: the last server admin is never removed (ADR-0065 rule 6.2).
      const active = await lockAdmins(tx);
      const locked = await tx.query(`SELECT 1 FROM users u WHERE u.id = $2 AND ${INACTIVE} FOR UPDATE SKIP LOCKED`, [days, id]);
      if (locked.rowCount === 0) return null;
      if (isLastAdmin(active, id)) return "skipped" as const;
      return (await removeAccountIn(tx, id, { actorId: null, reason: "inactive" })) ?? ("skipped" as const);
    });
    if (hashes === "skipped") skipped++;
    if (hashes === null || hashes === "skipped") continue;
    deleted++;
    await releaseBlobs(db, blobs, hashes);
  }
  return { deleted, skipped };
}

/**
 * Removes one account under its row lock (the caller holds it), the ADR-0014 way: the workspaces it alone owns are purged,
 * its sign-in and tokens go, and its row is deleted or kept as "Deleted account" when history in workspaces that stay
 * names it. `null`, with nothing changed, when it alone owns a workspace that has other members. Returns the attachment
 * hashes to release once the transaction has committed.
 */
async function removeAccountIn(tx: Queryable, id: string, event: { actorId: string | null; reason: string }): Promise<string[] | null> {
  // Every workspace it is in, in id order, like a membership change (members.ts): a co-owner leaving, or another
  // run deleting the other co-owner, waits here, so a workspace never loses its last owner.
  await tx.query("SELECT w.id FROM workspaces w JOIN memberships m ON m.workspace_id = w.id WHERE m.user_id = $1 ORDER BY w.id FOR UPDATE OF w", [id]);
  // Fresh statements: they see what committed while the lock above waited.
  const owned = await tx.query<{ id: string }>(
    `SELECT m.workspace_id AS id FROM memberships m WHERE m.user_id = $1 AND m.role = 'owner'
      AND NOT EXISTS (SELECT 1 FROM memberships o WHERE o.workspace_id = m.workspace_id AND o.user_id <> $1 AND o.role = 'owner')`,
    [id],
  );
  const alone = owned.rows.map((r) => r.id);
  const others = await tx.query("SELECT 1 FROM memberships WHERE workspace_id = ANY($1) AND user_id <> $2 LIMIT 1", [alone, id]);
  if ((others.rowCount ?? 0) > 0) return null;
  const hashes: string[] = [];
  for (const ws of alone) hashes.push(...(await purgeWorkspaceIn(tx, ws, event.actorId)));
  for (const table of ACCOUNT_ROWS) await tx.query(`DELETE FROM ${table} WHERE user_id = $1`, [id]);
  await tx.query("SAVEPOINT account_row");
  try {
    await tx.query("DELETE FROM users WHERE id = $1", [id]);
  } catch (error) {
    if ((error as { code?: string }).code !== "23503") throw error;
    // Immutable revisions (ADR-0005) and other history in shared workspaces reference it: keep an anonymous row.
    await tx.query("ROLLBACK TO SAVEPOINT account_row");
    await tx.query("UPDATE users SET display_name = 'Deleted account', email = NULL, last_seen_at = NULL, is_server_admin = false, deleted_at = now() WHERE id = $1", [id]);
  }
  await audit(tx, { actorId: event.actorId, action: "account.deleted", detail: { userId: id, reason: event.reason, workspacesPurged: alone.length } });
  return hashes;
}

/**
 * The admin page's delete (ADR-0065 rule 6.2): the same rules as an inactive account's, for any live account, refused
 * with an AdminError when the account alone owns a workspace with other members, is the last admin or is the actor's own.
 * Serialized with removing and disabling admins by their lock.
 */
export async function deleteAccount(db: Database, blobs: BlobStore, userId: string, actorId: string): Promise<void> {
  const hashes = await txRetry(db, async (tx) => {
    const active = await lockAdmins(tx);
    if ((await tx.query("SELECT 1 FROM users WHERE id = $1 AND deleted_at IS NULL FOR UPDATE", [userId])).rowCount === 0) throw new AdminError("no such user");
    assertMayDelete(active, userId, actorId);
    const removed = await removeAccountIn(tx, userId, { actorId, reason: "admin" });
    if (removed === null) throw new AdminError("this account is the only owner of a workspace that has other members; make another member an owner first");
    return removed;
  });
  await releaseBlobs(db, blobs, hashes);
}

/** Everything periodic, safe to run on any instance at any time and to run concurrently. */
export async function runMaintenance(db: Database, options: { revisionRetentionDays: number | undefined; inactiveAccountDays?: number | undefined; blobs: BlobStore }): Promise<MaintenanceResult> {
  // First, so the revisions of a purged workspace are not pruned one by one.
  const workspacesPurged = await purgeExpiredWorkspaces(db, options.blobs);
  const accounts = options.inactiveAccountDays === undefined ? { deleted: 0, skipped: 0 } : await deleteInactiveAccounts(db, options.blobs, options.inactiveAccountDays);
  return {
    workspacesPurged,
    inactiveAccountsDeleted: accounts.deleted,
    inactiveAccountsSkipped: accounts.skipped,
    trashPagesPurged: await purgeExpiredTrash(db),
    revisionsPruned: options.revisionRetentionDays === undefined ? 0 : await pruneRevisions(db, options.revisionRetentionDays),
    idempotencyRecordsDeleted: await purgeIdempotencyRecords(db),
    rateLimitRowsDeleted: await purgeRateLimits(db),
    signInRowsDeleted: await purgeSignIn(db),
    feedbackDeleted: await purgeFeedback(db),
    presenceRowsDeleted: await purgePresence(db),
    adminSetupLinksDeleted: await purgeAdminSetupTokens(db),
    adminSessionsDeleted: await purgeAdminSessions(db),
  };
}

/** Removes expired admin page sessions, retried on its own like the sign-in cleanup (review re-check 4). Returns the number deleted. */
export async function purgeAdminSessions(db: Queryable): Promise<number> {
  return cleanupStatement(db, "DELETE FROM admin_sessions WHERE expires_at <= now()");
}

/** Constant-time comparison of `Authorization: Bearer <secret>` against the configured secret (compares fixed-size digests). */
export function bearerMatches(header: string | string[] | undefined, secret: string): boolean {
  if (typeof header !== "string") return false;
  const match = /^Bearer (.+)$/i.exec(header.trim());
  if (!match) return false;
  const digest = (v: string) => createHash("sha256").update(v, "utf8").digest();
  return timingSafeEqual(digest(match[1]!), digest(secret));
}
