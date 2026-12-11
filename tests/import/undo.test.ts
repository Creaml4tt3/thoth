import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildReport, listManifests, loadManifest, planImport, resumeImport, runImport, saveManifest, undoImport, writtenFiles } from "@thoth/importer-core";
import { ObsidianVaultImporter } from "@thoth/importer-obsidian/node";
import { sha256Hex } from "@thoth/domain";
import type { Vault } from "@thoth/local-store";
import { openNodeVault } from "@thoth/local-store/node";
import { snapshotTree } from "../helpers/fs.ts";

const FIXTURE = resolve(import.meta.dirname, "../fixtures/obsidian-vault");
const ROOT = "Imports/Vault";

let work: string;
let vaultRoot: string;
let vault: Vault;

beforeEach(async () => {
  work = await mkdtemp(join(tmpdir(), "thoth-undo-"));
  vaultRoot = join(work, "vault");
  ({ vault } = await openNodeVault(vaultRoot));
  await writeFile(join(vaultRoot, "Mine.md"), "# Mine\n");
  await vault.reconcile();
});

afterEach(async () => {
  await vault.close();
  await rm(work, { recursive: true, force: true });
});

/** The files under the vault folder, Thoth's own `.thoth/` left out. */
const files = async () => (await readdir(vaultRoot, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name).slice(vaultRoot.length + 1)).filter((p) => !p.startsWith(".thoth")).sort();

/** Imports the fixture: stopped after `stopAfter` files came in, then resumed, so the job has two runs. */
async function importInTwoRuns(stopAfter = 4) {
  const opened = await ObsidianVaultImporter.open(FIXTURE);
  const { manifest } = await planImport({ vault, source: opened.source, provider: opened.provider, options: { destinationRoot: ROOT } });
  const stop = new AbortController();
  let committed = 0;
  const first = await runImport(vault, opened.source, manifest, { signal: stop.signal, afterCommitItem: () => void (++committed === stopAfter && stop.abort()) });
  await opened.source.close();
  expect(first.state).toBe("cancelled");
  expect(first.imported.pages + first.imported.attachments).toBe(stopAfter);
  const again = await ObsidianVaultImporter.open(FIXTURE);
  const done = await resumeImport(vault, manifest.jobId, again.source);
  await again.source.close();
  expect(done.state).toBe("completed");
  return manifest.jobId;
}

describe("one Undo for a whole import (DECISIONS.md, Import)", () => {
  it("takes out every file the import wrote, over both runs, and nothing else; the empty folder goes, and so does the job", async () => {
    const before = await snapshotTree(FIXTURE);
    const jobId = await importInTwoRuns();
    const imported = (await files()).filter((p) => p.startsWith(`${ROOT}/`));
    expect(imported).toHaveLength(13);
    // The record lists what was written, each with the hash of the bytes as written.
    const listed = writtenFiles(await loadManifest(vault.fs, jobId))!;
    expect(listed.map((f) => f.path).sort()).toEqual(imported);
    for (const f of listed) expect(sha256Hex(await readFile(join(vaultRoot, f.path)))).toBe(f.hash);
    expect(buildReport(await loadManifest(vault.fs, jobId)).undoable).toBe(true);

    await writeFile(join(vaultRoot, ROOT, ".DS_Store"), "Finder metadata");
    const report = await undoImport(vault, jobId);
    expect(report.removed.sort()).toEqual(imported);
    expect(report.kept).toEqual([]);
    expect(await files()).toEqual(["Mine.md"]);
    expect(await readdir(join(vaultRoot, "Imports"))).toEqual([]);
    expect((await vault.listPages()).map((p) => p.path)).toEqual(["Mine.md"]);
    // No longer listed to resume, and nothing staged is left.
    expect(await listManifests(vault.fs)).toEqual([]);
    expect(await readdir(join(vaultRoot, ".thoth/operations/imports"))).toEqual([]);
    expect(await snapshotTree(FIXTURE)).toEqual(before);
  });

  it("keeps a page edited since, names it, and keeps its folder", async () => {
    const jobId = await importInTwoRuns();
    const edited = `${ROOT}/Projects/Beta.md`;
    await writeFile(join(vaultRoot, edited), `${await readFile(join(vaultRoot, edited), "utf8")}\nMy own line.\n`);
    await vault.reconcile();

    const report = await undoImport(vault, jobId);
    expect(report.kept).toEqual([edited]);
    expect(await files()).toEqual([edited, "Mine.md"]);
    expect(await readFile(join(vaultRoot, edited), "utf8")).toContain("My own line.");
  });

  it("keeps a file someone added to the import folder, and the folder with it; a file already gone is only counted", async () => {
    const jobId = await importInTwoRuns();
    await writeFile(join(vaultRoot, ROOT, "Added later.md"), "# Added later\n");
    await rm(join(vaultRoot, ROOT, "Welcome.md"));
    await vault.reconcile();

    const report = await undoImport(vault, jobId);
    expect(report.gone).toEqual([`${ROOT}/Welcome.md`]);
    expect(report.kept).toEqual([]);
    expect(await files()).toEqual([`${ROOT}/Added later.md`, "Mine.md"]);
  });

  it("is not offered for a job recorded without what it wrote, and then deletes nothing", async () => {
    const jobId = await importInTwoRuns();
    const manifest = await loadManifest(vault.fs, jobId);
    delete manifest.items.find((i) => i.state === "committed")!.stagedHash;
    await saveManifest(vault.fs, manifest);
    expect(writtenFiles(manifest)).toBeNull();
    expect(buildReport(manifest).undoable).toBe(false);
    const before = await files();
    await expect(undoImport(vault, jobId)).rejects.toThrow(/cannot be undone/);
    expect(await files()).toEqual(before);
  });
});

it("does not undo a byte-identical file placed at the destination after planning", async () => {
  const opened = await ObsidianVaultImporter.open(FIXTURE);
  const { manifest } = await planImport({ vault, source: opened.source, provider: opened.provider, options: { destinationRoot: ROOT } });
  const asset = manifest.items.find((item) => item.kind === "attachment" && item.destPath)!;
  const path = join(vaultRoot, asset.destPath!);
  await mkdir(dirname(path), { recursive: true });
  const existing = await opened.source.read(asset.sourcePath);
  await writeFile(path, existing);
  const report = await runImport(vault, opened.source, manifest).finally(() => opened.source.close());
  await undoImport(vault, manifest.jobId);
  expect(await readFile(path)).toEqual(Buffer.from(existing));
  expect(report.failed).toEqual([expect.objectContaining({ sourcePath: asset.sourcePath })]);
});

it("keeps a new user file added just before removing an empty import folder", async () => {
  const job = await importInTwoRuns();
  const realRemove = vault.fs.remove.bind(vault.fs);
  const late = join(vaultRoot, ROOT, "User draft.md");
  const remove = vi.spyOn(vault.fs, "remove").mockImplementation(async (path, ...options) => {
    if (path === ROOT) await writeFile(late, "Draft written concurrently.");
    return realRemove(path, ...options);
  });
  try {
    await undoImport(vault, job);
  } finally {
    remove.mockRestore();
  }
  expect(await readFile(late, "utf8")).toBe("Draft written concurrently.");
});

it("recovers a rename made before the manifest recorded the commit", async () => {
  const opened = await ObsidianVaultImporter.open(FIXTURE);
  const { manifest } = await planImport({ vault, source: opened.source, provider: opened.provider, options: { destinationRoot: ROOT } });
  const asset = manifest.items.find((item) => item.kind === "attachment" && item.destPath)!;
  const rename = vault.fs.rename.bind(vault.fs);
  const interrupted = vi.spyOn(vault.fs, "rename").mockImplementation(async (from, to, options) => {
    await rename(from, to, options);
    if (to === asset.destPath) throw new Error("Interrupted after rename");
  });
  try {
    await expect(runImport(vault, opened.source, manifest)).rejects.toThrow("Interrupted after rename");
  } finally {
    interrupted.mockRestore();
    await opened.source.close();
  }
  const saved = await loadManifest(vault.fs, manifest.jobId);
  expect(saved.items.find((item) => item.destPath === asset.destPath)?.state).toBe("staged");

  const reopened = await ObsidianVaultImporter.open(FIXTURE);
  const read = reopened.source.read.bind(reopened.source);
  vi.spyOn(reopened.source, "read").mockImplementation((path) =>
    path === asset.sourcePath ? Promise.reject(new Error("The source attachment is no longer available")) : read(path),
  );
  const report = await resumeImport(vault, manifest.jobId, reopened.source).finally(() => reopened.source.close());
  expect(report.state).toBe("completed");
  expect((await undoImport(vault, manifest.jobId)).removed).toContain(asset.destPath);
});
