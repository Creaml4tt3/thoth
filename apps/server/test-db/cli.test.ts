import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, TEST_DB } from "./helpers.ts";
import { startServer, type RunningServer } from "../src/server.ts";
import { loadConfig } from "../src/config.ts";

const run = promisify(execFile);
const CLI = new URL("../src/cli.ts", import.meta.url).pathname;

// PostgreSQL only: these run the CLI while a server holds the database; a PGlite folder takes one process (pglite.test.ts).
describe.skipIf(TEST_DB === "pglite")("admin CLI", () => {
  let database: Awaited<ReturnType<typeof createTestDatabase>>;
  let dir: string;
  let server: RunningServer | undefined;
  const cli = async (args: string[], env: Record<string, string> = { DATABASE_URL: database.url }) => {
    try {
      const { stdout, stderr } = await run(process.execPath, [CLI, ...args], { env: { PATH: process.env.PATH ?? "", ...env } });
      return { code: 0, stdout, stderr };
    } catch (error) {
      const e = error as { code: number; stdout: string; stderr: string };
      return { code: e.code, stdout: e.stdout, stderr: e.stderr };
    }
  };

  beforeAll(async () => {
    database = await createTestDatabase();
    dir = await mkdtemp(join(tmpdir(), "thoth-cli-"));
  });
  afterAll(async () => {
    await server?.close();
    await rm(dir, { recursive: true, force: true });
    await database.drop();
  });

  it("provisions a user, workspace, membership and token; the token only ever lands in the 0600 file", async () => {
    const migrated = await cli(["migrate"]);
    expect(migrated.code).toBe(0);
    expect(migrated.stdout).toContain("applied: 001_core.sql");
    expect((await cli(["migrate"])).stdout).toContain("up to date");

    const userId = (await cli(["create-user", "--name", "Ada ไทย"])).stdout.trim();
    const wsId = (await cli(["create-workspace", "--name", "Team", "--export-restricted"])).stdout.trim();
    expect(userId).toMatch(/^usr_[A-Za-z0-9_-]+$/);
    expect(wsId).toMatch(/^ws_[A-Za-z0-9_-]+$/);
    expect((await cli(["add-member", "--workspace", wsId, "--user", userId, "--role", "owner"])).stdout.trim()).toBe("ok");

    const out = join(dir, "token");
    const created = await cli(["create-token", "--user", userId, "--out", out]);
    expect(created.code).toBe(0);
    const token = (await readFile(out, "utf8")).trim();
    expect(token).toMatch(/^thoth_pat_[A-Za-z0-9_-]{43}$/);
    expect((await stat(out)).mode & 0o777).toBe(0o600);
    // Never on stdout or stderr; stdout carries only the (non-secret) token ID.
    expect(created.stdout.trim()).toMatch(/^tok_/);
    expect(created.stdout + created.stderr).not.toContain(token);
    expect(created.stdout + created.stderr).not.toContain(token.slice(10));

    // The token works against a server on the same database, and is stored only as a hash.
    server = await startServer(loadConfig({ DATABASE_URL: database.url, BLOB_DIR: join(dir, "blobs"), HOST: "127.0.0.1", PORT: "0", LOG_LEVEL: "silent" }));
    const me = await fetch(`${server.url}/api/v1/me`, { headers: { authorization: `Bearer ${token}` } });
    expect(await me.json()).toMatchObject({ id: userId, displayName: "Ada ไทย" });
    const ws = await fetch(`${server.url}/api/v1/workspaces`, { headers: { authorization: `Bearer ${token}` } });
    expect(((await ws.json()) as { items: { exportRestricted: boolean; role: string }[] }).items[0]).toMatchObject({ exportRestricted: true, role: "owner" });
    const stored = await server.deps.db.query("SELECT * FROM access_tokens");
    expect(JSON.stringify(stored.rows)).not.toContain(token);

    // Revocation takes effect immediately.
    const tokenId = created.stdout.trim();
    expect((await cli(["revoke-token", "--token-id", tokenId])).stdout.trim()).toBe("revoked");
    expect((await fetch(`${server.url}/api/v1/me`, { headers: { authorization: `Bearer ${token}` } })).status).toBe(401);
    expect((await cli(["revoke-token", "--token-id", tokenId])).code).toBe(1);
  });

  it("refuses to overwrite an existing --out file, and requires --out", async () => {
    const userId = (await cli(["create-user", "--name", "Bob"])).stdout.trim();
    const out = join(dir, "exists");
    await writeFile(out, "precious", { mode: 0o600 });
    const clash = await cli(["create-token", "--user", userId, "--out", out]);
    expect(clash.code).toBe(2);
    expect(await readFile(out, "utf8")).toBe("precious");
    expect((await cli(["create-token", "--user", userId])).code).toBe(2);
    expect((await cli(["create-token", "--user", "usr_nobody", "--out", join(dir, "x")])).code).toBe(2);
    await expect(stat(join(dir, "x"))).rejects.toThrow();
    expect((await cli(["create-token", "--user", userId, "--out", join(dir, "t2"), "--token", "abc"])).code).toBe(2); // tokens are never accepted as arguments
  });

  it("validates input and never prints the database URL", async () => {
    const userId = (await cli(["create-user", "--name", "Carol"])).stdout.trim();
    expect((await cli(["add-member", "--workspace", "ws_none", "--user", userId, "--role", "owner"])).code).toBe(2);
    expect((await cli(["add-member", "--workspace", "ws_none", "--user", userId, "--role", "god"])).code).toBe(2);
    expect((await cli(["create-user"])).code).toBe(2);
    expect((await cli(["nope"])).code).toBe(2);
    expect((await cli(["migrate"], {})).stderr).toContain("DATABASE_URL is required");
    const secretUrl = "postgres://admin:hunter2secret@127.0.0.1:1/none";
    const unreachable = await cli(["migrate"], { DATABASE_URL: secretUrl });
    expect(unreachable.code).not.toBe(0);
    expect(unreachable.stdout + unreachable.stderr).not.toContain("hunter2secret");
  });

  it("add-member keeps working, but never demotes a workspace's last owner (ADR-0024)", async () => {
    const owner = (await cli(["create-user", "--name", "Olga"])).stdout.trim();
    const other = (await cli(["create-user", "--name", "Otto"])).stdout.trim();
    const wsId = (await cli(["create-workspace", "--name", "Kept", "--owner", owner])).stdout.trim();
    const demote = await cli(["add-member", "--workspace", wsId, "--user", owner, "--role", "editor"]);
    expect(demote.code).toBe(2);
    expect(demote.stderr).toContain("last owner");
    expect((await cli(["add-member", "--workspace", wsId, "--user", other, "--role", "owner"])).stdout.trim()).toBe("ok");
    expect((await cli(["add-member", "--workspace", wsId, "--user", owner, "--role", "editor"])).stdout.trim()).toBe("ok");
  });

  it("make-admin and remove-admin (ADR-0065): idempotent, never the last admin, unknown users refused, audited without an actor", async () => {
    const a = (await cli(["create-user", "--name", "Admin A"])).stdout.trim();
    const b = (await cli(["create-user", "--name", "Admin B"])).stdout.trim();
    expect((await cli(["make-admin", "--user", a])).stdout.trim()).toBe("ok");
    expect((await cli(["make-admin", "--user", a])).stdout.trim()).toBe("already a server admin");
    const last = await cli(["remove-admin", "--user", a]);
    expect([last.code, last.stderr.trim()]).toEqual([2, "error: the last server admin cannot be removed"]);
    expect((await cli(["remove-admin", "--user", b])).stdout.trim()).toBe("not a server admin");
    expect((await cli(["make-admin", "--user", b])).stdout.trim()).toBe("ok");
    expect((await cli(["remove-admin", "--user", a])).stdout.trim()).toBe("ok");
    for (const command of ["make-admin", "remove-admin"]) {
      const unknown = await cli([command, "--user", "usr_nobody"]);
      expect([unknown.code, unknown.stderr.trim()]).toEqual([2, "error: no such user"]);
      expect((await cli([command])).code).toBe(2);
    }
    const client = (await import("pg")).default;
    const c = new client.Client({ connectionString: database.url });
    await c.connect();
    const rows = (await c.query("SELECT actor_id, action, detail FROM audit_events WHERE action LIKE 'admin.%' ORDER BY id")).rows;
    await c.end();
    expect(rows).toEqual([
      { actor_id: null, action: "admin.granted", detail: { userId: a, via: "cli" } },
      { actor_id: null, action: "admin.granted", detail: { userId: b, via: "cli" } },
      { actor_id: null, action: "admin.removed", detail: { userId: a, via: "cli" } },
    ]);
  });

  it("the audit log records provisioning without secrets", async () => {
    const client = (await import("pg")).default;
    const c = new client.Client({ connectionString: database.url });
    await c.connect();
    const rows = (await c.query("SELECT action, detail FROM audit_events ORDER BY id")).rows;
    await c.end();
    expect(rows.map((r) => r.action)).toEqual(expect.arrayContaining(["user.created", "workspace.created", "member.set", "token.created", "token.revoked"]));
    expect(JSON.stringify(rows)).not.toMatch(/thoth_pat_/);
  });

  it("feedback list and feedback export --json show what users sent, newest first, --since filters, escapes stay escaped (ADR-0033)", async () => {
    const client = (await import("pg")).default;
    const c = new client.Client({ connectionString: database.url });
    await c.connect();
    const hash = "a".repeat(64);
    await c.query(
      `INSERT INTO feedback (id, created_at, kind, message, email, context, diagnostics, ip_hash) VALUES
       ('0190f2a0-0000-7000-8000-000000000001', now() - interval '3 days', 'idea', 'Old idea', NULL, NULL, NULL, $1),
       ('0190f2a0-0000-7000-8000-000000000002', now() - interval '1 hour', 'problem', E'It broke\\n\\u001b[31mred\\u009b', 'ada@example.org', '{"client":"desktop","version":"0.4.0"}', E'{"log":["line one","esc \\\\u001b[31m\\\\u009b","three"]}', $1)`,
      [hash],
    );
    await c.end();

    const list = await cli(["feedback", "list"]);
    expect(list.code).toBe(0);
    expect(list.stdout.indexOf("It broke")).toBeLessThan(list.stdout.indexOf("Old idea"));
    expect(list.stdout).toContain("problem  ada@example.org  anonymous  client=desktop version=0.4.0");
    // A terminal escape typed by a stranger is shown, not run.
    expect(list.stdout).not.toMatch(/[\u001b\u009b]/);
    expect(list.stdout).toContain("\\u001b[31mred\\u009b");
    expect(list.stdout).not.toContain(hash);
    expect(list.stdout.match(/log: 3 lines/g)).toHaveLength(1);

    const recent = await cli(["feedback", "list", "--since", "1d"]);
    expect(recent.stdout).toContain("It broke");
    expect(recent.stdout).not.toContain("Old idea");

    const exported = await cli(["feedback", "export", "--json", "--since", "2000-01-01"]);
    expect(exported.code).toBe(0);
    expect(exported.stdout).not.toMatch(/[\u001b\u009b]/);
    const rows = JSON.parse(exported.stdout) as { kind: string; message: string; email: string | null; context: unknown; accountId: string | null; createdAt: string }[];
    expect(rows.map((r) => r.kind)).toEqual(["problem", "idea"]);
    expect(rows[0]).toMatchObject({ message: "It broke\n\u001b[31mred\u009b", email: "ada@example.org", context: { client: "desktop", version: "0.4.0" }, accountId: null });
    expect(JSON.stringify(rows)).not.toContain(hash);
    expect(rows.map((r) => (r as { diagnostics?: unknown }).diagnostics)).toEqual([{ log: ["line one", "esc \\u001b[31m\\u009b", "three"] }, null]);

    expect((await cli(["feedback"])).code).toBe(2);
    expect((await cli(["feedback", "export"])).code).toBe(2);
    expect((await cli(["feedback", "list", "--since", "last tuesday"])).code).toBe(2);
    expect((await cli(["maintenance", "extra"])).code).toBe(2);
  });
  it("password accounts from the host: create-user --username, reset-password, list-admins (ADR-0067 rules 7, 9, 10)", async () => {
    const client = (await import("pg")).default;
    const c = new client.Client({ connectionString: database.url });
    await c.connect();
    const version = async () => Number((await c.query("SELECT version FROM password_credentials WHERE username = 'bob'")).rows[0].version);
    try {
      const out = join(dir, "bob.txt");
      const created = await cli(["create-user", "--name", "Bob", "--username", "Bob", "--out", out]);
      expect(created.code, created.stderr).toBe(0);
      const bobId = created.stdout.trim();
      expect(bobId).toMatch(/^usr_[A-Za-z0-9_-]+$/);
      const password = (await readFile(out, "utf8")).trim();
      expect(password).toMatch(/^[a-z2-9]{20}$/);
      expect((await stat(out)).mode & 0o777).toBe(0o600);
      expect(created.stdout + created.stderr).not.toContain(password);
      expect(Number((await c.query("SELECT count(*) AS n FROM memberships WHERE user_id = $1 AND role = 'owner'", [bobId])).rows[0].n)).toBe(1);
      // --out is required with --username, and never overwritten.
      expect((await cli(["create-user", "--name", "No Out", "--username", "noout"])).code).toBe(2);
      expect((await cli(["create-user", "--name", "Bob Two", "--username", "bobtwo", "--out", out])).code).toBe(2);
      expect(await readFile(out, "utf8")).toBe(`${password}\n`);
      // A commit that fails (the username is taken) deletes the file it wrote.
      const takenOut = join(dir, "taken.txt");
      const taken = await cli(["create-user", "--name", "Other", "--username", "BOB", "--out", takenOut]);
      expect(taken.code).toBe(2);
      expect(taken.stderr).toContain("this username is taken");
      await expect(stat(takenOut)).rejects.toThrow();

      // Rule 9: a file that cannot be written stops the reset with nothing changed.
      const unwritable = await cli(["reset-password", "--username", "bob", "--out", join(dir, "no-such-dir", "reset.txt")]);
      expect(unwritable.code).not.toBe(0);
      expect(await version()).toBe(1);
      const resetOut = join(dir, "reset.txt");
      const reset = await cli(["reset-password", "--username", " BOB ", "--out", resetOut]);
      expect(reset.code, reset.stderr).toBe(0);
      const fresh = (await readFile(resetOut, "utf8")).trim();
      expect(fresh).toMatch(/^[a-z2-9]{20}$/);
      expect(fresh).not.toBe(password);
      expect((await stat(resetOut)).mode & 0o777).toBe(0o600);
      expect(reset.stdout + reset.stderr).not.toContain(fresh);
      expect(await version()).toBe(2);
      const audit = (await c.query("SELECT actor_id, detail FROM audit_events WHERE action = 'password.reset' ORDER BY id DESC LIMIT 1")).rows[0];
      expect(audit).toEqual({ actor_id: null, detail: { userId: bobId } });
      // No such account: the file it wrote is deleted.
      const noneOut = join(dir, "none.txt");
      const none = await cli(["reset-password", "--username", "nobody", "--out", noneOut]);
      expect(none.code).toBe(2);
      await expect(stat(noneOut)).rejects.toThrow();
      expect((await cli(["reset-password", "--user", bobId, "--username", "bob", "--out", join(dir, "both.txt")])).code).toBe(2);

      // Rule 10: on the host, an admin's password is reset too; list-admins never prints an email.
      expect((await cli(["make-admin", "--user", bobId])).code).toBe(0);
      const legacy = (await cli(["create-user", "--name", "ada@example.org", "--email", "ada@example.org"])).stdout.trim();
      expect((await cli(["make-admin", "--user", legacy])).code).toBe(0);
      expect((await cli(["reset-password", "--user", bobId, "--out", join(dir, "admin-reset.txt")])).code).toBe(0);
      expect(await version()).toBe(3);
      const admins = await cli(["list-admins"]);
      expect(admins.code, admins.stderr).toBe(0);
      expect(admins.stdout).toContain(`${bobId}\tBob\tbob\n`);
      expect(admins.stdout).toContain(`${legacy}\t(hidden: looks like an email address)\t-\n`);
      expect(admins.stdout + admins.stderr).not.toContain("ada@example.org");
    } finally {
      await c.end();
    }
  });
});
