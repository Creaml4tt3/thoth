/**
 * Page history (ADR-0059) through the Rust host's `history.*` commands and `by` on writes, with the real `Vault` on
 * the stdio harness: who wrote each version reaches the host, and the window reads versions back but never writes them.
 */
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { Vault } from "@thoth/local-store";
import { openRemoteVault } from "@thoth/platform/remote";
import type { VaultConnection } from "@thoth/platform";
import type { StdioTransport } from "@thoth/platform/stdio";
import { buildHarness, rustTransport, tempDir } from "./harness.ts";

const decode = (b: Uint8Array) => new TextDecoder().decode(b);

let base: string;
let transport: StdioTransport;
let connection: VaultConnection;
let vault: Vault;

beforeAll(() => buildHarness(), 600_000);

beforeEach(async () => {
  base = await tempDir("thoth-history-");
  const root = join(base, "Notes");
  transport = await rustTransport({ allowRoots: [base], dataDir: join(base, "data") });
  await mkdir(root);
  connection = await openRemoteVault(transport, root);
  vault = (await Vault.open({ fs: connection.fs, sql: connection.sql })).vault;
});

afterEach(async () => {
  await vault.close();
  await connection.close();
  await transport.close();
  await rm(base, { recursive: true, force: true });
});

describe("page history on the Rust host", () => {
  it("lists a page's versions newest first, with who wrote each, and reads them back", async () => {
    const hash = await vault.writePage("Plan.md", "# Plan\n", { expectedHash: null });
    await vault.writePage("Plan.md", "# Plan\n\nFrom Codex.\n", { expectedHash: hash, by: { kind: "app", app: "Codex", via: "proposal" } });
    const list = await connection.history!.list({ path: "Plan.md" });
    expect(list.tooLarge).toBe(false);
    expect(list.versions.map((v) => v.by)).toEqual([{ kind: "app", app: "Codex", via: "proposal" }, { kind: "you" }]);
    expect(decode(await connection.history!.read(list.versions[1]!.id))).toBe("# Plan\n");
    expect(await connection.history!.list({ page: list.page! })).toEqual(list);
  });

  it("keeps a deleted page's versions, and clears them all on request", async () => {
    const hash = await vault.writePage("Gone.md", "bye\n", { expectedHash: null });
    await vault.deleteFileAtomic("Gone.md", { expectedHash: hash });
    const [gone] = await connection.history!.deleted();
    expect(gone).toMatchObject({ path: "Gone.md", deletedBy: { kind: "you" }, versions: 1 });
    expect((await connection.history!.status()).versions).toBe(1);
    await connection.history!.clear();
    expect(await connection.history!.deleted()).toEqual([]);
    expect(await connection.history!.status()).toMatchObject({ off: false, versions: 0, pages: 0 });
  });

  it("refuses a writer only the host may name", async () => {
    await expect(connection.fs.rename("a.tmp", "a.md", { by: { kind: "outside", closed: false } })).rejects.toMatchObject({ code: "BAD_ARGUMENT" });
  });

  it("is off without a data folder, and saving works as before", async () => {
    const root = join(base, "Other");
      await mkdir(root);
    const bare = await rustTransport({ allowRoots: [base] });
    try {
      const other = await openRemoteVault(bare, root);
      const v = (await Vault.open({ fs: other.fs, sql: other.sql })).vault;
      await v.writePage("a.md", "x", { expectedHash: null });
      expect(await other.history!.status()).toMatchObject({ off: true });
      expect((await other.history!.list({ path: "a.md" })).versions).toEqual([]);
      await v.close();
      await other.close();
    } finally {
      await bare.close();
    }
  });
});

describe("backups on the Rust host", () => {
  it("are off until a folder is chosen, then back up into it and say so", async () => {
    const dest = join(base, "Backups");
    await mkdir(dest);
    const picking = await rustTransport({ allowRoots: [base], dataDir: join(base, "data2"), pickSource: dest });
    try {
      const root = join(base, "Space");
      await mkdir(root);
      await writeFile(join(root, "a.md"), "# A\n");
      const space = await openRemoteVault(picking, root);
      const v = (await Vault.open({ fs: space.fs, sql: space.sql })).vault;
      expect((await space.backups!.status()).folder).toBeNull();
      expect((await space.backups!.run(true)).lastGood).toBeNull();
      expect((await space.backups!.choose())?.folder).toMatch(/Backups$/);
      const status = await space.backups!.run(false);
      expect(status).toMatchObject({ last: { ok: true }, lastGood: { files: 1 }, kept: 1, running: null });
      expect(await readdir(dest)).toEqual([status.lastGood!.file]);
      expect(status.lastGood!.file).toMatch(/^Space - Thoth backup \d{4}-\d{2}-\d{2} \d{4} \([0-9a-f]{6}\)\.zip$/);
      // The daily run waits a day after a good one.
      expect((await space.backups!.run(true)).lastGood!.at).toBe(status.lastGood!.at);
      await v.close();
      await space.close();

      // Restore: into a new folder in the one picked, which may then be opened.
      const into = join(base, "Restores");
      await mkdir(into);
      const restoring = await rustTransport({ allowRoots: [root], dataDir: join(base, "data2"), pickSource: into, pickBackup: join(dest, status.lastGood!.file) });
      try {
        const again = await openRemoteVault(restoring, root);
        const restored = await again.backups!.restore();
        expect(restored).toMatchObject({ files: 1, renamed: [] });
        expect(restored!.root).toMatch(/Restores[\\/]Space \(restored \d{4}-\d{2}-\d{2}\)$/);
        expect(await readFile(join(restored!.root, "a.md"), "utf8")).toBe("# A\n");
        const opened = await openRemoteVault(restoring, restored!.root);
        await opened.close();
        await again.close();
      } finally {
        await restoring.close();
      }
    } finally {
      await picking.close();
    }
  });
});
