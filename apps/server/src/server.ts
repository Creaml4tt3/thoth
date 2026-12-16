import type { FastifyInstance } from "fastify";
import { PatAuthenticator, type Authenticator } from "./auth.ts";
import { buildApp, type BuildOptions } from "./app.ts";
import { FsBlobStore, PgBlobStore, type BlobStore } from "./blob.ts";
import { ChangeHub } from "./changes.ts";
import type { ServerConfig } from "./config.ts";
import { createDatabase, isPglite, type Database } from "./db.ts";
import { issueSetupLink } from "./admin.ts";
import { adminFromEnv } from "./password-accounts.ts";
import type { Deps } from "./deps.ts";
import { Settings } from "./settings.ts";
import { migrate } from "./migrate.ts";

export interface RunningServer {
  app: FastifyInstance;
  deps: Deps;
  /** Base URL, `http://host:port`. */
  url: string;
  close(): Promise<void>;
}

export interface StartOptions extends BuildOptions {
  /** Replaces the PAT authenticator (OIDC in phase 2b). */
  authenticator?: Authenticator;
  blobs?: BlobStore;
  /** Apply pending migrations before listening. Default true. */
  migrate?: boolean;
}

/** Opens the database (PostgreSQL, or PGlite in this process), applies migrations, starts the change hub and the HTTP listener. */
export async function startServer(config: ServerConfig, options: StartOptions = {}): Promise<RunningServer> {
  let log: Deps["log"] | undefined;
  const db: Database = createDatabase(config.databaseUrl, { max: config.databasePoolMax, onError: (error) => log?.error({ err: error.message }, "idle database client error") });
  const hubLog: Deps["log"] = { info: (...a) => log?.info(...a), warn: (...a) => log?.warn(...a), error: (...a) => log?.error(...a) };
  // EVENTS=off: no dedicated LISTEN connection at all (serverless hosts, poolers in transaction mode, scale-to-zero databases).
  const hub = config.capabilities.includes("events.sse") ? new ChangeHub(isPglite(db) ? db : config.databaseUrl, hubLog) : null;
  const settings = new Settings(config, db, hubLog);
  let setup: string | null = null;
  try {
    // MIGRATE_ON_START=false never touches the migration lock (a session-level advisory lock cannot work through a transaction-mode pooler).
    if (config.migrateOnStart && options.migrate !== false) await migrate(db);
    await hub?.start();
    await settings.load();
  } catch (error) {
    await hub?.close();
    await db.close();
    throw error;
  }
  const deps: Deps = {
    config,
    settings,
    db,
    authenticator: options.authenticator ?? new PatAuthenticator(db),
    blobs: options.blobs ?? (config.blobStore === "postgres" ? new PgBlobStore(db) : new FsBlobStore(config.blobDir)),
    hub,
    log: hubLog,
  };
  const app = buildApp(deps, options);
  log = app.log;
  let firstAdmin: string | undefined;
  try {
    // ADR-0067 rule 19: ADMIN_PASSWORD is resolved before the server listens, and before any setup code is issued.
    firstAdmin = await adminFromEnv(db, config);
    await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    await app.close().catch(() => undefined);
    await hub?.close();
    await db.close();
    throw error;
  }
  // ADR-0065 rule 4: while no account is a server admin, a one-time setup link. Made once this instance listens, so one
  // that fails to start never replaces the link another instance logged; if making it fails, this start fails whole.
  if (config.adminPage) {
    try {
      setup = await issueSetupLink(db);
    } catch (error) {
      await app.close().catch(() => undefined);
      await hub?.close();
      await db.close();
      throw error;
    }
  }
  let closed = false;
  const address = app.server.address();
  const port = typeof address === "object" && address ? address.port : config.port;
  const host = config.host === "0.0.0.0" || config.host === "::" ? "127.0.0.1" : config.host;
  const url = `http://${host.includes(":") ? `[${host}]` : host}:${port}`;
  // ADR-0067 rule 21. The code is in this message only: never in a structured field, the database or a response.
  // Warn, so LOG_LEVEL=warn still shows it: no admin yet is something the operator acts on.
  if (firstAdmin !== undefined) app.log.warn(firstAdmin);
  if (setup !== null) app.log.warn(`admin setup code (single use, 1 hour): ${setup}. Open ${config.publicUrl ?? url}/admin/setup and enter it.`);
  return {
    app,
    deps,
    url,
    async close() {
      if (closed) return;
      closed = true;
      await app.close();
      await hub?.close();
      await db.close();
    },
  };
}
