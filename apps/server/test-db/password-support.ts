/** Shared helpers for the ADR-0067 password tests: accounts, a form flow through `inject`, and lock-order barriers. */
import { expect } from "vitest";
import { opaqueId } from "../src/ids.ts";
import { hashPassword, hashQueue } from "../src/password.ts";
import { randomSecret, s256 } from "../src/signin/secrets.ts";
import type { TestEnv } from "./helpers.ts";

export const HOST = "127.0.0.1:8080";
export const ORIGIN = "http://127.0.0.1:8080";
export const REDIRECT = "http://127.0.0.1:53682/callback";
export const GOOD = "a long and unusual passphrase";
export const NEW = "another long and unusual passphrase";
export const PEER = "10.88.0.1"; // a bridge address, as Docker or Podman show a host browser

export interface PasswordUser {
  userId: string;
  username: string;
}

/** An account with a password, written directly (the admin page and CLI make them in Task 6). */
export async function passwordUser(env: TestEnv, username: string, password = GOOD, options: { mustChange?: boolean; tempExpiresInSeconds?: number | null; disabled?: boolean; displayName?: string } = {}): Promise<PasswordUser> {
  const userId = opaqueId("usr");
  await env.db.query("INSERT INTO users (id, display_name, disabled_at) VALUES ($1, $2, CASE WHEN $3 THEN now() END)", [userId, options.displayName ?? username, options.disabled ?? false]);
  await env.db.query(
    "INSERT INTO password_credentials (user_id, username, hash, must_change, temp_expires_at) VALUES ($1, $2, $3, $4, CASE WHEN $5::int IS NULL THEN NULL ELSE now() + make_interval(secs => $5::int) END)",
    [userId, username, await hashPassword(password), options.mustChange ?? false, options.tempExpiresInSeconds ?? null],
  );
  return { userId, username };
}

export interface Flow {
  state: string;
  cookie: string;
  verifier: string;
  status: number;
  html: string;
  headers: Record<string, unknown>;
}

export const stateOf = (html: string): string | undefined => /name="state" value="([^"]+)"/.exec(html)?.[1];

/** GET /auth/authorize for the desktop client with provider=password, as a browser at `host`. */
let starts = 0;
export async function startFlow(env: TestEnv, options: { host?: string; redirect?: string; clientState?: string; remoteAddress?: string } = {}): Promise<Flow> {
  const verifier = randomSecret();
  const query = new URLSearchParams({ response_type: "code", client_id: "thoth-desktop", redirect_uri: options.redirect ?? REDIRECT, code_challenge: s256(verifier), code_challenge_method: "S256", state: options.clientState ?? "client-state-1", provider: "password" });
  const res = await env.server.app.inject({ method: "GET", url: `/auth/authorize?${query}`, headers: { host: options.host ?? HOST }, remoteAddress: options.remoteAddress ?? `10.77.${Math.floor(++starts / 250)}.${starts % 250}` });
  const setCookie = ([] as string[]).concat(res.headers["set-cookie"] ?? []);
  const cookie = setCookie.find((c) => c.startsWith("thoth_signin="))?.split(";")[0] ?? "";
  return { state: stateOf(res.body) ?? "", cookie, verifier, status: res.statusCode, html: res.body, headers: res.headers };
}

export interface Posted {
  status: number;
  html: string;
  location: string | undefined;
  headers: Record<string, unknown>;
}

/** A form POST as the browser sends it: urlencoded, the binding cookie, `Origin` of the page (override with headers). */
export async function postForm(env: TestEnv, path: string, fields: Record<string, string>, options: { cookie?: string; headers?: Record<string, string | undefined>; remoteAddress?: string } = {}): Promise<Posted> {
  const headers: Record<string, string> = { host: HOST, origin: ORIGIN, "content-type": "application/x-www-form-urlencoded" };
  if (options.cookie) headers.cookie = options.cookie;
  for (const [k, v] of Object.entries(options.headers ?? {})) {
    if (v === undefined) delete headers[k];
    else headers[k] = v;
  }
  const res = await env.server.app.inject({ method: "POST", url: path, headers, payload: new URLSearchParams(fields).toString(), remoteAddress: options.remoteAddress ?? PEER });
  return { status: res.statusCode, html: res.body, location: res.headers.location as string | undefined, headers: res.headers };
}

export const signIn = (env: TestEnv, flow: Flow, username: string, password: string, options: Parameters<typeof postForm>[3] = {}) => postForm(env, "/auth/password", { state: flow.state, username, password }, { cookie: flow.cookie, ...options });
export const changeStep = (env: TestEnv, flow: Flow, password: string, password2 = password, options: Parameters<typeof postForm>[3] = {}) => postForm(env, "/auth/password/change-step", { state: flow.state, password, password2 }, { cookie: flow.cookie, ...options });

/** The code in a completion redirect, after checking it goes to the client with its state and `iss`. */
export function codeFrom(posted: Posted, options: { iss?: string; clientState?: string; redirect?: string } = {}): string {
  expect(posted.status, posted.html.slice(0, 400)).toBe(303);
  const url = new URL(posted.location!);
  expect(`${url.origin}${url.pathname}`).toBe(options.redirect ?? REDIRECT);
  expect(url.searchParams.get("state")).toBe(options.clientState ?? "client-state-1");
  expect(url.searchParams.get("iss")).toBe(options.iss ?? ORIGIN);
  return url.searchParams.get("code")!;
}

/** Redeems a code at /auth/token for the desktop client. */
export async function redeem(env: TestEnv, code: string, verifier: string, host = HOST) {
  const res = await env.server.app.inject({ method: "POST", url: "/auth/token", headers: { host, "content-type": "application/x-www-form-urlencoded" }, payload: new URLSearchParams({ grant_type: "authorization_code", client_id: "thoth-desktop", code, redirect_uri: REDIRECT, code_verifier: verifier }).toString() });
  return { status: res.statusCode, json: res.json() as Record<string, string> };
}

export const stateHash = async (flow: Flow) => (await import("../src/signin/secrets.ts")).sha256Hex(flow.state);

/** The auth request row of a flow. */
export async function requestRow(env: TestEnv, flow: Flow) {
  return (await env.db.query<{ password_attempts: number; consumed: boolean; password_user_id: string | null; origin: string | null }>("SELECT password_attempts, consumed_at IS NOT NULL AS consumed, password_user_id, origin FROM auth_requests WHERE state_hash = $1", [await stateHash(flow)])).rows[0];
}

/** Blocks every hashing slot and waiting place but `free`, until `release()` (ADR-0067 rule 15's queue, in this process). */
export function holdHashQueue(free = 0): { release(): void; ready: Promise<void> } {
  let released = false;
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  const blockers = 2 + 16 - free;
  // Blockers still waiting start after release() and pass the open gate at once.
  for (let i = 0; i < blockers; i++) hashQueue.run(() => (released ? Promise.resolve() : gate)).catch(() => undefined);
  return {
    release: () => {
      released = true;
      open();
    },
    ready: Promise.resolve(),
  };
}

/** Waits until `n` hashing jobs are queued or running in this process. */
export async function waitForQueue(n: number): Promise<void> {
  for (let i = 0; i < 400 && hashQueue.size < n; i++) await new Promise((r) => setTimeout(r, 10));
  expect(hashQueue.size).toBeGreaterThanOrEqual(n);
}

/** PostgreSQL only: waits until `n` sessions of this database wait on a lock (the barrier for ordered races). */
export async function waitForLockWaiters(env: TestEnv, n: number, done?: () => boolean): Promise<void> {
  for (let i = 0; i < 500; i++) {
    if (done?.()) return;
    const waiting = Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'")).rows[0]!.n);
    if (waiting >= n) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`fewer than ${n} sessions waited on a lock`);
}

/**
 * PostgreSQL only: holds `FOR UPDATE` on a row in its own transaction until `release()`. Callers queue behind it, and
 * PostgreSQL grants the lock to waiters in arrival order, which makes the order of a race the test's to choose.
 */
export async function holdRow(env: TestEnv, sql: string, values: unknown[]): Promise<{ release(): Promise<void> }> {
  let release!: () => void;
  const released = new Promise<void>((r) => (release = r));
  let locked!: () => void;
  const isLocked = new Promise<void>((r) => (locked = r));
  const done = env.db.tx(async (tx) => {
    await tx.query(sql, values);
    locked();
    await released;
  });
  await isLocked;
  return {
    async release() {
      release();
      await done;
    },
  };
}
