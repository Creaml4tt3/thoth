/**
 * Lock order and the deadlock retry (Codex review, round 3). PostgreSQL only: PGlite has one connection and runs one
 * transaction at a time, so it never deadlocks and `retryOnDeadlock` only ever makes one attempt there.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { retryOnDeadlock } from "../src/db.ts";
import { startTestEnv, TEST_DB, type TestEnv } from "./helpers.ts";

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
    expect(await Promise.all([one("a", x.userId, y.userId, aHas, bLocked), one("b", y.userId, x.userId, bHas, aLocked)])).toEqual(["a", "b"]);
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

  it("any other error is not retried", async () => {
    let runs = 0;
    const other = Object.assign(new Error("unique violation"), { code: "23505" });
    await expect(retryOnDeadlock(async () => (runs++, Promise.reject(other)))).rejects.toBe(other);
    expect(runs).toBe(1);
  });
});
