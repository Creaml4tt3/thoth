/**
 * A tick or a date written from the Tasks view (spec 5.4): `editTaskLine` changes one span of the file, bound to the
 * hash the row was indexed with, run inside the page's session when the page is open in this window (so its editor
 * shows the new text, and nothing typed there is lost). Then the index's views are told, whatever came of it, so a
 * stale row is replaced at once.
 */
import { editTaskLine, type TaskChange, type TaskEdit, type TaskRow, type Vault } from "@thoth/local-store";
import { editPageOnDisk, pageKey } from "@thoth/app-ui/editor/session-pool.ts";

export interface TaskEditContext {
  /** The window's page host: the key of its session pool. */
  host: object;
  /** The Private Space's root, as the editor's mode key has it. */
  root: string;
  vault: Vault;
  refresh(changed?: readonly string[]): Promise<void>;
}

export async function changeTask(ctx: TaskEditContext, row: Pick<TaskRow, "path" | "hash" | "check">, change: TaskChange): Promise<TaskEdit | "unsaved"> {
  const outcome = await editPageOnDisk(ctx.host, pageKey({ kind: "file" }, ctx.root, row.path), () => editTaskLine(ctx.vault, row, change));
  if (outcome !== "unsaved") await ctx.refresh([row.path]).catch(() => undefined);
  return outcome;
}
