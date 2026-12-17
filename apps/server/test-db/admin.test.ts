/**
 * Server admins (ADR-0065 step 3) on PostgreSQL and on PGlite (THOTH_TEST_DB=pglite): migration 022, `make-admin` and
 * `remove-admin` with their audit events, and the one-time setup link (only with ADMIN_PAGE=on): stored as a SHA-256,
 * logged once, single use, expiring, refused once an admin exists, used with a pasted token or through the broker.
 */
import { createHash } from "node:crypto";
import { createServer, type AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { request as httpRequest } from "node:http";
import { AdminError, issueSetupLink, makeAdmin, removeAdmin } from "../src/admin.ts";
import { startFakeIssuer, type FakeIssuer } from "./fakes.ts";
import { startTestEnv, type TestEnv, windowRoom } from "./helpers.ts";
import { startServer } from "../src/server.ts";

const sha256Hex = (v: string) => createHash("sha256").update(v).digest("hex");
const PUBLIC_URL = "https://api.thoth.test";
const LINK = /\/admin\/setup\/(thoth_setup_[A-Za-z0-9_-]{43})\b/;

const adminsOf = async (env: TestEnv) => (await env.db.query<{ id: string }>("SELECT id FROM users WHERE is_server_admin ORDER BY id")).rows.map((r) => r.id);
const auditOf = async (env: TestEnv, action: string) => (await env.db.query<{ actor_id: string | null; detail: unknown }>("SELECT actor_id, detail FROM audit_events WHERE action = $1 ORDER BY id", [action])).rows;
const dump = async (env: TestEnv, table: string) => (await env.db.query<{ row: string }>(`SELECT t::text AS row FROM ${table} t`)).rows.map((r) => r.row).join("\n");

/** A browser that maps PUBLIC_URL onto the server's real address and keeps a cookie jar for it. */
class Browser {
  readonly cookies = new Map<string, string>();
  private readonly env: () => TestEnv;
  constructor(env: () => TestEnv) {
    this.env = env;
  }
  async get(url: string, headers: Record<string, string> = {}) {
    return this.request("GET", url, { headers });
  }
  async post(url: string, form: Record<string, string>, headers: Record<string, string> = { origin: PUBLIC_URL }) {
    return this.request("POST", url, { headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(form).toString() });
  }
  async request(method: string, url: string, init: { headers?: Record<string, string>; body?: string } = {}) {
    const base = this.env().url;
    const target = url.startsWith(PUBLIC_URL) ? base + url.slice(PUBLIC_URL.length) : url.startsWith("/") ? base + url : url;
    const ours = target.startsWith(base);
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(target, { method, redirect: "manual", headers: { accept: "text/html", ...(cookie && ours ? { cookie } : {}), ...(init.headers ?? {}) }, ...(init.body === undefined ? {} : { body: init.body }) });
    if (ours) {
      for (const line of res.headers.getSetCookie()) {
        const [pair] = line.split(";");
        const at = pair!.indexOf("=");
        if (/Max-Age=0/i.test(line) || pair!.slice(at + 1) === "") this.cookies.delete(pair!.slice(0, at));
        else this.cookies.set(pair!.slice(0, at), pair!.slice(at + 1));
      }
    }
    return { status: res.status, headers: res.headers, text: await res.text(), location: res.headers.get("location") ?? undefined };
  }
}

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

describe("the setup link (ADMIN_PAGE=on)", () => {
  let env: TestEnv;
  let issuer: FakeIssuer;
  const logLines: string[] = [];
  const logs = () => logLines.join("\n");

  beforeAll(async () => {
    issuer = await startFakeIssuer();
    env = await startTestEnv({
      startOptions: { logStream: { write: (line: string) => void logLines.push(line) } },
      env: { ADMIN_PAGE: "on", PUBLIC_URL, OIDC_GOOGLE_CLIENT_ID: issuer.clientId, OIDC_GOOGLE_CLIENT_SECRET: issuer.clientSecret },
      configure: (c) => {
        c.logLevel = "info";
        for (const p of c.signIn!.providers) if (p.kind === "oidc") p.issuer = issuer.url;
      },
    });
  });
  afterAll(async () => {
    await env?.close();
    await issuer?.close();
  });
  beforeEach(() => issuer.reset());

  /** No admin, then a restart: the token of the link the server logged. */
  async function freshLink(): Promise<string> {
    await env.db.query("UPDATE users SET is_server_admin = false");
    const before = logLines.length;
    await env.restart();
    const lines = logLines.slice(before).filter((l) => LINK.test(l));
    expect(lines).toHaveLength(1);
    return LINK.exec(lines[0]!)![1]!;
  }

  it("logs one link at start while no admin exists: in the message only, stored only as its SHA-256, for an hour", async () => {
    const lines = logLines.filter((l) => l.includes("/admin/setup/thoth_setup_"));
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0]!) as { level: number; msg: string };
    expect(line.level).toBe(40);
    const token = LINK.exec(line.msg)![1]!;
    expect(line.msg).toContain(`${PUBLIC_URL}/admin/setup/${token}`);
    expect(JSON.stringify({ ...line, msg: undefined })).not.toContain(token);
    const rows = await env.db.query<{ token_hash: string; ttl: number; used_at: string | null }>("SELECT token_hash, extract(epoch FROM expires_at - created_at)::int AS ttl, used_at FROM admin_setup_tokens");
    expect(rows.rows).toEqual([{ token_hash: sha256Hex(token), ttl: 3600, used_at: null }]);
    expect(await dump(env, "admin_setup_tokens")).not.toContain(token);

    // A restart replaces the unused link: the old one stops working.
    const next = await freshLink();
    expect(next).not.toBe(token);
    expect((await fetch(`${env.url}/admin/setup/${token}`)).status).toBe(404);
    expect((await env.db.query("SELECT 1 FROM admin_setup_tokens")).rowCount).toBe(1);
  });

  it("the setup page: sign-in buttons and the token form, strict headers, the token redacted from request logs", async () => {
    const token = await freshLink();
    const res = await new Browser(() => env).get(`/admin/setup/${token}`);
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(res.headers.get("content-security-policy")).toContain("default-src 'none'");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("no-referrer");
    expect(res.text).toContain(`href="/admin/setup/${token}/sign-in?provider=google"`);
    expect(res.text).toContain("Sign in with Google");
    expect(res.text).toContain('<form method="post" action="/admin/setup">');
    expect(res.text).not.toContain("<script");
    expect(logs()).toContain('"url":"/admin/setup/[token]"');
    expect(logs().split(token).length - 1).toBe(1);
  });

  it("a pasted personal access token makes that account the admin, once; the token is never stored or logged", async () => {
    const token = await freshLink();
    const ada = await env.user("Ada Admin");
    const browser = new Browser(() => env);
    const done = await browser.post("/admin/setup", { setup: token, token: ada.token });
    expect(done.status, done.text).toBe(200);
    expect(done.text).toContain("You are now this server&#39;s admin");
    expect(done.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(await adminsOf(env)).toEqual([ada.userId]);
    const row = (await env.db.query<{ used_by: string; used: boolean }>("SELECT used_by, used_at IS NOT NULL AS used FROM admin_setup_tokens")).rows;
    expect(row).toEqual([{ used_by: ada.userId, used: true }]);
    expect((await auditOf(env, "admin.granted")).at(-1)).toEqual({ actor_id: ada.userId, detail: { userId: ada.userId, via: "setup-link" } });
    for (const table of ["admin_setup_tokens", "audit_events"]) expect(await dump(env, table)).not.toContain(ada.token);
    expect(logs()).not.toContain(ada.token);

    // Single use, and refused once an admin exists.
    const bea = await env.user("Bea");
    expect((await browser.post("/admin/setup", { setup: token, token: bea.token })).status).toBe(404);
    expect((await browser.get(`/admin/setup/${token}`)).status).toBe(404);
    expect(await adminsOf(env)).toEqual([ada.userId]);
    // An admin exists: a restart makes no link.
    const before = logLines.length;
    await env.restart();
    expect(logLines.slice(before).join("\n")).not.toContain("/admin/setup/thoth_setup_");
    expect((await env.db.query("SELECT 1 FROM admin_setup_tokens WHERE used_at IS NULL")).rowCount).toBe(0);
  });

  it("an admin who is disabled does not count: a restart still logs a link, and it cannot make a disabled account the admin", async () => {
    const old = await env.user("Old Admin");
    await env.db.query("UPDATE users SET is_server_admin = false");
    await env.db.query("UPDATE users SET is_server_admin = true, disabled_at = now() WHERE id = $1", [old.userId]);
    const before = logLines.length;
    await env.restart();
    expect(logLines.slice(before).filter((l) => LINK.test(l))).toHaveLength(1);
    await env.db.query("UPDATE users SET is_server_admin = false, disabled_at = NULL WHERE id = $1", [old.userId]);
  });

  it("a live link stops working once an admin is made some other way (make-admin)", async () => {
    const token = await freshLink();
    const cli = await env.user("Cli Admin");
    await makeAdmin(env.db, cli.userId);
    const other = await env.user("Other");
    expect((await new Browser(() => env).get(`/admin/setup/${token}`)).status).toBe(404);
    expect((await new Browser(() => env).post("/admin/setup", { setup: token, token: other.token })).status).toBe(404);
    expect(await adminsOf(env)).toEqual([cli.userId]);
  });

  it("an expired, unknown or used link, a wrong Origin, a bad form or a dead token is the same 404 and changes nothing", async () => {
    const token = await freshLink();
    const user = await env.user("Eve");
    const browser = new Browser(() => env);
    const reference = await browser.get(`/admin/setup/thoth_setup_${"Q".repeat(43)}`);
    expect(reference.status).toBe(404);
    expect(reference.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    const same = (r: { status: number; text: string }) => expect([r.status, r.text]).toEqual([404, reference.text]);

    same(await browser.post("/admin/setup", { setup: token, token: user.token }, { origin: "https://evil.example" }));
    same(await browser.post("/admin/setup", { setup: token, token: user.token }, {}));
    same(await browser.post("/admin/setup", { setup: token, token: user.token }, { origin: "null", "sec-fetch-site": "cross-site" }));
    same(await browser.request("POST", "/admin/setup", { headers: { origin: PUBLIC_URL, "content-type": "text/plain" }, body: `setup=${token}&token=${user.token}` }));
    same(await browser.post("/admin/setup", { setup: token, token: user.token, pad: "x".repeat(5000) }));
    same(await browser.post("/admin/setup", { setup: token, token: "thoth_pat_not-a-real-token-at-all" }));
    await env.db.query("UPDATE access_tokens SET revoked_at = now() WHERE id = $1", [user.tokenId]);
    same(await browser.post("/admin/setup", { setup: token, token: user.token }));
    expect(await adminsOf(env)).toEqual([]);

    // None of those burnt the link; an expired one is refused.
    const fresh = await env.user("Fay");
    await env.db.query("UPDATE admin_setup_tokens SET expires_at = now() - interval '1 second'");
    same(await browser.get(`/admin/setup/${token}`));
    same(await browser.get(`/admin/setup/${token}/sign-in?provider=google`));
    same(await browser.post("/admin/setup", { setup: token, token: fresh.token }));
    expect(await adminsOf(env)).toEqual([]);
    // The browser's Fetch Metadata stands in for an `Origin: null`.
    await env.db.query("UPDATE admin_setup_tokens SET expires_at = now() + interval '1 hour'");
    expect((await browser.post("/admin/setup", { setup: token, token: fresh.token }, { origin: "null", "sec-fetch-site": "same-origin" })).status).toBe(200);
    expect(await adminsOf(env)).toEqual([fresh.userId]);
  });

  it("two uses at once make exactly one admin", async () => {
    const token = await freshLink();
    const users = await Promise.all(["P1", "P2", "P3", "P4"].map((n) => env.user(n)));
    const results = await Promise.all(users.map((u) => new Browser(() => env).post("/admin/setup", { setup: token, token: u.token })));
    expect(results.map((r) => r.status).sort()).toEqual([200, 404, 404, 404]);
    expect((await adminsOf(env)).length).toBe(1);
  });

  it("signing in through the broker makes that account the admin; the sign-in issues no code or session", async () => {
    const token = await freshLink();
    issuer.reset({ sub: "sub-admin", name: "Sam Signin" });
    const browser = new Browser(() => env);
    const sessionsBefore = Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM sessions")).rows[0]!.n);
    expect((await browser.get(`/admin/setup/${token}/sign-in?provider=nope`)).status).toBe(404);
    const start = await browser.get(`/admin/setup/${token}/sign-in?provider=google`);
    expect(start.status, start.text).toBe(302);
    const pending = await env.db.query<{ client_id: string; invite_id: string | null; admin_setup_id: string }>("SELECT client_id, invite_id, admin_setup_id FROM auth_requests WHERE admin_setup_id IS NOT NULL");
    const setupId = (await env.db.query<{ id: string }>("SELECT id FROM admin_setup_tokens WHERE used_at IS NULL")).rows[0]!.id;
    expect(pending.rows).toEqual([{ client_id: "thoth-admin-setup", invite_id: null, admin_setup_id: setupId }]);
    const atProvider = await browser.get(start.location!);
    expect(atProvider.location!.startsWith(`${PUBLIC_URL}/auth/callback/google`)).toBe(true);
    const back = await browser.get(atProvider.location!);
    expect(back.status, back.text).toBe(200);
    expect(back.text).toContain("You are now this server&#39;s admin");
    const userId = (await env.db.query<{ user_id: string }>("SELECT user_id FROM identities WHERE subject = 'sub-admin'")).rows[0]!.user_id;
    expect(await adminsOf(env)).toEqual([userId]);
    expect((await auditOf(env, "admin.granted")).at(-1)).toEqual({ actor_id: userId, detail: { userId, via: "setup-link" } });
    expect((await env.db.query("SELECT 1 FROM auth_codes WHERE user_id = $1", [userId])).rowCount).toBe(0);
    expect(Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM sessions")).rows[0]!.n)).toBe(sessionsBefore);
    expect(logs().split(token).length - 1).toBe(1);
  });

  it("maintenance removes setup links used or expired more than a day ago", async () => {
    await freshLink();
    const { runMaintenance } = await import("../src/maintenance.ts");
    await env.db.query("INSERT INTO admin_setup_tokens (id, token_hash, expires_at, used_at) VALUES ('ast_old', $1, now() - interval '3 days', now() - interval '2 days'), ('ast_exp', $2, now() - interval '2 days', NULL)", ["a".repeat(64), "b".repeat(64)]);
    const result = await runMaintenance(env.db, { revisionRetentionDays: undefined, blobs: env.server.deps.blobs });
    expect(result.adminSetupLinksDeleted).toBeGreaterThanOrEqual(2);
    expect((await env.db.query<{ id: string }>("SELECT id FROM admin_setup_tokens WHERE id IN ('ast_old', 'ast_exp')")).rowCount).toBe(0);
    expect((await env.db.query("SELECT 1 FROM admin_setup_tokens WHERE used_at IS NULL AND expires_at > now()")).rowCount).toBe(1);
  });
});

describe("the setup link without PUBLIC_URL or sign-in providers", () => {
  let env: TestEnv;
  const logLines: string[] = [];
  beforeAll(async () => {
    env = await startTestEnv({ startOptions: { logStream: { write: (line: string) => void logLines.push(line) } }, configure: (c) => void (c.logLevel = "info") }); // ADMIN_PAGE unset: on by default (rule 2)
  });
  afterAll(() => env.close());

  it("names the listen address, offers only the token form, and takes a POST whose Origin is the address the browser reached", async () => {
    const token = LINK.exec(logLines.find((l) => LINK.test(l))!)![1]!;
    expect(logLines.join("\n")).toContain(`${env.url}/admin/setup/${token}`);
    const page = await fetch(`${env.url}/admin/setup/${token}`);
    const text = await page.text();
    expect(page.status).toBe(200);
    expect(text).not.toContain("/sign-in?provider=");
    expect((await fetch(`${env.url}/admin/setup/${token}/sign-in?provider=google`)).status).toBe(404);
    const user = await env.user("Solo");
    const post = (origin: string) => fetch(`${env.url}/admin/setup`, { method: "POST", headers: { origin, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ setup: token, token: user.token }).toString() });
    expect((await post("http://evil.example:1234")).status).toBe(404);
    expect((await post(env.url)).status).toBe(200);
    expect(await adminsOf(env)).toEqual([user.userId]);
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
      const token = (await issueSetupLink(env.db))!;
      const ada = await env.user("Ada Lan");
      const lan = await raw(`${env.url}/admin/setup/${token}`, "192.168.1.20:8080");
      expect(lan.status).toBe(403);
      expect(lan.text).toContain("needs HTTPS");
      const post = await raw(`${env.url}/admin/setup`, "192.168.1.20:8080", "POST", new URLSearchParams({ setup: token, token: ada.token }).toString());
      expect(post.status).toBe(403);
      expect(await adminsOf(env)).toEqual([]);
      // From this machine it works as before.
      expect((await raw(`${env.url}/admin/setup/${token}`, "127.0.0.1:8080")).status).toBe(200);
    } finally {
      await env.close();
    }
  });

  it("second pass 8. an https PUBLIC_URL counts only for requests addressed to it: http://<lan-ip>:8080 is refused", async () => {
    const env = await startTestEnv({ env: { ADMIN_PAGE: "on", PUBLIC_URL } });
    try {
      await env.db.query("UPDATE users SET is_server_admin = false");
      const token = (await issueSetupLink(env.db))!;
      const lan = await raw(`${env.url}/admin/setup/${token}`, "192.168.1.20:8080");
      expect(lan.status).toBe(403);
      expect(lan.text).toContain("needs HTTPS");
      expect((await raw(`${env.url}/admin`, "192.168.1.20:8080")).status).toBe(403);
      // Addressed to PUBLIC_URL's host (a TLS proxy in front), or from this machine: as before.
      expect((await raw(`${env.url}/admin/setup/${token}`, "API.thoth.test")).status).toBe(200);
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
      // The setup link's start goes through the same counted start (a dead link is refused before it, with no row).
      expect((await fetch(`${env.url}/admin/setup/thoth_setup_${"A".repeat(43)}/sign-in?provider=google`, { redirect: "manual" })).status).toBe(404);
      expect(Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM auth_requests")).rows[0]!.n)).toBeLessThanOrEqual(before + 3);
    } finally {
      await env.close();
      await issuer.close();
    }
  });
});
