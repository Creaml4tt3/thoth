import { encodeText, parseTasks } from "@thoth/content";
import { ConflictError, NotFoundError } from "./errors.ts";
import type { Vault } from "./vault.ts";

/** What the Tasks view changes on a task line: its box, or its due date (null removes it). */
export type TaskChange = { done: boolean } | { due: string | null };
/** `{ hash }`: written, the file's new hash. "changed": the file is not the version the row was read from. */
export type TaskEdit = { hash: string } | "changed" | "not-editable" | "refused";

/**
 * The source with one span changed (spec 5.4), or null when the change is not allowed: a tick on a repeating task, a
 * date on a line whose date Thoth cannot read, or no task at `check`.
 */
export function applyTaskChange(source: string, check: number, change: TaskChange): string | null {
  const task = parseTasks(source).find((t) => t.check === check);
  if (!task) return null;
  if ("done" in change) {
    if (change.done && task.repeats) return null;
    return source.slice(0, check) + (change.done ? "x" : " ") + source.slice(check + 1);
  }
  if (task.dueFixed) return null;
  const marker = task.dueMarker;
  if (change.due === null) {
    if (!marker) return null;
    const start = source[marker.start - 1] === " " ? marker.start - 1 : marker.start;
    return source.slice(0, start) + source.slice(marker.end);
  }
  if (marker) return source.slice(0, marker.date) + change.due + source.slice(marker.date + 10);
  const at = task.dateAt;
  const next = source[at];
  // At the line's end (or before the space of a trailing ^id) the date goes after a space; before ✅/❌ it is padded.
  const insert = next === undefined || /[ \t\r\n]/.test(next) ? ` 📅 ${change.due}` : `${source[at - 1] === " " ? "" : " "}📅 ${change.due} `;
  return source.slice(0, at) + insert + source.slice(at);
}

/** Changes one task in `path`, only if the file is still the version the row was indexed from (compare-and-swap). */
export async function editTaskLine(vault: Vault, task: { path: string; hash: string; check: number }, change: TaskChange): Promise<TaskEdit> {
  let page;
  try {
    page = await vault.readPage(task.path);
  } catch (error) {
    if (error instanceof NotFoundError || (error as { code?: unknown }).code === "ENOENT") return "changed";
    throw error;
  }
  if (!page.editable) return "not-editable";
  if (page.hash !== task.hash || !(await vault.spelledExactly(task.path))) return "changed";
  const next = applyTaskChange(page.source, task.check, change);
  if (next === null) return "refused";
  try {
    return { hash: await vault.writeFileAtomic(task.path, encodeText(next), { expectedHash: task.hash }) };
  } catch (error) {
    if (error instanceof ConflictError || (error as { code?: unknown }).code === "ENOENT") return "changed";
    throw error;
  }
}
