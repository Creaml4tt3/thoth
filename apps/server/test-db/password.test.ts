/**
 * ADR-0067 rule 11: admission before hashing. Limits are not settings: they hold on a server with every rate-limit
 * variable unset, per IP and per typed username, and parallel attempts never pass them.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PASSWORD_LIMITS, admitPassword, admitSetup, admitStart } from "../src/password.ts";
import { startTestEnv, windowRoom, type TestEnv } from "./helpers.ts";

describe("password admission (ADR-0067 rule 11)", () => {
  let env: TestEnv;
  let n = 0;
  /** A fresh client address per test, so tests never share a counter. */
  const ip = () => `203.0.113.${++n}`;

  beforeAll(async () => {
    env = await startTestEnv();
    expect(env.config.rateLimit.perIp).toBeUndefined();
    expect(env.config.rateLimit.perAccount).toBeUndefined();
  });
  afterAll(() => env.close());

  it("limits reached with no limit settings: 20 per IP, then refused with minutes left, the first refusal marked", async () => {
    expect(PASSWORD_LIMITS).toEqual({ ip: { limit: 20, window: 900 }, name: { limit: 10, window: 900 }, starts: { limit: 60, window: 900 }, setup: { limit: 10, window: 900 } });
    await windowRoom(env.db, 900, 60);
    const from = ip();
    for (let i = 0; i < 20; i++) expect(await admitPassword(env.db, { ip: from, username: `user${i}` })).toEqual({ ok: true });
    const first = await admitPassword(env.db, { ip: from, username: "another" });
    expect(first).toMatchObject({ ok: false, first: true });
    expect((first as { minutes: number }).minutes).toBeGreaterThanOrEqual(1);
    expect((first as { minutes: number }).minutes).toBeLessThanOrEqual(15);
    expect(await admitPassword(env.db, { ip: from, username: "another" })).toMatchObject({ ok: false, first: false });
    // A refusal by IP does not count against the name.
    for (let i = 0; i < 10; i++) expect(await admitPassword(env.db, { ip: ip(), username: "another" }), `name try ${i}`).toEqual({ ok: true });
  });

  it("10 per typed username from any address, trimmed and lower-cased, whether or not the account exists", async () => {
    await windowRoom(env.db, 900, 60);
    for (const name of ["admin", "nobody-here", "disabled-one"]) {
      for (let i = 0; i < 10; i++) expect(await admitPassword(env.db, { ip: ip(), username: i % 2 ? ` ${name.toUpperCase()} ` : name })).toEqual({ ok: true });
      expect(await admitPassword(env.db, { ip: ip(), username: name })).toMatchObject({ ok: false, first: true });
    }
  });

  it("parallel attempts never pass a limit", async () => {
    await windowRoom(env.db, 900, 60);
    const from = ip();
    const results = await Promise.all(Array.from({ length: 40 }, (_, i) => admitPassword(env.db, { ip: from, username: `p${i}` })));
    expect(results.filter((r) => r.ok)).toHaveLength(20);
    expect(results.filter((r) => !r.ok && r.first)).toHaveLength(1);
  });

  it("form starts: 60 per IP; setup POSTs: 10 per IP", async () => {
    await windowRoom(env.db, 900, 60);
    const a = ip();
    for (let i = 0; i < 60; i++) expect((await admitStart(env.db, a)).ok).toBe(true);
    expect(await admitStart(env.db, a)).toMatchObject({ ok: false });
    const b = ip();
    for (let i = 0; i < 10; i++) expect((await admitSetup(env.db, b)).ok).toBe(true);
    expect(await admitSetup(env.db, b)).toMatchObject({ ok: false });
    // Separate counters: the setup budget of `a` is untouched by its form starts.
    expect((await admitSetup(env.db, a)).ok).toBe(true);
  });

  it("stores no address or username in the clear", async () => {
    await windowRoom(env.db, 900, 60);
    await admitPassword(env.db, { ip: "198.51.100.77", username: "secret-name" });
    const keys = (await env.db.query<{ key: string }>("SELECT key FROM rate_limits")).rows.map((r) => r.key);
    expect(keys.some((k) => k.includes("198.51.100.77") || k.includes("secret-name"))).toBe(false);
    expect(keys.some((k) => /^pw-ip:[0-9a-f]{64}$/.test(k))).toBe(true);
    expect(keys.some((k) => /^pw-name:[0-9a-f]{64}$/.test(k))).toBe(true);
  });
});
