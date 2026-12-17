/** scripts/build-vercel.ts with an output folder (review N3): only the fixed default is ever cleaned. */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";

it("an existing folder that is not empty is refused and left as it was", () => {
  const dir = mkdtempSync(join(tmpdir(), "thoth-not-output-"));
  try {
    writeFileSync(join(dir, "keep.txt"), "mine");
    const run = spawnSync(process.execPath, [join(import.meta.dirname, "..", "scripts", "build-vercel.ts"), dir], { encoding: "utf8" });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain("must be new or empty");
    expect(readdirSync(dir)).toEqual(["keep.txt"]);
    expect(readFileSync(join(dir, "keep.txt"), "utf8")).toBe("mine");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
