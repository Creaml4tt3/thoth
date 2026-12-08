import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { isHiddenEntry, planImport, runImport } from "@thoth/importer-core";
import { ObsidianVaultImporter, ObsidianZipImporter } from "@thoth/importer-obsidian/node";
import type { Vault } from "@thoth/local-store";
import { openNodeVault } from "@thoth/local-store/node";
import { writeZip } from "../helpers/zip.ts";

let work: string;
let vaultRoot: string;
let vault: Vault;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "thoth-hidden-"));
  vaultRoot = join(work, "vault");
  ({ vault } = await openNodeVault(vaultRoot));
});

afterEach(async () => {
  await vault.close();
  await rm(work, { recursive: true, force: true });
});

describe("hidden files and folders", () => {
  it("knows a hidden name at any depth", () => {
    expect([".hidden.md", ".notes/a.md", "a/.b/c.md", "a/b.md", "a.b/c.md"].map(isHiddenEntry)).toEqual([true, true, true, false, false]);
  });

  it("skips .hidden.md and .notes/a.md and counts them as hidden, not imported", async () => {
    const src = join(work, "Notes");
    await mkdir(join(src, ".notes"), { recursive: true });
    await writeFile(join(src, ".hidden.md"), "# secret\n");
    await writeFile(join(src, ".notes/a.md"), "# a\n");
    await writeFile(join(src, "Visible.md"), "# visible\n");
    const { source, provider } = await ObsidianVaultImporter.open(src);
    const { manifest, preview } = await planImport({ vault, source, provider, options: { destinationRoot: "Imp" } });
    expect(preview.pages).toBe(1);
    expect(preview.skipped).toBe(2);
    expect(preview.warningCounts["hidden_skipped"]).toBe(2);
    await runImport(vault, source, manifest);
    await source.close();
    expect(await readdir(join(vaultRoot, "Imp"))).toEqual(["Visible.md"]);
  });

  it("skips hidden entries inside a zipped vault too", async () => {
    const zip = await writeZip(join(work, "v.zip"), [
      { name: "MyVault/.trash/old.md", data: "# old\n" },
      { name: "MyVault/note.md", data: "# note\n" },
    ]);
    const { source, provider } = await ObsidianZipImporter.open(zip);
    const { manifest, preview } = await planImport({ vault, source, provider, options: { destinationRoot: "Z" } });
    await source.close();
    expect(preview.warningCounts["hidden_skipped"]).toBe(1);
    expect(manifest.items.filter((i) => i.state !== "skipped").map((i) => i.destPath)).toEqual(["Z/note.md"]);
  });
});
