/**
 * Server admins (ADR-0065 step 3) on PostgreSQL and on PGlite (THOTH_TEST_DB=pglite): migration 022, `make-admin` and
 * `remove-admin` with their audit events, the admin page's transport rule, and the first admin from ADMIN_PASSWORD
 * (ADR-0067 rules 18 and 19). The setup page itself is in admin-setup.test.ts.
 */
import { createHash } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { request as httpRequest } from "node:http";
import { AdminError, issueSetupLink, makeAdmin, removeAdmin } from "../src/admin.ts";
import { startFakeIssuer } from "./fakes.ts";
import { startTestEnv, TEST_DB, type TestEnv, windowRoom } from "./helpers.ts";
import { startServer } from "../src/server.ts";

const sha256Hex = (v: string) => createHash("sha256").update(v).digest("hex");
const PUBLIC_URL = "https://api.thoth.test";

const adminsOf = async (env: TestEnv) => (await env.db.query<{ id: string }>("SELECT id FROM users WHERE is_server_admin ORDER BY id")).rows.map((r) => r.id);
const auditOf = async (env: TestEnv, action: string) => (await env.db.query<{ actor_id: string | null; detail: unknown }>("SELECT actor_id, detail FROM audit_events WHERE action = $1 ORDER BY id", [action])).rows;

describe("migration 022 and the admin CLI helpers", () => {
  let env: TestEnv;
  const logLines: string[] = [];
  beforeAll(async () => {
    env = await startTestEnv({ startOptions: { logStream: { write: (line: string) => void logLines.push(line) } }, env: { ADMIN_PAGE: "off" }, configure: (c) => void (c.logLevel = "info") });
  });
  afterAll(() => env.close());

  it("adds users.is_server_admin (default false), admin_setup_tokens and auth_requests.admin_setup_id", async () => {
    const columns = await env.db.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string; column_default: string | null }>(
      `SELECT table_name, column_name, data_type, is_nullable, column_default FROM information_schema.columns
        WHERE (table_name = 'users' AND column_name = 'is_server_admin') OR table_name = 'admin_setup_tokens' OR (table_name = 'auth_requests' AND column_name = 'admin_setup_id')
        ORDER BY table_name, ordinal_position`,
    );
    expect(columns.rows.map((c) => [c.table_name, c.column_name, c.data_type, c.is_nullable])).toEqual([
      ["admin_setup_tokens", "id", "text", "NO"],
      ["admin_setup_tokens", "token_hash", "text", "NO"],
      ["admin_setup_tokens", "created_at", "timestamp with time zone", "NO"],
      ["admin_setup_tokens", "expires_at", "timestamp with time zone", "NO"],
      ["admin_setup_tokens", "used_at", "timestamp with time zone", "YES"],
      ["admin_setup_tokens", "used_by", "text", "YES"],
      ["auth_requests", "admin_setup_id", "text", "YES"],
      ["users", "is_server_admin", "boolean", "NO"],
    ]);
    expect(columns.rows.find((c) => c.column_name === "is_server_admin")!.column_default).toBe("false");
    const user = await env.user("Plain");
    expect(await adminsOf(env)).not.toContain(user.userId);
    await expect(env.db.query("INSERT INTO admin_setup_tokens (id, token_hash, expires_at) VALUES ('ast_x', 'not-a-hash', now())")).rejects.toThrow();
  });

  it("a setup link that cannot be made fails the start whole: nothing is left listening", async () => {
    await env.db.query("ALTER TABLE admin_setup_tokens RENAME TO admin_setup_tokens_away");
    try {
      // A free port, so we can tell afterwards that nothing holds it.
      const port = await new Promise<number>((done) => {
        const probe = createServer().listen(0, "127.0.0.1", () => {
          const p = (probe.address() as AddressInfo).port;
          probe.close(() => done(p));
        });
      });
      await expect(startServer({ ...env.config, adminPage: true, port })).rejects.toThrow(/admin_setup_tokens/);
      await new Promise<void>((done, fail) => {
        const again = createServer().once("error", fail).listen(port, "127.0.0.1", () => again.close(() => done()));
      });
    } finally {
      await env.db.query("ALTER TABLE admin_setup_tokens_away RENAME TO admin_setup_tokens");
    }
  });

  it("ADMIN_PAGE=off: no setup link is made or logged, and /admin/setup is 404 like any unknown route", async () => {
    expect(env.config.adminPage).toBe(false);
    expect(logLines.join("\n")).not.toContain("/admin/setup");
    expect((await env.db.query("SELECT 1 FROM admin_setup_tokens")).rowCount).toBe(0);
    for (const [method, path] of [["GET", `/admin/setup/thoth_setup_${"A".repeat(43)}`], ["POST", "/admin/setup"], ["GET", "/admin/setup/x/sign-in?provider=google"]] as const) {
      const res = await fetch(`${env.url}${path}`, { method, headers: { origin: env.url, "content-type": "application/x-www-form-urlencoded" }, ...(method === "POST" ? { body: "setup=x&token=y" } : {}) });
      expect([res.status, res.headers.get("content-type")?.split(";")[0]], path).toEqual([404, "application/problem+json"]);
    }
  });

  it("make-admin grants once with one audit event (no actor); remove-admin keeps the last admin; unknown users are refused", async () => {
    const a = await env.user("Ada");
    const b = await env.user("Bea");
    expect(await makeAdmin(env.db, a.userId)).toBe(true);
    expect(await makeAdmin(env.db, a.userId)).toBe(false);
    expect(await adminsOf(env)).toEqual([a.userId]);
    expect(await auditOf(env, "admin.granted")).toEqual([{ actor_id: null, detail: { userId: a.userId, via: "cli" } }]);

    await expect(removeAdmin(env.db, a.userId)).rejects.toThrow(new AdminError("the last server admin cannot be removed"));
    expect(await removeAdmin(env.db, b.userId)).toBe(false);
    expect(await makeAdmin(env.db, b.userId)).toBe(true);
    expect(await removeAdmin(env.db, a.userId)).toBe(true);
    expect(await adminsOf(env)).toEqual([b.userId]);
    expect(await auditOf(env, "admin.removed")).toEqual([{ actor_id: null, detail: { userId: a.userId, via: "cli" } }]);

    await expect(makeAdmin(env.db, "usr_nobody")).rejects.toThrow(new AdminError("no such user"));
    // A disabled account cannot sign in, so it is not made an admin.
    const c = await env.user("Cid");
    await env.db.query("UPDATE users SET disabled_at = now() WHERE id = $1", [c.userId]);
    await expect(makeAdmin(env.db, c.userId)).rejects.toThrow(new AdminError("this account is disabled; enable it first"));
    await expect(removeAdmin(env.db, "usr_nobody")).rejects.toThrow(new AdminError("no such user"));
    await env.db.query("UPDATE users SET is_server_admin = false");
  });

  it("two removals at once leave exactly one admin", async () => {
    const [a, b] = await Promise.all([env.user("Cy"), env.user("Di")]);
    await makeAdmin(env.db, a.userId);
    await makeAdmin(env.db, b.userId);
    const results = await Promise.allSettled([removeAdmin(env.db, a.userId), removeAdmin(env.db, b.userId)]);
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(1);
    expect((results.find((r) => r.status === "rejected") as PromiseRejectedResult).reason.message).toBe("the last server admin cannot be removed");
    expect((await adminsOf(env)).length).toBe(1);
    await env.db.query("UPDATE users SET is_server_admin = false");
  });
});

describe("the review of the backup PR (findings 8 and 9)", () => {
  /** A plain request with any Host (fetch() cannot set one), as if the server were reached at that address. */
  const raw = (url: string, host: string, method = "GET", body?: string) =>
    new Promise<{ status: number; cookies: string[]; text: string }>((done, fail) => {
      const req = httpRequest(url, { method, headers: { host, accept: "text/html", ...(body === undefined ? {} : { "content-type": "application/x-www-form-urlencoded", origin: `http://${host}` }) } }, (res) => {
        let text = "";
        res.on("data", (c: Buffer) => (text += c.toString()));
        res.on("end", () => done({ status: res.statusCode ?? 0, cookies: res.headers["set-cookie"] ?? [], text }));
      });
      req.on("error", fail);
      req.end(body);
    });

  it("8. the setup link has the admin page's transport rule: plain http only on loopback", async () => {
    const env = await startTestEnv({ env: { ADMIN_PAGE: "on" } });
    try {
      await env.db.query("UPDATE users SET is_server_admin = false");
      const code = (await issueSetupLink(env.db))!;
      const ada = await env.user("Ada Lan");
      const lan = await raw(`${env.url}/admin/setup`, "192.168.1.20:8080");
      expect(lan.status).toBe(403);
      expect(lan.text).toContain("needs HTTPS");
      const post = await raw(`${env.url}/admin/setup`, "192.168.1.20:8080", "POST", new URLSearchParams({ code, method: "token", token: ada.token }).toString());
      expect(post.status).toBe(403);
      expect(await adminsOf(env)).toEqual([]);
      // From this machine it works as before.
      expect((await raw(`${env.url}/admin/setup`, "127.0.0.1:8080")).status).toBe(200);
    } finally {
      await env.close();
    }
  });

  it("second pass 8. an https PUBLIC_URL counts only for requests addressed to it: http://<lan-ip>:8080 is refused", async () => {
    const env = await startTestEnv({ env: { ADMIN_PAGE: "on", PUBLIC_URL } });
    try {
      await env.db.query("UPDATE users SET is_server_admin = false");
      await issueSetupLink(env.db);
      const lan = await raw(`${env.url}/admin/setup`, "192.168.1.20:8080");
      expect(lan.status).toBe(403);
      expect(lan.text).toContain("needs HTTPS");
      expect((await raw(`${env.url}/admin`, "192.168.1.20:8080")).status).toBe(403);
      // The setup page holds the code: a Host naming PUBLIC_URL is no proof of TLS without TRUST_PROXY, and on loopback its
      // forms would post from an origin that is not PUBLIC_URL's (review I3). The admin page keeps ADR-0065 rule 5.
      expect((await raw(`${env.url}/admin/setup`, "API.thoth.test")).status).toBe(403);
      expect((await raw(`${env.url}/admin/setup`, "127.0.0.1:8080")).status).toBe(403);
      expect((await raw(`${env.url}/admin`, "api.thoth.test")).status).toBe(200);
      expect((await raw(`${env.url}/admin`, "127.0.0.1:8080")).status).toBe(200);
    } finally {
      await env.close();
    }
  });

  it("9. starting an admin sign-in counts against the per-IP limit, like /auth/*", async () => {
    const issuer = await startFakeIssuer();
    const env = await startTestEnv({
      env: { ADMIN_PAGE: "on", PUBLIC_URL, OIDC_GOOGLE_CLIENT_ID: issuer.clientId, OIDC_GOOGLE_CLIENT_SECRET: issuer.clientSecret, RATE_LIMIT_PER_IP: "3", RATE_LIMIT_WINDOW_SECONDS: "3600" },
      configure: (c) => {
        for (const p of c.signIn!.providers) if (p.kind === "oidc") p.issuer = issuer.url;
      },
    });
    try {
      await windowRoom(env.db, 3600);
      const before = Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM auth_requests")).rows[0]!.n);
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) statuses.push((await fetch(`${env.url}/admin/sign-in?provider=google`, { redirect: "manual" })).status);
      expect(statuses.slice(3)).toEqual([429, 429]);
      expect(Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM auth_requests")).rows[0]!.n)).toBeLessThanOrEqual(before + 3);
      // The old setup link's start is gone (ADR-0067 rule 20): a 404 with no row.
      expect((await fetch(`${env.url}/admin/setup/thoth_setup_${"A".repeat(43)}/sign-in?provider=google`, { redirect: "manual" })).status).toBe(404);
      expect(Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM auth_requests")).rows[0]!.n)).toBeLessThanOrEqual(before + 3);
    } finally {
      await env.close();
      await issuer.close();
    }
  });
});

// ------------------------------------------------------------------ ADR-0067 rules 18 and 19

describe("the first admin from ADMIN_PASSWORD", () => {
  const GOOD = "a long and unusual passphrase";
  const secretBits = (value: string) => [value, value.slice(-8)];

  it("ADMIN_PASSWORD creates the admin before listen", async () => {
    const logLines: string[] = [];
    const env = await startTestEnv({ startOptions: { logStream: { write: (line: string) => void logLines.push(line) } }, env: { PASSWORD_SIGNIN: "on", ADMIN_PASSWORD: GOOD }, configure: (c) => void (c.logLevel = "info") });
    try {
      // startServer resolves once listening; the account was made before that.
      const row = (await env.db.query<{ id: string; is_server_admin: boolean; must_change: boolean; temp: Date | null; display_name: string }>(
        "SELECT u.id, u.is_server_admin, u.display_name, c.must_change, c.temp_expires_at AS temp FROM users u JOIN password_credentials c ON c.user_id = u.id WHERE c.username = 'admin'",
      )).rows[0]!;
      expect(row).toMatchObject({ is_server_admin: true, must_change: true, temp: null, display_name: "admin" });
      expect((await auditOf(env, "admin.bootstrapped")).at(-1)).toEqual({ actor_id: row.id, detail: { userId: row.id, via: "env" } });
      expect((await env.db.query("SELECT 1 FROM memberships WHERE user_id = $1 AND role = 'owner'", [row.id])).rowCount).toBe(1);
      // No setup code: an admin exists.
      expect((await env.db.query("SELECT 1 FROM admin_setup_tokens")).rowCount).toBe(0);
      const log = logLines.join("\n");
      expect(log).toContain('Created the admin account \\"admin\\" from ADMIN_PASSWORD. Sign in to set its password, then remove ADMIN_PASSWORD from your env file and run \\"docker compose up -d\\".');
      expect(log).not.toContain("admin setup code");
      for (const bit of secretBits(GOOD)) expect(log).not.toContain(bit);

      // Rule 19: an admin exists, so a restart ignores the variable and says so; Grant admin still works (rule 18).
      const before = logLines.length;
      await env.restart();
      expect(logLines.slice(before).join("\n")).toContain("ADMIN_PASSWORD is ignored: an admin exists. Remove it.");
      expect(Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM password_credentials")).rows[0]!.n)).toBe(1);
      const other = await env.user("Second Admin");
      expect(await makeAdmin(env.db, other.userId)).toBe(true);
    } finally {
      await env.close();
    }
  });

  it("fails startup for each bad case without printing the value", async () => {
    const logLines: string[] = [];
    const env = await startTestEnv({ startOptions: { logStream: { write: (line: string) => void logLines.push(line) } }, env: { PASSWORD_SIGNIN: "on", ADMIN_PAGE: "off" }, configure: (c) => void (c.logLevel = "info") });
    try {
      await env.db.query("INSERT INTO users (id, display_name) VALUES ('usr_taken', 'Taken')");
      await env.db.query("INSERT INTO password_credentials (user_id, username, hash) VALUES ('usr_taken', 'taken', 'scrypt$x')");
      const cases: [Partial<typeof env.config>, RegExp, string][] = [
        [{ adminBootstrap: { username: "admin", password: "password123456789" } }, /^ADMIN_PASSWORD does not meet the password rules: This password is too common/, "password123456789"],
        [{ adminBootstrap: { username: "admin", password: "fourteen-chars" } }, /^ADMIN_PASSWORD does not meet the password rules: Use at least 15 characters/, "fourteen-chars"],
        [{ adminBootstrap: { username: "x", password: GOOD } }, /^ADMIN_USERNAME is not a valid username/, GOOD],
        [{ adminBootstrap: { username: "Taken", password: GOOD } }, /^ADMIN_USERNAME names an existing account/, GOOD],
        [{ adminBootstrap: { username: "admin", password: GOOD }, passwordSignIn: false }, /^ADMIN_PASSWORD needs password sign-in/, GOOD],
      ];
      for (const [change, message, value] of cases) {
        const error = await startServer({ ...env.config, ...change, port: 0 }, { logStream: { write: (line: string) => void logLines.push(line) } }).then(
          () => null,
          (e: Error) => e,
        );
        expect(error?.message, JSON.stringify(change.adminBootstrap?.username)).toMatch(message);
        for (const bit of secretBits(value)) expect(error!.message).not.toContain(bit);
      }
      expect(await adminsOf(env)).toEqual([]);
      expect((await env.db.query("SELECT 1 FROM password_credentials WHERE username <> 'taken'")).rowCount).toBe(0);
      for (const value of ["password123456789", "fourteen-chars", GOOD]) for (const bit of secretBits(value)) expect(logLines.join("\n")).not.toContain(bit);
    } finally {
      await env.close();
    }
  });

  it("ignored with a warning on the trial", async () => {
    const logLines: string[] = [];
    const env = await startTestEnv({ startOptions: { logStream: { write: (line: string) => void logLines.push(line) } }, env: { THOTH_PROFILE: "trial", ADMIN_PASSWORD: GOOD, ADMIN_PAGE: "off" }, configure: (c) => void (c.logLevel = "info") });
    try {
      expect(logLines.join("\n")).toContain("ADMIN_PASSWORD and ADMIN_USERNAME are ignored on the trial.");
      expect(await adminsOf(env)).toEqual([]);
    } finally {
      await env.close();
    }
  });

  it.runIf(TEST_DB === "postgres")("a serverless host makes the admin from ADMIN_PASSWORD on its first request (no setup code there)", async () => {
    const env = await startTestEnv({ env: { ADMIN_PAGE: "off" } });
    const { createHandler } = await import("../src/serverless.ts");
    const { createServer: createHttpServer } = await import("node:http");
    const handler = createHandler({ DATABASE_URL: env.databaseUrl, MIGRATE_ON_START: "false", EVENTS: "off", PASSWORD_SIGNIN: "on", ADMIN_PASSWORD: GOOD, ADMIN_USERNAME: "ops", LOG_LEVEL: "silent", BLOB_STORE: "postgres" });
    const server = createHttpServer((req, res) => void handler(req, res));
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    try {
      const { port } = server.address() as AddressInfo;
      expect((await fetch(`http://127.0.0.1:${port}/api/v1/capabilities`)).status).toBe(200);
      const row = (await env.db.query<{ is_server_admin: boolean; must_change: boolean }>("SELECT u.is_server_admin, c.must_change FROM users u JOIN password_credentials c ON c.user_id = u.id WHERE c.username = 'ops'")).rows;
      expect(row).toEqual([{ is_server_admin: true, must_change: true }]);
      expect((await env.db.query("SELECT 1 FROM admin_setup_tokens")).rowCount).toBe(0);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
      await env.close();
    }
  });

  it.runIf(TEST_DB === "postgres")("two processes bootstrap at once: env+code and code+code make one admin, nothing orphaned", async () => {
    const env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on", ADMIN_PAGE: "off" } });
    try {
      const { bootstrapAdmin } = await import("../src/admin.ts");
      const { insertPasswordAccount } = await import("../src/password-accounts.ts");
      const { hashPassword } = await import("../src/password.ts");
      const hash = await hashPassword(GOOD);
      const create = (username: string) => (tx: Parameters<Parameters<typeof bootstrapAdmin>[1]["create"]>[0]) => insertPasswordAccount(tx, { username, displayName: username, hash, mustChange: false, temporary: false, actorId: null });
      // A second process: its own pool on the same database.
      const other = (await import("../src/db.ts")).createDatabase(env.databaseUrl, { max: 2 });
      try {
        for (const pair of ["env+code", "code+code"]) {
          await env.db.query("UPDATE users SET is_server_admin = false");
          const code = (await issueSetupLink(env.db))!;
          const setupId = (await env.db.query<{ id: string }>("SELECT id FROM admin_setup_tokens WHERE token_hash = $1", [sha256Hex(code)])).rows[0]!.id;
          const a = pair === "env+code" ? bootstrapAdmin(env.db, { via: "env", create: create(`a-${pair.replace("+", "")}`) }) : bootstrapAdmin(env.db, { setupId, via: "setup-code", create: create(`a-${pair.replace("+", "")}`) });
          const b = bootstrapAdmin(other, { setupId, via: "setup-code", create: create(`b-${pair.replace("+", "")}`) });
          const results = await Promise.all([a, b]);
          expect(results.filter((r) => r.ok), pair).toHaveLength(1);
          expect(results.find((r) => !r.ok), pair).toMatchObject({ ok: false });
          expect((await adminsOf(env)).length, pair).toBe(1);
          // The loser left no account, credential or workspace.
          const names = (await env.db.query<{ username: string }>("SELECT username FROM password_credentials WHERE username LIKE $1", [`%-${pair.replace("+", "")}`])).rows;
          expect(names, pair).toHaveLength(1);
          expect(Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM users u WHERE NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = u.id)")).rows[0]!.n), pair).toBe(0);
        }
      } finally {
        await other.close();
      }
    } finally {
      await env.close();
    }
  });
});
