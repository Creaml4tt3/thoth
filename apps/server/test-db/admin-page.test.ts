/**
 * The server admin page (ADR-0065 step 4) on PostgreSQL and on PGlite (THOTH_TEST_DB=pglite): migration 023, signing in
 * (pasted token or the broker), the admin session, strict headers, CSRF and Origin on every POST, each section, the
 * audit trail, last-admin and self protections, the token shown once, stored limits and their sources, disabled accounts,
 * and that no page content ever reaches an admin response.
 */
import { request as httpRequest } from "node:http";
import { gunzipSync } from "node:zlib";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AdminError, makeAdmin, removeAdmin, setDisabled, storeToken } from "../src/admin.ts";
import { generateToken } from "../src/auth.ts";
import { verifyPassword } from "../src/password.ts";
import { hit } from "../src/ratelimit.ts";
import { startFakeIssuer, type FakeIssuer } from "./fakes.ts";
import { startTestEnv, TEST_DB, type TestEnv, type TestPrincipal } from "./helpers.ts";
import { createPage, uploadAttachment } from "./support.ts";
import { holdRow, waitForLockWaiters } from "./password-support.ts";

const sha256Hex = (v: string) => createHash("sha256").update(v).digest("hex");
const PUBLIC_URL = "https://api.thoth.test";
const COOKIE = "__Secure-thoth_admin";
const SECTIONS = ["/admin", "/admin/users", "/admin/workspaces", "/admin/tokens", "/admin/limits", "/admin/feedback", "/admin/maintenance", "/admin/backup"];
const HEADERS = {
  "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  "cache-control": "no-store",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
};

const auditOf = async (env: TestEnv, action: string) => (await env.db.query<{ actor_id: string | null; workspace_id: string | null; detail: Record<string, unknown> }>("SELECT actor_id, workspace_id, detail FROM audit_events WHERE action = $1 ORDER BY id", [action])).rows;
const lastAudit = async (env: TestEnv, action: string) => (await auditOf(env, action)).at(-1);
const count = async (env: TestEnv, sql: string, values: unknown[] = []) => Number((await env.db.query<{ n: string | number }>(sql, values)).rows[0]!.n);
const dumpAll = async (env: TestEnv) => {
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
  setCookies: string[];
}

/** A browser that maps PUBLIC_URL onto the server's real address and keeps a cookie jar for it. */
class Browser {
  readonly cookies = new Map<string, string>();
  csrf = "";
  private readonly env: () => TestEnv;
  constructor(env: () => TestEnv) {
    this.env = env;
  }
  get(url: string, headers: Record<string, string> = {}) {
    return this.request("GET", url, { headers });
  }
  /** A form POST from this origin; the page's CSRF value is added unless `form.csrf` is given. */
  post(url: string, form: Record<string, string> = {}, headers: Record<string, string> = { origin: PUBLIC_URL }) {
    return this.request("POST", url, { headers: { "content-type": "application/x-www-form-urlencoded", ...headers }, body: new URLSearchParams({ csrf: this.csrf, ...form }).toString() });
  }
  async request(method: string, url: string, init: { headers?: Record<string, string>; body?: string } = {}): Promise<Page> {
    const base = this.env().url;
    const target = url.startsWith(PUBLIC_URL) ? base + url.slice(PUBLIC_URL.length) : url.startsWith("/") ? base + url : url;
    const ours = target.startsWith(base);
    const cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join("; ");
    const res = await fetch(target, { method, redirect: "manual", headers: { accept: "text/html", ...(cookie && ours ? { cookie } : {}), ...(init.headers ?? {}) }, ...(init.body === undefined ? {} : { body: init.body }) });
    const setCookies = res.headers.getSetCookie();
    if (ours) {
      for (const line of setCookies) {
        const [pair] = line.split(";");
        const at = pair!.indexOf("=");
        if (/Max-Age=0/i.test(line) || pair!.slice(at + 1) === "") this.cookies.delete(pair!.slice(0, at));
        else this.cookies.set(pair!.slice(0, at), pair!.slice(at + 1));
      }
    }
    const text = await res.text();
    const csrf = /name="csrf" value="([0-9a-f]{64})"/.exec(text);
    if (csrf) this.csrf = csrf[1]!;
    return { status: res.status, headers: res.headers, text, location: res.headers.get("location") ?? undefined, setCookies };
  }
  /** Signs in with a pasted token and loads the overview (and its CSRF value). */
  async signIn(token: string): Promise<Page> {
    await this.get("/admin");
    const res = await this.post("/admin/sign-in", { token });
    expect(res.status, res.text).toBe(303);
    expect(res.location).toBe("/admin");
    const page = await this.get("/admin");
    expect(page.status).toBe(200);
    return page;
  }
}

describe("ADMIN_PAGE=off", () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await startTestEnv({ env: { ADMIN_PAGE: "off" } });
  });
  afterAll(() => env.close());

  it("every /admin address is the plain 404 of an unknown route", async () => {
    expect(env.config.adminPage).toBe(false);
    const admin = await env.user("Ada");
    await makeAdmin(env.db, admin.userId);
    for (const [method, path] of [["GET", "/admin"], ["GET", "/admin/users"], ["GET", "/admin/limits"], ["POST", "/admin/sign-in"], ["POST", "/admin/maintenance"], ["GET", "/admin/sign-in?provider=google"]] as const) {
      const res = await fetch(`${env.url}${path}`, { method, headers: { origin: env.url, "content-type": "application/x-www-form-urlencoded" }, ...(method === "POST" ? { body: `token=${admin.token}` } : {}) });
      expect([res.status, res.headers.get("content-type")?.split(";")[0], res.headers.get("set-cookie")], path).toEqual([404, "application/problem+json", null]);
      expect(res.headers.get("content-security-policy")).toBeNull();
    }
    expect(await count(env, "SELECT count(*) AS n FROM admin_sessions")).toBe(0);
  });

  it("migration 023: users.disabled_at and admin_sessions (only a SHA-256 per row)", async () => {
    const columns = await env.db.query<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>(
      `SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
        WHERE (table_name = 'users' AND column_name = 'disabled_at') OR table_name = 'admin_sessions' ORDER BY table_name, ordinal_position`,
    );
    expect(columns.rows.map((c) => [c.table_name, c.column_name, c.data_type, c.is_nullable])).toEqual([
      ["admin_sessions", "session_hash", "text", "NO"],
      ["admin_sessions", "user_id", "text", "NO"],
      ["admin_sessions", "created_at", "timestamp with time zone", "NO"],
      ["admin_sessions", "expires_at", "timestamp with time zone", "NO"],
      ["admin_sessions", "flash", "text", "YES"],
      ["users", "disabled_at", "timestamp with time zone", "YES"],
    ]);
    const user = await env.user("Bea");
    await expect(env.db.query("INSERT INTO admin_sessions (session_hash, user_id, expires_at) VALUES ('not-a-hash', $1, now())", [user.userId])).rejects.toThrow();
  });

  it("a disabled account's personal access token stops working, and works again once enabled", async () => {
    const ada = await env.user("Disabled Ada");
    expect((await env.api(ada, "GET", "/me")).status).toBe(200);
    expect(await setDisabled(env.db, ada.userId, true)).toBe(true);
    expect((await env.api(ada, "GET", "/me")).status).toBe(401);
    expect(await env.server.deps.authenticator.revalidate!({ id: ada.userId, displayName: "x", credentialId: ada.tokenId })).toBe(false);
    expect(await setDisabled(env.db, ada.userId, false)).toBe(true);
    expect((await env.api(ada, "GET", "/me")).status).toBe(200);
    expect((await auditOf(env, "user.disabled")).at(-1)).toEqual({ actor_id: null, workspace_id: null, detail: { userId: ada.userId } });
  });

  it("the last admin cannot be disabled, also without an actor", async () => {
    await env.db.query("UPDATE users SET is_server_admin = false");
    const solo = await env.user("Solo");
    await makeAdmin(env.db, solo.userId);
    await expect(setDisabled(env.db, solo.userId, true)).rejects.toThrow(new AdminError("the last server admin cannot be disabled"));
  });
});

describe("the admin page (ADMIN_PAGE=on)", () => {
  let env: TestEnv;
  let issuer: FakeIssuer;
  let admin: TestPrincipal;
  const logLines: string[] = [];
  const logs = () => logLines.join("\n");

  beforeAll(async () => {
    issuer = await startFakeIssuer();
    env = await startTestEnv({
      startOptions: { logStream: { write: (line: string) => void logLines.push(line) } },
      env: { ADMIN_PAGE: "on", PASSWORD_SIGNIN: "on", PUBLIC_URL, OIDC_GOOGLE_CLIENT_ID: issuer.clientId, OIDC_GOOGLE_CLIENT_SECRET: issuer.clientSecret, MAX_PAGES_PER_WORKSPACE: "50" },
      configure: (c) => {
        c.logLevel = "info";
        for (const p of c.signIn!.providers) if (p.kind === "oidc") p.issuer = issuer.url;
      },
    });
    admin = await env.user("Ada Admin");
    await makeAdmin(env.db, admin.userId);
  });
  afterAll(async () => {
    await env?.close();
    await issuer?.close();
  });
  beforeEach(() => issuer.reset());

  const browser = () => new Browser(() => env);
  /** A browser that has loaded the sign-in form (its CSRF cookie and value). */
  const atForm = async () => {
    const b = browser();
    await b.get("/admin");
    return b;
  };
  const signedIn = async (who: TestPrincipal = admin) => {
    const b = browser();
    await b.signIn(who.token);
    return b;
  };

  it("without a session /admin is the sign-in page (providers and the token form); the sections send the browser there", async () => {
    const res = await browser().get("/admin");
    expect(res.status).toBe(200);
    expect(res.text).toContain('href="/admin/sign-in?provider=google"');
    expect(res.text).toContain("Sign in with Google");
    expect(res.text).toContain('<form method="post" action="/admin/sign-in">');
    expect(res.text).not.toContain('class="admin-nav"');
    for (const [name, value] of Object.entries(HEADERS)) expect(res.headers.get(name), name).toBe(value);
    const users = await browser().get("/admin/users");
    expect([users.status, users.location]).toEqual([303, "/admin"]);
  });

  it("a pasted admin token opens a session: random cookie (HttpOnly, SameSite=Strict, Path=/admin, Secure), only its SHA-256 stored, for an hour", async () => {
    const b = await atForm();
    const res = await b.post("/admin/sign-in", { token: admin.token });
    expect([res.status, res.location]).toEqual([303, "/admin"]);
    // The session cookie, and the sign-in form's cookie cleared.
    expect(res.setCookies).toHaveLength(2);
    expect(res.setCookies[1]).toMatch(/^__Secure-thoth_admin_signin=; Max-Age=0;/);
    const match = new RegExp(`^${COOKIE}=([A-Za-z0-9_-]{43}); Max-Age=3600; Path=/admin; HttpOnly; SameSite=Strict; Secure$`).exec(res.setCookies[0]!);
    expect(match, res.setCookies[0]).not.toBeNull();
    const value = match![1]!;
    const rows = (await env.db.query<{ session_hash: string; user_id: string; ttl: number }>("SELECT session_hash, user_id, extract(epoch FROM expires_at - created_at)::int AS ttl FROM admin_sessions WHERE session_hash = $1", [sha256Hex(value)])).rows;
    expect(rows).toEqual([{ session_hash: sha256Hex(value), user_id: admin.userId, ttl: 3600 }]);
    expect(await dumpAll(env)).not.toContain(value);
    expect(await dumpAll(env)).not.toContain(admin.token);
    expect(await lastAudit(env, "admin.signed_in")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { via: "token" } });
    const overview = await b.get("/admin");
    expect(overview.text).toContain('aria-current="page">Overview');
    expect(logs()).not.toContain(value);
    expect(logs()).not.toContain(admin.token);
  });

  it("a non-admin's token is 403 with no session; a bad or disabled admin's token is refused at the form", async () => {
    const bea = await env.user("Bea Plain");
    const before = await count(env, "SELECT count(*) AS n FROM admin_sessions");
    const refused = await (await atForm()).post("/admin/sign-in", { token: bea.token });
    expect(refused.status).toBe(403);
    expect(refused.setCookies).toEqual([]);
    expect(refused.text).toContain("This account is not a server admin");
    for (const [name, value] of Object.entries(HEADERS)) expect(refused.headers.get(name), name).toBe(value);

    const bad = await (await atForm()).post("/admin/sign-in", { token: "thoth_pat_not-a-real-token-at-all" });
    expect(bad.status).toBe(401);
    expect(bad.text).toContain('aria-describedby="token-error token-hint"');
    expect(bad.text).toContain('id="token-error"');

    const cy = await env.user("Cy Disabled Admin");
    await makeAdmin(env.db, cy.userId);
    const session = await signedIn(cy);
    await env.db.query("UPDATE users SET disabled_at = now() WHERE id = $1", [cy.userId]);
    // Every request re-checks the account: the open session stops at once.
    expect((await session.get("/admin/users")).status).toBe(303);
    expect((await (await atForm()).post("/admin/sign-in", { token: cy.token })).status).toBe(401);
    // A wrong Origin never reaches the lookup.
    expect((await (await atForm()).post("/admin/sign-in", { token: admin.token }, { origin: "https://evil.example" })).status).toBe(403);
    // ADR-0065 rule 2: the token form carries a CSRF value too; without the form's cookie, or with a wrong value, 403.
    expect((await browser().post("/admin/sign-in", { token: admin.token })).status).toBe(403);
    expect((await (await atForm()).post("/admin/sign-in", { token: admin.token, csrf: "0".repeat(64) })).status).toBe(403);
    expect(await count(env, "SELECT count(*) AS n FROM admin_sessions")).toBe(before + 1);
  });

  it("signing in through the broker: a non-admin is 403; an admin gets a session and no code or sign-in session", async () => {
    issuer.reset({ sub: "sub-page-admin", name: "Pat Provider" });
    const sessionsBefore = await count(env, "SELECT count(*) AS n FROM sessions");
    const b = browser();
    expect((await b.get("/admin/sign-in?provider=nope")).status).toBe(404);
    const flow = async () => {
      const start = await b.get("/admin/sign-in?provider=google");
      expect(start.status, start.text).toBe(302);
      const atProvider = await b.get(start.location!);
      expect(atProvider.location!.startsWith(`${PUBLIC_URL}/auth/callback/google`)).toBe(true);
      return b.get(atProvider.location!);
    };
    const first = await flow();
    expect(first.status, first.text).toBe(403);
    expect(first.text).toContain("This account is not a server admin");
    const userId = (await env.db.query<{ user_id: string }>("SELECT user_id FROM identities WHERE subject = 'sub-page-admin'")).rows[0]!.user_id;
    expect((await env.db.query<{ client_id: string }>("SELECT DISTINCT client_id FROM auth_requests WHERE client_id = 'thoth-admin'")).rows).toEqual([{ client_id: "thoth-admin" }]);

    await makeAdmin(env.db, userId);
    issuer.reset({ sub: "sub-page-admin", name: "Pat Provider" });
    const back = await flow();
    expect(back.status, back.text).toBe(200);
    // SameSite=Strict: a same-site refresh, which sends the new cookie, instead of a cross-site redirect, which would not.
    expect(back.text).toContain('<meta http-equiv="refresh" content="0; url=/admin">');
    expect(back.setCookies.some((c) => c.startsWith(`${COOKIE}=`))).toBe(true);
    for (const [name, value] of Object.entries(HEADERS)) expect(back.headers.get(name), name).toBe(value);
    const overview = await b.get("/admin");
    expect(overview.text).toContain("Pat Provider");
    expect(await lastAudit(env, "admin.signed_in")).toEqual({ actor_id: userId, workspace_id: null, detail: { via: "provider" } });
    expect(await count(env, "SELECT count(*) AS n FROM auth_codes WHERE user_id = $1", [userId])).toBe(0);
    expect(await count(env, "SELECT count(*) AS n FROM sessions")).toBe(sessionsBefore);

    // A disabled account is refused at sign-in.
    await env.db.query("UPDATE users SET disabled_at = now() WHERE id = $1", [userId]);
    issuer.reset({ sub: "sub-page-admin", name: "Pat Provider" });
    const disabled = await flow();
    expect(disabled.status).toBe(403);
    expect(disabled.text).toContain("This account is disabled on this server.");
  });

  it("an expired session is the sign-in page again; a removed admin flag ends it; sign-out deletes the row and clears the cookie", async () => {
    const b = await signedIn();
    const value = b.cookies.get(COOKIE)!;
    await env.db.query("UPDATE admin_sessions SET expires_at = now() - interval '1 second' WHERE session_hash = $1", [sha256Hex(value)]);
    expect((await b.get("/admin")).text).toContain("Sign in to the server admin");
    expect((await b.post("/admin/users", { name: "Late" })).status).toBe(403);

    const dee = await env.user("Dee Admin");
    await makeAdmin(env.db, dee.userId);
    const d = await signedIn(dee);
    await env.db.query("UPDATE users SET is_server_admin = false WHERE id = $1", [dee.userId]);
    expect((await d.get("/admin")).text).toContain("Sign in to the server admin");
    // Removed with remove-admin, the session row goes too: granted again, the old cookie opens nothing.
    await env.db.query("UPDATE users SET is_server_admin = true WHERE id = $1", [dee.userId]);
    expect((await d.get("/admin")).text).not.toContain("Sign in to the server admin");
    await removeAdmin(env.db, dee.userId);
    await makeAdmin(env.db, dee.userId);
    expect((await d.get("/admin")).text).toContain("Sign in to the server admin");

    const c = await signedIn();
    const own = c.cookies.get(COOKIE)!;
    const out = await c.post("/admin/sign-out");
    expect([out.status, out.location]).toEqual([303, "/admin"]);
    expect(out.setCookies).toEqual([`${COOKIE}=; Max-Age=0; Path=/admin; HttpOnly; SameSite=Strict; Secure`]);
    expect(await count(env, "SELECT count(*) AS n FROM admin_sessions WHERE session_hash = $1", [sha256Hex(own)])).toBe(0);
    expect(await lastAudit(env, "admin.signed_out")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: {} });
    // The old cookie, sent again, is nothing.
    const replay = new Browser(() => env);
    replay.cookies.set(COOKIE, own);
    expect((await replay.get("/admin")).text).toContain("Sign in to the server admin");
  });

  it("every section renders with the strict headers, one h1, a skip link, labelled nav with aria-current", async () => {
    const b = await signedIn();
    for (const path of SECTIONS) {
      const res = await b.get(path);
      expect(res.status, path).toBe(200);
      // ADR-0067 rule 4: the users page holds the create and reset credential forms, so the browser must send `Origin`.
      const referrer = path === "/admin/users" ? "same-origin" : "no-referrer";
      for (const [name, value] of Object.entries({ ...HEADERS, "referrer-policy": referrer })) expect(res.headers.get(name), `${path} ${name}`).toBe(value);
      expect(res.text).toContain(`<meta name="referrer" content="${referrer}">`);
      expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
      expect(res.text.match(/<h1[ >]/g), path).toHaveLength(1);
      expect(res.text).toContain('<a class="skip" href="#main">Skip to content</a>');
      expect(res.text).toContain('<nav class="admin-nav" aria-label="Admin sections">');
      expect(res.text.match(/aria-current="page"/g), path).toHaveLength(1);
      expect(res.text).toContain(`<a href="${path}" aria-current="page">`);
      expect(res.text).toContain('role="status"');
    }
    const missing = await b.get("/admin/nothing-here");
    expect(missing.status).toBe(404);
    for (const [name, value] of Object.entries(HEADERS)) expect(missing.headers.get(name), name).toBe(value);
    const overview = await b.get("/admin");
    expect(overview.text).toContain(env.db.kind === "pglite" ? "PGlite" : "PostgreSQL");
    expect(overview.text).toContain("Google");
    expect(overview.text).not.toContain(issuer.clientId);
    expect(overview.text).not.toContain(issuer.clientSecret);
  });

  it("a POST without the CSRF value, with a wrong one, from another origin or not a form is 403 and changes nothing", async () => {
    const b = await signedIn();
    const users = () => count(env, "SELECT count(*) AS n FROM users");
    const before = await users();
    const tries: Page[] = [
      await b.request("POST", "/admin/users", { headers: { origin: PUBLIC_URL, "content-type": "application/x-www-form-urlencoded" }, body: "name=NoCsrf" }),
      await b.post("/admin/users", { name: "WrongCsrf", csrf: "0".repeat(64) }),
      await b.post("/admin/users", { name: "OtherSession", csrf: (await (async () => (await signedIn()).csrf)()) }),
      await b.post("/admin/users", { name: "EvilOrigin" }, { origin: "https://evil.example" }),
      await b.post("/admin/users", { name: "NoOrigin" }, {}),
      await b.post("/admin/users", { name: "CrossSite" }, { origin: "null", "sec-fetch-site": "cross-site" }),
      await b.request("POST", "/admin/users", { headers: { origin: PUBLIC_URL, "content-type": "text/plain" }, body: `csrf=${b.csrf}&name=Plain` }),
      await b.post("/admin/maintenance", {}, { origin: "https://evil.example" }),
      await b.post("/admin/limits/MAX_ACCOUNTS", { value: "1", csrf: "x" }),
    ];
    for (const res of tries) {
      expect(res.status).toBe(403);
      for (const [name, value] of Object.entries(HEADERS)) expect(res.headers.get(name), name).toBe(value);
    }
    expect(await users()).toBe(before);
    expect(env.server.deps.settings.saved.has("MAX_ACCOUNTS")).toBe(false);
    expect((await b.post("/admin/users", { name: "Fine" }, { origin: "null", "sec-fetch-site": "same-origin" })).status).toBe(303);
    expect(await users()).toBe(before + 1);
  });

  it("users: create, disable and enable, grant and remove admin, each audited with the admin as actor; the flash shows once", async () => {
    const b = await signedIn();
    const created = await b.post("/admin/users", { name: "Eli <New>", email: "eli@example.org" });
    expect([created.status, created.location]).toEqual([303, "/admin/users"]);
    const eli = (await env.db.query<{ id: string }>("SELECT id FROM users WHERE display_name = 'Eli <New>'")).rows[0]!.id;
    expect(await lastAudit(env, "user.created")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { userId: eli } });
    const list = await b.get("/admin/users");
    expect(list.text).toContain(`Created Eli &lt;New&gt; (${eli}).`);
    expect(list.text).not.toContain("<New>");
    expect((await b.get("/admin/users")).text).not.toContain("Created Eli");

    const refused = await b.post("/admin/users", { name: "" });
    expect(refused.status).toBe(422);
    expect(refused.text).toContain('aria-describedby="user-name-error"');

    expect((await b.post(`/admin/users/${eli}/disable`)).status).toBe(303);
    expect(await lastAudit(env, "user.disabled")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { userId: eli } });
    expect((await b.get("/admin/users")).text).toContain("Disabled Eli &lt;New&gt;.");
    expect((await b.post(`/admin/users/${eli}/enable`)).status).toBe(303);
    expect(await lastAudit(env, "user.enabled")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { userId: eli } });
    expect((await b.post(`/admin/users/${eli}/grant-admin`)).status).toBe(303);
    expect(await lastAudit(env, "admin.granted")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { userId: eli, via: "page" } });
    expect((await b.post(`/admin/users/${eli}/remove-admin`)).status).toBe(303);
    expect(await lastAudit(env, "admin.removed")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { userId: eli, via: "page" } });
    expect((await env.db.query<{ is_server_admin: boolean; disabled: boolean }>("SELECT is_server_admin, disabled_at IS NOT NULL AS disabled FROM users WHERE id = $1", [eli])).rows[0]).toEqual({ is_server_admin: false, disabled: false });
  });

  it("disabling ends the account's sign-in sessions and admin sessions, and its token stops working on the API", async () => {
    const b = await signedIn();
    const fay = await env.user("Fay");
    await makeAdmin(env.db, fay.userId);
    const faySession = await signedIn(fay);
    await env.db.query("INSERT INTO sessions (id, user_id, client_id, provider, expires_at) VALUES ('ses_fay', $1, 'thoth-desktop', 'google', now() + interval '1 day')", [fay.userId]);
    expect((await env.api(fay, "GET", "/me")).status).toBe(200);
    expect((await b.post(`/admin/users/${fay.userId}/disable`)).status).toBe(303);
    expect((await env.api(fay, "GET", "/me")).status).toBe(401);
    expect(await count(env, "SELECT count(*) AS n FROM sessions WHERE id = 'ses_fay' AND revoked_at IS NOT NULL")).toBe(1);
    expect(await count(env, "SELECT count(*) AS n FROM admin_sessions WHERE user_id = $1", [fay.userId])).toBe(0);
    expect((await faySession.get("/admin/users")).status).toBe(303);
    expect((await b.post(`/admin/users/${fay.userId}/enable`)).status).toBe(303);
    expect((await env.api(fay, "GET", "/me")).status).toBe(200);
  });

  it("self and last-admin protections, and delete only with the exact name typed", async () => {
    await env.db.query("UPDATE users SET is_server_admin = (id = $1)", [admin.userId]);
    const b = await signedIn();
    const self = await b.post(`/admin/users/${admin.userId}/disable`);
    expect(self.status).toBe(409);
    expect(self.text).toContain('role="alert"');
    expect(self.text).toContain("You cannot disable your own account.");
    expect((await b.post(`/admin/users/${admin.userId}/delete`, { confirm: "Ada Admin" })).text).toContain("You cannot delete your own account.");
    const last = await b.post(`/admin/users/${admin.userId}/remove-admin`);
    expect(last.status).toBe(409);
    expect(last.text).toContain("The last server admin cannot be removed.");
    expect((await env.db.query<{ admin: boolean; disabled: boolean }>("SELECT is_server_admin AS admin, disabled_at IS NOT NULL AS disabled FROM users WHERE id = $1", [admin.userId])).rows[0]).toEqual({ admin: true, disabled: false });

    const gus = await env.user("Gus Gone");
    const wsAlone = await env.workspace("Gus alone", { members: { [gus.userId]: "owner" } });
    const mismatch = await b.post(`/admin/users/${gus.userId}/delete`, { confirm: "gus gone" });
    expect(mismatch.status).toBe(422);
    expect(mismatch.text).toContain(`aria-describedby="delete-${gus.userId}-error"`);
    expect(mismatch.text).toContain("The name you typed does not match. Nothing was deleted.");
    expect(await count(env, "SELECT count(*) AS n FROM users WHERE id = $1", [gus.userId])).toBe(1);

    // The inactive-account rules: an account that alone owns a workspace with other members is refused.
    const hal = await env.user("Hal Shared");
    const other = await env.user("Ivy Member");
    await env.workspace("Shared one", { members: { [hal.userId]: "owner", [other.userId]: "editor" } });
    const shared = await b.post(`/admin/users/${hal.userId}/delete`, { confirm: "Hal Shared" });
    expect(shared.status).toBe(409);
    expect(shared.text).toContain("This account is the only owner of a workspace that has other members");
    expect(await count(env, "SELECT count(*) AS n FROM users WHERE id = $1", [hal.userId])).toBe(1);

    const ok = await b.post(`/admin/users/${gus.userId}/delete`, { confirm: "Gus Gone" });
    expect([ok.status, ok.location]).toEqual([303, "/admin/users"]);
    expect(await count(env, "SELECT count(*) AS n FROM users WHERE id = $1", [gus.userId])).toBe(0);
    expect(await count(env, "SELECT count(*) AS n FROM workspaces WHERE id = $1", [wsAlone])).toBe(0);
    expect(await lastAudit(env, "account.deleted")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { userId: gus.userId, reason: "admin", workspacesPurged: 1 } });
    expect((await gusApi(gus)).status).toBe(401);
  });
  const gusApi = (who: TestPrincipal) => env.api(who, "GET", "/me");

  it.runIf(TEST_DB === "postgres")("workspace delete takes the acting admin's account before the workspace, as a reset and a join do (review round 4, item 1)", async () => {
    const b = await signedIn();
    const kit = await env.user("Kit Owner");
    expect((await b.post("/admin/workspaces", { name: "Kit's team", owner: kit.userId })).status).toBe(303);
    const ws = (await env.db.query<{ workspace_id: string }>("SELECT workspace_id FROM memberships WHERE user_id = $1 AND role = 'owner'", [kit.userId])).rows[0]!.workspace_id;
    // A reset holding the admin's row: the delete waits for it before it locks the workspace, so a join can still take
    // the workspace. In the old order it held the workspace and waited here through workspaces.deleted_by.
    const held = await holdRow(env, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [admin.userId]);
    let deleted: Promise<number> | undefined;
    let free: number | string;
    try {
      deleted = b.post(`/admin/workspaces/${ws}/delete`, { confirm: "Kit's team" }).then((r) => r.status);
      await waitForLockWaiters(env, 1);
      free = await env.db.tx(async (tx) => (await tx.query("SELECT 1 FROM workspaces WHERE id = $1 FOR NO KEY UPDATE NOWAIT", [ws])).rowCount ?? 0).catch((error: unknown) => (error as { code: string }).code);
    } finally {
      await held.release();
    }
    expect(free).toBe(1);
    expect(await deleted).toBe(303);
    expect(await count(env, "SELECT count(*) AS n FROM workspaces WHERE id = $1 AND deleted_by = $2", [ws, admin.userId])).toBe(1);
  });

  it("workspaces: create with an owner, delete with the typed name (soft, restorable), restore; all audited", async () => {
    const b = await signedIn();
    const jo = await env.user("Jo Owner");
    expect((await b.post("/admin/workspaces", { name: "Jo's team", owner: "usr_nobody" })).text).toContain("No account has this user ID.");
    const created = await b.post("/admin/workspaces", { name: "Jo's team", owner: jo.userId });
    expect(created.status).toBe(303);
    const ws = (await env.db.query<{ workspace_id: string }>("SELECT workspace_id FROM memberships WHERE user_id = $1 AND role = 'owner'", [jo.userId])).rows[0]!.workspace_id;
    expect(await lastAudit(env, "workspace.created")).toEqual({ actor_id: admin.userId, workspace_id: ws, detail: { exportRestricted: false } });
    await createPage(env, jo, ws, { title: "One" });
    const list = await b.get("/admin/workspaces");
    expect(list.text).toContain("Jo&#39;s team");

    expect((await b.post(`/admin/workspaces/${ws}/delete`, { confirm: "Jo's Team" })).status).toBe(422);
    expect(await count(env, "SELECT count(*) AS n FROM workspaces WHERE id = $1 AND deleted_at IS NULL", [ws])).toBe(1);
    expect((await b.post(`/admin/workspaces/${ws}/delete`, { confirm: "Jo's team" })).status).toBe(303);
    expect((await env.db.query<{ deleted_by: string }>("SELECT deleted_by FROM workspaces WHERE id = $1 AND deleted_at IS NOT NULL", [ws])).rows).toEqual([{ deleted_by: admin.userId }]);
    expect(await lastAudit(env, "workspace.deleted")).toEqual({ actor_id: admin.userId, workspace_id: ws, detail: {} });
    expect((await env.api(jo, "GET", `/workspaces/${ws}/tree`)).status).toBe(404);
    const after = await b.get("/admin/workspaces");
    expect(after.text).toContain("Can be restored until");
    expect(after.text).toContain(`/admin/workspaces/${ws}/restore`);

    expect((await b.post(`/admin/workspaces/${ws}/restore`)).status).toBe(303);
    expect(await lastAudit(env, "workspace.restored")).toEqual({ actor_id: admin.userId, workspace_id: ws, detail: {} });
    expect((await env.api(jo, "GET", `/workspaces/${ws}/tree`)).status).toBe(200);
    expect((await b.post(`/admin/workspaces/${ws}/restore`)).status).toBe(404);
  });

  it("tokens: a new token is shown once in the POST's answer, works, and is never shown, stored or logged again; revoke", async () => {
    const b = await signedIn();
    const kim = await env.user("Kim Tokens");
    const res = await b.post("/admin/tokens", { user: kim.userId, label: "laptop", days: "30" });
    expect(res.status).toBe(201);
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.location).toBeUndefined();
    const token = /value="(thoth_pat_[A-Za-z0-9_-]{43})"/.exec(res.text)![1]!;
    expect(res.text).toContain('data-copy="new-token"');
    // ADR-0065 rule 3: made for another account, the token is warned about before and where it is shown.
    expect(res.text).toContain(`This token belongs to account ${kim.userId}.`);
    expect((await b.get("/admin/tokens")).text).toContain('id="token-warning"');
    const tokenId = (await env.db.query<{ id: string; ttl: number }>("SELECT id FROM access_tokens WHERE user_id = $1 AND label = 'laptop'", [kim.userId])).rows[0]!.id;
    expect(await lastAudit(env, "token.created")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { tokenId, userId: kim.userId } });
    expect((await env.api({ userId: kim.userId, token, tokenId, headers: { authorization: `Bearer ${token}` } }, "GET", "/me")).status).toBe(200);

    const later = await b.get("/admin/tokens");
    expect(later.text).toContain(tokenId);
    expect(later.text).not.toContain(token);
    expect(later.text).not.toContain(sha256Hex(token));
    for (const path of SECTIONS) expect((await b.get(path)).text, path).not.toContain(token);
    expect(await dumpAll(env)).not.toContain(token);
    expect(logs()).not.toContain(token);

    expect((await b.post("/admin/tokens", { user: kim.userId, days: "0" })).text).toContain("Enter a whole number from 1 to 3650");
    expect((await b.post(`/admin/tokens/${tokenId}/revoke`)).status).toBe(303);
    expect(await lastAudit(env, "token.revoked")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { tokenId } });
    expect((await env.api({ userId: kim.userId, token, tokenId, headers: { authorization: `Bearer ${token}` } }, "GET", "/me")).status).toBe(401);
    expect((await b.post(`/admin/tokens/${tokenId}/revoke`)).status).toBe(404);
    // An admin's own token: no warning about another account.
    expect((await b.post("/admin/tokens", { user: admin.userId, label: "own" })).text).not.toContain("This token belongs to account");
  });

  // ------------------------------------------------------------------ ADR-0067 rules 7, 9 and 10

  const credentialOf = async (username: string) =>
    (await env.db.query<{ user_id: string; hash: string; version: number; must_change: boolean; hours: number }>(
      "SELECT user_id, hash, version::int AS version, must_change, round(extract(epoch FROM temp_expires_at - now()) / 3600)::int AS hours FROM password_credentials WHERE username = $1",
      [username],
    )).rows[0];
  const shownPassword = (text: string) => /id="new-password" type="text" readonly value="([a-z2-9]{20})"/.exec(text)?.[1];

  it("create a user with a username shows the temporary password once", async () => {
    const b = await signedIn();
    const form = await b.get("/admin/users");
    expect(form.text).toContain('id="user-username" name="username"');
    const res = await b.post("/admin/users", { name: "Bob Builder", username: " Bob ", email: "" });
    expect(res.status, res.text).toBe(201);
    expect(res.location).toBeUndefined();
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(res.headers.get("referrer-policy")).toBe("same-origin");
    const password = shownPassword(res.text)!;
    expect(password).toBeDefined();
    expect(res.text).toContain('data-copy="new-password"');
    const row = (await credentialOf("bob"))!;
    expect([row.version, row.must_change, row.hours]).toEqual([1, true, 72]);
    expect((await verifyPassword(password, row.hash)).ok).toBe(true);
    // The account's first workspace, made with it.
    expect(await count(env, "SELECT count(*) AS n FROM memberships m JOIN workspaces w ON w.id = m.workspace_id WHERE m.user_id = $1 AND m.role = 'owner' AND w.name = 'Bob Builder''s workspace'", [row.user_id])).toBe(1);
    expect(await lastAudit(env, "password.created")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { userId: row.user_id } });
    // Nowhere else: no flash, audit detail or other row, no log line, not on the next page.
    expect(await dumpAll(env)).not.toContain(password);
    expect(logs()).not.toContain(password);
    const reload = await b.get("/admin/users");
    expect(reload.text).not.toContain(password);
    expect(reload.text).toContain("username bob");

    const taken = await b.post("/admin/users", { name: "Other Bob", username: "BOB" });
    expect(taken.status).toBe(422);
    expect(taken.text).toContain("This username is taken.");
    expect(shownPassword(taken.text)).toBeUndefined();
    const bad = await b.post("/admin/users", { name: "Short", username: "ab" });
    expect(bad.status).toBe(422);
    expect(bad.text).toContain('aria-describedby="user-username-error user-username-hint"');
    expect(await count(env, "SELECT count(*) AS n FROM users WHERE display_name IN ('Other Bob', 'Short')")).toBe(0);
    // The provider is listed now that a password account exists (rule 2), on the admin sign-in page too.
    expect((await browser().get("/admin")).text).toContain('href="/admin/sign-in?provider=password"');
  });

  it("an admin's password cannot be reset from the page", async () => {
    const b = await signedIn();
    expect((await b.post("/admin/users", { name: "Dee Admin", username: "dee" })).status).toBe(201);
    const dee = (await credentialOf("dee"))!;
    const before = await b.get("/admin/users");
    expect(before.text).toContain(`action="/admin/users/${dee.user_id}/reset-password"`);
    // Rule 10: a Grant admin that commits first makes the reset (from the page loaded before it) refuse.
    await makeAdmin(env.db, dee.user_id);
    const res = await b.post(`/admin/users/${dee.user_id}/reset-password`);
    expect(res.status).toBe(409);
    expect(res.text).toContain("This account is now an admin; reset its password on the host");
    expect(shownPassword(res.text)).toBeUndefined();
    expect((await credentialOf("dee"))!.version).toBe(1);
    expect((await b.get("/admin/users")).text).not.toContain(`action="/admin/users/${dee.user_id}/reset-password"`);
    await removeAdmin(env.db, dee.user_id);
  });

  it("reset shows the token notice with the count", async () => {
    const b = await signedIn();
    expect((await b.post("/admin/users", { name: "Carl", username: "carl" })).status).toBe(201);
    const carl = (await credentialOf("carl"))!;
    for (const label of ["one", "two", "gone"]) await storeToken(env.db, generateToken(), { userId: carl.user_id, label });
    await env.db.query("UPDATE access_tokens SET revoked_at = now() WHERE user_id = $1 AND label = 'gone'", [carl.user_id]);
    const notice = "Personal access tokens of this account keep working (2 active); revoke them on the";
    expect((await b.get("/admin/users")).text).toContain(notice);
    // Rule 9: the reset clears this username's throttle counter, not the IP's.
    await hit(env.db, `pw-name:${sha256Hex("carl")}`, 10, 900);
    await hit(env.db, `pw-ip:${sha256Hex("10.1.2.3")}`, 20, 900);
    await env.db.query("INSERT INTO admin_sessions (session_hash, user_id, expires_at) VALUES ($1, $2, now() + interval '1 hour')", [sha256Hex("carl-admin-session"), carl.user_id]);

    const res = await b.post(`/admin/users/${carl.user_id}/reset-password`);
    expect(res.status, res.text).toBe(200);
    expect(res.headers.get("cache-control")).toBe("no-store");
    const password = shownPassword(res.text)!;
    expect(password).toBeDefined();
    expect(res.text).toContain(notice);
    expect(res.text).toContain('href="/admin/tokens"');
    const after = (await credentialOf("carl"))!;
    expect([after.version, after.must_change, after.hours]).toEqual([2, true, 72]);
    expect((await verifyPassword(password, after.hash)).ok).toBe(true);
    expect(await count(env, "SELECT count(*) AS n FROM rate_limits WHERE key = $1", [`pw-name:${sha256Hex("carl")}`])).toBe(0);
    expect(await count(env, "SELECT count(*) AS n FROM rate_limits WHERE key = $1", [`pw-ip:${sha256Hex("10.1.2.3")}`])).toBe(1);
    expect(await count(env, "SELECT count(*) AS n FROM admin_sessions WHERE user_id = $1", [carl.user_id])).toBe(0);
    expect(await count(env, "SELECT count(*) AS n FROM access_tokens WHERE user_id = $1 AND revoked_at IS NULL", [carl.user_id])).toBe(2);
    expect(await lastAudit(env, "password.reset")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { userId: carl.user_id } });
    expect(await dumpAll(env)).not.toContain(password);
    expect(logs()).not.toContain(password);
    expect((await b.get("/admin/users")).text).not.toContain(password);
  });

  it("admin POSTs need an exact Origin", async () => {
    const b = await signedIn();
    expect((await b.post("/admin/users", { name: "Eve", username: "eve" })).status).toBe(201);
    const eve = (await credentialOf("eve"))!;
    // sameOrigin() would take these; rule 4's exactOrigin never reads Fetch Metadata.
    const loose = { origin: "null", "sec-fetch-site": "same-origin" };
    expect((await b.post("/admin/users", { name: "Fred", username: "fred" }, loose)).status).toBe(403);
    expect((await b.post("/admin/users", { name: "Fred", username: "fred" }, { "sec-fetch-site": "same-origin" })).status).toBe(403);
    expect((await b.post(`/admin/users/${eve.user_id}/reset-password`, {}, loose)).status).toBe(403);
    expect(await credentialOf("fred")).toBeUndefined();
    expect((await credentialOf("eve"))!.version).toBe(1);
    // Only credential form pages send same-origin; the others keep no-referrer, so their POSTs still pass sameOrigin().
    expect((await b.get("/admin/users")).headers.get("referrer-policy")).toBe("same-origin");
    for (const path of ["/admin", "/admin/tokens", "/admin/limits"]) expect((await b.get(path)).headers.get("referrer-policy"), path).toBe("no-referrer");
  });

  it("limits: every stored setting with its source; save refuses a bad value with the parser's message; save and reset apply at once", async () => {
    const b = await signedIn();
    const page = await b.get("/admin/limits");
    const rowOf = (text: string, key: string) => text.slice(text.indexOf(`<code class="admin-id">${key}</code>`), text.indexOf("</tr>", text.indexOf(`<code class="admin-id">${key}</code>`)));
    expect(rowOf(page.text, "MAX_PAGES_PER_WORKSPACE")).toContain("source-env");
    expect(rowOf(page.text, "MAX_PAGES_PER_WORKSPACE")).toContain(">50<");
    expect(rowOf(page.text, "MAX_ACCOUNTS")).toContain("source-none");
    expect(rowOf(page.text, "MAX_ACCOUNTS")).toContain("Unlimited");
    expect(rowOf(page.text, "MAX_MARKDOWN_BYTES")).toContain("1 MiB");
    expect(rowOf(page.text, "FEEDBACK")).toContain("On");
    for (const group of ["Sizes", "Quotas", "Rate limits", "Share links", "Invite links", "Switches"]) expect(page.text).toContain(`>${group}</h2>`);
    // Only stored settings: never an env-only value or a secret.
    expect(page.text).not.toContain(issuer.clientSecret);
    expect(page.text).not.toContain(env.config.databaseUrl);
    expect(page.text).not.toContain("DATABASE_URL");

    const bad = await b.post("/admin/limits/MAX_PAGES_PER_WORKSPACE", { value: "lots" });
    expect(bad.status).toBe(422);
    expect(bad.text).toContain("MAX_PAGES_PER_WORKSPACE must be an integer between 1 and 100000000, or &quot;unlimited&quot;");
    expect(bad.text).toContain('aria-describedby="limit-MAX_PAGES_PER_WORKSPACE-error"');
    expect(env.server.deps.settings.saved.has("MAX_PAGES_PER_WORKSPACE")).toBe(false);
    expect((await b.post("/admin/limits/NOT_A_SETTING", { value: "1" })).status).toBe(404);

    expect((await b.post("/admin/limits/MAX_PAGES_PER_WORKSPACE", { value: "7" })).status).toBe(303);
    expect((await env.api(null, "GET", "/capabilities")).json.limits.maxPagesPerWorkspace).toBe(7);
    expect(await lastAudit(env, "setting.saved")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { key: "MAX_PAGES_PER_WORKSPACE", value: "7" } });
    const saved = await b.get("/admin/limits");
    expect(rowOf(saved.text, "MAX_PAGES_PER_WORKSPACE")).toContain("source-saved");
    expect(rowOf(saved.text, "MAX_PAGES_PER_WORKSPACE")).toContain("/admin/limits/MAX_PAGES_PER_WORKSPACE/reset");
    expect(saved.text).toContain("Saved MAX_PAGES_PER_WORKSPACE = 7.");

    expect((await b.post("/admin/limits/FEEDBACK", { value: "off" })).status).toBe(303);
    expect((await env.api(null, "GET", "/capabilities")).json.capabilities).not.toContain("feedback");
    expect((await b.post("/admin/limits/FEEDBACK/reset")).status).toBe(303);
    expect((await env.api(null, "GET", "/capabilities")).json.capabilities).toContain("feedback");

    expect((await b.post("/admin/limits/MAX_PAGES_PER_WORKSPACE/reset")).status).toBe(303);
    expect(await lastAudit(env, "setting.reset")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { key: "MAX_PAGES_PER_WORKSPACE" } });
    expect((await env.api(null, "GET", "/capabilities")).json.limits.maxPagesPerWorkspace).toBe(50);
    expect(rowOf((await b.get("/admin/limits")).text, "MAX_PAGES_PER_WORKSPACE")).toContain("source-env");
  });

  it("feedback: the latest messages, escaped, newest first", async () => {
    expect((await env.api(null, "POST", "/feedback", { json: { kind: "idea", message: "First <b>bold</b>" } })).status).toBe(204);
    expect((await env.api(null, "POST", "/feedback", { json: { kind: "problem", message: "Second <script>alert(1)</script>", email: "lu@example.org" } })).status).toBe(204);
    const page = await (await signedIn()).get("/admin/feedback");
    expect(page.text).toContain("Second &lt;script&gt;alert(1)&lt;/script&gt;");
    expect(page.text).not.toContain("<script>alert");
    expect(page.text).not.toContain("<b>bold</b>");
    expect(page.text.indexOf("Second")).toBeLessThan(page.text.indexOf("First"));
  });

  it("maintenance: runs, shows its counts once, purges expired admin sessions, and is audited", async () => {
    await env.db.query("INSERT INTO admin_sessions (session_hash, user_id, expires_at) VALUES ($1, $2, now() - interval '1 minute')", ["c".repeat(64), admin.userId]);
    const b = await signedIn();
    const run = await b.post("/admin/maintenance");
    expect([run.status, run.location]).toEqual([303, "/admin/maintenance"]);
    const page = await b.get("/admin/maintenance");
    expect(page.text).toContain("Maintenance finished.");
    expect(page.text).toMatch(/Admin sessions removed: [1-9]/);
    expect((await b.get("/admin/maintenance")).text).not.toContain("Maintenance finished.");
    expect(await count(env, "SELECT count(*) AS n FROM admin_sessions WHERE session_hash = $1", ["c".repeat(64)])).toBe(0);
    const event = await lastAudit(env, "maintenance.run");
    expect(event?.actor_id).toBe(admin.userId);
    expect(event?.detail.adminSessionsDeleted).toBeGreaterThanOrEqual(1);
  });

  it("backup (rule 17): one file with the database and the attachments on PGlite, the pg_dump command on PostgreSQL; a fresh sign-in first; audited", async () => {
    const owner = await env.user("Backup Owner");
    const ws = await env.workspace("Backup workspace", { members: { [owner.userId]: "owner" } });
    await uploadAttachment(env, owner, ws, Buffer.from("Backed-Up-Attachment-Bytes"));
    const b = await signedIn();
    const page = await b.get("/admin/backup");
    expect(page.status).toBe(200);
    expect(page.text).toContain('aria-current="page">Backup');
    const downloads = async () => (await auditOf(env, "backup.downloaded")).length;
    const before = await downloads();
    if (TEST_DB === "postgres") {
      // No pg_dump in the server image: the page shows the command, and there is nothing to download.
      expect(page.text).toContain("pg_dump");
      expect(page.text).toMatch(/tar -C &#39;[^<]*&#39; -czf/); // BLOB_DIR quoted for the shell
      expect(page.text).not.toContain('action="/admin/backup"');
      expect((await b.post("/admin/backup")).status).toBe(404);
      expect(await downloads()).toBe(before);
      return;
    }
    expect(page.text).toContain('<form method="post" action="/admin/backup">');
    // Without the CSRF value: refused, nothing written.
    expect((await b.post("/admin/backup", { csrf: "0".repeat(64) })).status).toBe(403);
    const file = await b.request("POST", "/admin/backup", { headers: { "content-type": "application/x-www-form-urlencoded", origin: PUBLIC_URL }, body: new URLSearchParams({ csrf: b.csrf }).toString() });
    expect(file.status).toBe(200);
    expect(file.headers.get("content-type")).toBe("application/gzip");
    expect(file.headers.get("content-disposition")).toMatch(/^attachment; filename="thoth-backup-\d{4}-\d{2}-\d{2}-\d{6}\.tar\.gz"$/);
    expect(file.headers.get("cache-control")).toBe("no-store");
    const res = await fetch(env.url + "/admin/backup", { method: "POST", headers: { cookie: [...b.cookies].map(([k, v]) => `${k}=${v}`).join("; "), origin: PUBLIC_URL, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ csrf: b.csrf }).toString() });
    const tar = gunzipSync(Buffer.from(await res.arrayBuffer()));
    expect(tar.subarray(0, 17).toString()).toBe("thoth-backup.json");
    expect(tar.includes(Buffer.from("Backed-Up-Attachment-Bytes"))).toBe(true);
    // Audited once the whole file was sent.
    await vi.waitFor(async () => expect(await downloads()).toBe(before + 2));
    expect(await lastAudit(env, "backup.downloaded")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { attachments: true } });
    // A download the browser drops part-way is recorded as failed, not as downloaded.
    const failures = async () => (await auditOf(env, "backup.failed")).length;
    const failedBefore = await failures();
    const dropped = new AbortController();
    const partial = await fetch(env.url + "/admin/backup", { method: "POST", signal: dropped.signal, headers: { cookie: [...b.cookies].map(([k, v]) => `${k}=${v}`).join("; "), origin: PUBLIC_URL, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ csrf: b.csrf }).toString() });
    expect(partial.status).toBe(200);
    await partial.body!.getReader().read();
    dropped.abort();
    await vi.waitFor(async () => expect(await failures()).toBe(failedBefore + 1), { timeout: 5000 });
    expect(await downloads()).toBe(before + 2);
    expect(await lastAudit(env, "backup.failed")).toEqual({ actor_id: admin.userId, workspace_id: null, detail: { attachments: true } });
    // A backup that cannot be whole (an attachment missing from BLOB_DIR) is refused before any byte is sent, and not audited.
    const ghost = sha256Hex("never stored");
    await env.db.query("INSERT INTO attachments (workspace_id, id, hash, size, mime_type, created_at) VALUES ($1, gen_random_uuid(), $2, 1, 'text/plain', now())", [ws, ghost]);
    try {
      const failed = await b.post("/admin/backup");
      expect(failed.status).toBe(500);
      expect(failed.headers.get("content-type")).toContain("text/html");
      expect(failed.text).toContain("missing");
      expect(await downloads()).toBe(before + 2);
    } finally {
      await env.db.query("DELETE FROM attachments WHERE hash = $1", [ghost]);
    }

    // An admin session older than 5 minutes signs in again first: the page asks, and the POST gives no file.
    await env.db.query("UPDATE admin_sessions SET created_at = now() - interval '6 minutes' WHERE session_hash = $1", [sha256Hex(b.cookies.get(COOKIE)!)]);
    const stale = await b.get("/admin/backup");
    expect(stale.text).toContain("Sign in again");
    expect(stale.text).not.toContain('action="/admin/backup"');
    const refused = await b.post("/admin/backup");
    expect([refused.status, refused.location]).toEqual([303, "/admin/backup"]);
    expect(await downloads()).toBe(before + 2);
    // The form's own CSRF value (the page also holds the sign-out form's).
    const formCsrf = /action="\/admin\/sign-in"><input type="hidden" name="csrf" value="([0-9a-f]{64})">/.exec(stale.text)![1]!;
    const again = await b.post("/admin/sign-in", { token: admin.token, next: "/admin/backup", csrf: formCsrf });
    expect([again.status, again.location]).toEqual([303, "/admin/backup"]);
    expect((await b.get("/admin/backup")).text).toContain('<form method="post" action="/admin/backup">');
    // Only the backup page is a place to come back to.
    await env.db.query("UPDATE admin_sessions SET created_at = now() - interval '6 minutes' WHERE session_hash = $1", [sha256Hex(b.cookies.get(COOKIE)!)]);
    const csrf2 = /action="\/admin\/sign-in"><input type="hidden" name="csrf" value="([0-9a-f]{64})">/.exec((await b.get("/admin/backup")).text)![1]!;
    expect((await b.post("/admin/sign-in", { token: admin.token, next: "https://evil.example/", csrf: csrf2 })).location).toBe("/admin");
  });

  it("no page title, text or attachment ever appears in an admin response", async () => {
    const owner = await env.user("Content Owner");
    const ws = await env.workspace("Content workspace", { members: { [owner.userId]: "owner" } });
    await createPage(env, owner, ws, { title: "Zebra-Quartz-Title", markdown: "# Mango-Velvet-Body\n\nPlum-Saffron-Text\n" });
    await uploadAttachment(env, owner, ws, Buffer.from("Kiwi-Obsidian-Bytes"));
    const b = await signedIn();
    const secrets = ["Zebra-Quartz-Title", "Mango-Velvet-Body", "Plum-Saffron-Text", "Kiwi-Obsidian-Bytes"];
    const pages = [...SECTIONS, "/admin/users?page=2", "/admin/workspaces?page=2", "/admin/tokens?page=2"];
    for (const path of pages) {
      const res = await b.get(path);
      for (const s of secrets) expect(res.text, `${path} ${s}`).not.toContain(s);
    }
    expect((await b.get("/admin/workspaces")).text).toContain("Content workspace");
  });

  it("request logs carry no secret from /admin: no token, cookie or CSRF value", async () => {
    const b = await signedIn();
    await b.get("/admin/users");
    const cookie = b.cookies.get(COOKIE)!;
    expect(logs()).toContain('"url":"/admin/users"');
    expect(logs()).not.toContain(cookie);
    expect(logs()).not.toContain(b.csrf);
    expect(logs()).not.toContain(admin.token);
  });

  it("an escaped path is checked as the router reads it: strict headers on /%61dmin, the API's sign-in on /%61pi, tokens redacted", async () => {
    const res = await new Browser(() => env).get("/%61dmin");
    expect([res.status, res.headers.get("content-security-policy")]).toEqual([200, expect.stringContaining("frame-ancestors 'none'")]);
    expect((await fetch(`${env.url}/%61pi/v1/workspaces`)).status).toBe(401);
    await fetch(`${env.url}/%73/thoth_share_escaped-secret`);
    await fetch(`${env.url}/%61dmin/setup/thoth_setup_escaped-secret`);
    expect(logs()).not.toContain("escaped-secret");
  });
});

describe("the admin page's Limits on the trial profile, without sign-in providers", () => {
  let env: TestEnv;
  let admin: TestPrincipal;
  beforeAll(async () => {
    env = await startTestEnv({ env: { ADMIN_PAGE: "on", THOTH_PROFILE: "trial", MAX_ACCOUNTS: "40" } });
    admin = await env.user("Trial Admin");
    await makeAdmin(env.db, admin.userId);
  });
  afterAll(() => env.close());

  it("shows trial, env and none sources; the sign-in page offers only the token form; the cookie has no Secure on plain http", async () => {
    const b = new Browser(() => env);
    const signIn = await b.get("/admin");
    expect(signIn.text).not.toContain("/admin/sign-in?provider=");
    const res = await b.request("POST", "/admin/sign-in", { headers: { origin: env.url, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token: admin.token, csrf: b.csrf }).toString() });
    expect(res.status).toBe(303);
    expect(res.setCookies[0]).toMatch(/^thoth_admin=[A-Za-z0-9_-]{43}; Max-Age=3600; Path=\/admin; HttpOnly; SameSite=Strict$/);
    const page = await b.get("/admin/limits");
    const rowOf = (key: string) => page.text.slice(page.text.indexOf(`<code class="admin-id">${key}</code>`), page.text.indexOf("</tr>", page.text.indexOf(`<code class="admin-id">${key}</code>`)));
    expect(rowOf("MAX_PAGES_PER_WORKSPACE")).toContain("source-trial");
    expect(rowOf("MAX_PAGES_PER_WORKSPACE")).toContain(">200<");
    expect(rowOf("MAX_ACCOUNTS")).toContain("source-env");
    expect(rowOf("RATE_LIMIT_WINDOW_SECONDS")).toContain("source-none");
    expect(rowOf("PUBLIC_SHARE")).toContain("source-none");
    expect((await b.get("/admin")).text).toContain("Trial");
  });
});

describe("the admin page behind a TLS proxy, without PUBLIC_URL", () => {
  const signIn = async (env: TestEnv, token: string, proto?: string) => {
    const b = new Browser(() => env);
    const forwarded: Record<string, string> = proto ? { "x-forwarded-proto": proto } : {};
    await b.get("/admin", forwarded);
    const name = [...b.cookies.keys()][0]!;
    const res = await b.request("POST", "/admin/sign-in", { headers: { ...forwarded, origin: env.url, "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token, csrf: b.csrf }).toString() });
    expect(res.status, res.text).toBe(303);
    return { form: name, session: res.setCookies[0]! };
  };

  it("with TRUST_PROXY, x-forwarded-proto https makes both cookies Secure; without it the header is ignored", async () => {
    const trusted = await startTestEnv({ env: { ADMIN_PAGE: "on", TRUST_PROXY: "true" } });
    try {
      const admin = await trusted.user("Proxy Admin");
      await makeAdmin(trusted.db, admin.userId);
      const viaTls = await signIn(trusted, admin.token, "https");
      expect(viaTls.form).toBe("__Secure-thoth_admin_signin");
      expect(viaTls.session).toMatch(/^__Secure-thoth_admin=[A-Za-z0-9_-]{43}; Max-Age=3600; Path=\/admin; HttpOnly; SameSite=Strict; Secure$/);
      const plain = await signIn(trusted, admin.token, "http");
      expect(plain.session).toMatch(/^thoth_admin=.*SameSite=Strict$/);
    } finally {
      await trusted.close();
    }
    const untrusted = await startTestEnv({ env: { ADMIN_PAGE: "on" } });
    try {
      const admin = await untrusted.user("Direct Admin");
      await makeAdmin(untrusted.db, admin.userId);
      expect((await signIn(untrusted, admin.token, "https")).session).toMatch(/^thoth_admin=.*SameSite=Strict$/);
      // Rule 5: plain http from another machine (a LAN address) gets no cookie at all, only the "needs HTTPS" page.
      // fetch() cannot set Host, so a plain request (as if reached at a LAN address).
      const lan = await new Promise<{ status: number; cookies: string[]; text: string }>((done, fail) => {
        const req = httpRequest(`${untrusted.url}/admin`, { headers: { host: "192.168.1.20:8080", accept: "text/html" } }, (res) => {
          let text = "";
          res.on("data", (c: Buffer) => (text += c.toString()));
          res.on("end", () => done({ status: res.statusCode ?? 0, cookies: res.headers["set-cookie"] ?? [], text }));
        });
        req.on("error", fail);
        req.end();
      });
      expect([lan.status, lan.cookies]).toEqual([403, []]);
      expect(lan.text).toContain("The admin page needs HTTPS here");
    } finally {
      await untrusted.close();
    }
  });
});
