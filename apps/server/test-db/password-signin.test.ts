/**
 * ADR-0067 rule 12: the password provider's form, retries, the change step and start again, through the broker at a
 * loopback origin without PUBLIC_URL (the published compose files). Races are PostgreSQL only and ordered with a lock
 * barrier (password-support.ts).
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeAdmin, setDisabled } from "../src/admin.ts";
import { deleteAccount } from "../src/maintenance.ts";
import { hashQueue } from "../src/password.ts";
import { TEST_DB, startTestEnv, windowRoom, type TestEnv } from "./helpers.ts";
import { GOOD, HOST, NEW, ORIGIN, REDIRECT, changeStep, codeFrom, holdHashQueue, holdRow, passwordUser, postForm, redeem, requestRow, signIn, startFlow, stateHash, stateOf, waitForLockWaiters, waitForQueue } from "./password-support.ts";

const pg = TEST_DB === "postgres";
const WRONG = "The username or password is wrong";
const EXPIRED = "This sign-in expired";
const GO_BACK = "If nothing happens, go back to the app and choose Sign in again.";

describe("password sign-in (ADR-0067 rule 12)", () => {
  let env: TestEnv;
  let n = 0;
  /** A distinct peer address per test, so the per-IP admission counters never meet. */
  const peer = () => `10.88.1.${++n}`;
  beforeAll(async () => {
    env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on" } });
  });
  afterAll(() => env.close());
  beforeEach(() => windowRoom(env.db, 900, 60));

  it("the form: same-origin referrer policy, form-action names exactly the redirect URI's origin, the origin is stored", async () => {
    const flow = await startFlow(env);
    expect(flow.status).toBe(200);
    expect(flow.headers["referrer-policy"]).toBe("same-origin");
    expect(flow.html).toContain('<meta name="referrer" content="same-origin">');
    expect(flow.headers["content-security-policy"]).toContain("form-action 'self' http://127.0.0.1:53682;");
    expect(flow.headers["cache-control"]).toBe("no-store");
    expect(flow.state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(flow.cookie).toMatch(/^thoth_signin=/);
    expect(flow.html).toContain('href="/auth/password/change"');
    expect(await requestRow(env, flow)).toMatchObject({ origin: ORIGIN, password_attempts: 0, consumed: false });
  });

  it("a correct password issues a code bound to the origin and the credential version; it redeems", async () => {
    const user = await passwordUser(env, "carol");
    const flow = await startFlow(env);
    const posted = await signIn(env, flow, "carol", GOOD, { remoteAddress: peer() });
    expect(posted.headers["referrer-policy"]).toBe("no-referrer");
    const code = codeFrom(posted);
    const row = (await env.db.query<{ origin: string; credential_version: number; provider: string }>("SELECT origin, credential_version::int AS credential_version, provider FROM auth_codes WHERE user_id = $1", [user.userId])).rows[0];
    expect(row).toEqual({ origin: ORIGIN, credential_version: 1, provider: "password" });
    const tokens = await redeem(env, code, flow.verifier);
    expect(tokens.status).toBe(200);
    expect(tokens.json.access_token).toMatch(/^thoth_at_/);
    expect(await requestRow(env, flow)).toMatchObject({ consumed: true });
  });

  it("one public answer for an unknown user, a wrong password, a disabled account and an expired temporary password", async () => {
    await passwordUser(env, "dora");
    await passwordUser(env, "dis", GOOD, { disabled: true });
    await passwordUser(env, "temp", GOOD, { mustChange: true, tempExpiresInSeconds: -1 });
    const answers = [];
    for (const [username, password] of [["nobody-at-all", GOOD], ["dora", "not the right passphrase"], ["dis", GOOD], ["temp", GOOD]] as const) {
      const flow = await startFlow(env);
      const posted = await signIn(env, flow, username, password, { remoteAddress: peer() });
      answers.push([posted.status, posted.html.includes(WRONG), stateOf(posted.html) === flow.state]);
    }
    expect(answers).toEqual(Array(4).fill([400, true, true]));
    const audited = (await env.db.query<{ detail: string }>("SELECT detail::text FROM audit_events WHERE action = 'signin.failed'")).rows.map((r) => r.detail).join("\n");
    expect(audited).not.toContain("nobody-at-all");
  });

  it("the 5th failure consumes the request; the page then offers Start again with the client's own parameters", async () => {
    await passwordUser(env, "erin");
    const flow = await startFlow(env, { clientState: "s-erin" });
    const ip = peer();
    for (let i = 1; i <= 4; i++) expect((await signIn(env, flow, "erin", `wrong passphrase number ${i}`, { remoteAddress: ip })).status).toBe(400);
    const fifth = await signIn(env, flow, "erin", "wrong passphrase number 5", { remoteAddress: ip });
    expect(fifth.html).toContain(EXPIRED);
    expect(fifth.html).toContain(GO_BACK);
    expect(await requestRow(env, flow)).toMatchObject({ password_attempts: 5, consumed: true });
    // Even the right password no longer works on this request.
    expect((await signIn(env, flow, "erin", GOOD, { remoteAddress: ip })).html).toContain(EXPIRED);
    const again = /<a [^>]*href="([^"]+)"[^>]*>Start again<\/a>/.exec(fifth.html)?.[1]?.replaceAll("&amp;", "&");
    expect(again).toBeDefined();
    const url = new URL(again!, ORIGIN);
    expect(url.pathname).toBe("/auth/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({ response_type: "code", client_id: "thoth-desktop", redirect_uri: REDIRECT, code_challenge: expect.any(String), code_challenge_method: "S256", state: "s-erin", provider: "password" });
    expect(url.searchParams.get("code_challenge")).toBe((await import("../src/signin/secrets.ts")).s256(flow.verifier));
  });

  it("with the expired row deleted, the page says only: go back to the app", async () => {
    await passwordUser(env, "fred");
    const flow = await startFlow(env);
    await env.db.query("DELETE FROM auth_requests WHERE state_hash = $1", [await stateHash(flow)]);
    const posted = await signIn(env, flow, "fred", GOOD, { remoteAddress: peer() });
    expect(posted.html).toContain(GO_BACK);
    expect(posted.html).not.toContain("Start again");
  });

  it.runIf(pg)("parallel wrong attempts consume the request exactly once", async () => {
    await passwordUser(env, "gina");
    const flow = await startFlow(env);
    const ip = peer();
    await Promise.all(Array.from({ length: 8 }, (_, i) => signIn(env, flow, i % 2 ? "gina" : "GINA", `wrong passphrase number ${i}`, { remoteAddress: ip })));
    expect(await requestRow(env, flow)).toMatchObject({ password_attempts: 5, consumed: true });
  });

  it("a request expired while the password was hashing makes the success refuse", async () => {
    await passwordUser(env, "hank");
    const flow = await startFlow(env);
    const hold = holdHashQueue(1);
    const pending = signIn(env, flow, "hank", GOOD, { remoteAddress: peer() });
    await waitForQueue(18);
    await env.db.query("UPDATE auth_requests SET expires_at = now() - interval '1 second' WHERE state_hash = $1", [await stateHash(flow)]);
    hold.release();
    expect((await pending).html).toContain(EXPIRED);
  });

  it.runIf(pg)("a lock wait crosses the expiry: the success is refused by clock_timestamp()", async () => {
    await passwordUser(env, "ivan");
    const flow = await startFlow(env);
    const hash = await stateHash(flow);
    await env.db.query("UPDATE auth_requests SET expires_at = clock_timestamp() + interval '1500 milliseconds' WHERE state_hash = $1", [hash]);
    const lock = await holdRow(env, "SELECT 1 FROM auth_requests WHERE state_hash = $1 FOR UPDATE", [hash]);
    const pending = signIn(env, flow, "ivan", GOOD, { remoteAddress: peer() });
    await waitForLockWaiters(env, 1);
    await new Promise((r) => setTimeout(r, 1800));
    await lock.release();
    expect((await pending).html).toContain(EXPIRED);
  });

  describe.runIf(pg)("a correct password races the 5th failure", () => {
    for (const mustChange of [false, true]) {
      for (const first of ["failure", "password"] as const) {
        it(`${mustChange ? "must_change" : "no must_change"}, ${first} first`, async () => {
          const name = `race-${mustChange ? "m" : "n"}-${first}`;
          await passwordUser(env, name, GOOD, { mustChange, tempExpiresInSeconds: mustChange ? 3600 : null });
          const flow = await startFlow(env);
          const ip = peer();
          for (let i = 1; i <= 4; i++) await signIn(env, flow, name, `wrong passphrase number ${i}`, { remoteAddress: ip });
          const lock = await holdRow(env, "SELECT 1 FROM auth_requests WHERE state_hash = $1 FOR UPDATE", [await stateHash(flow)]);
          const send = { failure: () => signIn(env, flow, name, "wrong passphrase number 5", { remoteAddress: ip }), password: () => signIn(env, flow, name, GOOD, { remoteAddress: ip }) };
          const second = first === "failure" ? "password" : "failure";
          const a = send[first]();
          await waitForLockWaiters(env, 1);
          const b = send[second]();
          await waitForLockWaiters(env, 2);
          await lock.release();
          const results = { [first]: await a, [second]: await b } as Record<"failure" | "password", Awaited<ReturnType<typeof signIn>>>;
          if (first === "failure") {
            expect(results.password.html).toContain(EXPIRED);
            expect(await requestRow(env, flow)).toMatchObject({ consumed: true, password_attempts: 5 });
          } else if (!mustChange) {
            codeFrom(results.password);
            expect(await requestRow(env, flow)).toMatchObject({ consumed: true, password_attempts: 4 });
          } else {
            expect(results.password.html).toContain("Choose a new password");
            expect(results.failure.html).toContain("Choose a new password");
            expect(await requestRow(env, flow)).toMatchObject({ consumed: false, password_attempts: 4 });
            codeFrom(await changeStep(env, flow, NEW, NEW, { remoteAddress: ip }));
          }
        });
      }
    }
  });

  describe("the change step", () => {
    const credentialOf = async (userId: string) => (await env.db.query<{ version: number; must_change: boolean }>("SELECT version::int AS version, must_change FROM password_credentials WHERE user_id = $1", [userId])).rows[0];

    it("an account disabled after the password check: the change step refuses and the password stays (review I2)", async () => {
      const user = await passwordUser(env, "xena", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      const flow = await startFlow(env);
      const ip = peer();
      expect((await signIn(env, flow, "xena", GOOD, { remoteAddress: ip })).html).toContain("Choose a new password");
      expect(await setDisabled(env.db, user.userId, true)).toBe(true);
      const res = await changeStep(env, flow, NEW, NEW, { remoteAddress: ip });
      expect([res.status, res.html.includes(EXPIRED)]).toEqual([400, true]);
      expect(await credentialOf(user.userId)).toEqual({ version: 1, must_change: true });
    });

    it.runIf(pg)("the change step and an account deletion at once: no deadlock; the deletion wins, the step answers expired (review I5)", async () => {
      const actor = await env.user("Deleting admin");
      const user = await passwordUser(env, "yves", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      const flow = await startFlow(env);
      const ip = peer();
      expect((await signIn(env, flow, "yves", GOOD, { remoteAddress: ip })).html).toContain("Choose a new password");
      // The deletion takes the account row first (arrival order behind the barrier), then the change step arrives.
      const held = await holdRow(env, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.userId]);
      const deletion = deleteAccount(env.server.deps.db, env.server.deps.blobs, user.userId, actor.userId).then(
        () => "deleted",
        (error: unknown) => (error as Error).message,
      );
      await waitForLockWaiters(env, 1);
      const step = changeStep(env, flow, NEW, NEW, { remoteAddress: ip });
      await waitForLockWaiters(env, 2);
      await held.release();
      expect(await deletion).toBe("deleted");
      const res = await step;
      expect([res.status, res.html.includes(EXPIRED)]).toEqual([400, true]);
      expect((await env.db.query("SELECT 1 FROM users WHERE id = $1", [user.userId])).rowCount).toBe(0);
    });

    it("a temporary password leads to the change step; a wrong password there changes no row and shows the step again", async () => {
      await passwordUser(env, "jill", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      const flow = await startFlow(env);
      const ip = peer();
      const step = await signIn(env, flow, "jill", GOOD, { remoteAddress: ip });
      expect(step.status).toBe(200);
      expect(step.html).toContain("Choose a new password");
      expect(step.headers["referrer-policy"]).toBe("same-origin");
      const before = await requestRow(env, flow);
      expect(before).toMatchObject({ consumed: false, password_attempts: 0 });
      expect(before!.password_user_id).not.toBeNull();
      const wrong = await signIn(env, flow, "jill", "not the right passphrase", { remoteAddress: ip });
      expect(wrong.html).toContain("Choose a new password");
      expect(await requestRow(env, flow)).toEqual(before);
    });

    it("refuses the current password, a mismatch and a blocklisted one; success raises the version and ends sessions, keeps tokens", async () => {
      const user = await passwordUser(env, "kate", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      await env.db.query("INSERT INTO sessions (id, user_id, client_id, provider, expires_at) VALUES ('ses_kate', $1, 'thoth-desktop', 'password', now() + interval '1 day')", [user.userId]);
      await env.db.query("INSERT INTO access_tokens (id, user_id, token_hash) VALUES ('tok_kate', $1, repeat('a', 64))", [user.userId]);
      const flow = await startFlow(env);
      const ip = peer();
      await signIn(env, flow, "kate", GOOD, { remoteAddress: ip });
      expect((await changeStep(env, flow, GOOD, GOOD, { remoteAddress: ip })).html).toContain("different from your current one");
      expect((await changeStep(env, flow, NEW, `${NEW}!`, { remoteAddress: ip })).html).toContain("do not match");
      expect((await changeStep(env, flow, "password123456789", "password123456789", { remoteAddress: ip })).html).toContain("too common");
      const code = codeFrom(await changeStep(env, flow, NEW, NEW, { remoteAddress: ip }));
      const cred = (await env.db.query<{ version: number; must_change: boolean; temp: Date | null }>("SELECT version::int AS version, must_change, temp_expires_at AS temp FROM password_credentials WHERE user_id = $1", [user.userId])).rows[0];
      expect(cred).toEqual({ version: 2, must_change: false, temp: null });
      expect((await env.db.query<{ v: number }>("SELECT credential_version::int AS v FROM auth_codes WHERE user_id = $1", [user.userId])).rows[0]!.v).toBe(2);
      expect((await env.db.query("SELECT 1 FROM sessions WHERE id = 'ses_kate' AND revoked_at IS NOT NULL")).rowCount).toBe(1);
      expect((await env.db.query("SELECT 1 FROM access_tokens WHERE id = 'tok_kate' AND revoked_at IS NULL")).rowCount).toBe(1);
      expect((await redeem(env, code, flow.verifier)).status).toBe(200);
      expect((await env.db.query("SELECT 1 FROM audit_events WHERE action = 'password.set' AND actor_id = $1", [user.userId])).rowCount).toBe(1);
    });

    it("the proof ends at the earliest of 5 minutes, the request's expiry and the temporary password's; ADMIN_PASSWORD's has no temp bound", async () => {
      const proof = async (name: string, temp: number | null, requestLeft: number) => {
        await passwordUser(env, name, GOOD, { mustChange: true, tempExpiresInSeconds: temp });
        const flow = await startFlow(env);
        await env.db.query("UPDATE auth_requests SET expires_at = now() + make_interval(secs => $2) WHERE state_hash = $1", [await stateHash(flow), requestLeft]);
        await signIn(env, flow, name, GOOD, { remoteAddress: peer() });
        return Number((await env.db.query<{ s: string }>("SELECT round(extract(epoch FROM password_proof_until - now())) AS s FROM auth_requests WHERE state_hash = $1", [await stateHash(flow)])).rows[0]!.s);
      };
      expect(await proof("proof-five", 3600, 600)).toBeCloseTo(300, -1);
      expect(await proof("proof-request", 3600, 120)).toBeCloseTo(120, -1);
      expect(await proof("proof-temp", 60, 600)).toBeCloseTo(60, -1);
      expect(await proof("proof-admin-env", null, 600)).toBeCloseTo(300, -1);
      expect(await proof("proof-admin-env2", null, 90)).toBeCloseTo(90, -1);
    });

    it("an expired proof refuses the change step", async () => {
      await passwordUser(env, "liam", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      const flow = await startFlow(env);
      const ip = peer();
      await signIn(env, flow, "liam", GOOD, { remoteAddress: ip });
      await env.db.query("UPDATE auth_requests SET password_proof_until = now() - interval '1 second' WHERE state_hash = $1", [await stateHash(flow)]);
      expect((await changeStep(env, flow, NEW, NEW, { remoteAddress: ip })).html).toContain(EXPIRED);
    });

    it.runIf(pg)("two change steps at once: exactly one wins", async () => {
      await passwordUser(env, "mona", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      const a = await startFlow(env);
      const b = await startFlow(env);
      const ip = peer();
      await signIn(env, a, "mona", GOOD, { remoteAddress: ip });
      await signIn(env, b, "mona", GOOD, { remoteAddress: ip });
      const results = await Promise.all([changeStep(env, a, NEW, NEW, { remoteAddress: ip }), changeStep(env, b, `${NEW} two`, `${NEW} two`, { remoteAddress: ip })]);
      expect(results.filter((r) => r.status === 303)).toHaveLength(1);
      expect(results.filter((r) => r.html.includes(EXPIRED))).toHaveLength(1);
    });

    it.runIf(pg)("reset races the change step: whichever commits first wins, the other refuses", async () => {
      const user = await passwordUser(env, "nina", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      const flow = await startFlow(env);
      const ip = peer();
      await signIn(env, flow, "nina", GOOD, { remoteAddress: ip });
      // A reset holds the account row (rule 13) and raises the version before the change step can.
      const lock = await holdRow(env, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.userId]);
      const pending = changeStep(env, flow, NEW, NEW, { remoteAddress: ip });
      await waitForLockWaiters(env, 1);
      await env.db.query("UPDATE password_credentials SET version = version + 1 WHERE user_id = $1", [user.userId]).catch(() => undefined);
      await lock.release();
      expect((await pending).html).toContain(EXPIRED);
    });
  });

  describe("double submit and reload (Review Focus 3)", () => {
    it("a second submit after success and a reload of the completed change step answer expired, with no second code", async () => {
      const user = await passwordUser(env, "otto");
      const flow = await startFlow(env);
      const ip = peer();
      codeFrom(await signIn(env, flow, "otto", GOOD, { remoteAddress: ip }));
      const again = await signIn(env, flow, "otto", GOOD, { remoteAddress: ip });
      expect([again.status, again.html.includes(EXPIRED)]).toEqual([400, true]);
      const temp = await passwordUser(env, "pia", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      const flow2 = await startFlow(env);
      await signIn(env, flow2, "pia", GOOD, { remoteAddress: ip });
      codeFrom(await changeStep(env, flow2, NEW, NEW, { remoteAddress: ip }));
      expect((await changeStep(env, flow2, NEW, NEW, { remoteAddress: ip })).html).toContain(EXPIRED);
      for (const u of [user, temp]) expect((await env.db.query("SELECT 1 FROM auth_codes WHERE user_id = $1", [u.userId])).rowCount).toBe(1);
      expect((await requestRow(env, flow))!.password_attempts).toBe(0);
    });
  });

  describe("a burst while the hash queue is full (Review Focus 4)", () => {
    it("20 POSTs, each admitted on its own: 2 running and 16 waiting hash, the other 2 get 503 before any write; the queue drains (review M3)", async () => {
      // Every real hashing job waits at a gate, so the burst fills the queue with its own work (no stand-in blockers).
      let open!: () => void;
      const gate = new Promise<void>((r) => (open = r));
      const run = hashQueue.run.bind(hashQueue);
      const held = vi.spyOn(hashQueue, "run").mockImplementation((fn) => run(() => gate.then(fn)));
      try {
        const failed = async () => Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM audit_events WHERE action = 'signin.failed'")).rows[0]!.n);
        const before = await failed();
        const flows = await Promise.all(Array.from({ length: 20 }, () => startFlow(env)));
        // A different IP and username each: no admission counter is shared, so only the queue can refuse.
        let refused = 0;
        const posts = flows.map((flow, i) => signIn(env, flow, `burst-${i}`, GOOD, { remoteAddress: peer() }).then((r) => ((refused += r.status === 503 ? 1 : 0), r)));
        await waitForQueue(18);
        // Both refusals answered before the gate opens: a late POST must not find room once the queue drains.
        for (let i = 0; i < 500 && refused < 2; i++) await new Promise((r) => setTimeout(r, 10));
        expect(refused).toBe(2);
        open();
        const results = await Promise.all(posts);
        const busy = results.flatMap((r, i) => (r.status === 503 && r.html.includes("The server is busy, try again in a minute") ? [flows[i]!] : []));
        expect(busy).toHaveLength(2);
        expect(results.filter((r) => r.status === 400)).toHaveLength(18);
        for (const flow of busy) expect((await requestRow(env, flow))!.password_attempts).toBe(0);
        expect((await failed()) - before).toBe(18);
        expect(hashQueue.size).toBe(0);
      } finally {
        held.mockRestore();
        open();
      }
    });
  });

  describe("usernames with spaces or capitals (Review Focus 5)", () => {
    it('" Admin " signs in as admin; Admin and admin share one throttle counter', async () => {
      await passwordUser(env, "rosa");
      codeFrom(await signIn(env, await startFlow(env), " Rosa ", GOOD, { remoteAddress: peer() }));
      await passwordUser(env, "sam");
      for (let i = 0; i < 10; i++) await signIn(env, await startFlow(env), i % 2 ? "Sam" : " SAM", `wrong passphrase number ${i}`, { remoteAddress: peer() });
      const limited = await signIn(env, await startFlow(env), "sam", GOOD, { remoteAddress: peer() });
      expect([limited.status, /Too many attempts, try again in \d+ minutes?/.test(limited.html)]).toEqual([429, true]);
    });
  });

  describe("admission before hashing (rule 11)", () => {
    it("the 21st POST from one IP is limited without hashing; signin.failed stops at the limit and one signin.limited is written", async () => {
      const ip = peer();
      const before = Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM audit_events WHERE action = 'signin.failed'")).rows[0]!.n);
      for (let i = 0; i < 20; i++) await signIn(env, await startFlow(env), `flood-${i}`, GOOD, { remoteAddress: ip });
      const flow = await startFlow(env);
      const hold = holdHashQueue(0); // a POST that tried to hash now would get 503, not 429
      const limited = await signIn(env, flow, "flood-x", GOOD, { remoteAddress: ip });
      await signIn(env, flow, "flood-y", GOOD, { remoteAddress: ip });
      hold.release();
      expect(limited.status).toBe(429);
      expect(limited.html).toMatch(/Too many attempts, try again in \d+ minutes?/);
      const failed = Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM audit_events WHERE action = 'signin.failed'")).rows[0]!.n);
      expect(failed - before).toBe(20);
      expect((await env.db.query("SELECT 1 FROM audit_events WHERE action = 'signin.limited'")).rowCount).toBeGreaterThanOrEqual(1);
    });

    it("X-Real-IP is ignored without TRUST_PROXY", async () => {
      const ip = peer();
      for (let i = 0; i < 20; i++) await signIn(env, await startFlow(env), `xreal-${i}`, GOOD, { remoteAddress: ip, headers: { "x-real-ip": `198.51.100.${i}` } });
      expect((await signIn(env, await startFlow(env), "xreal-x", GOOD, { remoteAddress: ip, headers: { "x-real-ip": "198.51.100.99" } })).status).toBe(429);
    });

    it("form starts are limited to 60 per 15 minutes per IP", async () => {
      const ip = "10.88.9.9";
      const start = () => env.server.app.inject({ method: "GET", url: `/auth/authorize?${new URLSearchParams({ response_type: "code", client_id: "thoth-desktop", redirect_uri: REDIRECT, code_challenge: "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM", code_challenge_method: "S256", state: "s", provider: "password" })}`, headers: { host: HOST }, remoteAddress: ip });
      for (let i = 0; i < 60; i++) expect((await start()).statusCode).toBe(200);
      const limited = await start();
      expect(limited.statusCode).toBe(429);
      expect(limited.body).toMatch(/Too many attempts, try again in \d+ minutes?/);
    });
  });

  describe("transport (rule 4)", () => {
    it("every password POST refuses a missing, null or foreign Origin, even with Sec-Fetch-Site: same-origin; a bridge peer is fine", async () => {
      await passwordUser(env, "tess", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      for (const path of ["/auth/password", "/auth/password/change-step", "/auth/password/change"]) {
        for (const origin of [undefined, "null", "http://192.168.1.5:8080", "http://localhost:8080"]) {
          const flow = await startFlow(env);
          const res = await postForm(env, path, { state: flow.state, username: "tess", password: GOOD }, { cookie: flow.cookie, headers: { origin, "sec-fetch-site": "same-origin" }, remoteAddress: peer() });
          expect(res.status, `${path} ${origin}`).toBe(403);
        }
      }
      const flow = await startFlow(env);
      expect((await signIn(env, flow, "tess", GOOD, { remoteAddress: "10.88.0.2" })).html).toContain("Choose a new password");
    });
  });

  describe("the change page (/auth/password/change)", () => {
    const open = async () => {
      const res = await env.server.app.inject({ method: "GET", url: "/auth/password/change", headers: { host: HOST }, remoteAddress: peer() });
      const csrf = /name="csrf" value="([^"]+)"/.exec(res.body)?.[1] ?? "";
      const cookie = ([] as string[]).concat(res.headers["set-cookie"] ?? []).find((c) => c.startsWith("thoth_pwchange="))?.split(";")[0] ?? "";
      return { res, csrf, cookie };
    };

    it("changes a password with username and current password, no session; ends sign-in sessions", async () => {
      const user = await passwordUser(env, "uma");
      await env.db.query("INSERT INTO sessions (id, user_id, client_id, provider, expires_at) VALUES ('ses_uma', $1, 'thoth-desktop', 'password', now() + interval '1 day')", [user.userId]);
      const page = await open();
      expect(page.res.statusCode).toBe(200);
      expect(page.res.headers["referrer-policy"]).toBe("same-origin");
      const ok = await postForm(env, "/auth/password/change", { csrf: page.csrf, username: "uma", current: GOOD, password: NEW, password2: NEW }, { cookie: page.cookie, remoteAddress: peer() });
      expect(ok.status).toBe(200);
      expect(ok.html).toContain("Personal access tokens");
      expect((await env.db.query<{ v: number }>("SELECT version::int AS v FROM password_credentials WHERE user_id = $1", [user.userId])).rows[0]!.v).toBe(2);
      expect((await env.db.query("SELECT 1 FROM sessions WHERE id = 'ses_uma' AND revoked_at IS NOT NULL")).rowCount).toBe(1);
      codeFrom(await signIn(env, await startFlow(env), "uma", NEW, { remoteAddress: peer() }));
    });

    it("refuses a missing double-submit value, and an expired temporary password with the public answer", async () => {
      await passwordUser(env, "vera", GOOD, { mustChange: true, tempExpiresInSeconds: -1 });
      const page = await open();
      expect((await postForm(env, "/auth/password/change", { csrf: "nope", username: "vera", current: GOOD, password: NEW, password2: NEW }, { cookie: page.cookie, remoteAddress: peer() })).status).toBe(403);
      const res = await postForm(env, "/auth/password/change", { csrf: page.csrf, username: "vera", current: GOOD, password: NEW, password2: NEW }, { cookie: page.cookie, remoteAddress: peer() });
      expect([res.status, res.html.includes(WRONG)]).toEqual([400, true]);
    });

    it.runIf(pg)("a temporary password that expires while the change waits on the account lock does not become permanent (review I2)", async () => {
      const user = await passwordUser(env, "yuri", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
      const page = await open();
      const held = await holdRow(env, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.userId]);
      const pending = postForm(env, "/auth/password/change", { csrf: page.csrf, username: "yuri", current: GOOD, password: NEW, password2: NEW }, { cookie: page.cookie, remoteAddress: peer() });
      await waitForLockWaiters(env, 1);
      // The change's transaction has started (it waits on the lock), so this expiry falls after its now(): only a fresh
      // clock under the lock sees it (fails with now() in place of clock_timestamp()).
      await env.db.query("UPDATE password_credentials SET temp_expires_at = clock_timestamp() WHERE user_id = $1", [user.userId]);
      await new Promise((r) => setTimeout(r, 20));
      await held.release();
      const res = await pending;
      expect([res.status, res.html.includes(WRONG)]).toEqual([400, true]);
      expect((await env.db.query<{ version: number; must_change: boolean }>("SELECT version::int AS version, must_change FROM password_credentials WHERE user_id = $1", [user.userId])).rows[0]).toEqual({ version: 1, must_change: true });
    });

    it("16 KiB bodies: three 256-code-point passwords of 4-byte characters fit; 16,385 bytes is 413", async () => {
      await passwordUser(env, "wade");
      const page = await open();
      const big = "𝔞𝔟".repeat(128);
      expect([...big].length).toBe(256);
      const res = await postForm(env, "/auth/password/change", { csrf: page.csrf, username: "wade", current: big, password: big, password2: big }, { cookie: page.cookie, remoteAddress: peer() });
      expect(res.status).toBe(400); // the wrong current password, after parsing
      const over = await env.server.app.inject({ method: "POST", url: "/auth/password/change", headers: { host: HOST, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded", cookie: page.cookie }, payload: `csrf=${page.csrf}&x=${"a".repeat(16_385)}`, remoteAddress: peer() });
      expect(over.statusCode).toBe(413);
    });

    it("16 KiB + 1 without an Origin, and past the server's 1 MiB default: 413 on every password POST, before the route runs (review M1)", async () => {
      // Without an Origin the route itself would answer 403: only the route's own body limit can make these 413.
      const cases = [{ payload: `x=${"a".repeat(16_383)}`, headers: {} }, { payload: `x=${"a".repeat(1_100_000)}`, headers: { origin: ORIGIN } }];
      expect(cases[0]!.payload.length).toBe(16_385);
      for (const url of ["/auth/password", "/auth/password/change-step", "/auth/password/change"]) {
        for (const { payload, headers } of cases) {
          const res = await env.server.app.inject({ method: "POST", url, headers: { host: HOST, ...headers, "content-type": "application/x-www-form-urlencoded" }, payload, remoteAddress: peer() });
          expect([url, payload.length, res.statusCode]).toEqual([url, payload.length, 413]);
          expect(res.body).toContain("too large");
        }
      }
    });
  });

  it("an admin exists and no password account: the provider is not listed and /auth/password is 404", async () => {
    const other = await startTestEnv({ env: { PASSWORD_SIGNIN: "on" } });
    try {
      const admin = await other.user("Admin");
      await makeAdmin(other.db, admin.userId);
      await other.restart();
      expect((await other.server.app.inject({ method: "POST", url: "/auth/password", headers: { host: HOST, origin: ORIGIN }, remoteAddress: PEER_ADDRESS })).statusCode).toBe(404);
    } finally {
      await other.close();
    }
  });
});

const PEER_ADDRESS = "10.88.0.1";
