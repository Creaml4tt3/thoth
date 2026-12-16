import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, openSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rename, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import { gunzipSync, gzipSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createUser, createWorkspace } from "../src/admin.ts";
import { moveIn, RESTORE_MARKER, restoreBackup, startBackup, tarHeader } from "../src/backup.ts";
import { FsBlobStore } from "../src/blob.ts";
import { createDatabase, createPgliteDatabase, type PgliteDatabase } from "../src/db.ts";
import { migrate } from "../src/migrate.ts";
import { TEST_DB } from "./helpers.ts";

interface Entry {
  name: string;
  body: Buffer;
}

/** The entries of one of our backups (gunzipped), up to the end marker. */
function entriesOf(tar: Buffer): Entry[] {
  const out: Entry[] = [];
  for (let at = 0; at + 512 <= tar.length; ) {
    const h = tar.subarray(at, at + 512);
    if (h.every((b) => b === 0)) break;
    const name = h.subarray(0, 100).toString("utf8").replace(/\0.*$/s, "");
    const size = parseInt(h.subarray(124, 136).toString("latin1").replace(/\0.*$/s, "").trim(), 8);
    out.push({ name, body: Buffer.from(tar.subarray(at + 512, at + 512 + size)) });
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

/** A tar of `entries` with the two-block end marker and then `after` (bytes a real backup never has). */
function tarOf(entries: Entry[], after: Buffer = Buffer.alloc(0)): Buffer {
  const parts: Buffer[] = [];
  for (const { name, body } of entries) parts.push(tarHeader(name, body.length), body, Buffer.alloc((512 - (body.length % 512)) % 512));
  return Buffer.concat([...parts, Buffer.alloc(1024), after]);
}

const manifestOf = (entries: Entry[]) => JSON.parse(entries[0]!.body.toString("utf8")) as Record<string, unknown>;
const withManifest = (entries: Entry[], change: Record<string, unknown>): Entry[] => [{ name: entries[0]!.name, body: Buffer.from(JSON.stringify({ ...manifestOf(entries), ...change })) }, ...entries.slice(1)];

// ADR-0065 rule 17: the one backup file (backup.ts), on PGlite itself.
describe.skipIf(TEST_DB !== "pglite")("backup file", () => {
  let dir: string;
  let db: PgliteDatabase;
  let blobDir: string;
  let workspaceId: string;
  let userId: string;
  let n = 0;
  const fresh = () => join(dir, `t${++n}`);

  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "thoth-backup-"));
    blobDir = join(dir, "blobs");
    db = createDatabase(`pglite://${join(dir, "db")}`) as PgliteDatabase;
    await migrate(db);
    userId = (await createUser(db, { name: "Backed Up" })).id;
    workspaceId = (await createWorkspace(db, { name: "Backed up", exportRestricted: false, ownerId: userId })).id;
  });
  afterAll(async () => {
    await db?.close();
    await rm(dir, { recursive: true, force: true });
  });

  const attach = (hash: string, size: number) =>
    db.query("INSERT INTO attachments (workspace_id, id, hash, size, mime_type, created_at, created_by) VALUES ($1, gen_random_uuid(), $2, $3, 'text/plain', now(), $4)", [workspaceId, hash, size, userId]);
  const detach = (hash: string) => db.query("DELETE FROM attachments WHERE hash = $1", [hash]);
  /** A stored attachment with a row that names it. */
  async function attached(content: string): Promise<string> {
    const { hash } = await new FsBlobStore(blobDir).put(new TextEncoder().encode(content));
    await attach(hash, Buffer.byteLength(content));
    return hash;
  }
  const pathOf = (root: string, hash: string) => join(root, hash.slice(0, 2), hash.slice(2, 4), hash);
  async function backupFile(): Promise<Buffer> {
    const parts: Buffer[] = [];
    for await (const part of await startBackup(db, blobDir, "test")) parts.push(part as Buffer);
    return Buffer.concat(parts);
  }
  async function file(tar: Buffer): Promise<string> {
    const path = fresh();
    await writeFile(path, gzipSync(tar));
    return path;
  }
  const empty = async (path: string) => (await readdir(path).catch(() => [])).filter((name) => !name.startsWith("."));

  it("1. an attachment the database names but BLOB_DIR lacks fails the backup instead of being left out", async () => {
    const hash = createHash("sha256").update("never stored").digest("hex");
    await attach(hash, 12);
    try {
      await expect(startBackup(db, blobDir, "test")).rejects.toThrow(/missing/);
    } finally {
      await detach(hash);
    }
  });

  it("1. restore refuses a file whose database names an attachment the file does not hold; nothing is moved in", async () => {
    const hash = await attached("named by the database");
    const entries = entriesOf(gunzipSync(await backupFile()));
    await detach(hash);
    const without = entries.filter((e) => !e.name.startsWith("blobs/"));
    expect(without.length).toBe(entries.length - 1);
    const from = await file(tarOf(withManifest(without, { blobs: 0, blobBytes: 0 })));
    const [into, blobsInto] = [fresh(), fresh()];
    await expect(restoreBackup(from, into, blobsInto)).rejects.toThrow(/missing/);
    expect(await empty(into)).toEqual([]);
    expect(await empty(blobsInto)).toEqual([]);
  });

  it("2. restore moves into the folders it was given without replacing them (a mount point stays), and a failed move is undone", async () => {
    await attached("into a mount point");
    const from = await file(gunzipSync(await backupFile()));
    const [into, blobsInto] = [fresh(), fresh()];
    await mkdir(into);
    await mkdir(blobsInto);
    const [dbInode, blobInode] = [(await stat(into)).ino, (await stat(blobsInto)).ino];
    await restoreBackup(from, into, blobsInto);
    expect([(await stat(into)).ino, (await stat(blobsInto)).ino]).toEqual([dbInode, blobInode]);
    expect(await empty(into)).toContain("PG_VERSION");

    // moveIn: the second pair fails (its target already has that name, not empty), so the first is moved back.
    const [a, b, ta, tb] = [fresh(), fresh(), fresh(), fresh()];
    for (const d of [a, b, ta, tb]) await mkdir(d);
    await writeFile(join(a, "one"), "1");
    await mkdir(join(b, "two"));
    await writeFile(join(b, "two", "x"), "x");
    await mkdir(join(tb, "two"));
    await writeFile(join(tb, "two", "y"), "y");
    await expect(moveIn([[a, ta], [b, tb]])).rejects.toThrow();
    expect([await readdir(a), await readdir(ta), await readdir(b)]).toEqual([["one"], [], ["two"]]);
  });

  it("3. restore never deletes a folder it did not make (an operator's own <folder>.restoring)", async () => {
    await attached("next to the operator's folder");
    const from = await file(gunzipSync(await backupFile()));
    const [into, blobsInto] = [fresh(), fresh()];
    for (const own of [`${into}.restoring`, `${blobsInto}.restoring`]) {
      await mkdir(own);
      await writeFile(join(own, "keep.txt"), "mine");
    }
    await restoreBackup(from, into, blobsInto);
    expect(await readFile(join(`${into}.restoring`, "keep.txt"), "utf8")).toBe("mine");
    expect(await readFile(join(`${blobsInto}.restoring`, "keep.txt"), "utf8")).toBe("mine");
  });

  it("5. one backup at a time: a second gets a clear refusal until the first is read or dropped", async () => {
    const first = await startBackup(db, blobDir, "test");
    await expect(startBackup(db, blobDir, "test")).rejects.toThrow(/a backup is already running/);
    await text(first.setEncoding("latin1"));
    const second = await startBackup(db, blobDir, "test");
    second.destroy();
    await new Promise((done) => setImmediate(done));
    (await startBackup(db, blobDir, "test")).destroy();
  });

  it("6. restore checks the file's shape: manifest size, the database's size, the attachment counts, nothing after the end", async () => {
    await attached("counted in the manifest");
    const entries = entriesOf(gunzipSync(await backupFile()));
    const manifest = manifestOf(entries);
    expect(manifest).toMatchObject({ format: 1, server: "test", attachments: true });
    expect(manifest.blobs).toBeGreaterThan(0);
    const blobBytes = entries.filter((e) => e.name.startsWith("blobs/")).reduce((sum, e) => sum + e.body.length, 0);
    expect(manifest.blobBytes).toBe(blobBytes);
    const refused = async (tar: Buffer, message: RegExp) => {
      const [into, blobsInto] = [fresh(), fresh()];
      await expect(restoreBackup(await file(tar), into, blobsInto)).rejects.toThrow(message);
      expect(await empty(into)).toEqual([]);
      expect(await empty(blobsInto)).toEqual([]);
    };
    // Data after the end marker, and an end marker that hides the attachments after it.
    await refused(tarOf(entries, Buffer.concat([tarHeader("blobs/extra", 1), Buffer.alloc(512, 1)])), /after the end/);
    const db1 = entries.filter((e) => !e.name.startsWith("blobs/"));
    await refused(Buffer.concat([tarOf(db1), ...entries.filter((e) => e.name.startsWith("blobs/")).map((e) => Buffer.concat([tarHeader(e.name, e.body.length), e.body, Buffer.alloc((512 - (e.body.length % 512)) % 512)]))]), /after the end/);
    await refused(tarOf(withManifest(db1, {})), /attachment/);
    // A manifest too large to be one, a database bigger than the manifest says, and more attachment bytes than it says.
    await refused(tarOf([{ name: "thoth-backup.json", body: Buffer.from(JSON.stringify({ ...manifest, pad: " ".repeat(1 << 20) })) }, ...entries.slice(1)]), /manifest/);
    await refused(tarOf(withManifest(entries, { database: 10 })), /database/);
    await refused(tarOf(withManifest(entries, { blobBytes: 1 })), /attachment/);
  });

  it("7. backup copies regular files only: a symlinked attachment or shard folder fails the backup", async () => {
    const outside = join(dir, "outside");
    await mkdir(outside, { recursive: true });
    const content = "behind a symlink";
    const hash = createHash("sha256").update(content).digest("hex");
    await writeFile(join(outside, hash), content);
    await mkdir(join(blobDir, hash.slice(0, 2), hash.slice(2, 4)), { recursive: true });
    await symlink(join(outside, hash), pathOf(blobDir, hash));
    await attach(hash, content.length);
    try {
      await expect(startBackup(db, blobDir, "test")).rejects.toThrow(/not a regular file/);
    } finally {
      await detach(hash);
      await rm(pathOf(blobDir, hash));
    }
    const content2 = "in a symlinked shard";
    const hash2 = createHash("sha256").update(content2).digest("hex");
    const shard = join(outside, "shard");
    await mkdir(join(shard, hash2.slice(2, 4)), { recursive: true });
    await writeFile(join(shard, hash2.slice(2, 4), hash2), content2);
    await rm(join(blobDir, hash2.slice(0, 2)), { recursive: true, force: true });
    await symlink(shard, join(blobDir, hash2.slice(0, 2)));
    await attach(hash2, content2.length);
    try {
      await expect(startBackup(db, blobDir, "test")).rejects.toThrow(/not a regular file|not a folder/);
    } finally {
      await detach(hash2);
      await rm(join(blobDir, hash2.slice(0, 2)));
    }
  });
  it("second pass 1. a finished backup frees only its own slot, never a newer backup's", async () => {
    const first = await startBackup(db, blobDir, "test");
    let second: Promise<Awaited<ReturnType<typeof startBackup>>> | undefined;
    // Ours runs first (it was added first): the slot is free, so the second starts here, before the first's `close`.
    first.once("end", () => (second = startBackup(db, blobDir, "test")));
    await text(first.setEncoding("latin1"));
    await new Promise((done) => setImmediate(done));
    const running = await second!;
    try {
      // A string either way: vitest runs out of memory printing a resolved stream.
      const third = await startBackup(db, blobDir, "test").then((s) => (s.destroy(), "started"), (error: Error) => error.message);
      expect(third).toMatch(/a backup is already running/);
    } finally {
      running.destroy();
      await new Promise((done) => setImmediate(done));
    }
  });

  it("second pass 2+3. a move-in whose undo fails says what is left where, and the marker keeps the server from starting", async () => {
    const [a, b, ta, tb] = [fresh(), fresh(), fresh(), fresh()];
    for (const d of [a, b, ta, tb]) await mkdir(d);
    await writeFile(join(a, "one"), "1");
    await mkdir(join(b, "two"));
    await mkdir(join(tb, "two"));
    // Moving in works; moving back out does not.
    const once = async (from: string, to: string) => {
      if (from.startsWith(ta)) throw Object.assign(new Error("EIO"), { code: "EIO" });
      await rename(from, to);
    };
    const failed = await moveIn([[a, ta], [b, tb]], once).catch((error: Error) => error);
    expect(failed).toBeInstanceOf(Error);
    expect((failed as Error).message).toContain(join(ta, "one"));
    expect((failed as Error).message).toContain(join(a, "one"));
    expect(await readdir(ta)).toEqual(expect.arrayContaining([RESTORE_MARKER, "one"]));
    expect(() => createPgliteDatabase(ta)).toThrow(/did not finish/);
    // A move-in that works, or whose undo works, leaves no marker.
    const [c, tc] = [fresh(), fresh()];
    for (const d of [c, tc]) await mkdir(d);
    await writeFile(join(c, "three"), "3");
    await moveIn([[c, tc]]);
    expect(await readdir(tc)).toEqual(["three"]);
    await rm(join(tb, "two"), { recursive: true });
    await rm(join(ta, RESTORE_MARKER));
    await rm(join(ta, "one"));
    await writeFile(join(a, "one"), "1");
    await mkdir(join(tb, "two"));
    await expect(moveIn([[a, ta], [b, tb]])).rejects.toThrow(/appeared/);
    expect(await readdir(ta)).toEqual([]);
  });

  it("second pass 5. an attachment swapped for a FIFO after the check fails the backup instead of hanging it", async () => {
    const hash = await attached("swapped for a pipe");
    const path = pathOf(blobDir, hash);
    const file = await startBackup(db, blobDir, "test");
    await rm(path);
    execFileSync("mkfifo", [path]);
    try {
      await expect(text(file.setEncoding("latin1"))).rejects.toThrow(/changed/);
    } finally {
      // Before the fix the read side blocks in open(); a writer lets it go.
      try {
        closeSync(openSync(path, constants.O_WRONLY | constants.O_NONBLOCK));
      } catch {
        // No reader waiting: nothing to let go.
      }
      await rm(path);
      await detach(hash);
    }
  }, 10_000);
});
