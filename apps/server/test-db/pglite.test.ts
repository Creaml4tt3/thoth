import { execFile } from "node:child_process";
import { gunzipSync, gzipSync } from "node:zlib";
import { mkdtemp, readdir, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { FsBlobStore } from "../src/blob.ts";
import { createDatabase, pgliteDir, type PgliteDatabase } from "../src/db.ts";
import { startServer } from "../src/server.ts";
import { serverlessConfig } from "../src/serverless.ts";
import { TEST_DB } from "./helpers.ts";

const run = promisify(execFile);
const CLI = new URL("../src/cli.ts", import.meta.url).pathname;

describe("pglite: URLs", () => {
  it("name a data folder; an empty one is refused, and serverless hosts need PostgreSQL", () => {
    expect(pgliteDir("pglite:///data/db")).toBe("/data/db");
    expect(pgliteDir("pglite:./data/db")).toBe("./data/db");
    expect(pgliteDir("pglite:///var/thoth%20data")).toBe("/var/thoth data");
    expect(() => pgliteDir("pglite:")).toThrow(/data folder/);
    expect(() => pgliteDir("pglite:///")).toThrow(/data folder/);
    expect(loadConfig({ DATABASE_URL: "pglite:///data/db" }).databaseUrl).toBe("pglite:///data/db");
    expect(() => loadConfig({ DATABASE_URL: "pglite:" })).toThrow(/must start with/);
    expect(() => serverlessConfig({ DATABASE_URL: "pglite:///data/db", MIGRATE_ON_START: "false", EVENTS: "off" })).toThrow(/serverless/);
  });
});

// ADR-0065 rules 13 to 16, on PGlite itself. Run with THOTH_TEST_DB=pglite.
describe.skipIf(TEST_DB !== "pglite")("PGlite: one process, one folder", () => {
  let dir: string;
  let url: string;
  const cli = async (args: string[]) => {
    try {
      const { stdout, stderr } = await run(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? "", DATABASE_URL: url, BLOB_DIR: join(dir, "blobs") } });
      return { code: 0, stdout, stderr };
    } catch (error) {
      const e = error as { code: number; stdout: string; stderr: string };
      return { code: e.code, stdout: e.stdout, stderr: e.stderr };
    }
  };
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "thoth-pglite-cli-"));
    url = `pglite://${join(dir, "db")}`;
  });
  afterAll(() => rm(dir, { recursive: true, force: true }));

  it("the CLI works on a stopped server's folder, and a running server's data survives a restart", async () => {
    const migrated = await cli(["migrate"]);
    expect([migrated.code, migrated.stderr]).toEqual([0, ""]);
    expect(migrated.stdout).toContain("applied: 001_core.sql");
    const userId = (await cli(["create-user", "--name", "Ada ไทย"])).stdout.trim();
    expect(userId).toMatch(/^usr_/);
    const out = join(dir, "token");
    expect((await cli(["create-token", "--user", userId, "--out", out])).code).toBe(0);
    const token = (await readFile(out, "utf8")).trim();

    const config = loadConfig({ DATABASE_URL: url, BLOB_DIR: join(dir, "blobs"), HOST: "127.0.0.1", PORT: "0", LOG_LEVEL: "silent" });
    let server = await startServer(config);
    try {
      expect(await (await fetch(`${server.url}/api/v1/me`, { headers: { authorization: `Bearer ${token}` } })).json()).toMatchObject({ id: userId, displayName: "Ada ไทย" });
      // Rule 16: a second process is refused while the server holds the folder, and says why.
      const refused = await cli(["create-user", "--name", "Late"]);
      expect(refused.code).not.toBe(0);
      expect(refused.stderr).toMatch(/in use by process \d+/);
      // In the same process, another handle shares the open instance instead of opening the folder twice.
      const second = createDatabase(url);
      expect((await second.query<{ n: number }>("SELECT count(*) AS n FROM users")).rows[0]!.n).toBe(1);
      await second.close();
      expect((await server.deps.db.query("SELECT 1 AS ok")).rows).toEqual([{ ok: 1 }]);
    } finally {
      await server.close();
    }
    server = await startServer(config);
    try {
      expect((await fetch(`${server.url}/api/v1/me`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    } finally {
      await server.close();
    }
    expect((await cli(["migrate"])).stdout).toContain("up to date");
  });

  it("backup and restore (rule 17): one file, refused while a server runs, restored only into an empty folder", async () => {
    const userId = (await cli(["create-user", "--name", "Backed Up"])).stdout.trim();
    // An attachment's bytes (BLOB_STORE=fs): the one file holds them next to the database.
    const blob = await new FsBlobStore(join(dir, "blobs")).put(new TextEncoder().encode("attached ไทย"));
    // Only attachments the database names go into the file, so name it (the server is stopped: this process may open the folder).
    const named = createDatabase(url);
    try {
      await named.query("INSERT INTO workspaces (id, name) VALUES ('wsp_backup', 'Backed up')");
      await named.query("INSERT INTO attachments (workspace_id, id, hash, size, mime_type, created_at) VALUES ('wsp_backup', gen_random_uuid(), $1, $2, 'text/plain', now())", [blob.hash, blob.size]);
    } finally {
      await named.close();
    }
    const out = join(dir, "backup.tar.gz");
    const made = await cli(["backup", "--out", out]);
    expect([made.code, made.stderr]).toEqual([0, ""]);
    expect((await stat(out)).mode & 0o777).toBe(0o600);
    // A second backup never overwrites the first.
    expect((await cli(["backup", "--out", out])).stderr).toMatch(/already exists/);

    const config = loadConfig({ DATABASE_URL: url, BLOB_DIR: join(dir, "blobs"), HOST: "127.0.0.1", PORT: "0", LOG_LEVEL: "silent" });
    const server = await startServer(config);
    try {
      expect((await cli(["backup", "--out", join(dir, "busy.tar.gz")])).stderr).toMatch(/in use by process/);
    } finally {
      await server.close();
    }

    const into = join(dir, "restored");
    // The file holds attachments, so restore needs a place for them, and says so before it writes anything.
    expect((await cli(["restore", "--from", out, "--into", into])).stderr).toMatch(/--blobs-into/);
    const blobsInto = join(dir, "restored-blobs");
    const restored = await cli(["restore", "--from", out, "--into", into, "--blobs-into", blobsInto]);
    expect([restored.code, restored.stderr]).toEqual([0, ""]);
    expect(restored.stdout).toMatch(/1 attachment/);
    expect(await readFile(join(blobsInto, blob.hash.slice(0, 2), blob.hash.slice(2, 4), blob.hash), "utf8")).toBe("attached ไทย");
    const copy = createDatabase(`pglite://${into}`);
    try {
      expect((await copy.query<{ name: string }>("SELECT display_name AS name FROM users WHERE id = $1", [userId])).rows).toEqual([{ name: "Backed Up" }]);
    } finally {
      await copy.close();
    }
    expect((await cli(["restore", "--from", out, "--into", into, "--blobs-into", join(dir, "other-blobs")])).stderr).toMatch(/not empty/);
    // A broken backup leaves no half folder behind: the target stays empty, so a retry works.
    const broken = join(dir, "broken.tar.gz");
    await writeFile(broken, (await readFile(out)).subarray(0, 4096));
    const half = join(dir, "half");
    expect((await cli(["restore", "--from", broken, "--into", half, "--blobs-into", join(dir, "half-blobs")])).stderr).toMatch(/not a complete backup/);
    const notBackup = join(dir, "not-a-backup.tar.gz");
    await writeFile(notBackup, gzipSync("not a data folder"));
    expect((await cli(["restore", "--from", notBackup, "--into", half, "--blobs-into", join(dir, "half-blobs")])).code).not.toBe(0);
    expect(await readdir(half).catch(() => [])).toEqual([]); // absent or empty
    expect(await readdir(dir)).not.toContain("half-blobs.restoring");
    expect((await cli(["restore", "--from", out, "--into", half, "--blobs-into", join(dir, "half-blobs")])).code).toBe(0);

    // An attachment changed inside the file is caught by its SHA-256; nothing is moved in.
    const tar = gunzipSync(await readFile(out));
    const at = tar.lastIndexOf(Buffer.from("attached ไทย"));
    expect(at).toBeGreaterThan(0);
    tar[at] = "A".charCodeAt(0);
    const tampered = join(dir, "tampered.tar.gz");
    await writeFile(tampered, gzipSync(tar));
    expect((await cli(["restore", "--from", tampered, "--into", join(dir, "t-db"), "--blobs-into", join(dir, "t-blobs")])).stderr).toMatch(/damaged/);
    expect((await readdir(dir)).filter((n) => n.startsWith("t-"))).toEqual([]);

    // A 0.17.0 backup (the gzipped data folder alone) still restores.
    const old = join(dir, "old.tar.gz");
    const source = createDatabase(`pglite://${into}`) as PgliteDatabase;
    try {
      await writeFile(old, gzipSync(new Uint8Array(await (await source.dump()).data.arrayBuffer())));
    } finally {
      await source.close();
    }
    const fromOld = await cli(["restore", "--from", old, "--into", join(dir, "from-old")]);
    expect([fromOld.code, fromOld.stderr]).toEqual([0, ""]);
    // --blobs-into for a file without attachments: restored, with a warning that the folder got nothing.
    const warned = await cli(["restore", "--from", old, "--into", join(dir, "from-old-2"), "--blobs-into", join(dir, "from-old-blobs")]);
    expect(warned.code).toBe(0);
    expect(warned.stderr).toMatch(/no attachments/);
  });

  it("a lock from another container (the same PID 1 in its own namespace) holds while its heartbeat is fresh", async () => {
    const own = join(dir, "container");
    await writeFile(`${own}.lock`, `${process.pid} another-container 0123456789abcdef`);
    expect(() => createDatabase(`pglite://${own}`)).toThrow(/in use by process \d+ on another-container/);
    // Not refreshed for minutes: its container is gone, and the lock is taken over.
    const old = new Date(Date.now() - 5 * 60_000);
    await utimes(`${own}.lock`, old, old);
    const db = createDatabase(`pglite://${own}`);
    try {
      expect((await db.query("SELECT 1 AS ok")).rows).toEqual([{ ok: 1 }]);
    } finally {
      await db.close();
    }
  });

  it("takes over the lock of a process that is gone (a crash or kill -9)", async () => {
    const own = join(dir, "crashed");
    await writeFile(`${own}.lock`, "999999999");
    const db = createDatabase(`pglite://${own}`);
    try {
      expect((await db.query("SELECT 1 AS ok")).rows).toEqual([{ ok: 1 }]);
    } finally {
      await db.close();
    }
  });

  it("of several processes taking over one stale lock at once, exactly one opens the folder", async () => {
    const own = join(dir, "contended");
    const old = new Date(Date.now() - 5 * 60_000);
    // A crashed container's lock: a PID 1 that says nothing here, not refreshed for minutes.
    await writeFile(`${own}.lock`, "1 gone-container 00000000deadbeef");
    await utimes(`${own}.lock`, old, old);
    // Opened, it keeps the folder for a while, so the others are refused rather than finding it free.
    const opener = `import { createDatabase } from ${JSON.stringify(new URL("../src/db.ts", import.meta.url).pathname)};
      try { const db = createDatabase(${JSON.stringify(`pglite://${own}`)}); await db.query("SELECT 1"); process.stdout.write("opened"); await new Promise((r) => setTimeout(r, 3000)); await db.close(); }
      catch (e) { process.stdout.write("refused: " + e.message); }`;
    const results = await Promise.all(Array.from({ length: 4 }, () => run(process.execPath, ["--input-type=module", "-e", opener]).then((r) => r.stdout, (e: { stdout: string }) => e.stdout)));
    expect(results.filter((r) => r === "opened"), results.join(" | ")).toHaveLength(1);
    expect(results.filter((r) => r.startsWith("refused: ") && r.includes("in use"))).toHaveLength(3);
  });

  it("serializes transactions: a statement outside waits for COMMIT and never sees the transaction half done", async () => {
    const db = createDatabase(`pglite://${join(dir, "serial")}`);
    try {
      await db.query("CREATE TABLE t (v int)");
      const seen: number[] = [];
      let outside!: Promise<unknown>;
      await db.tx(async (tx) => {
        await tx.query("INSERT INTO t VALUES (1)");
        outside = db.query<{ n: number }>("SELECT count(*)::int AS n FROM t").then((r) => seen.push(r.rows[0]!.n));
        await new Promise((r) => setTimeout(r, 50));
        expect(seen).toEqual([]);
        await tx.query("INSERT INTO t VALUES (2)");
      });
      await outside;
      expect(seen).toEqual([2]);
      await expect(db.tx(async (tx) => { await tx.query("INSERT INTO t VALUES (3)"); throw new Error("no"); })).rejects.toThrow("no");
      expect((await db.query<{ n: number }>("SELECT count(*)::int AS n FROM t")).rows[0]!.n).toBe(2);
      expect((await db.query("UPDATE t SET v = v")).rowCount).toBe(2);
      expect((await db.query("SELECT 1 WHERE false")).rowCount).toBe(0);
    } finally {
      await db.close();
    }
  });
});
