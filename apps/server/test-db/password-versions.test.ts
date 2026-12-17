/**
 * ADR-0067 rule 13 (credential versions, serialized on the account row) and rule 23 (invite pages with a password).
 * Each race holds the account row as a reset does (FOR UPDATE, then a raised version) while the other step waits on it.
 */
import pgDriver from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { makeAdmin } from "../src/admin.ts";
import { deadlockRetries } from "../src/db.ts";
import { deleteAccount } from "../src/maintenance.ts";
import { resetPassword } from "../src/password-accounts.ts";
import { hashPassword } from "../src/password.ts";
import { sha256Hex } from "../src/signin/secrets.ts";
import { TEST_DB, startTestEnv, windowRoom, type TestEnv } from "./helpers.ts";
import { GOOD, HOST, NEW, ORIGIN, changeStep, codeFrom, passwordUser, postForm, redeem, signIn, startFlow, stateOf, holdRow, waitForLockWaiters, type Flow } from "./password-support.ts";

const pg = TEST_DB === "postgres";

/**
 * The production reset (rule 13) made to commit first (review M3): it queues on the account row behind a held lock,
 * `step` queues behind it, and the hold is released. PostgreSQL grants row locks in order, so the reset commits first.
 */
async function resetFirst<T>(env: TestEnv, userId: string, step: () => Promise<T>): Promise<T> {
  const lock = await holdRow(env, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [userId]);
  const reset = resetPassword(env.server.deps.db, { userId, actorId: null, allowAdmin: true });
  await waitForLockWaiters(env, 1);
  const pending = step();
  await waitForLockWaiters(env, 2);
  await lock.release();
  expect((await reset).ok).toBe(true);
  return pending;
}

const cookieFrom = (headers: Record<string, unknown>, name: string) => ([] as string[]).concat((headers["set-cookie"] as string | string[] | undefined) ?? []).find((c) => c.startsWith(`${name}=`))?.split(";")[0];

describe("credential versions and invite pages (ADR-0067 rules 13, 23)", () => {
  let env: TestEnv;
  let owner: Awaited<ReturnType<TestEnv["user"]>>;
  let ws: string;
  beforeAll(async () => {
    env = await startTestEnv({ env: { PASSWORD_SIGNIN: "on" } });
    owner = await env.user("Owner");
    ws = await env.workspace("Team", { members: { [owner.userId]: "owner" } });
  });
  afterAll(() => env.close());
  beforeEach(() => windowRoom(env.db, 900, 60));

  const get = (url: string, cookie?: string) => env.server.app.inject({ method: "GET", url, headers: { host: HOST, ...(cookie ? { cookie } : {}) }, remoteAddress: "10.88.0.1" });

  /** An invite link, its page's password start, and the form flow it returns. */
  async function inviteFlow(by = owner, workspace = ws): Promise<{ token: string; flow: Flow; html: string }> {
    const res = await env.api(by, "POST", `/workspaces/${workspace}/invite-links`, { json: { role: "editor" } });
    expect(res.status).toBe(201);
    const token = res.json.token as string;
    const pageHtml = (await get(`/i/${token}`)).body;
    expect(pageHtml).toContain(`/i/${token}/sign-in?provider=password`);
    const start = await get(`/i/${token}/sign-in?provider=password`);
    expect(start.statusCode).toBe(200);
    expect(start.headers["referrer-policy"]).toBe("same-origin");
    expect(start.headers["content-security-policy"]).toContain("form-action 'self';");
    return { token, flow: { state: stateOf(start.body)!, cookie: cookieFrom(start.headers, "thoth_signin")!, verifier: "", status: start.statusCode, html: start.body, headers: start.headers }, html: start.body };
  }

  /** Signs in on the invite's form and follows the ticket to the join form; returns its CSRF value and the ticket cookie. */
  async function toJoinForm(flow: Flow, username: string, password: string) {
    const posted = await signIn(env, flow, username, password);
    expect(posted.status, posted.html.slice(0, 300)).toBe(302);
    expect(posted.location).toBe(`${ORIGIN}/i/accept`);
    const ticket = cookieFrom(posted.headers, "thoth_join")!;
    const ready = await get("/i/accept", ticket);
    const csrf = /name="csrf" value="([^"]+)"/.exec(ready.body)?.[1];
    expect(csrf).toBeDefined();
    return { ticket, csrf: csrf! };
  }
  const join = (ticket: string, csrf: string) => postForm(env, "/i/accept", { csrf }, { cookie: ticket });
  const member = async (userId: string) => (await env.db.query("SELECT 1 FROM memberships WHERE workspace_id = $1 AND user_id = $2", [ws, userId])).rowCount;

  it("a password user joins from an invite page; the form always says to ask the admin", async () => {
    const user = await passwordUser(env, "ivy");
    const { flow, html } = await inviteFlow();
    expect(html).toContain("No account? Ask this server&#39;s admin for one");
    const wrong = await signIn(env, flow, "no-such-person", GOOD);
    expect(wrong.html).toContain("No account? Ask this server&#39;s admin for one");
    const again = await signIn(env, flow, "ivy", "not the right passphrase");
    expect(again.html).toContain("No account? Ask this server&#39;s admin for one");
    const { ticket, csrf } = await toJoinForm(flow, "ivy", GOOD);
    expect((await env.db.query<{ v: number }>("SELECT credential_version::int AS v FROM invite_tickets WHERE user_id = $1", [user.userId])).rows[0]!.v).toBe(1);
    expect((await join(ticket, csrf)).status).toBe(200);
    expect(await member(user.userId)).toBe(1);
  });

  it("including after the change step", async () => {
    const user = await passwordUser(env, "jake", GOOD, { mustChange: true, tempExpiresInSeconds: 3600 });
    const { flow } = await inviteFlow();
    expect((await signIn(env, flow, "jake", GOOD)).html).toContain("Choose a new password");
    const changed = await changeStep(env, flow, NEW);
    expect(changed.status).toBe(302);
    const ticket = cookieFrom(changed.headers, "thoth_join")!;
    const csrf = /name="csrf" value="([^"]+)"/.exec((await get("/i/accept", ticket)).body)![1]!;
    expect((await join(ticket, csrf)).status).toBe(200);
    expect(await member(user.userId)).toBe(1);
  });

  it("invite pages offer sign-in only at a loopback origin without PUBLIC_URL", async () => {
    const res = await env.api(owner, "POST", `/workspaces/${ws}/invite-links`, { json: { role: "viewer" } });
    const lan = await env.server.app.inject({ method: "GET", url: `/i/${res.json.token}`, headers: { host: "192.168.1.5:8080" } });
    expect(lan.statusCode).toBe(200);
    expect(lan.body).not.toContain("sign-in?provider=");
    expect((await env.server.app.inject({ method: "GET", url: `/i/${res.json.token}/sign-in?provider=password`, headers: { host: "192.168.1.5:8080" } })).statusCode).toBe(404);
  });

  it.runIf(pg)("reset races code redemption: a reset that commits first makes the redemption refuse", async () => {
    const user = await passwordUser(env, "kim");
    const flow = await startFlow(env);
    const code = codeFrom(await signIn(env, flow, "kim", GOOD));
    expect((await resetFirst(env, user.userId, () => redeem(env, code, flow.verifier))).status).toBe(400);
    expect((await env.db.query("SELECT 1 FROM sessions WHERE user_id = $1", [user.userId])).rowCount).toBe(0);
  });

  it("reset races code redemption: a reset that commits after ends the session the redemption made", async () => {
    const user = await passwordUser(env, "lea");
    const flow = await startFlow(env);
    const code = codeFrom(await signIn(env, flow, "lea", GOOD));
    expect((await redeem(env, code, flow.verifier)).status).toBe(200);
    expect((await resetPassword(env.db, { userId: user.userId, actorId: null, allowAdmin: true })).ok).toBe(true);
    expect((await env.db.query("SELECT 1 FROM sessions WHERE user_id = $1 AND revoked_at IS NULL", [user.userId])).rowCount).toBe(0);
  });

  it.runIf(pg)("reset races invite join: a reset that commits first makes the join refuse", async () => {
    const user = await passwordUser(env, "max");
    const { flow } = await inviteFlow();
    const { ticket, csrf } = await toJoinForm(flow, "max", GOOD);
    expect((await resetFirst(env, user.userId, () => join(ticket, csrf))).status).toBe(404);
    expect(await member(user.userId)).toBe(0);
    // The ticket was not burnt by the refusal, but it no longer works.
    expect((await env.db.query("SELECT 1 FROM invite_tickets WHERE ticket_hash = $1 AND used_at IS NULL", [sha256Hex(ticket.split("=")[1]!)])).rowCount).toBe(1);
  });

  /** The production account deletion takes the account row first; `step` arrives behind it (review N1, N2). */
  async function deletionFirst<T>(userId: string, step: () => Promise<T>): Promise<{ deletion: string; result: T }> {
    const actor = await env.user("Deleting admin");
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

  it.runIf(pg)("invite join and an account deletion at once: no deadlock; the deletion wins, the join answers 404 (review N1)", async () => {
    const user = await passwordUser(env, "nell");
    const { flow } = await inviteFlow();
    const { ticket, csrf } = await toJoinForm(flow, "nell", GOOD);
    const { deletion, result } = await deletionFirst(user.userId, () => join(ticket, csrf));
    expect(deletion).toBe("deleted");
    expect(result.status).toBe(404);
    expect(await member(user.userId)).toBe(0);
  });

  it.runIf(pg)("invite join and the deletion of the workspace's only owner at once: no deadlock; the deletion wins, the join answers 404 (review B2)", async () => {
    const boss = await env.user("Sole owner");
    const solo = await env.workspace("Solo", { members: { [boss.userId]: "owner" } });
    const otis = await passwordUser(env, "otis");
    const { flow } = await inviteFlow(boss, solo);
    const { ticket, csrf } = await toJoinForm(flow, "otis", GOOD);
    const actor = await env.user("Deleting admin B2");
    deadlockRetries.count = 0;
    // The deletion queues on the workspace with the owner's row held; the join arrives behind it.
    const held = await holdRow(env, "SELECT 1 FROM workspaces WHERE id = $1 FOR UPDATE", [solo]);
    let deletion: Promise<string> | undefined;
    let joined: Promise<{ status: number }> | undefined;
    try {
      deletion = deleteAccount(env.server.deps.db, env.server.deps.blobs, boss.userId, actor.userId).then(() => "deleted", (error: unknown) => (error as Error).message);
      await waitForLockWaiters(env, 1);
      joined = join(ticket, csrf);
      await waitForLockWaiters(env, 2);
    } finally {
      await held.release();
    }
    expect(await deletion).toBe("deleted");
    expect((await joined!).status).toBe(404);
    expect((await env.db.query("SELECT 1 FROM memberships WHERE user_id = $1", [otis.userId])).rowCount).toBe(0);
    expect(deadlockRetries.count, "deadlock retries").toBe(0);
  });

  /**
   * Review round 4, item 1: an admin owner's workspace write (`write`, which locks the workspace and names the admin in a
   * foreign key) while the admin resets a joiner who is joining that workspace. Ada's row held: the reset queues on it
   * first, then the write, then the join (Jo's row, then the workspace). The old order closed a circle: the reset held Ada
   * and waited for Jo, the join held Jo and waited for the workspace, the write held the workspace and waited for Ada.
   */
  async function adminWriteDuringReset(tag: string, write: (ada: Awaited<ReturnType<TestEnv["user"]>>, workspace: string) => Promise<number>) {
    const ada = await env.user(`Admin owner ${tag}`);
    await env.db.query("UPDATE users SET is_server_admin = true WHERE id = $1", [ada.userId]);
    const shared = await env.workspace(`Shared ${tag}`, { members: { [ada.userId]: "owner" } });
    const jo = await passwordUser(env, `joan${tag}`);
    const { flow } = await inviteFlow(ada, shared);
    const { ticket, csrf } = await toJoinForm(flow, `joan${tag}`, GOOD);
    deadlockRetries.count = 0;
    const held = await holdRow(env, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [ada.userId]);
    let reset: Promise<unknown> | undefined;
    let written: Promise<number> | undefined;
    let joined: Promise<number> | undefined;
    let joinDone = false;
    try {
      reset = resetPassword(env.server.deps.db, { userId: jo.userId, actorId: ada.userId, allowAdmin: false }).then((r) => r, (error: unknown) => (error as Error).message);
      await waitForLockWaiters(env, 1);
      written = write(ada, shared);
      await waitForLockWaiters(env, 2);
      joined = join(ticket, csrf).then((r) => ((joinDone = true), r.status));
      // With the fixed order the join waits for nothing.
      await waitForLockWaiters(env, 3, () => joinDone);
    } finally {
      await held.release();
    }
    return { reset: await reset, written: await written, joined: await joined, retries: deadlockRetries.count, joUserId: jo.userId };
  }

  it.runIf(pg)("an admin owner soft-deletes a workspace while resetting a joiner who is joining it: no deadlock, no retry; all three finish (review round 4, item 1)", async () => {
    const r = await adminWriteDuringReset("r4", (ada, ws) => env.api(ada, "DELETE", `/workspaces/${ws}`).then((res) => res.status));
    expect(r).toMatchObject({ reset: { ok: true, userId: r.joUserId }, written: 204, joined: 200, retries: 0 });
  });

  it.runIf(pg)("the same with an invite link made instead: the admins' lock leaves foreign-key checks alone (review round 4, item 1, the class)", async () => {
    const r = await adminWriteDuringReset("r4i", (ada, ws) => env.api(ada, "POST", `/workspaces/${ws}/invite-links`, { json: { role: "viewer" } }).then((res) => res.status));
    expect(r).toMatchObject({ reset: { ok: true, userId: r.joUserId }, written: 201, joined: 200, retries: 0 });
  });

  it.runIf(pg)("a sole owner signs in through their own invite while the account is deleted: no deadlock; the deletion wins, the sign-in gets 404 and no ticket (review round 4, item 2)", async () => {
    const boss = await env.user("Bossy");
    await env.db.query("INSERT INTO password_credentials (user_id, username, hash, must_change) VALUES ($1, 'bossy', $2, false)", [boss.userId, await hashPassword(GOOD)]);
    const solo = await env.workspace("Solo R4", { members: { [boss.userId]: "owner" } });
    const { flow } = await inviteFlow(boss, solo);
    const actor = await env.user("Deleting admin R4");
    deadlockRetries.count = 0;
    // The ticket path's first statement: the insert before the fix, the account lock after it. Right before it runs, the
    // deletion takes Bossy's row and queues on the workspace; the ticket path then runs, and the hold is released.
    const first = /^(INSERT INTO invite_tickets|SELECT 1 FROM users WHERE id = \$1 AND deleted_at IS NULL AND disabled_at IS NULL FOR SHARE)/;
    const original = pgDriver.Client.prototype.query as (...args: unknown[]) => unknown;
    let armed = true;
    let deletion: Promise<string> | undefined;
    let released: Promise<void> | undefined;
    const spy = vi.spyOn(pgDriver.Client.prototype, "query").mockImplementation(function (this: pgDriver.Client, ...args: unknown[]) {
      if (!armed || typeof args[0] !== "string" || !first.test(args[0])) return original.apply(this, args);
      armed = false;
      return (async () => {
        const held = await holdRow(env, "SELECT 1 FROM workspaces WHERE id = $1 FOR UPDATE", [solo]);
        deletion = deleteAccount(env.server.deps.db, env.server.deps.blobs, boss.userId, actor.userId).then(() => "deleted", (error: unknown) => (error as Error).message);
        await waitForLockWaiters(env, 1);
        const result = original.apply(this, args);
        released = waitForLockWaiters(env, 2).finally(() => held.release());
        return result;
      })();
    } as never);
    try {
      const posted = await signIn(env, flow, "bossy", GOOD);
      await released;
      expect(armed, `${posted.status} ${posted.location} ${posted.html.slice(0, 200)}`).toBe(false);
      expect(await deletion).toBe("deleted");
      expect(posted.status).toBe(404);
      expect((await env.db.query("SELECT 1 FROM invite_tickets WHERE user_id = $1", [boss.userId])).rowCount).toBe(0);
      expect(deadlockRetries.count, "deadlock retries").toBe(0);
    } finally {
      spy.mockRestore();
    }
  });

  it.runIf(pg)("code redemption and an account deletion at once: no deadlock; the deletion wins, the redemption refuses (review N2)", async () => {
    const user = await passwordUser(env, "noel");
    const flow = await startFlow(env);
    const code = codeFrom(await signIn(env, flow, "noel", GOOD));
    const { deletion, result } = await deletionFirst(user.userId, () => redeem(env, code, flow.verifier));
    expect(deletion).toBe("deleted");
    expect(result.status).toBe(400);
    expect((await env.db.query("SELECT 1 FROM sessions WHERE user_id = $1", [user.userId])).rowCount).toBe(0);
  });

  it("reset races admin session creation: a reset that commits after the password check refuses the admin sign-in (review M3)", async () => {
    const admin = await passwordUser(env, "nora");
    await env.db.query("UPDATE users SET is_server_admin = true WHERE id = $1", [admin.userId]);
    const start = await env.server.app.inject({ method: "GET", url: "/admin/sign-in?provider=password", headers: { host: HOST }, remoteAddress: "10.88.0.1" });
    expect(start.statusCode, start.body.slice(0, 300)).toBe(200);
    const flow = { state: stateOf(start.body)!, cookie: cookieFrom(start.headers, "thoth_signin")!, verifier: "", status: 200, html: start.body, headers: start.headers };
    // The barrier: the password is verified and the request consumed; before the admin session's transaction starts, the
    // production reset commits. Only the session's own version check stands between them.
    const db = env.server.deps.db;
    const tx = db.tx;
    let reset: Awaited<ReturnType<typeof resetPassword>> | undefined;
    db.tx = (async (fn: Parameters<typeof tx>[0]) => {
      if (reset === undefined && new Error().stack?.includes("openSession")) reset = await resetPassword(env.db, { userId: admin.userId, actorId: null, allowAdmin: true });
      return tx.call(db, fn);
    }) as typeof tx;
    try {
      const res = await signIn(env, flow, "nora", GOOD);
      expect(reset?.ok).toBe(true);
      expect(res.status).toBe(403);
      expect(cookieFrom(res.headers, "thoth_admin")).toBeUndefined();
      expect((await env.db.query("SELECT 1 FROM admin_sessions WHERE user_id = $1", [admin.userId])).rowCount).toBe(0);
    } finally {
      db.tx = tx;
    }
  });

  it("the admin token form takes only personal access tokens: a sign-in access token is refused (review I1)", async () => {
    // A sign-in session's access token dies with its session (a reset ends it), but an admin session opened from it would
    // not: the form documents "personal access token", and only those are accepted.
    // An account with a personal access token (env.user) and a password.
    const admin = await env.user("Ines");
    await env.db.query("INSERT INTO password_credentials (user_id, username, hash, must_change) VALUES ($1, 'ines', $2, false)", [admin.userId, await hashPassword(GOOD)]);
    await env.db.query("UPDATE users SET is_server_admin = true WHERE id = $1", [admin.userId]);
    const flow = await startFlow(env);
    const accessToken = (await redeem(env, codeFrom(await signIn(env, flow, "ines", GOOD)), flow.verifier)).json.access_token!;
    expect((await env.api({ ...admin, token: accessToken, headers: { authorization: `Bearer ${accessToken}` } }, "GET", "/me")).status).toBe(200);
    const tokenSignIn = async (token: string) => {
      const form = await get("/admin");
      const pre = cookieFrom(form.headers, "thoth_admin_signin")!;
      const csrf = /name="csrf" value="([^"]+)"/.exec(form.body)![1]!;
      return postForm(env, "/admin/sign-in", { csrf, token, next: "/admin" }, { cookie: pre });
    };
    const refused = await tokenSignIn(accessToken);
    expect(refused.status).toBe(401);
    expect(cookieFrom(refused.headers, "thoth_admin")).toBeUndefined();
    expect((await env.db.query("SELECT 1 FROM admin_sessions WHERE user_id = $1", [admin.userId])).rowCount).toBe(0);
    // The same account's personal access token still opens the admin page.
    const opened = await tokenSignIn(admin.token);
    expect(opened.status).toBe(303);
    expect(cookieFrom(opened.headers, "thoth_admin")).toBeDefined();
  });

  it.runIf(pg)("web reset races Grant admin: whichever commits first decides (rule 10)", async () => {
    // A web reset's actor is an admin who can still sign in (review B3).
    const admin = await env.user("Resetting admin");
    await env.db.query("UPDATE users SET is_server_admin = true WHERE id = $1", [admin.userId]);
    const race = async (username: string, first: "grant" | "reset") => {
      const user = await passwordUser(env, username);
      const held = await holdRow(env, "SELECT 1 FROM users WHERE id = $1 FOR UPDATE", [user.userId]);
      // The racers use the server's pool: the test pool (3) holds the row and polls for waiters.
      const grantNow = () => makeAdmin(env.server.deps.db, user.userId, { actorId: admin.userId });
      const resetNow = () => resetPassword(env.server.deps.db, { userId: user.userId, actorId: admin.userId, allowAdmin: false });
      // PostgreSQL grants the row lock in arrival order, so `first` commits first.
      const a = first === "grant" ? grantNow() : resetNow();
      await waitForLockWaiters(env, 1);
      const b = first === "grant" ? resetNow() : grantNow();
      await waitForLockWaiters(env, 2);
      await held.release();
      return first === "grant" ? { grant: await a, reset: await b, user } : { reset: await a, grant: await b, user };
    };
    const grantFirst = await race("gina", "grant");
    expect(grantFirst.grant).toBe(true);
    expect(grantFirst.reset).toEqual({ ok: false, reason: "is_admin" });
    expect((await env.db.query<{ v: number }>("SELECT version::int AS v FROM password_credentials WHERE user_id = $1", [grantFirst.user.userId])).rows[0]!.v).toBe(1);
    const resetFirst = await race("hank", "reset");
    expect(resetFirst.reset).toMatchObject({ ok: true, userId: resetFirst.user.userId });
    expect(resetFirst.grant).toBe(true);
    expect((await env.db.query<{ v: number }>("SELECT version::int AS v FROM password_credentials WHERE user_id = $1", [resetFirst.user.userId])).rows[0]!.v).toBe(2);
  });
});
