/**
 * The Vercel Function as `scripts/build-vercel.ts` builds it (review I4): a self-hosted serverless deploy with
 * ADMIN_PASSWORD makes its admin on the first request, which reads the password blocklist, so the bundle must carry the
 * list (and the function folder its license). And a boot that fails closes its database pool. PostgreSQL only: a
 * serverless host refuses PGlite.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startTestEnv, TEST_DB, type TestEnv } from "./helpers.ts";

const GOOD = "a long and unusual passphrase";
const SERVER = join(import.meta.dirname, "..");
type Handler = (req: IncomingMessage, res: ServerResponse) => Promise<void>;

async function firstRequest(handler: Handler): Promise<number> {
  const server = createServer((req, res) => void handler(req, res));
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    return (await fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/api/v1/capabilities`)).status;
  } finally {
    await new Promise<void>((done) => server.close(() => done()));
  }
}

const serverlessEnv = (env: TestEnv, extra: Record<string, string>) => ({ DATABASE_URL: env.databaseUrl, MIGRATE_ON_START: "false", EVENTS: "off", PASSWORD_SIGNIN: "on", LOG_LEVEL: "silent", BLOB_STORE: "postgres", ...extra });

describe.runIf(TEST_DB === "postgres")("the Vercel Function (review I4)", () => {
  it("the built bundle makes the admin from ADMIN_PASSWORD on its first request; the folder carries the blocklist license", { timeout: 180_000 }, async () => {
    const out = await mkdtemp(join(tmpdir(), "thoth-vercel-"));
    const env = await startTestEnv({ env: { ADMIN_PAGE: "off" } });
    const saved = { ...process.env };
    try {
      execFileSync(process.execPath, [join(SERVER, "scripts", "build-vercel.ts"), out], { cwd: SERVER, stdio: "pipe" });
      const fn = join(out, "functions", "index.func");
      expect(readFileSync(join(fn, "password-blocklist.LICENSE"), "utf8")).toBe(readFileSync(join(SERVER, "assets", "password-blocklist.LICENSE"), "utf8"));
      // The bundle reads its configuration from process.env on the first request, as on Vercel.
      Object.assign(process.env, serverlessEnv(env, { ADMIN_PASSWORD: GOOD, ADMIN_USERNAME: "ops" }));
      const handler = createRequire(import.meta.url)(join(fn, "index.cjs")) as Handler;
      expect(await firstRequest(handler)).toBe(200);
      const rows = (await env.db.query<{ is_server_admin: boolean; must_change: boolean }>("SELECT u.is_server_admin, c.must_change FROM users u JOIN password_credentials c ON c.user_id = u.id WHERE c.username = 'ops'")).rows;
      expect(rows).toEqual([{ is_server_admin: true, must_change: true }]);
    } finally {
      for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
      Object.assign(process.env, saved);
      await env.close();
      await rm(out, { recursive: true, force: true });
    }
  });

  it("a boot that fails closes its database pool", async () => {
    const env = await startTestEnv({ env: { ADMIN_PAGE: "off" } });
    const connections = async () => Number((await env.db.query<{ n: string }>("SELECT count(*) AS n FROM pg_stat_activity WHERE datname = current_database() AND pid <> pg_backend_pid()")).rows[0]!.n);
    try {
      const before = await connections();
      const { createHandler } = await import("../src/serverless.ts");
      // A too-short ADMIN_PASSWORD fails startup after the boot has opened its pool (rule 19 checks for an admin first).
      expect(await firstRequest(createHandler(serverlessEnv(env, { ADMIN_PASSWORD: "too short" })))).toBe(503);
      // pg closes an idle client after 10 s; a closed pool ends it at once.
      let after = await connections();
      for (let i = 0; i < 30 && after > before; i++) {
        await new Promise((r) => setTimeout(r, 100));
        after = await connections();
      }
      expect(after).toBe(before);
    } finally {
      await env.close();
    }
  });
});

