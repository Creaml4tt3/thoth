import type { Queryable } from "./db.ts";
import { revokeSession } from "./signin/sessions.ts";

/**
 * ADR-0067 rules 8 and 9: after a password change or reset, the account's sign-in sessions (with their access and refresh
 * tokens) and its admin sessions end. Personal access tokens are not sessions and keep working.
 */
export async function endAccountSessions(tx: Queryable, userId: string, reason: string): Promise<void> {
  const { rows } = await tx.query<{ id: string }>("SELECT id FROM sessions WHERE user_id = $1 AND revoked_at IS NULL", [userId]);
  for (const { id } of rows) await revokeSession(tx, id, reason);
  await tx.query("DELETE FROM admin_sessions WHERE user_id = $1", [userId]);
}
