/**
 * ADR-0067 rules 2 and 3: when the broker serves a request, and at which origin. Without PUBLIC_URL only a loopback
 * `Host` (TRUST_PROXY off) gets a broker, at `new URL("http://" + host).origin`, and only the password provider.
 * Requests go through `inject` so the `Host` header and the peer address are the test's to choose.
 */
import type { FastifyRequest } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { makeAdmin } from "../src/admin.ts";
import { exactOrigin, loopbackOrigin } from "../src/signin/origin.ts";
import { REFRESH_TOKEN_PREFIX, randomSecret, sha256Hex } from "../src/signin/secrets.ts";
import { startTestEnv, type TestEnv } from "./helpers.ts";
import { GOOD, REDIRECT, codeFrom, passwordUser, signIn, startFlow } from "./password-support.ts";

const CHALLENGE = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
const authorize = `/auth/authorize?${new URLSearchParams({ response_type: "code", client_id: "thoth-desktop", redirect_uri: "http://127.0.0.1:53682/callback", code_challenge: CHALLENGE, code_challenge_method: "S256", state: "s1", provider: "password" })}`;

async function at(env: TestEnv, host: string, url: string) {
  const res = await env.server.app.inject({ method: "GET", url, headers: { host }, remoteAddress: "10.88.0.1" });
  return { status: res.statusCode, json: res.headers["content-type"]?.includes("json") ? res.json() : undefined };
}

describe("brokerOrigin without PUBLIC_URL (ADR-0067 rule 3)", () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on" } });
  });
  afterAll(() => env.close());

  it("serves at loopback Hosts, at the canonical origin, with only the password provider (Review Focus 1)", async () => {
    const cases: [string, string][] = [
      ["127.0.0.1:8080", "http://127.0.0.1:8080"],
      ["[::1]:8080", "http://[::1]:8080"],
      ["localhost:8080", "http://localhost:8080"],
      ["LOCALHOST:8080", "http://localhost:8080"],
      ["127.0.0.1:80", "http://127.0.0.1"],
      ["[::1]", "http://[::1]"],
    ];
    for (const [host, origin] of cases) {
      const caps = await at(env, host, "/api/v1/capabilities");
      expect(caps.json.signIn, host).toEqual({
        authorizationEndpoint: `${origin}/auth/authorize`,
        tokenEndpoint: `${origin}/auth/token`,
        revocationEndpoint: `${origin}/auth/revoke`,
        providers: [{ id: "password", name: "Username and password" }],
      });
      expect((await at(env, host, authorize)).status, host).not.toBe(404);
    }
  });

  it("no broker at any other Host: no signIn, /auth/* is 404", async () => {
    for (const host of ["192.168.1.5:8080", "127.0.0.2:8080", "user@127.0.0.1:8080", "localhost.:8080", "notes.example.org"]) {
      expect((await at(env, host, "/api/v1/capabilities")).json.signIn, host).toBeUndefined();
      expect((await at(env, host, authorize)).status, host).toBe(404);
      expect((await at(env, host, "/auth/token")).status, host).toBe(404);
    }
  });
});

describe("brokerOrigin with TRUST_PROXY and no PUBLIC_URL", () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on", TRUST_PROXY: "true" } });
  });
  afterAll(() => env.close());

  it("a loopback Host is not trusted behind a proxy: no broker", async () => {
    expect((await at(env, "127.0.0.1:8080", "/api/v1/capabilities")).json.signIn).toBeUndefined();
    expect((await at(env, "127.0.0.1:8080", authorize)).status).toBe(404);
  });
});

describe("brokerOrigin with PUBLIC_URL", () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on", PUBLIC_URL: "https://notes.example.org:8443" } });
  });
  afterAll(() => env.close());

  it("is PUBLIC_URL's origin for every request, whatever the Host", async () => {
    for (const host of ["127.0.0.1:8080", "192.168.1.5:8080", "notes.example.org"]) {
      expect((await at(env, host, "/api/v1/capabilities")).json.signIn.authorizationEndpoint, host).toBe("https://notes.example.org:8443/auth/authorize");
    }
  });
});

describe("the password provider is listed only when someone can use it (ADR-0067 rule 2)", () => {
  it("with an admin and no password account: not listed (no signIn at all without another provider); with one: listed", async () => {
    const env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on" } });
    try {
      const admin = await env.user("Admin");
      await makeAdmin(env.db, admin.userId);
      await env.restart(); // the listing is cached for 60 s per process
      expect((await at(env, "127.0.0.1:8080", "/api/v1/capabilities")).json.signIn).toBeUndefined();
      expect((await at(env, "127.0.0.1:8080", authorize)).status).toBe(404);
      await env.db.query("INSERT INTO password_credentials (user_id, username, hash) VALUES ($1, 'admin', 'scrypt$x')", [admin.userId]);
      await env.restart();
      expect((await at(env, "127.0.0.1:8080", "/api/v1/capabilities")).json.signIn.providers).toEqual([{ id: "password", name: "Username and password" }]);
    } finally {
      await env.close();
    }
  });

  it("PASSWORD_SIGNIN=off: never listed", async () => {
    const env = await startTestEnv({ env: { PASSWORD_SIGNIN: "off" } });
    try {
      expect((await at(env, "127.0.0.1:8080", "/api/v1/capabilities")).json.signIn).toBeUndefined();
    } finally {
      await env.close();
    }
  });
});

describe("loopbackOrigin and exactOrigin", () => {
  const req = (headers: Record<string, string>) => ({ headers }) as unknown as FastifyRequest;

  it("loopbackOrigin: canonical for loopback authorities, undefined otherwise", () => {
    expect(loopbackOrigin("LocalHost:08080")).toBe("http://localhost:8080");
    for (const host of [undefined, "", "127.0.0.1:8080/x", "a@localhost", "127.0.0.1.nip.io", "0.0.0.0:8080", "[::ffff:127.0.0.1]:80"]) expect(loopbackOrigin(host), String(host)).toBeUndefined();
  });

  it("exactOrigin: byte for byte; missing and null fail closed; Sec-Fetch-Site is never evidence", () => {
    const origin = "http://127.0.0.1:8080";
    expect(exactOrigin(req({ origin }), origin)).toBe(true);
    expect(exactOrigin(req({ origin: "http://127.0.0.1:8081" }), origin)).toBe(false);
    expect(exactOrigin(req({ origin: "http://localhost:8080" }), origin)).toBe(false);
    expect(exactOrigin(req({ origin: "null", "sec-fetch-site": "same-origin" }), origin)).toBe(false);
    expect(exactOrigin(req({ "sec-fetch-site": "same-origin" }), origin)).toBe(false);
  });
});

describe("the token endpoint checks the origin first (ADR-0067 rule 3)", () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on" } });
  });
  afterAll(() => env.close());

  const token = (host: string, fields: Record<string, string>) => env.server.app.inject({ method: "POST", url: "/auth/token", headers: { host, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams({ client_id: "thoth-desktop", ...fields }).toString() });
  const audits = async (action: string) => Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM audit_events WHERE action = $1", [action])).rows[0]!.n);

  it("a code made at localhost is refused at 127.0.0.1 with no state change, then redeems at its own origin; the same for refresh", async () => {
    await passwordUser(env, "olga");
    const flow = await startFlow(env, { host: "localhost:8080" });
    const posted = await signIn(env, flow, "olga", GOOD, { headers: { host: "localhost:8080", origin: "http://localhost:8080" } });
    const code = codeFrom(posted, { iss: "http://localhost:8080" });
    const grant = { grant_type: "authorization_code", code, redirect_uri: REDIRECT, code_verifier: flow.verifier };
    const wrong = await token("127.0.0.1:8080", grant);
    expect([wrong.statusCode, wrong.json().error]).toEqual([400, "invalid_grant"]);
    expect((await env.db.query<{ used: boolean }>("SELECT used_at IS NOT NULL AS used FROM auth_codes WHERE code_hash = $1", [sha256Hex(code)])).rows[0]!.used).toBe(false);
    expect(await audits("auth.code_replay")).toBe(0);
    const ok = await token("localhost:8080", grant);
    expect(ok.statusCode).toBe(200);
    const refresh = ok.json().refresh_token as string;
    expect((await env.db.query<{ origin: string }>("SELECT origin FROM sessions WHERE user_id = (SELECT user_id FROM auth_codes WHERE code_hash = $1)", [sha256Hex(code)])).rows[0]!.origin).toBe("http://localhost:8080");

    const wrongRefresh = await token("127.0.0.1:8080", { grant_type: "refresh_token", refresh_token: refresh });
    expect([wrongRefresh.statusCode, wrongRefresh.json().error]).toEqual([400, "invalid_grant"]);
    expect((await env.db.query<{ used: boolean }>("SELECT used_at IS NOT NULL AS used FROM refresh_tokens WHERE token_hash = $1", [sha256Hex(refresh)])).rows[0]!.used).toBe(false);
    const rotated = await token("localhost:8080", { grant_type: "refresh_token", refresh_token: refresh });
    expect(rotated.statusCode).toBe(200);
    expect(await audits("auth.refresh_reuse")).toBe(0);
    expect((await env.db.query("SELECT 1 FROM sessions WHERE origin = 'http://localhost:8080' AND revoked_at IS NULL")).rowCount).toBe(1);
  });
});

describe("upgrade: sessions from before migration 024 (NULL origin) follow PUBLIC_URL", () => {
  /** A desktop session and refresh token as a 0.17 server wrote them (no origin). */
  async function legacyRefresh(env: TestEnv, client = "thoth-desktop"): Promise<string> {
    const user = await env.user("Legacy");
    const sessionId = `ses_${randomSecret().slice(0, 12)}`;
    const value = `${REFRESH_TOKEN_PREFIX}${randomSecret()}`;
    await env.db.query("INSERT INTO sessions (id, user_id, client_id, provider, expires_at) VALUES ($1, $2, $3, 'github', now() + interval '30 days')", [sessionId, user.userId, client]);
    await env.db.query("INSERT INTO refresh_tokens (token_hash, session_id, expires_at) VALUES ($1, $2, now() + interval '30 days')", [sha256Hex(value), sessionId]);
    return value;
  }
  const refresh = (env: TestEnv, host: string, value: string) => env.server.app.inject({ method: "POST", url: "/auth/token", headers: { host, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams({ grant_type: "refresh_token", client_id: "thoth-desktop", refresh_token: value }).toString() });
  const provider = { OIDC_ISSUER: "https://id.example.org", OIDC_CLIENT_ID: "kc", OIDC_CLIENT_SECRET: "a-test-secret-that-is-not-real" };

  it("PUBLIC_URL unchanged: desktop and web refresh tokens still refresh", async () => {
    const env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on", PUBLIC_URL: "https://notes.example.org", WEB_REDIRECT_URIS: "https://app.example.org/callback", CORS_ORIGINS: "https://app.example.org", ...provider } });
    try {
      expect((await refresh(env, "notes.example.org", await legacyRefresh(env))).statusCode).toBe(200);
      const web = await legacyRefresh(env, "thoth-web");
      const res = await env.server.app.inject({ method: "POST", url: "/auth/token", headers: { host: "notes.example.org", origin: "https://app.example.org", cookie: `__Secure-thoth_refresh=${web}`, "content-type": "application/x-www-form-urlencoded" }, payload: "grant_type=refresh_token&client_id=thoth-web" });
      expect(res.statusCode).toBe(200);
    } finally {
      await env.close();
    }
  });

  it("PUBLIC_URL removed: refused at a loopback origin with no state change", async () => {
    const env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on" } });
    try {
      const value = await legacyRefresh(env);
      expect((await refresh(env, "127.0.0.1:8080", value)).statusCode).toBe(400);
      const row = (await env.db.query<{ used: boolean; revoked: boolean }>("SELECT r.used_at IS NOT NULL AS used, s.revoked_at IS NOT NULL AS revoked FROM refresh_tokens r JOIN sessions s ON s.id = r.session_id WHERE r.token_hash = $1", [sha256Hex(value)])).rows[0];
      expect(row).toEqual({ used: false, revoked: false });
    } finally {
      await env.close();
    }
  });

  it("PUBLIC_URL changed: NULL rows follow it", async () => {
    const env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on", PUBLIC_URL: "https://new.example.org", ...provider } });
    try {
      expect((await refresh(env, "new.example.org", await legacyRefresh(env))).statusCode).toBe(200);
    } finally {
      await env.close();
    }
  });
});
