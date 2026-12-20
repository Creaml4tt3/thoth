import { mkdir, mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { sweepStaleTestFolders } from "./sweep.ts";

const dirs: string[] = [];
afterEach(async () => Promise.all(dirs.splice(0).map((d) => rm(d, { recursive: true, force: true }))));

describe("sweepStaleTestFolders", () => {
  it("removes the server tests' own folders older than a day, and nothing else", async () => {
    const root = await mkdtemp(join(tmpdir(), "sweep-"));
    dirs.push(root);
    const old = (Date.now() - 25 * 60 * 60 * 1000) / 1000;
    for (const name of ["thoth-pglite-aaaaaa", "thoth-blobs-bbbbbb", "thoth-backup-cccccc", "thoth-pglite-fresh1", "thoth-test-bins", "someone-else-dddddd", "thoth-pglite-file"]) {
      if (name.endsWith("file")) await writeFile(join(root, name), "x");
      else await mkdir(join(root, name, "db"), { recursive: true });
      if (name !== "thoth-pglite-fresh1") await utimes(join(root, name), old, old);
    }
    expect(await sweepStaleTestFolders(root)).toBe(3);
    expect((await readdir(root)).sort()).toEqual(["someone-else-dddddd", "thoth-pglite-file", "thoth-pglite-fresh1", "thoth-test-bins"]);
  });
});
