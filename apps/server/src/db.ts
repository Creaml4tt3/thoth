import { existsSync, linkSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { hostname } from "node:os";
import { join, resolve } from "node:path";
import type { PGlite } from "@electric-sql/pglite";
import pg from "pg";

/** One query's answer: the part of `pg.QueryResult` route code reads, the same for PostgreSQL and PGlite. */
export interface QueryResult<R> {
  rows: R[];
  /** Rows the statement returned or changed; `null` when it has no count (DDL). */
  rowCount: number | null;
}

/** What both the database and a transaction can do. Handlers take this so they work in either. */
export interface Queryable {
  query<R extends pg.QueryResultRow = pg.QueryResultRow>(text: string, values?: unknown[]): Promise<QueryResult<R>>;
}
/** A transaction. Only `query`: `Database.tx` owns BEGIN, COMMIT and ROLLBACK. */
export type Tx = Queryable;

export interface Database extends Queryable {
  /** `postgres` (a pool of connections) or `pglite` (PostgreSQL inside this process, one session, ADR-0065). */
  readonly kind: "postgres" | "pglite";
  /** Runs `fn` in a transaction: commit on return, rollback on throw. */
  tx<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  /**
   * Runs `fn` on one session held for the whole call, outside any transaction (the migration runner: a session-level
   * advisory lock, then one transaction per file). As with `pg`, a query without values may hold several statements.
   */
  session<T>(fn: (s: Queryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** `bigint` columns (sequence positions, counts) are far below 2^53, so they are plain numbers. */
const INT8_OID = 20;
const types = {
  getTypeParser: (oid: number, format?: string) => (oid === INT8_OID ? Number : pg.types.getTypeParser(oid as never, format as never)),
} as unknown as pg.CustomTypesConfig;

/** `pglite:` URLs; the path is the data folder (`pglite:///data/db`, or `pglite:./data/db` relative to the working directory). */
export const PGLITE_SCHEME = "pglite:";

export function createDatabase(connectionString: string, options: { max?: number; onError?: (error: Error) => void } = {}): Database {
  if (connectionString.startsWith(PGLITE_SCHEME)) return createPgliteDatabase(pgliteDir(connectionString));
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10, types, connectionTimeoutMillis: 10_000, statement_timeout: 30_000 });
  // An idle client can fail (database restart); without a listener that would crash the process.
  let closing: Promise<void> | null = null;
  pool.on("error", (error) => options.onError?.(error));
  return {
    kind: "postgres",
    query: ((text: string, values?: unknown[]) => pool.query(text, values as never)) as Queryable["query"],
    async tx(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const result = await fn(client as Tx);
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    },
    async session(fn) {
      const client = await pool.connect();
      try {
        return await fn(client as Queryable);
      } finally {
        client.release();
      }
    },
    close: () => (closing ??= pool.end()),
  };
}

/** The data folder of a `pglite:` URL. `pglite:` alone is refused: an in-memory server would lose everything on restart. */
export function pgliteDir(url: string): string {
  const rest = url.slice(PGLITE_SCHEME.length);
  const path = rest.startsWith("//") ? decodeURIComponent(new URL(url).pathname) : decodeURIComponent(rest);
  if (path === "" || path === "/") throw new Error("a pglite: DATABASE_URL needs a data folder, for example pglite:///data/db");
  return path;
}

/** Lock file next to (not inside) the data folder: PGlite owns the folder's contents. */
const lockPathOf = (dir: string) => `${dir.replace(/\/+$/, "")}.lock`;

/**
 * ADR-0065 rule 16: one process per data folder. The lock file holds the owner's PID, host name and instance ID, and
 * the owner refreshes its mtime; a lock whose owner is gone (a crash, `kill -9`) is taken over. Returns the release
 * function.
 */
function lockDataDir(dir: string): () => void {
  const lock = lockPathOf(dir);
  for (let attempt = 0; attempt < 5; attempt++) {
    // Written aside under a name no other process uses (two containers are both PID 1), then linked into place: the
    // lock never exists half written, and the link fails if a lock exists.
    const temp = `${lock}.${INSTANCE}.tmp`;
    writeFileSync(temp, `${process.pid} ${hostname()} ${INSTANCE}`);
    try {
      linkSync(temp, lock);
      // The heartbeat: another container cannot check our PID, so it reads the lock's age instead (`held`).
      const beat = setInterval(() => {
        try {
          utimesSync(lock, new Date(), new Date());
        } catch {
          // Gone or unwritable: the next start says so.
        }
      }, LOCK_BEAT_MS);
      beat.unref();
      return () => {
        clearInterval(beat);
        rmSync(lock, { force: true });
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const seen = readLock(lock);
      if (seen === undefined) continue; // released meanwhile: try again
      if (held(lock, seen.pid, seen.host, seen.instance)) throw inUse(lock, seen.pid, seen.host);
      // Only the holder of `.takeover` deletes a lock, and only the stale one it read: a fresh lock is only ever
      // made by link, which fails while any lock exists, so of several starters exactly one ends up holding.
      const takeover = `${lock}.takeover`;
      try {
        linkSync(temp, takeover);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
        // shortcut: a starter that crashed mid-takeover leaves this file; it is cleared once old, by whoever comes next.
        if (Date.now() - (mtimeOf(takeover) ?? Date.now()) > LOCK_STALE_MS) rmSync(takeover, { force: true });
        throw inUse(lock);
      }
      try {
        const again = readLock(lock);
        if (again !== undefined && again.raw === seen.raw) rmSync(lock, { force: true });
      } finally {
        rmSync(takeover, { force: true });
      }
    } finally {
      rmSync(temp, { force: true });
    }
  }
  throw new Error(`could not lock the PGlite data folder (${lock})`);
}

function readLock(lock: string): { raw: string; pid: number; host: string | undefined; instance: string | undefined } | undefined {
  let raw: string;
  try {
    raw = readFileSync(lock, "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  const [pidText = "", host, instance] = raw.split(" ");
  return { raw, pid: Number(pidText), host, instance };
}

function mtimeOf(path: string): number | undefined {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return undefined;
  }
}

function inUse(lock: string, pid?: number, host?: string): Error {
  return new Error(`the PGlite data folder is in use${pid === undefined ? "" : ` by process ${pid}${host && host !== hostname() ? ` on ${host}` : ""}`} (${lock}); stop that server first`);
}

/** This process, once: two containers both run as PID 1, so a PID alone cannot tell them apart. */
const INSTANCE = randomBytes(8).toString("hex");

/** The holder refreshes its lock this often; a lock not refreshed for LOCK_STALE_MS is a crashed holder's. */
const LOCK_BEAT_MS = 10_000;
const LOCK_STALE_MS = 60_000;

/**
 * Whether the lock's writer may still hold the folder. A lock with only a PID (an older server): by that PID. Ours:
 * no. Another process on this host: while its PID runs. Otherwise (another container: the server and a `run --rm`
 * command are both PID 1 in their own namespaces, so a PID says nothing): while its heartbeat is fresh.
 */
function held(lock: string, pid: number, host: string | undefined, instance: string | undefined): boolean {
  if (!Number.isInteger(pid) || pid <= 0 || instance === undefined) return false;
  if (instance === INSTANCE) return false;
  if (host === hostname() && pid !== process.pid) return alive(pid);
  // shortcut: an event loop blocked for over a minute (a huge migration) lets its lock look stale; a native lock fixes that.
  return Date.now() - statSync(lock).mtimeMs < LOCK_STALE_MS;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** The results the server reads: `bigint` as a plain number (as with PostgreSQL above) and `bytea` as a Buffer, like `pg`. */
const BYTEA_OID = 17;
const PGLITE_PARSERS = { [INT8_OID]: Number, [BYTEA_OID]: (x: string) => Buffer.from(x.slice(2), "hex") };

/** Loaded on first use only: a PostgreSQL server (and the serverless bundle, which leaves PGlite out) never loads it. */
async function openPglite(dir: string, loadDataDir?: Blob): Promise<PGlite> {
  const [{ PGlite }, { pg_trgm }] = await Promise.all([import("@electric-sql/pglite"), import("@electric-sql/pglite/contrib/pg_trgm")]);
  return PGlite.create(dir, { extensions: { pg_trgm }, parsers: PGLITE_PARSERS, ...(loadDataDir ? { loadDataDir } : {}) });
}

/**
 * ADR-0065 rule 17: locks the data folder `dir` will become, as a server opening it would, so a server starting on it
 * meanwhile is refused, and so is this while one runs. Returns the release.
 */
export function lockPgliteFolder(dir: string): () => void {
  mkdirSync(dir, { recursive: true });
  return lockDataDir(realpathSync(resolve(dir)));
}

/** Unpacks a backup made by `dump()` into `dir`, a folder that does not exist yet, and runs `check` on it before closing it. */
export async function loadPglite<T>(dir: string, backup: Blob, check: (q: Queryable) => Promise<T>): Promise<T> {
  const db = await openPglite(dir, backup);
  try {
    return await check({ query: (async (text: string, values?: unknown[]) => resultOf(await db.query(text, values))) as Queryable["query"] });
  } finally {
    await db.close();
  }
}

const resultOf = <R>(r: { rows: unknown[]; rowCount?: number; affectedRows?: number }): QueryResult<R> => ({ rows: r.rows as R[], rowCount: r.rowCount ?? r.affectedRows ?? null });

/** PostgreSQL inside this process (ADR-0065 rules 13 to 16). */
/** Written into the data folder while a restore moves files in (backup.ts `moveIn`, the guide's swap); a server never opens a folder that holds it. */
export const RESTORE_MARKER = ".thoth-restore-incomplete";

export interface PgliteDatabase extends Database {
  readonly kind: "pglite";
  /** The data folder (its real path). */
  readonly dir: string;
  /** NOTIFY on `channel` reaches `callback` after the sending transaction commits (the change hub, rule 15). */
  listen(channel: string, callback: (payload: string) => void): Promise<() => Promise<void>>;
  /**
   * The whole data folder as one tar (`dumpDataDir`, uncompressed: backup.ts gzips the file around it), taken between
   * statements: writes wait meanwhile. `alongside` runs in the same turn of the queue, just before, so what it reads is
   * exactly what the tar holds (backup.ts: the attachments the database names).
   */
  dump<T = undefined>(alongside?: (q: Queryable) => Promise<T>): Promise<{ data: Blob; alongside: T }>;
}

export const isPglite = (db: Database): db is PgliteDatabase => db.kind === "pglite";

/** Open PGlite instances by data folder: every handle in this process on one folder shares one instance. */
const pgliteByDir = new Map<string, { db: PgliteDatabase; handles: number }>();
/** Instances still closing: one opened on the same folder meanwhile waits for it, so the two never overlap. */
const closingByDir = new Map<string, Promise<void>>();

/**
 * A handle on the PGlite database in `dir`. Handles in one process share one instance (two instances on one folder
 * would corrupt it); another process is refused by the folder's lock file (rule 16). The last `close()` closes it.
 */
export function createPgliteDatabase(dir: string): PgliteDatabase {
  if (existsSync(join(dir, RESTORE_MARKER))) {
    throw new Error(
      `${dir} holds a restore that did not finish (the file ${RESTORE_MARKER} is in it), so its database may be incomplete. ` +
        "If you were swapping folders as the self-hosting guide shows, put back the folders it moved aside (the restore printed which). " +
        "Otherwise empty this folder and the attachments folder restored with it, and run the restore again. Then start the server.",
    );
  }
  mkdirSync(dir, { recursive: true });
  // The real path: a symlink to the folder is the same folder.
  const key = realpathSync(resolve(dir));
  let entry = pgliteByDir.get(key);
  if (!entry) pgliteByDir.set(key, (entry = { db: openPgliteInstance(key, closingByDir.get(key)), handles: 0 }));
  entry.handles++;
  const shared = entry;
  let closed = false;
  return {
    ...shared.db,
    close: async () => {
      if (closed) return;
      closed = true;
      if (--shared.handles > 0) return;
      pgliteByDir.delete(key);
      const done = shared.db.close();
      closingByDir.set(key, done);
      await done;
      if (closingByDir.get(key) === done) closingByDir.delete(key);
    },
  };
}

/**
 * One PGlite instance, one session (ADR-0065 rule 14). Every use of the session goes through one queue: a statement
 * outside a transaction, a whole `tx()` from BEGIN to COMMIT, or a whole `session()`. So a transaction never sees
 * another request's statements. Results are mapped to `pg`'s shape (`rowCount`, numbers, Buffers), so route code is the
 * same for both kinds.
 */
function openPgliteInstance(dir: string, closing?: Promise<void>): PgliteDatabase {
  // Another process is refused at once. After an instance of this process that is still closing (and still holds the
  // lock), the lock and the open wait for it.
  let unlock = closing ? () => undefined : lockDataDir(dir);
  // Opening fails at the first query (at start, the migration runner's), which then says why.
  const ready = closing
    ? closing.then(() => {
        unlock = lockDataDir(dir);
        return openPglite(dir);
      })
    : openPglite(dir);
  ready.catch(() => undefined);
  // Like `pg`: without values, the simple protocol, which allows several statements (migration files); the last result counts.
  const raw: Queryable = {
    query: (async (text: string, values?: unknown[]) => {
      const pglite = await ready;
      return resultOf(values?.length ? await pglite.query(text, values) : ((await pglite.exec(text)).at(-1) ?? { rows: [] }));
    }) as Queryable["query"],
  };
  const exec = async (sql: string) => void (await (await ready).exec(sql));
  // shortcut: code inside `tx()` that awaits the database itself (not `tx`) would wait for itself forever. Route code
  // only uses `tx` there (checked 2026-12-11); add a guard if that ever changes. Work merely started during a
  // transaction (a change hint at COMMIT) just waits its turn.
  let queue: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn);
    queue = run.catch(() => undefined);
    return run;
  };
  return {
    kind: "pglite",
    dir,
    query: ((text: string, values?: unknown[]) => serial(() => raw.query(text, values))) as Queryable["query"],
    tx: (fn) =>
      serial(async () => {
        await exec("BEGIN");
        try {
          const result = await fn(raw);
          await exec("COMMIT");
          return result;
        } catch (error) {
          await exec("ROLLBACK").catch(() => undefined);
          throw error;
        }
      }),
    session: (fn) => serial(() => fn(raw)),
    dump: <T>(alongside?: (q: Queryable) => Promise<T>) =>
      serial(async () => {
        const read = (await alongside?.(raw)) as T;
        return { data: await (await ready).dumpDataDir("none"), alongside: read };
      }),
    // Through the queue, so LISTEN never lands inside another request's open transaction.
    listen: (channel, callback) => serial(async () => (await ready).listen(channel, callback)),
    close: () => serial(async () => (await ready).close()).catch(() => undefined).finally(() => unlock()),
  };
}

/** Deadlock retries in this process so far: a lock-order test checks it stays 0, so the retry never hides a wrong order. */
export const deadlockRetries = { count: 0 };

/**
 * The deadlock net (Codex review, round 3): runs `attempt` again when PostgreSQL aborted it with SQLSTATE 40P01
 * (deadlock_detected), up to 3 tries with a short jittered pause, then lets the error through (a 503, `isUnavailable`).
 * No transaction here runs SERIALIZABLE, so 40001 never happens and is not retried. Only for an `attempt` that is one
 * `db.tx(...)` whose callback does nothing outside the transaction: no response, no log line, no secret shown, no
 * audit written elsewhere. The lock order (docs in each path) is what prevents cycles; this only catches what slips
 * through. On PGlite (one connection, one transaction at a time) there is never a deadlock: one attempt, as before.
 */
export async function retryOnDeadlock<T>(attempt: () => Promise<T>, tries = 3): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      return await attempt();
    } catch (error) {
      if ((error as { code?: unknown } | null)?.code !== "40P01" || n >= tries) throw error;
      deadlockRetries.count++;
      await new Promise((resolve) => setTimeout(resolve, 10 * n + Math.random() * 40));
    }
  }
}

/**
 * One cleanup statement on its own under `retryOnDeadlock`: a bulk delete can meet an account deletion's cascade in the
 * other order (review round 4). One that still deadlocks after the tries is left for the next run and counts 0; only
 * deletions that commit are counted. Any other error goes through.
 */
export async function cleanupStatement(db: Queryable, sql: string): Promise<number> {
  try {
    return (await retryOnDeadlock(() => db.query(sql))).rowCount ?? 0;
  } catch (error) {
    if ((error as { code?: unknown } | null)?.code !== "40P01") throw error;
    return 0;
  }
}

/** `db.tx(fn)` under `retryOnDeadlock`: `fn` may run more than once and must touch nothing but the transaction. */
export const txRetry = <T>(db: Database, fn: (tx: Tx) => Promise<T>): Promise<T> => retryOnDeadlock(() => db.tx(fn));

/** True for failures that mean "the database cannot serve this right now" (503), not a bug. */
export function isUnavailable(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const code = (error as { code?: unknown }).code;
  if (typeof code !== "string") return /Connection terminated|timeout exceeded when trying to connect|Client has encountered a connection error/.test(error.message);
  return code.startsWith("08") || ["57P01", "57P02", "57P03", "53300", "40001", "40P01", "ECONNREFUSED", "ECONNRESET", "ETIMEDOUT", "EPIPE"].includes(code);
}
