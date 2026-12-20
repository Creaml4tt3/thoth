import { readdir, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Removes the folders server tests make in the temp folder (`createTestDatabase`, blobs, backups) that are older than a
 * day: a finished run removes its own, but a killed or timed-out run leaves them (5 GB of PGlite folders, once). No run
 * lasts a day, so none of these is in use. Returns how many it removed.
 */
export async function sweepStaleTestFolders(dir = tmpdir(), now = Date.now()): Promise<number> {
  let removed = 0;
  for (const name of await readdir(dir).catch(() => [])) {
    if (!/^thoth-(pglite|blobs|backup)-/.test(name)) continue;
    const info = await stat(join(dir, name)).catch(() => undefined);
    if (!info?.isDirectory() || now - info.mtimeMs < DAY_MS) continue;
    await rm(join(dir, name), { recursive: true, force: true }).catch(() => undefined);
    removed++;
  }
  return removed;
}
