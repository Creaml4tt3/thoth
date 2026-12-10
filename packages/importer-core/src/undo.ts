import { dirname } from "@thoth/domain";
import { ConflictError, type Vault } from "@thoth/local-store";
import { IMPORT_STAGING_DIR, loadManifest, manifestPath, type ImportManifest } from "./manifest.ts";

/** What an undo took out, and what it left. */
export interface UndoReport {
  /** Files taken out: what the import wrote, unchanged since. */
  removed: string[];
  /** Files the import wrote that were changed since (pages edited): they stay. */
  kept: string[];
  /** Files the import wrote that were already gone (deleted or moved). */
  gone: string[];
}

/**
 * Every file a job wrote into the vault, with the hash of the bytes it wrote. The manifest keeps both for each committed
 * item (`destPath`, and `stagedHash`, taken from the bytes as they were written and checked before the move), across
 * resumes. Null for a job whose record lacks them: such a job is not offered an undo.
 */
export function writtenFiles(manifest: ImportManifest): { path: string; hash: string }[] | null {
  const committed = manifest.items.filter((i) => i.state === "committed");
  if (committed.some((i) => i.destPath === undefined || i.stagedHash === undefined)) return null;
  return committed.map((i) => ({ path: i.destPath!, hash: i.stagedHash! }));
}

const within = (dir: string, root: string) => root === "" || dir === root || dir.startsWith(`${root}/`);

/**
 * Takes a whole import back out (DECISIONS.md, Import): one undo for every file the job wrote, over all its runs. A file
 * goes only while it still has the bytes the import wrote (compare-and-delete, so an edit that lands meanwhile is kept);
 * an edited page stays and is named. Then the folders the files were in go, deepest first, but only those inside the
 * import's folder that hold nothing else: a file someone added keeps its folder. The source is never touched. Last, the
 * job's record and staging go, so it is no longer listed to resume.
 */
export async function undoImport(vault: Vault, jobId: string): Promise<UndoReport> {
  const manifest = await loadManifest(vault.fs, jobId);
  const files = writtenFiles(manifest);
  if (files === null) throw new Error("This import was made before Thoth kept a list of what it wrote, so it cannot be undone");
  const report: UndoReport = { removed: [], kept: [], gone: [] };
  for (const file of [...files].reverse()) {
    try {
      await vault.deleteFileAtomic(file.path, { expectedHash: file.hash, by: { kind: "you" } });
      report.removed.push(file.path);
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
      (error.actualHash === null ? report.gone : report.kept).push(file.path);
    }
  }
  const root = manifest.options.destinationRoot;
  const folders = new Set<string>();
  for (const path of report.removed) for (let dir = dirname(path); dir !== "" && within(dir, root); dir = dirname(dir)) folders.add(dir);
  // Not empty (something else is in it): it stays.
  for (const dir of [...folders].sort((a, b) => b.length - a.length)) await vault.removeEmptyFolder(dir).catch(() => undefined);
  await vault.fs.remove(`${IMPORT_STAGING_DIR}/${jobId}`);
  await vault.fs.remove(manifestPath(jobId));
  await vault.sql.run("DELETE FROM import_jobs WHERE id = ?", [jobId]);
  return report;
}
