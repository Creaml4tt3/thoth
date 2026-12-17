/**
 * ADR-0067 rules 18, 20 and 21 (after ADR-0065 rule 4): the setup page at /admin/setup, which always asks for the one-time
 * setup code from the log, then makes the first admin with a new username and password, a pasted token or a provider
 * sign-in, in one transaction. On PostgreSQL and on PGlite (THOTH_TEST_DB=pglite); the races need PostgreSQL.
 */
import { createHash } from "node:crypto";
import { request as httpRequest } from "node:http";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { makeAdmin } from "../src/admin.ts";
import { deleteAccount } from "../src/maintenance.ts";
import { verifyPassword } from "../src/password.ts";
import { startFakeIssuer, type FakeIssuer } from "./fakes.ts";
import { startTestEnv, TEST_DB, windowRoom, type TestEnv } from "./helpers.ts";
import { holdRow, waitForLockWaiters } from "./password-support.ts";

const sha256Hex = (v: string) => createHash("sha256").update(v).digest("hex");
const PUBLIC_URL = "https://api.thoth.test";
const CODE_LINE = /admin setup code \(single use, 1 hour\): (thoth_setup_[A-Za-z0-9_-]{43})\. Open (\S+)\/admin\/setup and enter it\./;
const GOOD = "a long and unusual passphrase";
const REFUSED = "This setup code does not work";

const adminsOf = async (env: TestEnv) => (await env.db.query<{ id: string }>("SELECT id FROM users WHERE is_server_admin ORDER BY id")).rows.map((r) => r.id);
const auditOf = async (env: TestEnv, action: string) => (await env.db.query<{ actor_id: string | null; detail: unknown }>("SELECT actor_id, detail FROM audit_events WHERE action = $1 ORDER BY id", [action])).rows;
const dump = async (env: TestEnv) => {
  const tables = (await env.db.query<{ t: string }>("SELECT tablename AS t FROM pg_tables WHERE schemaname = 'public'")).rows.map((r) => r.t);
  let out = "";
  for (const t of tables) out += (await env.db.query<{ row: string }>(`SELECT x::text AS row FROM "${t}" x`)).rows.map((r) => r.row).join("\n");
  return out;
};

interface Page {
  status: number;
  headers: Headers;
  text: string;
  location: string | undefined;
}

/**
 * A browser that maps PUBLIC_URL onto the server's real address and keeps a cookie jar for it. Its requests to the server
 * carry `X-Forwarded-Proto: https`, as a TLS proxy adds it (read only where TRUST_PROXY is on).
 */
class Browser {
  readonly cookies = new Map<string, string>();
  private readonly env: () => TestEnv;
  private readonly origin: string;
  constructor(env: () => TestEnv, origin = PUBLIC_URL) {
    this.env = env;
    this.origin = origin;
  }
  get(url: string, headers: Record<string, string> = {}) {
    return this.request("GET", url, { headers });
  }
  post(url: string, form: Record<string, string>, headers: Record<string, string> = { origin: this.origin }) {
    return this.request("POST", url, { headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams(form).toString() });
  }
  async request(method: string, url: string, init: { headers?: Record<string, string>; body?: string } = {}): Promise<Page> {
    const base = this.env().url;
    const target = url.startsWith(PUBLIC_URL) ? base + url.slice(PUBLIC_URL.length) : url.startsWith("/") ? base + url : url;
    const ours = target.startsWith(base);
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(target, { method, redirect: "manual", headers: { accept: "text/html", ...(ours ? { "x-forwarded-proto": "https" } : {}), ...(cookie && ours ? { cookie } : {}), ...(init.headers ?? {}) }, ...(init.body === undefined ? {} : { body: init.body }) });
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

const passwordForm = (code: string, fields: Partial<Record<"displayName" | "username" | "password" | "password2", string>> = {}) => ({
  code,
  method: "password",
  displayName: "Pat Admin",
  username: "pat",
  password: GOOD,
  password2: fields.password ?? GOOD,
  ...fields,
});

describe("the setup page (ADMIN_PAGE=on)", () => {
  let env: TestEnv;
  let issuer: FakeIssuer;
  const logLines: string[] = [];
  const logs = () => logLines.join("\n");

  beforeAll(async () => {
    issuer = await startFakeIssuer();
    env = await startTestEnv({
      startOptions: { logStream: { write: (line: string) => void logLines.push(line) } },
      // Behind a TLS proxy, as an https PUBLIC_URL is deployed: the browser (below) arrives with X-Forwarded-Proto https.
      env: { ADMIN_PAGE: "on", PASSWORD_SIGNIN: "on", PUBLIC_URL, TRUST_PROXY: "true", OIDC_GOOGLE_CLIENT_ID: issuer.clientId, OIDC_GOOGLE_CLIENT_SECRET: issuer.clientSecret },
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
  beforeEach(async () => {
    issuer.reset();
    // Rule 11's setup budget is per IP, and every test posts from 127.0.0.1.
    await env.db.query("DELETE FROM rate_limits");
    await windowRoom(env.db, 900, 60);
  });

  /** No admin, then a restart: the code the server logged. */
  async function freshCode(): Promise<string> {
    await env.db.query("UPDATE users SET is_server_admin = false");
    const before = logLines.length;
    await env.restart();
    const lines = logLines.slice(before).filter((l) => CODE_LINE.test(l));
    expect(lines).toHaveLength(1);
    return CODE_LINE.exec(lines[0]!)![1]!;
  }
  const setupIdOf = async (code: string) => (await env.db.query<{ id: string }>("SELECT id FROM admin_setup_tokens WHERE token_hash = $1", [sha256Hex(code)])).rows[0]?.id;
  const browser = () => new Browser(() => env);

  it("logs one code at start while no admin exists: in the message only, stored only as its SHA-256, for an hour", async () => {
    const lines = logLines.filter((l) => CODE_LINE.test(l));
    expect(lines).toHaveLength(1);
    const line = JSON.parse(lines[0]!) as { level: number; msg: string };
    expect(line.level).toBe(40);
    const [, code, url] = CODE_LINE.exec(line.msg)!;
    expect(url).toBe(PUBLIC_URL);
    expect(JSON.stringify({ ...line, msg: undefined })).not.toContain(code);
    const rows = await env.db.query<{ token_hash: string; ttl: number; used_at: string | null }>("SELECT token_hash, extract(epoch FROM expires_at - created_at)::int AS ttl, used_at FROM admin_setup_tokens");
    expect(rows.rows).toEqual([{ token_hash: sha256Hex(code!), ttl: 3600, used_at: null }]);
    // A restart replaces the unused code: the old one stops working.
    const next = await freshCode();
    expect(next).not.toBe(code);
    expect(await setupIdOf(code!)).toBeUndefined();
  });

  it("the setup page always asks for the code, on loopback too", async () => {
    const code = await freshCode();
    const res = await browser().get("/admin/setup");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-security-policy")).toContain("form-action 'self'");
    expect(res.headers.get("cache-control")).toBe("no-store");
    // Credential forms: the browser must send Origin (ADR-0067 rule 4).
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
    expect(res.text).toContain('<meta name="referrer" content="same-origin">');
    expect(res.text).toContain('<input id="code" name="code" type="text"');
    expect(res.text).toContain("Create a username and password");
    expect(res.text).toContain('name="method" value="provider:google">Sign in with Google</button>');
    expect(res.text).toContain('name="method" value="token"');
    expect(res.text).not.toContain(code);
    expect(res.text).not.toContain("provider:password");
    expect(res.text).not.toContain("<script");
  });

  it("the old token routes answer 404", async () => {
    const code = await freshCode();
    for (const path of [`/admin/setup/${code}`, `/admin/setup/${code}/sign-in?provider=google`, "/admin/setup/thoth_setup_x"]) expect((await browser().get(path)).status, path).toBe(404);
    expect(logs()).toContain('"url":"/admin/setup/[token]"');
    expect(await setupIdOf(code)).toBeDefined();
  });

  it("password setup", async () => {
    const code = await freshCode();
    const setupId = (await setupIdOf(code))!;
    const done = await browser().post("/admin/setup", passwordForm(code));
    expect(done.status, done.text).toBe(200);
    expect(done.text).toContain("You are now this server&#39;s admin");
    expect(done.text).toContain('href="/admin">Sign in to the admin page</a>');
    const row = (await env.db.query<{ id: string; hash: string; must_change: boolean; temp: Date | null; display_name: string }>(
      "SELECT u.id, u.display_name, c.hash, c.must_change, c.temp_expires_at AS temp FROM users u JOIN password_credentials c ON c.user_id = u.id WHERE c.username = 'pat'",
    )).rows[0]!;
    expect(row).toMatchObject({ display_name: "Pat Admin", must_change: false, temp: null });
    expect((await verifyPassword(GOOD, row.hash)).ok).toBe(true);
    expect(await adminsOf(env)).toEqual([row.id]);
    expect((await env.db.query("SELECT 1 FROM memberships WHERE user_id = $1 AND role = 'owner'", [row.id])).rowCount).toBe(1);
    expect((await env.db.query<{ used_by: string }>("SELECT used_by FROM admin_setup_tokens WHERE id = $1 AND used_at IS NOT NULL", [setupId])).rows).toEqual([{ used_by: row.id }]);
    expect((await auditOf(env, "admin.bootstrapped")).at(-1)).toEqual({ actor_id: row.id, detail: { userId: row.id, via: "setup-code" } });
    expect(await dump(env)).not.toContain(GOOD);
    expect(logs()).not.toContain(GOOD);
    // The code is spent and an admin exists: the page says so; a restart makes no code.
    expect((await browser().post("/admin/setup", passwordForm(code, { username: "pat2" }))).text).toContain(REFUSED);
    expect((await browser().get("/admin/setup")).text).toContain("This server already has an admin");
    const before = logLines.length;
    await env.restart();
    expect(logLines.slice(before).join("\n")).not.toContain("admin setup code");
  });

  it("password setup re-asks for a weak, mismatched or taken entry and keeps the code", async () => {
    const code = await freshCode();
    await env.db.query("INSERT INTO users (id, display_name) VALUES ('usr_kim', 'Kim')");
    await env.db.query("INSERT INTO password_credentials (user_id, username, hash) VALUES ('usr_kim', 'kim', 'scrypt$x')");
    const users = async () => Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM users")).rows[0]!.n);
    const before = await users();
    const tries: [Record<string, string>, string, string][] = [
      [passwordForm(code, { password: "password123456789" }), "password", "This password is too common"],
      [passwordForm(code, { password2: "a long and unusual passphrasf" }), "password2", "The two passwords are not the same."],
      [passwordForm(code, { password: "pat-admin-1234" }), "password", "Use at least 15 characters."],
      [passwordForm(code, { username: "a" }), "username", "Use 3 to 64 characters"],
      [passwordForm(code, { username: "KIM" }), "username", "This username is taken."],
    ];
    for (const [form, field, message] of tries) {
      const res = await browser().post("/admin/setup", form);
      expect(res.status, message).toBe(422);
      expect(res.text).toContain(message);
      expect(res.text).toContain(`aria-describedby="${field}-error`);
      expect(res.text).toContain(`value="${code}"`);
      expect(res.text).not.toContain(form.password!);
    }
    expect(await adminsOf(env)).toEqual([]);
    expect(await users()).toBe(before);
    expect((await browser().post("/admin/setup", passwordForm(code, { username: "pat-again" }))).status).toBe(200);
  });

  it("token setup", async () => {
    const code = await freshCode();
    const ada = await env.user("Ada Admin");
    const done = await browser().post("/admin/setup", { code, method: "token", token: ada.token });
    expect(done.status, done.text).toBe(200);
    expect(done.text).toContain("You are now this server&#39;s admin");
    expect(await adminsOf(env)).toEqual([ada.userId]);
    expect((await auditOf(env, "admin.bootstrapped")).at(-1)).toEqual({ actor_id: ada.userId, detail: { userId: ada.userId, via: "setup-code" } });
    expect(await dump(env)).not.toContain(ada.token);
    expect(logs()).not.toContain(ada.token);
  });

  it("token setup takes only personal access tokens: a sign-in session's access token is refused (review N4)", async () => {
    const code = await freshCode();
    const ivy = await env.user("Ivy");
    // Ivy's token, bound to a live sign-in session: what the token endpoint issues to the desktop app.
    await env.db.query("INSERT INTO sessions (id, user_id, client_id, provider, expires_at) VALUES ('ses_n4', $1, 'thoth-desktop', 'password', now() + interval '1 day')", [ivy.userId]);
    await env.db.query("UPDATE access_tokens SET session_id = 'ses_n4' WHERE user_id = $1", [ivy.userId]);
    expect((await env.api(ivy, "GET", "/me")).status).toBe(200);
    expect((await browser().post("/admin/setup", { code, method: "token", token: ivy.token })).text).toContain(REFUSED);
    expect(await adminsOf(env)).toEqual([]);
  });

  it("a wrong or used code gets one answer", async () => {
    const code = await freshCode();
    const eve = await env.user("Eve");
    const reference = await browser().post("/admin/setup", { code: `thoth_setup_${"Q".repeat(43)}`, method: "token", token: eve.token });
    expect([reference.status, reference.text]).toContain(404);
    expect(reference.text).toContain(REFUSED);
    const same = (r: Page) => expect([r.status, r.text]).toEqual([404, reference.text]);
    same(await browser().post("/admin/setup", { code, method: "token", token: eve.token }, { origin: "https://evil.example" }));
    same(await browser().post("/admin/setup", { code, method: "token", token: eve.token }, {}));
    same(await browser().post("/admin/setup", { code, method: "token", token: "thoth_pat_not-a-real-token-at-all" }));
    same(await browser().post("/admin/setup", { code, method: "nothing" }));
    same(await browser().post("/admin/setup", { code, method: "provider:password" }));
    same(await browser().request("POST", "/admin/setup", { headers: { origin: PUBLIC_URL, "content-type": "text/plain" }, body: `code=${code}&method=token&token=${eve.token}` }));
    expect(await adminsOf(env)).toEqual([]);
    // None of those spent the code; an expired one is refused.
    await env.db.query("UPDATE admin_setup_tokens SET expires_at = now() - interval '1 second'");
    same(await browser().post("/admin/setup", { code, method: "token", token: eve.token }));
    await env.db.query("UPDATE admin_setup_tokens SET expires_at = now() + interval '1 hour'");
    expect((await browser().post("/admin/setup", { code, method: "token", token: eve.token })).status).toBe(200);
    // Used.
    const bea = await env.user("Bea");
    same(await browser().post("/admin/setup", { code, method: "token", token: bea.token }));
    expect(await adminsOf(env)).toEqual([eve.userId]);
  });

  it("a live code stops working once an admin is made some other way (make-admin)", async () => {
    const code = await freshCode();
    const cli = await env.user("Cli Admin");
    await makeAdmin(env.db, cli.userId);
    const other = await env.user("Other");
    expect((await browser().post("/admin/setup", { code, method: "token", token: other.token })).text).toContain(REFUSED);
    expect(await adminsOf(env)).toEqual([cli.userId]);
  });

  it("an admin who is disabled does not count: a restart still logs a code", async () => {
    const old = await env.user("Old Admin");
    await env.db.query("UPDATE users SET is_server_admin = false");
    await env.db.query("UPDATE users SET is_server_admin = true, disabled_at = now() WHERE id = $1", [old.userId]);
    const before = logLines.length;
    await env.restart();
    expect(logLines.slice(before).filter((l) => CODE_LINE.test(l))).toHaveLength(1);
    await env.db.query("UPDATE users SET is_server_admin = false, disabled_at = NULL WHERE id = $1", [old.userId]);
  });

  /** POST the provider choice; the answer moves on to the provider by itself (CSP form-action keeps a POST from redirecting off-site). */
  async function startProvider(b: Browser, code: string): Promise<string> {
    const res = await b.post("/admin/setup", { code, method: "provider:google" });
    expect(res.status, res.text).toBe(200);
    expect(res.location).toBeUndefined();
    const to = /<meta http-equiv="refresh" content="0; url=([^"]+)">/.exec(res.text)![1]!.replaceAll("&amp;", "&");
    expect(res.text).toContain(`href="${/url=([^"]+)"/.exec(res.text)![1]}"`);
    return to;
  }

  it("provider setup stores the setup ID server-side", async () => {
    const code = await freshCode();
    const setupId = (await setupIdOf(code))!;
    issuer.reset({ sub: "sub-admin", name: "Sam Signin" });
    const b = browser();
    const sessionsBefore = Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM sessions")).rows[0]!.n);
    const authorize = await startProvider(b, code);
    expect(authorize.startsWith(issuer.url)).toBe(true);
    for (const secret of [code, setupId]) expect(authorize).not.toContain(secret);
    expect((await env.db.query<{ client_id: string; admin_setup_id: string }>("SELECT client_id, admin_setup_id FROM auth_requests WHERE admin_setup_id IS NOT NULL")).rows).toEqual([{ client_id: "thoth-admin-setup", admin_setup_id: setupId }]);
    const atProvider = await b.get(authorize);
    expect(atProvider.location!.startsWith(`${PUBLIC_URL}/auth/callback/google`)).toBe(true);
    for (const secret of [code, setupId]) expect(atProvider.location).not.toContain(secret);
    const back = await b.get(atProvider.location!);
    expect(back.status, back.text).toBe(200);
    expect(back.text).toContain("You are now this server&#39;s admin");
    const userId = (await env.db.query<{ user_id: string }>("SELECT user_id FROM identities WHERE subject = 'sub-admin'")).rows[0]!.user_id;
    expect(await adminsOf(env)).toEqual([userId]);
    expect((await auditOf(env, "admin.bootstrapped")).at(-1)).toEqual({ actor_id: userId, detail: { userId, via: "setup-code" } });
    expect((await env.db.query("SELECT 1 FROM auth_codes WHERE user_id = $1", [userId])).rowCount).toBe(0);
    expect(Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM sessions")).rows[0]!.n)).toBe(sessionsBefore);
    expect(logs().split(code).length - 1).toBe(1);
  });

  /** Nothing of a provider sign-in that lost: no identity, account or workspace for its subject. */
  const leftBehind = async (subject: string) =>
    Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM identities WHERE subject = $1", [subject])).rows[0]!.n) +
    Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM users WHERE display_name = $1", [subject])).rows[0]!.n) +
    Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM workspaces WHERE name = $1", [`${subject}'s workspace`])).rows[0]!.n);

  for (const when of ["after a password setup", "after a restart replaced the code", "after the code expired"] as const) {
    it(`a provider callback ${when} writes nothing`, async () => {
      const code = await freshCode();
      const subject = `late-${when.replaceAll(" ", "-")}`;
      issuer.reset({ sub: subject, name: subject });
      const b = browser();
      const atProvider = await b.get(await startProvider(b, code));
      if (when === "after a password setup") expect((await browser().post("/admin/setup", passwordForm(code, { username: `p${Date.now()}` }))).status).toBe(200);
      if (when === "after a restart replaced the code") await freshCode();
      if (when === "after the code expired") await env.db.query("UPDATE admin_setup_tokens SET expires_at = now() - interval '1 second'");
      const back = await b.get(atProvider.location!);
      expect(back.status).toBe(when === "after a restart replaced the code" ? 400 : 404);
      expect(back.text).not.toContain("You are now this server");
      expect(await leftBehind(subject)).toBe(0);
    });
  }

  it.runIf(TEST_DB === "postgres")("provider callback races a password setup: the provider transaction loses with nothing written", async () => {
    const code = await freshCode();
    const subject = "racing-provider";
    issuer.reset({ sub: subject, name: subject });
    const b = browser();
    const atProvider = await b.get(await startProvider(b, code));
    // Hold the grant lock; the password setup queues first, then the callback.
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const holder = env.db.tx(async (tx) => {
      await tx.query("LOCK TABLE admin_setup_tokens IN EXCLUSIVE MODE");
      locked();
      await released;
    });
    await isLocked;
    const password = browser().post("/admin/setup", passwordForm(code, { username: "racer" }));
    await waitForLockWaiters(env, 1);
    const callback = b.get(atProvider.location!);
    await waitForLockWaiters(env, 2);
    release();
    await holder;
    expect((await password).status).toBe(200);
    const back = await callback;
    expect(back.status).toBe(404);
    expect(back.text).toContain(REFUSED);
    expect(await leftBehind(subject)).toBe(0);
  });

  /** The production account deletion takes the account row first; `step` arrives behind it (the setup's lock order). */
  async function deletionFirst<T>(userId: string, step: () => Promise<T>): Promise<{ deletion: string; result: T }> {
    const actor = await env.user("Deleting operator");
    const held = await holdRow(env, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const deletion = deleteAccount(env.server.deps.db, env.server.deps.blobs, userId, actor.userId).then(
      () => "deleted",
      (error: unknown) => (error as Error).message,
    );
    await waitForLockWaiters(env, 1);
    const pending = step();
    await waitForLockWaiters(env, 2);
    await held.release();
    return { deletion: await deletion, result: await pending };
  }
  const codeUnused = async (code: string) => (await env.db.query("SELECT 1 FROM admin_setup_tokens WHERE token_hash = $1 AND used_at IS NULL", [sha256Hex(code)])).rowCount;

  it.runIf(TEST_DB === "postgres")("token setup and a deletion of that account at once: no deadlock; the deletion wins, the setup is refused", async () => {
    const code = await freshCode();
    const una = await env.user("Una");
    const { deletion, result } = await deletionFirst(una.userId, () => browser().post("/admin/setup", { code, method: "token", token: una.token }));
    expect(deletion).toBe("deleted");
    expect(result.text).toContain(REFUSED);
    expect(await adminsOf(env)).toEqual([]);
    expect(await codeUnused(code)).toBe(1);
  });

  it.runIf(TEST_DB === "postgres")("provider setup and a deletion of the linked account at once: no deadlock; the deletion wins, the setup is refused and makes no account", async () => {
    const code = await freshCode();
    const subject = "deleted-while-setting-up";
    const vera = await env.user("Vera");
    await env.db.query("INSERT INTO identities (provider, subject, user_id) VALUES ('google', $1, $2)", [subject, vera.userId]);
    issuer.reset({ sub: subject, name: subject });
    const b = browser();
    const atProvider = await b.get(await startProvider(b, code));
    const { deletion, result } = await deletionFirst(vera.userId, () => b.get(atProvider.location!));
    expect(deletion).toBe("deleted");
    expect(result.text).toContain(REFUSED);
    expect(await adminsOf(env)).toEqual([]);
    expect(await leftBehind(subject)).toBe(0);
    expect(await codeUnused(code)).toBe(1);
  });

  it("the setup budget refuses the 11th POST before any lookup, whatever the method", async () => {
    const code = await freshCode();
    const zed = await env.user("Zed");
    const users = async () => Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM users")).rows[0]!.n);
    const before = await users();
    for (let i = 0; i < 10; i++) expect((await browser().post("/admin/setup", { code: `thoth_setup_${"W".repeat(43)}`, method: "token", token: zed.token })).status).toBe(404);
    for (const form of [{ code, method: "token", token: zed.token }, passwordForm(code), { code, method: "provider:google" }, { code, method: "nothing" }]) {
      const res = await browser().post("/admin/setup", form);
      expect(res.status, form.method).toBe(429);
      expect(res.headers.get("retry-after")).toMatch(/^\d+$/);
    }
    // The code was never reached: it is unused, and no admin, account or auth request was made.
    expect(await adminsOf(env)).toEqual([]);
    expect((await env.db.query("SELECT 1 FROM admin_setup_tokens WHERE token_hash = $1 AND used_at IS NULL", [sha256Hex(code)])).rowCount).toBe(1);
    expect((await env.db.query("SELECT 1 FROM auth_requests WHERE admin_setup_id = $1", [await setupIdOf(code)])).rowCount).toBe(0);
    expect(await users()).toBe(before);
  });

  it("page GETs count as form starts: the 61st from one IP in 15 minutes is 429 (review M1)", async () => {
    await freshCode();
    for (let i = 0; i < 60; i++) expect((await browser().get("/admin/setup")).status).toBe(200);
    const limited = await browser().get("/admin/setup");
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(limited.text).not.toContain('name="code"');
  });

  it("16 KiB: two passwords at rule 14's limit fit; a larger body is 413", async () => {
    const code = await freshCode();
    // 256 distinct 4-byte code points: 3,072 bytes each once percent-encoded.
    const long = Array.from({ length: 256 }, (_, i) => String.fromCodePoint(0x1f300 + i)).join("");
    const body = new URLSearchParams(passwordForm(code, { password: long, username: "longpass" })).toString();
    expect(body.length).toBeGreaterThan(6144);
    expect(body.length).toBeLessThanOrEqual(16_384);
    const ok = await browser().request("POST", "/admin/setup", { headers: { origin: PUBLIC_URL, "content-type": "application/x-www-form-urlencoded" }, body });
    expect(ok.status, ok.text.slice(0, 300)).toBe(200);
    expect(await adminsOf(env)).toHaveLength(1);
    const big = `code=${code}&method=token&pad=${"x".repeat(16_385 - `code=${code}&method=token&pad=`.length)}`;
    expect(big.length).toBe(16_385);
    expect((await browser().request("POST", "/admin/setup", { headers: { origin: PUBLIC_URL, "content-type": "application/x-www-form-urlencoded" }, body: big })).status).toBe(413);
  });

  it("transport: the password path needs an exact Origin; a LAN Host gets the HTTPS page", async () => {
    const code = await freshCode();
    // sameOrigin() takes Fetch Metadata for `Origin: null`; rule 4's exactOrigin never does.
    const loose = await browser().post("/admin/setup", passwordForm(code, { username: "loose" }), { origin: "null", "sec-fetch-site": "same-origin" });
    expect(loose.text).toContain(REFUSED);
    expect(await adminsOf(env)).toEqual([]);
    const lan = await new Promise<{ status: number; text: string }>((done, fail) => {
      const req = httpRequest(`${env.url}/admin/setup`, { method: "POST", headers: { host: "192.168.1.20:8080", origin: "http://192.168.1.20:8080", "content-type": "application/x-www-form-urlencoded" } }, (res) => {
        let text = "";
        res.on("data", (c: Buffer) => (text += c.toString()));
        res.on("end", () => done({ status: res.statusCode ?? 0, text }));
      });
      req.on("error", fail);
      req.end(new URLSearchParams(passwordForm(code, { username: "lan" })).toString());
    });
    expect(lan.status).toBe(403);
    expect(lan.text).toContain("needs HTTPS");
    expect(await adminsOf(env)).toEqual([]);
  });

  /** A raw request with any Host (fetch cannot set it). */
  const raw = (method: string, headers: Record<string, string>, body?: string) =>
    new Promise<{ status: number; text: string }>((done, fail) => {
      const req = httpRequest(`${env.url}/admin/setup`, { method, headers }, (res) => {
        let text = "";
        res.on("data", (c: Buffer) => (text += c.toString()));
        res.on("end", () => done({ status: res.statusCode ?? 0, text }));
      });
      req.on("error", fail);
      req.end(body);
    });

  it("behind a trusted proxy: X-Forwarded-Proto https and a rewritten backend Host; the page shows and setup succeeds (review I3)", async () => {
    const code = await freshCode();
    const holder = await env.user("Proxied holder");
    // What nginx sends with `proxy_set_header Host thoth-server:8080`: the browser's address is only in Origin.
    const proxied = { host: "thoth-server:8080", "x-forwarded-proto": "https", "x-real-ip": "203.0.113.7" };
    const page = await raw("GET", proxied);
    expect(page.status).toBe(200);
    expect(page.text).toContain('name="code"');
    const done = await raw("POST", { ...proxied, origin: PUBLIC_URL, "content-type": "application/x-www-form-urlencoded" }, new URLSearchParams({ code, method: "token", token: holder.token }).toString());
    expect(done.status, done.text).toBe(200);
    expect(await adminsOf(env)).toEqual([holder.userId]);
  });

  it("every setup POST needs an exact Origin: the token path refuses a missing or null one, Fetch Metadata or not (review I3)", async () => {
    const code = await freshCode();
    const holder = await env.user("Token holder");
    for (const headers of [{ origin: "null", "sec-fetch-site": "same-origin" }, { "sec-fetch-site": "same-origin" }, { origin: env.url }]) {
      const res = await browser().post("/admin/setup", { code, method: "token", token: holder.token }, headers);
      expect(res.text).toContain(REFUSED);
    }
    expect(await adminsOf(env)).toEqual([]);
    // PUBLIC_URL's origin, as the browser sends it, still works.
    expect((await browser().post("/admin/setup", { code, method: "token", token: holder.token })).status).toBe(200);
    expect(await adminsOf(env)).toEqual([holder.userId]);
  });

  it("maintenance removes setup codes used or expired more than a day ago", async () => {
    await freshCode();
    const { runMaintenance } = await import("../src/maintenance.ts");
    await env.db.query("INSERT INTO admin_setup_tokens (id, token_hash, expires_at, used_at) VALUES ('ast_old', $1, now() - interval '3 days', now() - interval '2 days'), ('ast_exp', $2, now() - interval '2 days', NULL)", ["a".repeat(64), "b".repeat(64)]);
    const result = await runMaintenance(env.db, { revisionRetentionDays: undefined, blobs: env.server.deps.blobs });
    expect(result.adminSetupLinksDeleted).toBeGreaterThanOrEqual(2);
    expect((await env.db.query("SELECT 1 FROM admin_setup_tokens WHERE id IN ('ast_old', 'ast_exp')")).rowCount).toBe(0);
  });
});

describe("the setup page without PUBLIC_URL or sign-in providers", () => {
  let env: TestEnv;
  const logLines: string[] = [];
  beforeAll(async () => {
    env = await startTestEnv({ startOptions: { logStream: { write: (line: string) => void logLines.push(line) } }, env: { PASSWORD_SIGNIN: "on" }, configure: (c) => void (c.logLevel = "info") });
  });
  afterAll(() => env.close());

  it("names the listen address; a password admin is made from this machine at the address the browser reached", async () => {
    const [, code, url] = CODE_LINE.exec(logLines.find((l) => CODE_LINE.test(l))!)!;
    expect(url).toBe(env.url);
    const b = new Browser(() => env, env.url);
    const page = await b.get("/admin/setup");
    expect(page.text).toContain("Create a username and password");
    expect(page.text).not.toContain("provider:");
    expect((await b.post("/admin/setup", passwordForm(code!), { origin: "http://evil.example:1234" })).status).toBe(404);
    expect((await b.post("/admin/setup", passwordForm(code!))).status).toBe(200);
    expect((await env.db.query("SELECT 1 FROM password_credentials WHERE username = 'pat'")).rowCount).toBe(1);
  });
});

describe("an https PUBLIC_URL with TRUST_PROXY off (review I3)", () => {
  let env: TestEnv;
  const logLines: string[] = [];
  beforeAll(async () => {
    env = await startTestEnv({ startOptions: { logStream: { write: (line: string) => void logLines.push(line) } }, env: { ADMIN_PAGE: "on", PASSWORD_SIGNIN: "on", PUBLIC_URL }, configure: (c) => void (c.logLevel = "info") });
  });
  afterAll(() => env.close());

  /** A raw request with any Host (fetch cannot set it). */
  const raw = (method: string, headers: Record<string, string>, body?: string) =>
    new Promise<{ status: number; text: string }>((done, fail) => {
      const req = httpRequest(`${env.url}/admin/setup`, { method, headers }, (res) => {
        let text = "";
        res.on("data", (c: Buffer) => (text += c.toString()));
        res.on("end", () => done({ status: res.statusCode ?? 0, text }));
      });
      req.on("error", fail);
      req.end(body);
    });

  it("the page needs trusted TLS evidence: a Host naming the https PUBLIC_URL over plain HTTP gets the HTTPS page (review I3)", async () => {
    const code = CODE_LINE.exec(logLines.find((l) => CODE_LINE.test(l))!)![1]!;
    // TRUST_PROXY is off here, so neither the Host nor an X-Forwarded-Proto header proves the browser used TLS.
    for (const headers of [{ host: "api.thoth.test" }, { host: "api.thoth.test", "x-forwarded-proto": "https" }]) {
      const page = await raw("GET", headers);
      expect(page.status).toBe(403);
      expect(page.text).toContain("needs HTTPS");
      expect(page.text).not.toContain('name="code"');
      const posted = await raw("POST", { ...headers, origin: PUBLIC_URL, "content-type": "application/x-www-form-urlencoded" }, new URLSearchParams({ code, method: "token", token: "x".repeat(40) }).toString());
      expect(posted.status).toBe(403);
    }
    expect(await adminsOf(env)).toEqual([]);
  });

  it("a direct loopback GET gets the HTTPS page: its form would post from an origin that is not PUBLIC_URL's", async () => {
    const page = await new Browser(() => env, env.url).get("/admin/setup");
    expect(page.status).toBe(403);
    expect(page.text).toContain("needs HTTPS");
    expect(page.text).not.toContain('name="code"');
    // Nobody is left with only "needs HTTPS": the page names the setting and the two ways around it.
    for (const way of ["<code>TRUST_PROXY=true</code>", "<code>ADMIN_PASSWORD</code>", "<code>node src/cli.ts make-admin</code>"]) expect(page.text).toContain(way);
  });
});

describe("the setup page with password sign-in off (review I3)", () => {
  let env: TestEnv;
  const logLines: string[] = [];
  beforeAll(async () => {
    env = await startTestEnv({ startOptions: { logStream: { write: (line: string) => void logLines.push(line) } }, env: { ADMIN_PAGE: "on", PASSWORD_SIGNIN: "off" }, configure: (c) => void (c.logLevel = "info") });
  });
  afterAll(() => env.close());

  it("the token path still needs the exact Origin of the address the browser reached", async () => {
    const code = CODE_LINE.exec(logLines.find((l) => CODE_LINE.test(l))!)![1]!;
    const holder = await env.user("Token holder");
    const b = new Browser(() => env, env.url);
    expect((await b.get("/admin/setup")).text).toContain('name="code"');
    for (const headers of [{ origin: "null", "sec-fetch-site": "same-origin" }, { "sec-fetch-site": "same-origin" }, { origin: "http://evil.example:1234" }]) {
      expect((await b.post("/admin/setup", { code, method: "token", token: holder.token }, headers)).text).toContain(REFUSED);
    }
    expect(await adminsOf(env)).toEqual([]);
    expect((await b.post("/admin/setup", { code, method: "token", token: holder.token })).status).toBe(200);
    expect(await adminsOf(env)).toEqual([holder.userId]);
  });
});

describe("the start log names the right path (ADR-0067 rule 21)", () => {
  const start = async (env: Record<string, string>, before?: (e: TestEnv) => Promise<void>) => {
    const logLines: string[] = [];
    const e = await startTestEnv({ startOptions: { logStream: { write: (line: string) => void logLines.push(line) } }, env, configure: (c) => void (c.logLevel = "warn") });
    if (before) {
      await before(e);
      logLines.length = 0;
      await e.restart();
    }
    return { e, messages: logLines.map((l) => (JSON.parse(l) as { msg: string }).msg) };
  };

  it("no admin and no ADMIN_PASSWORD; created from it; ignored; password sign-in off", async () => {
    const plain = await start({ PASSWORD_SIGNIN: "on" });
    try {
      expect(plain.messages).toEqual([expect.stringMatching(new RegExp(`^admin setup code \\(single use, 1 hour\\): thoth_setup_[A-Za-z0-9_-]{43}\\. Open ${plain.e.url.replaceAll(".", "\\.")}/admin/setup and enter it\\.$`))]);
    } finally {
      await plain.e.close();
    }
    const created = await start({ PASSWORD_SIGNIN: "on", ADMIN_PASSWORD: GOOD, ADMIN_USERNAME: "Root" });
    try {
      expect(created.messages).toEqual(['Created the admin account "root" from ADMIN_PASSWORD. Sign in to set its password, then remove ADMIN_PASSWORD from your env file and run "docker compose up -d".']);
    } finally {
      await created.e.close();
    }
    const ignored = await start({ PASSWORD_SIGNIN: "on", ADMIN_PASSWORD: GOOD }, async (e) => {
      const someone = await e.user("Someone");
      await makeAdmin(e.db, someone.userId);
    });
    try {
      expect(ignored.messages).toEqual(["ADMIN_PASSWORD is ignored: an admin exists. Remove it."]);
    } finally {
      await ignored.e.close();
    }
    const off = await start({ PASSWORD_SIGNIN: "off", PUBLIC_URL });
    try {
      expect(off.messages).toEqual([expect.stringMatching(/^admin setup code \(single use, 1 hour\): thoth_setup_[A-Za-z0-9_-]{43}\. Open https:\/\/api\.thoth\.test\/admin\/setup and enter it\.$/)]);
    } finally {
      await off.e.close();
    }
  });
});
