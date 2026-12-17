import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inject } from "vitest";
import pg from "pg";
import { generateToken, hashToken } from "../src/auth.ts";
import { loadConfig, type ServerConfig } from "../src/config.ts";
import { createDatabase, type Database } from "../src/db.ts";
import { opaqueId } from "../src/ids.ts";
import { startServer, type RunningServer, type StartOptions } from "../src/server.ts";

/** `THOTH_TEST_DB=pglite` runs the suite on PGlite (ADR-0065 rule 19); the default is PostgreSQL in Podman. */
export const TEST_DB: "postgres" | "pglite" = process.env.THOTH_TEST_DB === "pglite" ? "pglite" : "postgres";

/**
 * A fresh, empty database. Dropped by `drop()`. On PostgreSQL, a new database in the shared container; on PGlite, a
 * new data folder (separate databases inside one PGlite instance are not real).
 */
export async function createTestDatabase(): Promise<{ url: string; drop(): Promise<void> }> {
  if (TEST_DB === "pglite") {
    const dir = await mkdtemp(join(tmpdir(), "thoth-pglite-"));
    return { url: `pglite://${join(dir, "db")}`, drop: () => rm(dir, { recursive: true, force: true }) };
  }
  const admin = new URL(inject("pgAdminUrl"));
  const name = `t_${randomBytes(6).toString("hex")}`;
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  await client.query(`CREATE DATABASE ${name}`);
  await client.end();
  const url = new URL(admin);
  url.pathname = `/${name}`;
  return {
    url: url.toString(),
    async drop() {
      const c = new pg.Client({ connectionString: admin.toString() });
      await c.connect();
      await c.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await c.end();
    },
  };
}

export interface TestPrincipal {
  userId: string;
  token: string;
  tokenId: string;
  headers: { authorization: string };
}

export interface TestEnv {
  server: RunningServer;
  db: Database;
  config: ServerConfig;
  blobDir: string;
  databaseUrl: string;
  url: string;
  /** Creates a user with a fresh personal access token. The token exists only in this process. */
  user(name: string): Promise<TestPrincipal>;
  workspace(name: string, options?: { exportRestricted?: boolean; members?: Record<string, "owner" | "manager" | "editor" | "viewer"> }): Promise<string>;
  /** Stops the server and starts a new one on the same database and blob directory. */
  restart(options?: StartOptions): Promise<void>;
  api(principal: TestPrincipal | null, method: string, path: string, init?: { headers?: Record<string, string>; json?: unknown; body?: Buffer | string | undefined; query?: Record<string, string> }): Promise<ApiResult>;
  close(): Promise<void>;
}

export interface ApiResult {
  status: number;
  headers: Headers;
  text: string;
  json: any;
  bytes: Buffer;
}

export async function startTestEnv(options: { startOptions?: StartOptions; configure?: (c: ServerConfig) => void; env?: Record<string, string> } = {}): Promise<TestEnv> {
  const database = await createTestDatabase();
  const blobDir = await mkdtemp(join(tmpdir(), "thoth-blobs-"));
  // ADR-0067: password sign-in is on by default in production; tests that need it pass PASSWORD_SIGNIN=on, so the others
  // keep their capabilities and 404s (config.test.ts pins the production default).
  const config = loadConfig({ DATABASE_URL: database.url, BLOB_DIR: blobDir, HOST: "127.0.0.1", PORT: "0", LOG_LEVEL: "silent", PASSWORD_SIGNIN: "off", ...options.env });
  options.configure?.(config);
  const env = {} as TestEnv;
  let startOptions = options.startOptions ?? {};
  const boot = async () => {
    env.server = await startServer(config, startOptions);
    env.url = env.server.url;
  };
  await boot();
  env.db = createDatabase(database.url, { max: 3 });
  Object.assign(env, { config, blobDir, databaseUrl: database.url });

  env.user = async (name) => {
    const userId = opaqueId("usr");
    await env.db.query("INSERT INTO users (id, display_name) VALUES ($1, $2)", [userId, name]);
    const token = generateToken();
    const tokenId = opaqueId("tok");
    await env.db.query("INSERT INTO access_tokens (id, user_id, token_hash) VALUES ($1, $2, $3)", [tokenId, userId, hashToken(token)]);
    return { userId, token, tokenId, headers: { authorization: `Bearer ${token}` } };
  };
  env.workspace = async (name, wsOptions = {}) => {
    const id = opaqueId("ws");
    await env.db.query("INSERT INTO workspaces (id, name, export_restricted) VALUES ($1, $2, $3)", [id, name, wsOptions.exportRestricted ?? false]);
    for (const [userId, role] of Object.entries(wsOptions.members ?? {})) await env.db.query("INSERT INTO memberships (workspace_id, user_id, role) VALUES ($1, $2, $3)", [id, userId, role]);
    return id;
  };
  env.restart = async (next) => {
    await env.server.close();
    if (next) startOptions = next;
    await boot();
  };
  env.api = async (principal, method, path, init = {}) => {
    const qs = init.query ? `?${new URLSearchParams(init.query).toString()}` : "";
    const headers: Record<string, string> = { ...(principal?.headers ?? {}), ...(init.headers ?? {}) };
    let body: Buffer | string | undefined = init.body;
    if (init.json !== undefined) {
      body = JSON.stringify(init.json);
      headers["content-type"] ??= "application/json";
    }
    const res = await fetch(`${env.url}/api/v1${path}${qs}`, { method, headers, ...(body === undefined ? {} : { body: body as never }) });
    const bytes = Buffer.from(await res.arrayBuffer());
    const text = bytes.toString("utf8");
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    return { status: res.status, headers: res.headers, text, json, bytes };
  };
  env.close = async () => {
    await env.server.close().catch(() => undefined);
    await env.db.close().catch(() => undefined);
    await rm(blobDir, { recursive: true, force: true });
    await database.drop();
  };
  return env;
}

/**
 * Fixed rate-limit windows (`hit()` in ratelimit.ts) start at multiples of `windowSeconds` on the database's clock, so
 * a test that counts up to a limit fails when a window ends mid-test. Pins the test to one window: waits until at least
 * `needSeconds` remain in the current one.
 */
export async function windowRoom(db: Database, windowSeconds: number, needSeconds = 30): Promise<void> {
  const left = Number((await db.query<{ s: string }>("SELECT $1::int - (floor(extract(epoch FROM now()))::bigint % $1::int) AS s", [windowSeconds])).rows[0]!.s);
  if (left < needSeconds) await new Promise((r) => setTimeout(r, (left + 0.3) * 1000));
}
