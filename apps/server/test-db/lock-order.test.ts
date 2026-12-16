/**
 * Lock order and the deadlock retry (Codex review, round 3). PostgreSQL only: PGlite has one connection and runs one
 * transaction at a time, so it never deadlocks and `retryOnDeadlock` only ever makes one attempt there.
 */
import pgDriver from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeAdmin } from "../src/admin.ts";
import { cleanupStatement, deadlockRetries, retryOnDeadlock } from "../src/db.ts";
import { deleteAccount, purgeAdminSessions } from "../src/maintenance.ts";
import { resetPassword } from "../src/password-accounts.ts";
import { startServer } from "../src/server.ts";
import { sha256Hex } from "../src/signin/secrets.ts";
import { purgeSignIn } from "../src/signin/sessions.ts";
import { startTestEnv, TEST_DB, windowRoom, type TestEnv } from "./helpers.ts";
import { GOOD, HOST, codeFrom, holdRow, passwordUser, redeem, signIn, startFlow, waitForLockWaiters } from "./password-support.ts";

const pg = TEST_DB === "postgres";

describe.runIf(pg)("the deadlock retry (review A)", () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await startTestEnv();
  });
  afterAll(() => env.close());

  it("two transactions locking two rows in opposite orders: PostgreSQL aborts one with 40P01, it runs again, both commit", async () => {
    const [x, y] = [await env.user("Row X"), await env.user("Row Y")];
    const runs = { a: 0, b: 0 };
    let aHas!: () => void;
    let bHas!: () => void;
    const aLocked = new Promise<void>((r) => (aHas = r));
    const bLocked = new Promise<void>((r) => (bHas = r));
    const db = env.server.deps.db;
    const one = (name: "a" | "b", first: string, second: string, mine: () => void, theirs: Promise<void>) =>
      retryOnDeadlock(() =>
        db.tx(async (tx) => {
          runs[name]++;
          await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [first]);
          mine();
          await theirs; // both hold their first row before either asks for its second
          await tx.query("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [second]);
          await tx.query("UPDATE users SET display_name = display_name || $2 WHERE id = $1", [first, `+${name}`]);
          return name;
        }),
      );
    const before = deadlockRetries.count;
    expect(await Promise.all([one("a", x.userId, y.userId, aHas, bLocked), one("b", y.userId, x.userId, bHas, aLocked)])).toEqual(["a", "b"]);
    expect(deadlockRetries.count - before).toBe(1);
    // One of them was the deadlock victim and ran a second time; the other ran once.
    expect([runs.a, runs.b].sort()).toEqual([1, 2]);
    const names = (await env.db.query<{ display_name: string }>("SELECT display_name FROM users WHERE id = ANY($1) ORDER BY display_name", [[x.userId, y.userId]])).rows.map((r) => r.display_name);
    expect(names).toEqual(["Row X+a", "Row Y+b"]);
  });
});

describe("the deadlock retry gives up (review A)", () => {
  it("a callback that keeps deadlocking runs 3 times, then the 40P01 error comes back (the request's 503)", async () => {
    let runs = 0;
    const deadlock = Object.assign(new Error("deadlock detected"), { code: "40P01" });
    await expect(retryOnDeadlock(async () => (runs++, Promise.reject(deadlock)))).rejects.toBe(deadlock);
    expect(runs).toBe(3);
  });

  it("a cleanup statement that keeps deadlocking runs 3 times, then counts 0 and leaves the rows for the next run; any other error goes through", async () => {
    let runs = 0;
    const deadlock = Object.assign(new Error("deadlock detected"), { code: "40P01" });
    const failing = (error: Error) => ({ query: async () => (runs++, Promise.reject(error)) }) as never;
    expect(await cleanupStatement(failing(deadlock), "DELETE FROM admin_sessions WHERE expires_at <= now()")).toBe(0);
    expect(runs).toBe(3);
    const other = Object.assign(new Error("relation does not exist"), { code: "42P01" });
    await expect(cleanupStatement(failing(other), "DELETE FROM nowhere")).rejects.toBe(other);
  });

  it("any other error is not retried", async () => {
    let runs = 0;
    const other = Object.assign(new Error("unique violation"), { code: "23505" });
    await expect(retryOnDeadlock(async () => (runs++, Promise.reject(other)))).rejects.toBe(other);
    expect(runs).toBe(1);
  });
});

describe.runIf(pg)("lock order against the production account deletion and cleanup (review B)", () => {
  let env: TestEnv;
  beforeAll(async () => {
    env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on" } });
  });
  afterAll(() => env.close());
  beforeEach(() => windowRoom(env.db, 900, 60));

  const settle = <T>(p: Promise<T>) => p.then((v) => v, (error: unknown) => (error as Error).message);
  /** `first` queues on the row behind a held lock, then `second` arrives behind it; then the hold is released. */
  async function inOrder<A, B>(sql: string, id: string, first: () => Promise<A>, second: () => Promise<B>): Promise<[A | string, B | string]> {
    // No retry may rescue the race (re-check 3): a wrong order deadlocks, and the counter shows it.
    deadlockRetries.count = 0;
    const held = await holdRow(env, sql, [id]);
    let a: Promise<A | string> | undefined;
    let b: Promise<B | string> | undefined;
    try {
      a = settle(first());
      await waitForLockWaiters(env, 1);
      b = settle(second());
      await waitForLockWaiters(env, 2);
    } finally {
      await held.release();
    }
    const results: [A | string, B | string] = [await a, await b];
    expect(deadlockRetries.count, "deadlock retries").toBe(0);
    return results;
  }
  const deletion = (userId: string, actorId: string) => () => deleteAccount(env.server.deps.db, env.server.deps.blobs, userId, actorId).then(() => "deleted");

  it("B1: Grant admin and a deletion of that account at once: no deadlock; the deletion wins, the grant finds no user", async () => {
    const tess = await env.user("Tess");
    const actor = await env.user("Deleter B1");
    const [deleted, granted] = await inOrder("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", tess.userId, deletion(tess.userId, actor.userId), () => makeAdmin(env.server.deps.db, tess.userId));
    expect(deleted).toBe("deleted");
    expect(granted).toBe("no such user");
  });

  async function twoAdminsAndTara(tag: string) {
    const [ana, bo] = [await env.user(`Ana ${tag}`), await env.user(`Bo ${tag}`)];
    await env.db.query("UPDATE users SET is_server_admin = true WHERE id = ANY($1)", [[ana.userId, bo.userId]]);
    const tara = await passwordUser(env, `tara${tag}`);
    return { ana, bo, tara };
  }
  const version = async (userId: string) => (await env.db.query<{ version: number }>("SELECT version::int AS version FROM password_credentials WHERE user_id = $1", [userId])).rows[0]!.version;

  it("B3: a web reset by one admin while another admin is deleted: no deadlock; both finish", async () => {
    const { ana, bo, tara } = await twoAdminsAndTara("b3");
    // Ana reset Tara before: deleting Ana sets that credential's updated_by to NULL, so the deletion reaches Tara's row,
    // while Bo's reset of Tara needs Bo's row, which the deletion holds through lockAdmins().
    await env.db.query("UPDATE password_credentials SET updated_by = $2 WHERE user_id = $1", [tara.userId, ana.userId]);
    const [deleted, reset] = await inOrder("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", bo.userId, deletion(ana.userId, bo.userId), () => resetPassword(env.server.deps.db, { userId: tara.userId, actorId: bo.userId, allowAdmin: false }));
    expect(deleted).toBe("deleted");
    expect(reset).toMatchObject({ ok: true, userId: tara.userId });
    expect(await version(tara.userId)).toBe(2);
  });

  it("B3: a web reset by an admin who is being deleted: the deletion wins, the reset is refused and changes nothing", async () => {
    const { ana, bo, tara } = await twoAdminsAndTara("b3x");
    const [deleted, reset] = await inOrder("SELECT 1 FROM users WHERE id = $1 FOR UPDATE", ana.userId, deletion(ana.userId, bo.userId), () => resetPassword(env.server.deps.db, { userId: tara.userId, actorId: ana.userId, allowAdmin: false }));
    expect(deleted).toBe("deleted");
    expect(reset).toEqual({ ok: false, reason: "not_admin" });
    expect(await version(tara.userId)).toBe(1);
  });

  it("B4: a refresh and the session cleanup at once: no deadlock; the cleanup removes the revoked session, the refresh is refused", async () => {
    await passwordUser(env, "rhea");
    const flow = await startFlow(env);
    const tokens = (await redeem(env, codeFrom(await signIn(env, flow, "rhea", GOOD)), flow.verifier)).json;
    const session = (await env.db.query<{ id: string }>("SELECT session_id AS id FROM refresh_tokens WHERE token_hash = $1", [sha256Hex(tokens.refresh_token!)])).rows[0]!.id;
    await env.db.query("UPDATE sessions SET revoked_at = now() WHERE id = $1", [session]);
    const refresh = () =>
      env.server.app.inject({ method: "POST", url: "/auth/token", headers: { host: HOST, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams({ grant_type: "refresh_token", client_id: "thoth-desktop", refresh_token: tokens.refresh_token! }).toString() }).then((r) => r.statusCode);
    const [cleaned, refreshed] = await inOrder("SELECT 1 FROM sessions WHERE id = $1 FOR UPDATE", session, () => purgeSignIn(env.server.deps.db), refresh);
    expect(typeof cleaned).toBe("number");
    expect(refreshed).toBe(400);
    expect((await env.db.query("SELECT 1 FROM sessions WHERE id = $1", [session])).rowCount).toBe(0);
  });

  it("B5: two starts with the same ADMIN_PASSWORD, the second right between its own checks: it starts normally and says an admin exists", async () => {
    const fresh = await startTestEnv({ env: { PASSWORD_SIGNIN: "on", ADMIN_PAGE: "off" } });
    const lines: string[] = [];
    const config = { ...fresh.config, adminBootstrap: { username: "root", password: GOOD }, logLevel: "info" as const, port: 0 };
    const started: { close(): Promise<void> }[] = [];
    // The real startup path for both. The first runs whole right after the second's "no admin yet?" check returns.
    const query = pgDriver.Pool.prototype.query;
    let armed = true;
    const spy = vi.spyOn(pgDriver.Pool.prototype, "query").mockImplementation(async function (this: pgDriver.Pool, ...args: unknown[]) {
      const result = await (query as (...a: unknown[]) => Promise<unknown>).apply(this, args);
      if (armed && typeof args[0] === "string" && args[0].startsWith("SELECT 1 WHERE NOT EXISTS (SELECT 1 FROM users WHERE is_server_admin")) {
        armed = false;
        started.push(await startServer(config, { logStream: { write: () => undefined } }));
      }
      return result;
    } as never);
    try {
      const second = await startServer(config, { logStream: { write: (line: string) => void lines.push((JSON.parse(line) as { msg: string }).msg) } }).then(
        (s) => (started.push(s), "started"),
        (error: unknown) => (error as Error).message,
      );
      expect(armed).toBe(false);
      expect(second).toBe("started");
      expect(lines).toContain("ADMIN_PASSWORD is ignored: an admin exists. Remove it.");
      expect((await fresh.db.query("SELECT 1 FROM users u JOIN password_credentials c ON c.user_id = u.id WHERE c.username = 'root' AND u.is_server_admin")).rowCount).toBe(1);
    } finally {
      spy.mockRestore();
      for (const s of started) await s.close();
      await fresh.close();
    }
  });
});

describe.runIf(pg)("the token cleanup against an account deletion (review round 4, item 3)", () => {
  it("they visit refresh tokens in opposite orders: the cleanup statement is retried on its own and the run finishes", async () => {
    const fresh = await startTestEnv();
    try {
      const [two, other, actor] = [await fresh.user("Two sessions"), await fresh.user("Bystander"), await fresh.user("Deleter R4")];
      const [s1, s2, s0] = ["ses_r4_one", "ses_r4_two", "ses_r4_other"];
      for (const [id, userId] of [[s1, two.userId], [s2, two.userId], [s0, other.userId]] as const) {
        await fresh.db.query("INSERT INTO sessions (id, user_id, client_id, provider, expires_at) VALUES ($1, $2, 'thoth-desktop', 'password', now() + interval '1 day')", [id, userId]);
      }
      // Inserted (and expiring) in the order r2, r0, r1: the cleanup visits them so. Deleting the account deletes s1 then
      // s2, so its cascade takes r1 then r2. Holding r0 stops the cleanup with r2 in hand.
      const [r1, r2, r0] = ["a".repeat(64), "b".repeat(64), "0".repeat(64)];
      for (const [hash, session, days] of [[r2, s2, 10], [r0, s0, 9], [r1, s1, 8]] as const) {
        await fresh.db.query("INSERT INTO refresh_tokens (token_hash, session_id, expires_at) VALUES ($1, $2, now() - make_interval(days => $3))", [hash, session, days]);
      }
      const held = await holdRow(fresh, "SELECT 1 FROM refresh_tokens WHERE token_hash = $1 FOR UPDATE", [r0]);
      const before = deadlockRetries.count;
      let cleanup: Promise<number | string> | undefined;
      let deletion: Promise<string> | undefined;
      try {
        cleanup = purgeSignIn(fresh.server.deps.db).then((n) => n, (error: unknown) => (error as Error).message);
        await waitForLockWaiters(fresh, 1);
        deletion = deleteAccount(fresh.server.deps.db, fresh.server.deps.blobs, two.userId, actor.userId).then(() => "deleted", (error: unknown) => (error as Error).message);
        await waitForLockWaiters(fresh, 2);
        // Past the deletion's one deadlock check (deadlock_timeout, 1 s), so the cleanup, waiting last, is the victim.
        await new Promise((r) => setTimeout(r, 1500));
      } finally {
        await held.release();
      }
      expect(await deletion).toBe("deleted");
      // The cleanup lost once and ran its statement again, which then deleted only the bystander's token.
      expect(await cleanup).toBe(1);
      expect(deadlockRetries.count - before).toBe(1);
      expect((await fresh.db.query("SELECT 1 FROM refresh_tokens WHERE token_hash = ANY($1)", [[r0, r1, r2]])).rowCount).toBe(0);
    } finally {
      await fresh.close();
    }
  });
});

describe.runIf(pg)("the admin session cleanup against an account deletion (review re-check 4)", () => {
  it("they visit admin sessions in opposite orders: the cleanup statement is retried on its own and maintenance goes on", async () => {
    const fresh = await startTestEnv();
    try {
      const [two, other, filler, actor] = [await fresh.user("Two admin sessions"), await fresh.user("Bystander"), await fresh.user("Filler"), await fresh.user("Deleter")];
      // Enough live rows that the cleanup reads the expires_at index (expiry order) and the deletion the user_id index
      // (row order): a1 is stored first but expires last, so the two visit a1 and a2 in opposite orders.
      await fresh.db.query("INSERT INTO admin_sessions (session_hash, user_id, expires_at) SELECT md5(i::text) || md5((-i)::text), $1, now() + interval '1 hour' FROM generate_series(1, 5000) i", [filler.userId]);
      const [a1, b0, a2] = ["a".repeat(64), "0".repeat(64), "b".repeat(64)];
      for (const [hash, userId, minutes] of [[a1, two.userId, 10], [b0, other.userId, 20], [a2, two.userId, 30]] as const) {
        await fresh.db.query("INSERT INTO admin_sessions (session_hash, user_id, expires_at) VALUES ($1, $2, now() - make_interval(mins => $3))", [hash, userId, minutes]);
      }
      await fresh.db.query("ANALYZE admin_sessions");
      // Holding b0 stops the cleanup with a2 in hand; the deletion then takes a1 and waits for a2.
      const held = await holdRow(fresh, "SELECT 1 FROM admin_sessions WHERE session_hash = $1 FOR UPDATE", [b0]);
      const before = deadlockRetries.count;
      let cleanup: Promise<number | string> | undefined;
      let deletion: Promise<string> | undefined;
      try {
        cleanup = purgeAdminSessions(fresh.server.deps.db).then((n) => n, (error: unknown) => (error as Error).message);
        await waitForLockWaiters(fresh, 1);
        deletion = deleteAccount(fresh.server.deps.db, fresh.server.deps.blobs, two.userId, actor.userId).then(() => "deleted", (error: unknown) => (error as Error).message);
        await waitForLockWaiters(fresh, 2);
        // Past the deletion's one deadlock check (deadlock_timeout, 1 s), so the cleanup, waiting last, is the victim.
        await new Promise((r) => setTimeout(r, 1500));
      } finally {
        await held.release();
      }
      expect(await deletion).toBe("deleted");
      expect(await cleanup).toBe(1);
      expect(deadlockRetries.count - before).toBe(1);
      expect((await fresh.db.query("SELECT 1 FROM admin_sessions WHERE session_hash = ANY($1)", [[a1, b0, a2]])).rowCount).toBe(0);
    } finally {
      await fresh.close();
    }
  });
});
