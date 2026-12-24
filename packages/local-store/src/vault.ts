import { decodeText, encodeText, LinkResolver, NotEditableError, parsePage, rewriteTargets, stringList, updateFrontmatter, type PageDocument, type ParsedTask, type ParsedReference, type TargetEdit } from "@thoth/content";
import {
  collisionKey,
  isMarkdownPath,
  isReservedPath,
  isSafeVaultPath,
  isStableId,
  newStableId,
  normalizeVaultPath,
  provisionalPageId,
  relativeLink,
  sha256Hex,
  basename,
  dirname,
  extname,
  stripExtension,
  type PageSummary,
} from "@thoth/domain";
import { ConflictError, IndexBusyError, NotFoundError, isIndexBusy } from "./errors.ts";
import {
  clearJournalEntry,
  JOURNAL_DIR,
  journalTempPath,
  readPendingJournal,
  recordPath,
  TEMP_DIR,
  writeJournalEntry,
  writeRecordAtomic,
  type JournalEntry,
} from "./journal.ts";
import { fuse } from "./memory-meaning.ts";
import { mimeTypeFor } from "./mime.ts";
import { inThreadPool, type ParseInput, type ParseOutput, type ParsePool } from "./parse-pool.ts";
import type { FileStat, ScanEntry, SqlDriver, SqlValue, VaultFs, Writer } from "./ports.ts";
import { scanByListing } from "./scan.ts";
import { INDEX_DDL, INDEX_SCHEMA_VERSION } from "./schema.ts";
import { likeAnywhere, markTerms, tokenize, trigramMatch, wordMatch } from "./search-query.ts";
import { TITLE_SPACES, titleKey } from "./title-key.ts";

export const THOTH_DIR = ".thoth";
const CONFIG_PATH = ".thoth/config.json";
const CONFIG_VERSION = 1;

/**
 * Opening waits this long between tries while another window holds the index (each try already waits SQLite's busy
 * timeout, 5 s), then gives up with `IndexBusyError` (ADR-0019).
 */
const OPEN_BUSY_BACKOFF_MS = [250, 1000];

/**
 * Runs `step` again, after a pause, while it fails only because the index is busy; then `IndexBusyError`. While
 * `endless` says so (another window's first open, which holds the index as long as it indexes), it never gives up.
 */
async function whileBusy<T>(step: () => Promise<T>, endless?: () => Promise<boolean>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await step();
    } catch (error) {
      if (!isIndexBusy(error)) throw error;
      const waiting = endless !== undefined && (await endless());
      const pause = waiting ? OPEN_BUSY_BACKOFF_MS.at(-1) : OPEN_BUSY_BACKOFF_MS[attempt];
      if (pause === undefined) throw new IndexBusyError({ cause: error });
      // Once another window's first open commits, the ordinary budget starts fresh (its checkpoint may still hold the lock).
      if (waiting) attempt = -1;
      await new Promise((resolve) => setTimeout(resolve, pause));
    }
  }
}

/** Directories never indexed: Thoth metadata, other tools' metadata, VCS. */
const IGNORED_DIRS = new Set([".thoth", ".obsidian", ".git", ".trash", "node_modules"]);

/** A directory no walk of the vault enters: `IGNORED_DIRS`, and Thoth's own in any letter case or Unicode form. */
const skippedDir = (name: string): boolean => IGNORED_DIRS.has(name) || isReservedPath(name);

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** True for a path a walk of the vault reaches and indexes as a file: not inside a skipped directory, not `.DS_Store`. */
function walkedFile(path: string): boolean {
  const segments = path.split("/");
  return segments.at(-1) !== ".DS_Store" && !segments.slice(0, -1).some(skippedDir);
}

/** Rows per multi-row INSERT: well under SQLite's 32,766 parameters for the widest table here (8 columns). */
const INSERT_BATCH = 500;
/** Statements, and about how many bytes of parameters, queued before `Writes` sends them (`sql.batch` takes 10,000). */
const WRITE_BATCH = 1000;
const WRITE_BATCH_BYTES = 16 * 1024 * 1024;

interface Writes {
  run(sql: string, params: readonly SqlValue[]): Promise<void>;
  flush(): Promise<void>;
}

interface ParsedPage {
  path: string;
  /** The page's current index row, or undefined for a new page. */
  prevId: string | undefined;
  doc: PageDocument;
  tasks: ParsedTask[];
  hash: string;
  size: number;
  mtimeMs: number;
}

/** What a walk found: files sorted, entries it does not follow, and each file's stat when the port gave it. */
interface Scanned {
  files: string[];
  skipped: { path: string; reason: string }[];
  stats?: Map<string, FileStat>;
}

/** Obsidian's settings folder, anywhere in the path: read, never written (ADR-0051 rule 5). The host refuses it too. */
function refuseObsidianSettings(...paths: string[]): void {
  if (paths.some((path) => path.split("/").some((segment) => collisionKey(segment) === ".obsidian"))) {
    throw new Error("Refusing to write into .obsidian/: Thoth never changes Obsidian's settings");
  }
}


/** Deterministic duplicate-ID owner: shortest path, then lexicographic. Stable across rebuilds. */
export function claimOwner(paths: readonly string[]): string {
  return [...paths].sort((a, b) => a.length - b.length || (a < b ? -1 : a > b ? 1 : 0))[0]!;
}

export interface VaultOptions {
  fs: VaultFs;
  sql: SqlDriver;
  now?: () => number;
  /**
   * Run journal recovery at open (the default). False when another window of the app has this folder open already
   * (ADR-0019): its temp files and journal entries are work in flight, not what a crash left.
   */
  recover?: boolean;
  /** First open only (the index has no pages): every page path the scan found, before anything is read. */
  onScan?(pages: readonly string[]): void;
  /**
   * During that first reconcile: Markdown files settled so far (read and parsed, or already indexed), of `total`, the
   * page count `onScan` gave. At most every 100 ms and at the end.
   */
  onProgress?(done: number, total: number): void;
  /**
   * Another window holds the index and it has no pages yet: that window's first open, which can take a minute. This
   * open waits for it as long as it takes, then has its index (or indexes itself, if that window went). Called before
   * each wait.
   */
  onWait?(): void;
  /** Where the reconcile hashes and parses the pages it reads: on this thread unless given (the desktop app's Web Workers). */
  parse?: ParsePool;
}

export interface ReconcileReport {
  added: string[];
  updated: string[];
  removed: string[];
  unchanged: number;
  warnings: { path: string; code: string; message: string }[];
  recoveredJournalEntries: number;
  /**
   * Set when every path the reconcile was given is a file exactly as this vault last wrote and indexed it: the event was
   * the echo of its own write, nothing was walked and nothing changed, so views have nothing new to show. Never set for
   * another window's write to the same folder (ADR-0019), which the index already has too but this window has not shown.
   */
  echo?: true;
}

export interface SearchHit {
  id: string;
  path: string;
  title: string;
  snippet: string;
  /** Found by meaning alone (all-notes meaning search): no word of the query is in it. */
  meaningOnly?: true;
  /** A meaning-only hit less close than the model's `sure`: listed after the others. */
  weak?: true;
  /** The page's title is the query (`titleKey`): such pages come first, in path order. */
  exact?: true;
}

/**
 * The host's meaning search over pages (spec 2026-12-07 part 6): the closest page of each, with its best piece as the
 * snippet, closest first. Null: not on for this Private Space, or no meaning this time (search uses words only).
 */
export interface PageMeaningSource {
  pages(query: string, limit: number): Promise<PageMeaningResult | null>;
}

export interface PageMeaningResult {
  hits: { path: string; similarity: number; snippet: string }[];
  /** The installed model's numbers, as `MeaningOptions` in memory-meaning.ts. */
  floor: number;
  sure: number;
  k: number;
}

export interface GraphPage {
  id: string;
  path: string;
  title: string;
  tags: string[];
  excerpt: string;
  /** The file's modified time as last indexed (`pages.mtime_ms`). */
  modifiedMs: number;
}

/** A resolved link between two pages, by vault path; no self links, each pair once. */
export interface GraphLink {
  from: string;
  to: string;
}

export interface Backlink {
  sourceId: string;
  sourcePath: string;
  sourceTitle: string;
  line: number;
  syntax: string;
}

/** Paths per `readFiles` call (the host takes at most 256). */
const READ_MANY = 256;
/** Bytes of files per `readFiles` call: the Rust host's most in one call, and what a reconcile holds per chunk. */
const READ_CHUNK_BYTES = 32 * 1024 * 1024;

/** Where the read chunk that starts at `i` ends: at `READ_MANY` files or `READ_CHUNK_BYTES` of them, with at least one. */
function chunkEnd(files: readonly { stat: FileStat }[], i: number): number {
  let end = i;
  for (let bytes = 0; end < files.length && end - i < READ_MANY && (end === i || bytes + files[end]!.stat.size <= READ_CHUNK_BYTES); end++) bytes += files[end]!.stat.size;
  return end;
}

export interface ReadResult {
  path: string;
  source: string;
  hash: string;
  document: PageDocument;
  /** False for non-UTF-8 files: `source` is display-only and writes are refused. */
  editable: boolean;
  /** The file's modified time (ms), as `stat` gave it. */
  mtimeMs: number;
}

export interface WriteOptions {
  /**
   * Hash of the content the caller expects to replace (compare-and-swap).
   * `null` means the file must not exist yet. Required: there is no blind write.
   */
  expectedHash: string | null;
  /** Who is writing, for the page's history (ADR-0059). Missing: the person using the app. */
  by?: Writer;
}

/** What `Vault.move` did. */
export interface MoveReport {
  /** The page, attachment or folder that moved (one entry). */
  moved: { from: string; to: string }[];
  /** Pages whose links, and Boards (`.canvas`) whose pinned paths, were rewritten to follow the move. */
  rewritten: string[];
  /** Pages and Boards that could not be updated, and why. They are left as they were. */
  skipped: { path: string; reason: string }[];
}

interface PageRow {
  id: string;
  path: string;
  title: string;
  content_hash: string;
  size: number;
  mtime_ms: number;
  [key: string]: string | number;
}

/**
 * A Private Space vault: Markdown files are the source of truth, SQLite is a
 * rebuildable index (ADR-001). No method performs network access.
 */
export class Vault {
  readonly fs: VaultFs;
  readonly sql: SqlDriver;
  private readonly now: () => number;
  private readonly parse: ParsePool;
  /** Serializes index mutations: the SQL port is one connection, and BEGIN/COMMIT must not interleave. */
  private queue: Promise<unknown> = Promise.resolve();
  private closed = false;
  /** The size and mtime of the files this vault wrote and indexed last, newest last (`ReconcileReport.echo`). */
  private readonly written = new Map<string, FileStat>();

  private constructor(options: VaultOptions) {
    this.fs = options.fs;
    this.sql = options.sql;
    this.now = options.now ?? Date.now;
    this.parse = options.parse ?? inThreadPool;
  }

  /** Opens (or initializes) a vault, recovers the journal, and reconciles the index. */
  static async open(options: VaultOptions): Promise<{ vault: Vault; report: ReconcileReport }> {
    const vault = new Vault(options);
    await vault.ensureLayout();
    // A busy index with no pages committed is another window's first open: wait it out (it has the lock till it ends).
    const firstElsewhere = async () => {
      if ((await vault.sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM pages").catch(() => undefined))?.n !== 0) return false;
      try { options.onWait?.(); } catch { /* ignored */ }
      return true;
    };
    // Another window may be writing the index right now (ADR-0019): wait for it a little, then say so.
    await whileBusy(() => vault.ensureIndexSchema(), firstElsewhere);
    const { recovered, invalid } = options.recover === false ? { recovered: 0, invalid: [] } : await vault.recoverJournal();
    // First open: the index has no pages yet. Scan once, tell the caller, then reconcile from that same scan.
    const first = (options.onScan || options.onProgress) && ((await vault.sql.get<{ n: number }>("SELECT COUNT(*) AS n FROM pages"))?.n ?? 0) === 0;
    // These are UI notifications: one that throws must not fail the open. A busy retry restarts progress (but not onScan).
    let notified = false;
    const onProgress = options.onProgress && ((done: number, total: number) => { try { options.onProgress?.(done, total); } catch { /* ignored */ } });
    const report = await whileBusy(() =>
      first
        ? vault.exclusive(async () => {
            const scanned = await vault.scanNow();
            if (!notified) {
              notified = true;
              try { options.onScan?.(scanned.files.filter(isMarkdownPath)); } catch { /* ignored */ }
            }
            return vault.reconcileNow(onProgress ? { onProgress } : {}, scanned);
          })
        : vault.reconcile(),
      firstElsewhere,
    );
    if (first) {
      // The first open read every page before one transaction wrote them all (a minute at 50,000 pages), and no watcher
      // runs until the window shows the space: files added, deleted or edited meanwhile are settled now, by size and mtime.
      const after = await whileBusy(() => vault.reconcile(), firstElsewhere);
      report.added.push(...after.added);
      report.updated.push(...after.updated);
      report.removed.push(...after.removed);
      report.warnings = after.warnings;
    }
    await whileBusy(() => vault.exclusive(() => vault.fillTitleKeys()), firstElsewhere);
    report.recoveredJournalEntries = recovered;
    for (const path of invalid) report.warnings.push({ path, code: "invalid_journal_entry", message: "Journal file ignored: it is malformed or names a path outside Thoth's temp directory" });
    return { vault, report };
  }

  /**
   * Journal recovery, as `open` runs it, for a window that opened with `recover: false` and is now the only one on the
   * folder (ADR-0019): what is left in the journal and `.thoth/tmp` is what a closed window left, not work in flight.
   * Reconciles afterwards (a delete it undid puts a page back).
   */
  async recover(): Promise<ReconcileReport> {
    return this.exclusive(async () => {
      const { recovered, invalid } = await this.recoverJournal();
      const report = await this.reconcileNow();
      report.recoveredJournalEntries = recovered;
      for (const path of invalid) report.warnings.push({ path, code: "invalid_journal_entry", message: "Journal file ignored: it is malformed or names a path outside Thoth's temp directory" });
      return report;
    });
  }

  /** Waits for in-flight writes and reconciles, then closes the index. Later mutations reject. */
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    await this.queue;
    await this.sql.close();
  }

  private async ensureLayout(): Promise<void> {
    for (const dir of [THOTH_DIR, `${THOTH_DIR}/operations`, JOURNAL_DIR, `${THOTH_DIR}/manifests`, `${THOTH_DIR}/sync`, TEMP_DIR]) await this.fs.mkdirp(dir);
    if (!(await this.fs.stat(CONFIG_PATH))) {
      const config = { configVersion: CONFIG_VERSION, vaultId: newStableId(this.now()), createdAt: new Date(this.now()).toISOString() };
      await this.fs.writeFile(CONFIG_PATH, encodeText(JSON.stringify(config, null, 2) + "\n"), { exclusive: true });
    }
  }

  /**
   * One transaction, the version read inside its lock: an upgrade that stops halfway leaves the old index and its old
   * version, so the next open does it all again (else a dropped `schema_meta` would keep old rows under a new version).
   */
  private async ensureIndexSchema(): Promise<void> {
    await this.sql.exec("BEGIN IMMEDIATE");
    try {
      await this.sql.exec("CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)");
      const row = await this.sql.get<{ value: string }>("SELECT value FROM schema_meta WHERE key = 'version'");
      const version = row ? Number(row.value) : INDEX_SCHEMA_VERSION;
      // 6 → 7 adds a column, filled after the reconcile (`fillTitleKeys`): no file is read again.
      if (version === 6) await this.sql.exec("ALTER TABLE pages ADD COLUMN title_key TEXT NOT NULL DEFAULT ''");
      // 7 → 8 reads tags anew: the reconcile sees the pages with a # in their text as changed, and reads only those.
      if (version === 6 || version === 7) await this.sql.exec("UPDATE pages SET content_hash = '', mtime_ms = -1 WHERE id IN (SELECT page_id FROM search_content WHERE instr(body, '#') > 0)");
      else if (version !== INDEX_SCHEMA_VERSION) {
        // The index is a cache: drop everything and rebuild from files.
        // Drop every user table; dropping an FTS5 virtual table drops its shadow tables too.
        const tables = await this.sql.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'");
        for (const t of tables) await this.sql.exec(`DROP TABLE IF EXISTS "${t.name.replace(/"/g, '""')}"`);
      }
      await this.sql.exec(INDEX_DDL);
      await this.sql.run("INSERT OR REPLACE INTO schema_meta (key, value) VALUES ('version', ?)", [String(INDEX_SCHEMA_VERSION)]);
      await this.sql.exec("COMMIT");
    } catch (error) {
      await this.sql.exec("ROLLBACK").catch(() => undefined);
      throw error;
    }
  }

  /**
   * Fills the `title_key` a 6 → 7 upgrade left empty, 500 pages a transaction: one that fails keeps the runs before it.
   * Skips a title with no key (all spaces), whose empty `title_key` is right, so a later open finds nothing to write.
   */
  private async fillTitleKeys(): Promise<void> {
    const pending = () => this.sql.get("SELECT 1 AS found FROM pages WHERE title_key = '' AND trim(title, ?) <> '' LIMIT 1", [TITLE_SPACES]);
    let filled = 0;
    // Until none is left: between runs another window's reconcile can give an unfilled page an ID behind the cursor.
    while (await pending()) {
      for (let after = ""; ; ) {
        await this.sql.exec("BEGIN IMMEDIATE");
        try {
          // `+title_key`: walk the primary key from `after`, not the title_key index then a sort of every row left, per run.
          const rows = await this.sql.all<{ id: string; title: string }>(
            "SELECT id, title FROM pages WHERE id > ? AND +title_key = '' AND trim(title, ?) <> '' ORDER BY id LIMIT 500",
            [after, TITLE_SPACES],
          );
          const writes = this.writes();
          for (const { id, title } of rows) await writes.run("UPDATE pages SET title_key = ? WHERE id = ?", [titleKey(title), id]);
          await writes.flush();
          await this.sql.exec("COMMIT");
          filled += rows.length;
          if (rows.length < 500) break;
          after = rows.at(-1)!.id;
        } catch (error) {
          await this.sql.exec("ROLLBACK").catch(() => undefined);
          throw error;
        }
      }
    }
    // As after a big reconcile (`inIndexTransaction`): empty the write-ahead log these runs filled. Best effort.
    if (filled >= READ_MANY) await this.checkpointNow().catch(() => undefined);
  }

  /**
   * Discards orphaned temp files after a crash. Only ever deletes files inside
   * `.thoth/tmp/`; journal entries are validated so they cannot name anything
   * else, and invalid journal files are left in place for inspection.
   */
  private async recoverJournal(): Promise<{ recovered: number; invalid: string[] }> {
    const { entries, invalid } = await readPendingJournal(this.fs);
    for (const entry of entries) {
      // An interrupted delete: put the file back where it was (never over something new); the caller retries.
      if (entry.kind === "delete-file" && (await this.fs.stat(journalTempPath(entry.id)))?.kind === "file") {
        await this.fs.mkdirp(dirname(entry.path));
        try {
          await this.fs.rename(journalTempPath(entry.id), entry.path, { noReplace: true });
        } catch (error) {
          if ((error as { code?: unknown }).code !== "EEXIST") throw error;
          // Something new took the path meanwhile: keep the old bytes next to it rather than lose either.
          await this.fs.rename(journalTempPath(entry.id), await this.freeSiblingPath(entry.path, "recovered"), { noReplace: true });
        }
      }
      await this.fs.remove(journalTempPath(entry.id));
      await clearJournalEntry(this.fs, entry.id);
    }
    if (await this.fs.stat(TEMP_DIR)) {
      for (const item of await this.fs.list(TEMP_DIR)) {
        if (item.kind === "file" && item.name.endsWith(".tmp")) await this.fs.remove(`${TEMP_DIR}/${item.name}`);
      }
    }
    return { recovered: entries.length, invalid };
  }

  // ---------------------------------------------------------------- scanning

  /**
   * Every entry under the root that a walk of the vault reaches: one `scan` call when the port has it (the desktop host
   * does), else `list` per folder. Skipped directories are neither entered nor listed; symlinks are not followed.
   */
  private async entries(stats = false): Promise<ScanEntry[]> {
    const skip = [...IGNORED_DIRS];
    // Without the port's scan, files are stated where they are read (`reconcileFiles`), one at a time as before.
    const all = this.fs.scan ? await this.fs.scan(skip, stats) : await scanByListing(this.fs, skip, false);
    // The port skips by exact name; Thoth's folder in another letter case or form is skipped here, with all under it.
    return all.filter((entry) => {
      const segments = entry.path.split("/");
      return !(entry.kind === "directory" ? segments : segments.slice(0, -1)).some(skippedDir);
    });
  }

  /** The files a reconcile reads, with their stats when the port gives them in the same call. */
  private async scanNow(withStats = true): Promise<Scanned> {
    const files: string[] = [];
    const skipped: { path: string; reason: string }[] = [];
    const stats = new Map<string, FileStat>();
    for (const entry of await this.entries(withStats)) {
      if (entry.kind === "file") {
        if (basename(entry.path) === ".DS_Store") continue;
        files.push(entry.path);
        if (entry.size !== undefined && entry.mtimeMs !== undefined) stats.set(entry.path, { kind: "file", size: entry.size, mtimeMs: entry.mtimeMs });
      } else if (entry.kind !== "directory") skipped.push({ path: entry.path, reason: entry.kind === "symlink" ? "symlink not followed" : "not a regular file" });
    }
    files.sort();
    return { files, skipped, stats };
  }

  /** Lists vault files, skipping ignored directories and never following symlinks. */
  async scanFiles(): Promise<{ files: string[]; skipped: { path: string; reason: string }[] }> {
    const { files, skipped } = await this.scanNow(false);
    return { files, skipped };
  }

  // ----------------------------------------------------------- reconciliation

  /**
   * Brings the index in line with the filesystem. Uses (size, mtime) as a fast
   * path and the content hash as the authority. Safe to call at any time; the
   * filesystem watcher only needs to trigger it.
   */
  async reconcile(options: { full?: boolean; changed?: readonly string[] } = {}): Promise<ReconcileReport> {
    return this.exclusive(async () => {
      // A watcher event for Thoth's own save arrives after the save already reindexed: a few stats instead of the walk.
      const stats = !options.full && options.changed ? await this.indexMatches(options.changed) : undefined;
      if (stats) {
        const report: ReconcileReport = { added: [], updated: [], removed: [], unchanged: stats.size, warnings: [], recoveredJournalEntries: 0 };
        const own = [...stats].every(([path, stat]) => {
          const mine = this.written.get(path);
          return mine !== undefined && mine.size === stat.size && mine.mtimeMs === stat.mtimeMs;
        });
        if (own) report.echo = true;
        return report;
      }
      return this.reconcileNow(options);
    });
  }

  /**
   * Each path's stat when every one is a file the index already has at its current size and mtime: the same fast path a
   * reconcile takes, so a reconcile would change nothing for them. Undefined for anything else (gone, a folder, not
   * indexed): then walk.
   */
  private async indexMatches(paths: readonly string[]): Promise<Map<string, FileStat> | undefined> {
    if (paths.length === 0) return undefined;
    const stats = new Map<string, FileStat>();
    for (const path of paths) {
      let stat: FileStat | undefined;
      try {
        stat = await this.fs.stat(path);
      } catch {
        return undefined;
      }
      if (!stat || stat.kind !== "file") return undefined;
      const table = isMarkdownPath(path) ? "pages" : "attachments";
      const row = await this.sql.get<{ size: number; mtime_ms: number }>(`SELECT size, mtime_ms FROM ${table} WHERE path = ?`, [path]);
      if (!row || row.size !== stat.size || row.mtime_ms !== stat.mtimeMs) return undefined;
      stats.set(path, stat);
    }
    return stats;
  }

  /** Runs `task` after every earlier mutation has settled, so the watcher, saves and imports never overlap. */
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    if (this.closed) return Promise.reject(new Error("Vault is closed"));
    const run = this.queue.then(task, task);
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async reconcileNow(options: { full?: boolean; onProgress?(done: number, total: number): void } = {}, scan?: Scanned): Promise<ReconcileReport> {
    const scanned = scan ?? (await this.scanNow());
    return this.inIndexTransaction(() => this.reconcileFiles(scanned, options));
  }

  /**
   * A reconcile of just `paths`, files Thoth itself has just written or deleted: the rest of the vault is as the index
   * has it, so a save costs the same however big the Private Space is. Anything the index cannot settle from these paths
   * alone walks: a folder, or a path not indexed as such while another one differs from it only in letter case or
   * Unicode form (on some disks they are the same file). Paths a walk would not index stay out.
   */
  private async reconcilePathsNow(paths: readonly string[]): Promise<ReconcileReport> {
    const files: string[] = [];
    const stats = new Map<string, FileStat>();
    for (const path of paths) {
      if (!walkedFile(path)) continue;
      const stat = await this.fs.stat(path);
      if (stat && stat.kind !== "file") return this.reconcileNow();
      if (stat) {
        files.push(path);
        stats.set(path, stat);
      }
      if (!(await this.indexedAs(path)) && (await this.indexedLike(path))) return this.reconcileNow();
    }
    const report = await this.inIndexTransaction(() => this.reconcileFiles({ files: files.sort(), skipped: [], stats }, {}, paths));
    for (const [path, stat] of stats) {
      this.written.delete(path);
      this.written.set(path, stat);
    }
    // Only the latest few matter: the watcher's event for a write arrives within moments of it.
    for (const path of this.written.keys()) {
      if (this.written.size <= 256) break;
      this.written.delete(path);
    }
    return report;
  }

  private async indexedAs(path: string): Promise<boolean> {
    const table = isMarkdownPath(path) ? "pages" : "attachments";
    return (await this.sql.get(`SELECT 1 AS found FROM ${table} WHERE path = ?`, [path])) !== undefined;
  }

  /** True when the index has another path that differs from `path` only in letter case or Unicode form. */
  private async indexedLike(path: string): Promise<boolean> {
    const key = collisionKey(path);
    if (await this.sql.get("SELECT 1 AS found FROM pages WHERE path_key = ? AND path <> ?", [key, path])) return true;
    // Attachments keep no key; one call, compared here. Only for a path new to the index, which is rare for a write.
    return (await this.sql.all<{ path: string }>("SELECT path FROM attachments")).some((a) => a.path !== path && collisionKey(a.path) === key);
  }

  /**
   * `task` in one index transaction that takes the write lock up front (`BEGIN IMMEDIATE`, ADR-0019), so another window's
   * transaction waits for it rather than interleaving, and other connections see all of it or none of it. Rolls back
   * when `task` fails. Then the report's frontmatter warnings, read from what was committed.
   */
  private async inIndexTransaction(task: () => Promise<ReconcileReport>): Promise<ReconcileReport> {
    await this.sql.exec("BEGIN IMMEDIATE");
    let report: ReconcileReport;
    try {
      report = await task();
      await this.sql.exec("COMMIT");
    } catch (error) {
      // The failure that matters is the task's; a rollback that fails too (SQLite already rolled back) adds nothing.
      await this.sql.exec("ROLLBACK").catch(() => undefined);
      throw error;
    }
    // A big reconcile leaves a write-ahead log as big as what it wrote (as big as the index on a first open). Emptied
    // here, an exit that never closes the index cannot leave it for the next open's first write to recover and copy
    // again. Best effort: a reader still on an older snapshot can make it fail, and that changes nothing else.
    if (report.added.length + report.updated.length + report.removed.length >= READ_MANY) await this.checkpointNow().catch(() => undefined);
    const fmErrors = await this.sql.all<{ path: string; frontmatter_error: string }>(
      "SELECT path, frontmatter_error FROM pages WHERE frontmatter_error IS NOT NULL",
    );
    for (const row of fmErrors) report.warnings.push({ path: row.path, code: "malformed_frontmatter", message: row.frontmatter_error });
    return report;
  }

  /**
   * Copies the write-ahead log into the index and empties it, without waiting: with no busy timeout, another window's
   * reader on an older snapshot makes TRUNCATE copy what it can and stop (as PASSIVE does), where waiting for that reader
   * would hold the write lock for the whole busy timeout, stalling this open and failing that window's writes.
   */
  private async checkpointNow(): Promise<void> {
    const was = (await this.sql.get<{ timeout: number }>("PRAGMA busy_timeout"))?.timeout;
    if (!Number.isSafeInteger(was)) return;
    await this.sql.exec("PRAGMA busy_timeout = 0");
    try {
      await this.sql.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    } finally {
      await this.sql.exec(`PRAGMA busy_timeout = ${was}`);
    }
  }

  /**
   * The body of a reconcile, inside the caller's transaction. What the index knows is read here, under the write lock:
   * another window's reconcile that committed just before cannot leave this one working from rows that changed.
   */
  private async reconcileFiles({ files, skipped, stats }: Scanned, options: { full?: boolean; onProgress?(done: number, total: number): void }, only?: readonly string[]): Promise<ReconcileReport> {
    const report: ReconcileReport = { added: [], updated: [], removed: [], unchanged: 0, warnings: [], recoveredJournalEntries: 0 };
    for (const s of skipped) report.warnings.push({ path: s.path, code: "skipped_entry", message: s.reason });

    // With `only`, the index rows of those paths alone: one of them that is no longer a file is the only thing removed.
    const known = new Map<string, PageRow>();
    const knownAttachments = new Map<string, { hash: string; size: number; mtime_ms: number }>();
    if (only) {
      for (const path of only) {
        const page = await this.sql.get<PageRow>("SELECT id, path, title, content_hash, size, mtime_ms FROM pages WHERE path = ?", [path]);
        if (page) known.set(path, page);
        const attachment = await this.sql.get<{ path: string; hash: string; size: number; mtime_ms: number }>("SELECT path, hash, size, mtime_ms FROM attachments WHERE path = ?", [path]);
        if (attachment) knownAttachments.set(path, attachment);
      }
    } else {
      for (const row of await this.sql.all<PageRow>("SELECT id, path, title, content_hash, size, mtime_ms FROM pages")) known.set(row.path, row);
      for (const row of await this.sql.all<{ path: string; hash: string; size: number; mtime_ms: number }>("SELECT path, hash, size, mtime_ms FROM attachments"))
        knownAttachments.set(row.path, row);
    }
    const statOf = async (path: string) => stats?.get(path) ?? (await this.fs.stat(path));

    const markdown = files.filter(isMarkdownPath);
    const others = files.filter((f) => !isMarkdownPath(f));
    const parsed: ParsedPage[] = [];
    let structureChanged = false;

    // One unreadable or pathological file must never make the vault unusable: it gets a warning, and a page it had keeps
    // its previous index row (it is out of `known`, so it is not removed).
    const unreadable = (path: string, error: unknown) => report.warnings.push({ path, code: "unreadable_file", message: `Not indexed: ${(error as Error).message}` });
    const changed: { path: string; prev: PageRow | undefined; stat: FileStat }[] = [];
    for (const path of markdown) {
      const prev = known.get(path);
      known.delete(path);
      try {
        const stat = await statOf(path);
        if (!stat) continue;
        if (!options.full && prev && prev.size === stat.size && prev.mtime_ms === stat.mtimeMs) {
          report.unchanged++;
          continue;
        }
        changed.push({ path, prev, stat });
      } catch (error) {
        unreadable(path, error);
      }
    }
    // Read a chunk at a time (`chunkEnd`) where the port can (one host call instead of one per file); a file the batch
    // could not read is read alone, so its warning says why.
    const writes = this.writes();
    let lastProgress = Date.now();
    // Progress counts against every page the scan found (what `onScan` showed): those already indexed are settled.
    const settled = markdown.length - changed.length;
    // The host reads the next chunk while the pool parses this one: at most two chunks' bytes are held. A file bigger than
    // a chunk is a chunk alone, and read alone: the host would refuse it in a batch.
    const readChunk = (from: number, to: number) =>
      this.fs.readFiles && from < to && (to - from > 1 || changed[from]!.stat.size <= READ_CHUNK_BYTES)
        ? this.fs.readFiles(changed.slice(from, to).map((c) => c.path)).catch(() => null)
        : Promise.resolve(null);
    let end = chunkEnd(changed, 0);
    let next = readChunk(0, end);
    for (let i = 0; i < changed.length; i = end, end = chunkEnd(changed, end)) {
      const chunk = changed.slice(i, end);
      const many = await next;
      next = readChunk(end, chunkEnd(changed, end));
      // Read the whole chunk, then parse what changed in one pool call; a file that could not be read keeps its place.
      const outs: (ParseOutput | "unchanged" | undefined)[] = [];
      const inputs: ParseInput[] = [];
      const at: number[] = [];
      for (const [j, { path, prev }] of chunk.entries()) {
        try {
          const bytes = many?.[j] ?? (await this.fs.readFile(path));
          // Touched but not changed (a sync tool, a checkout, a restore): hashed here, never parsed.
          if (!options.full && prev && prev.content_hash === sha256Hex(bytes)) {
            outs[j] = "unchanged";
            continue;
          }
          inputs.push({ path, bytes });
          at.push(j);
        } catch (error) {
          outs[j] = { path, error: String((error as Error).message) };
        }
      }
      for (const [k, out] of (await this.parse.parse(inputs)).entries()) outs[at[k]!] = out;
      for (const [j, { path, prev, stat }] of chunk.entries()) {
        const out = outs[j]!;
        if (out !== "unchanged" && "error" in out) {
          unreadable(path, { message: out.error });
          continue;
        }
        try {
          if (out === "unchanged") {
            await writes.run("UPDATE pages SET mtime_ms = ?, size = ? WHERE path = ?", [stat.mtimeMs, stat.size, path]);
            report.unchanged++;
            continue;
          }
          parsed.push({ path, prevId: prev?.id, doc: out.doc, tasks: out.tasks, hash: out.hash, size: stat.size, mtimeMs: stat.mtimeMs });
          structureChanged = true;
        } catch (error) {
          unreadable(path, error);
        }
      }
      const done = end;
      if (options.onProgress && done < changed.length && Date.now() - lastProgress >= 100) {
        lastProgress = Date.now();
        options.onProgress(settled + done, markdown.length);
      }
    }
    options.onProgress?.(markdown.length, markdown.length);

    // Removed and re-parsed pages lose their search rows first, by rowid, found in one scan of each table (`searchRows`).
    const replaced = [...[...known.values()].map((row) => row.id), ...parsed.flatMap((p) => (p.prevId === undefined ? [] : [p.prevId]))];
    // A link resolves differently only if a file, folder or alias it can match came or went: their keys (`linkKeys`).
    const changedKeys = new Set<string>();
    const touch = (path: string) => {
      for (let p = path; p !== ""; p = dirname(p)) for (const key of linkKeys(p)) changedKeys.add(key);
    };
    if (replaced.length > 0)
      for (const { alias } of await this.sql.all<{ alias: string }>("SELECT alias FROM page_aliases WHERE page_id IN (SELECT value FROM json_each(?))", [JSON.stringify(replaced)]))
        for (const key of linkKeys(alias)) changedKeys.add(key);
    for (const { table, rowid } of await this.searchRows(replaced)) await writes.run(`DELETE FROM ${table} WHERE rowid = ?`, [rowid]);
    for (const [path, row] of known) {
      touch(path);
      await this.deletePageRows(row.id, writes);
      await writes.run("DELETE FROM index_warnings WHERE path = ?", [path]);
      report.removed.push(path);
      structureChanged = true;
    }
    const ids = await this.startIds(parsed, new Set(known.keys()));
    for (const p of parsed) {
      if (p.prevId === undefined) touch(p.path);
      for (const alias of p.doc.aliases) for (const key of linkKeys(alias)) changedKeys.add(key);
      await this.upsertPage(p, ids.get(p.path) ?? provisionalPageId(p.path), writes);
      (p.prevId === undefined ? report.added : report.updated).push(p.path);
    }
    // After every other row: a statement between two search rows makes FTS5 write out what it holds (`searchable`).
    for (const p of parsed) {
      const id = ids.get(p.path) ?? provisionalPageId(p.path);
      const text = searchable(p.doc);
      await writes.run("INSERT INTO search_content (page_id, title, body) VALUES (?, ?, ?)", [id, p.doc.title, text]);
      await writes.run("INSERT INTO search_trigram (page_id, title, body) VALUES (?, ?, ?)", [id, p.doc.title, text]);
    }
    await writes.flush();

    // Attachments follow the pages' pattern: stat all, read the changed in `READ_MANY` chunks, write through the batcher.
    const attachmentsChanged: { path: string; prev: { size: number; mtime_ms: number } | undefined; stat: FileStat }[] = [];
    for (const path of others) {
      const prev = knownAttachments.get(path);
      knownAttachments.delete(path);
      try {
        const stat = await statOf(path);
        if (!stat) continue;
        if (!options.full && prev && prev.size === stat.size && prev.mtime_ms === stat.mtimeMs) continue;
        attachmentsChanged.push({ path, prev, stat });
      } catch (error) {
        unreadable(path, error);
      }
    }
    // Chunked by `chunkEnd`, so big media is not all held at once.
    for (let i = 0; i < attachmentsChanged.length; ) {
      const end = chunkEnd(attachmentsChanged, i);
      const chunk = attachmentsChanged.slice(i, end);
      i = end;
      const many = this.fs.readFiles ? await this.fs.readFiles(chunk.map((c) => c.path)).catch(() => null) : null;
      for (const [j, { path, prev, stat }] of chunk.entries()) {
        let hash: string;
        try {
          hash = sha256Hex(many?.[j] ?? (await this.fs.readFile(path)));
        } catch (error) {
          unreadable(path, error);
          continue;
        }
        await writes.run("INSERT OR REPLACE INTO attachments (path, hash, size, mtime_ms, mime_type) VALUES (?, ?, ?, ?, ?)", [path, hash, stat.size, stat.mtimeMs, mimeTypeFor(path)]);
        if (!prev) {
          structureChanged = true;
          touch(path);
        }
      }
    }
    for (const path of knownAttachments.keys()) {
      touch(path);
      await writes.run("DELETE FROM attachments WHERE path = ?", [path]);
      structureChanged = true;
    }
    await writes.flush();

    if (structureChanged || options.full) await this.settleClaims();
    // Link targets depend on the whole file set, so re-resolve when it changes: the links the change can affect.
    if (structureChanged || options.full) await this.resolveAllReferences(options.full ? undefined : { keys: changedKeys, pages: new Set(parsed.map((p) => p.path)) });
    await this.flagDuplicateIds(report);
    return report;
  }

  /**
   * Drops the whole index and rebuilds it from files (index loss is never content loss), in one transaction: other
   * windows go on reading the old index until the new one is committed, and a rebuild that fails leaves the old one.
   */
  async rebuildIndex(): Promise<ReconcileReport> {
    return this.exclusive(() =>
      this.inIndexTransaction(async () => {
        for (const table of ["pages", "page_aliases", "page_tags", "blocks", "tasks", "refs", "attachments", "search_content", "search_trigram", "index_warnings"])
          await this.sql.exec(`DELETE FROM ${table}`);
        return this.reconcileFiles(await this.scanNow(), { full: true });
      }),
    );
  }

  private pageIdFor(doc: PageDocument): string {
    return doc.thothId ?? provisionalPageId(doc.path);
  }

  /**
   * Duplicate thoth_id handling (ADR-0003): among all files claiming the same
   * ID, `claimOwner` picks the owner from their paths alone — never from scan
   * order — so ownership is identical after any reconcile or rebuild. Every
   * other claimant is indexed under its provisional ID and warned about.
   */
  private async settleClaims(): Promise<void> {
    const writes = this.writes();
    await writes.run("DELETE FROM index_warnings WHERE code = 'duplicate_id'", []);
    const rows = await this.sql.all<{ path: string; claimed_id: string; id: string }>("SELECT path, claimed_id, id FROM pages ORDER BY claimed_id");
    const groups = new Map<string, string[]>();
    for (const row of rows) groups.set(row.claimed_id, [...(groups.get(row.claimed_id) ?? []), row.path]);
    const current = new Map(rows.map((r) => [r.path, r.id]));
    // Demote first so the claimed ID is free before the owner takes it.
    const demotes: [string, string][] = [];
    const promotes: [string, string][] = [];
    const warnings: [string, string][] = [];
    for (const [claimed, paths] of groups) {
      const owner = claimOwner(paths);
      for (const path of paths) {
        if (path === owner) continue;
        if (current.get(path) !== provisionalPageId(path)) demotes.push([path, provisionalPageId(path)]);
        warnings.push([path, `thoth_id ${claimed} is also used by ${owner}`]);
      }
      if (current.get(owner) !== claimed) promotes.push([owner, claimed]);
    }
    const moves = [...demotes, ...promotes];
    for (const [path, newId] of moves) await this.reassignPageId(current.get(path)!, path, newId, writes);
    // Search rows move by rowid from the ids read above, not one after another: safe, as a move's target is never another
    // pending move's source (each old id is one page's, pages.id is the primary key, and that page moves once).
    const newIds = new Map(moves.map(([path, newId]) => [current.get(path)!, newId]));
    for (const { table, rowid, page_id } of await this.searchRows([...newIds.keys()]))
      await writes.run(`UPDATE ${table} SET page_id = ? WHERE rowid = ?`, [newIds.get(page_id)!, rowid]);
    for (const [path, message] of warnings) await writes.run("INSERT INTO index_warnings (path, code, message) VALUES (?, 'duplicate_id', ?)", [path, message]);
    await writes.flush();
  }

  /**
   * The re-parsed pages that can go in under their claimed ID at once: the owner `settleClaims` would pick among every
   * page claiming it, when no row that is still there by the owner's insert holds that ID (only `removed` pages' rows and
   * the owner's own are deleted before it). Then `settleClaims` moves nothing for them: on a first open, no page, where it
   * used to move every page with a thoth_id, rewriting its search rows. The rest go in under their provisional ID.
   */
  private async startIds(parsed: readonly ParsedPage[], removed: ReadonlySet<string>): Promise<Map<string, string>> {
    const claims = new Map<string, string[]>();
    const add = (to: Map<string, string[]>, key: string, path: string) => void (to.get(key) ?? to.set(key, []).get(key)!).push(path);
    for (const { path, doc } of parsed) if (doc.thothId !== undefined) add(claims, doc.thothId, path);
    const ids = new Map<string, string>();
    if (claims.size === 0) return ids;
    const reparsed = new Set(parsed.map((p) => p.path));
    const wanted = JSON.stringify([...claims.keys()]);
    const rows = await this.sql.all<{ path: string; id: string; claimed_id: string }>(
      "SELECT path, id, claimed_id FROM pages WHERE claimed_id IN (SELECT value FROM json_each(?)) OR id IN (SELECT value FROM json_each(?))",
      [wanted, wanted],
    );
    // Grouped once: a checkout re-parsing thousands of claimed pages would otherwise scan every row per claim.
    const claimants = new Map<string, string[]>();
    const holders = new Map<string, string[]>();
    for (const { path, id, claimed_id } of rows) {
      if (removed.has(path)) continue;
      if (!reparsed.has(path) && claims.has(claimed_id)) add(claimants, claimed_id, path);
      if (claims.has(id)) add(holders, id, path);
    }
    for (const [claimed, paths] of claims) {
      const owner = claimOwner([...paths, ...(claimants.get(claimed) ?? [])]);
      if (paths.includes(owner) && (holders.get(claimed) ?? []).every((path) => path === owner)) ids.set(owner, claimed);
    }
    return ids;
  }

  /** Queues the moves of every index row of a page but its search rows to a new ID (when a duplicate thoth_id changes owner). */
  private async reassignPageId(oldId: string, path: string, newId: string, writes: Writes): Promise<void> {
    for (const table of ["page_aliases", "page_tags", "blocks", "tasks"]) await writes.run(`UPDATE ${table} SET page_id = ? WHERE page_id = ?`, [newId, oldId]);
    await writes.run("UPDATE refs SET source_page_id = ? WHERE source_page_id = ?", [newId, oldId]);
    await writes.run("UPDATE pages SET id = ?, stable_id = ? WHERE path = ?", [newId, isStableId(newId) ? 1 : 0, path]);
  }

  /**
   * The search rows of these pages. Both search tables index page_id nowhere, so finding rows by it scans the whole
   * table: here once per table for all of them (once per page made a first open with thoth_ids, and a reconcile of
   * thousands of changed files, quadratic). Nothing is read for no pages.
   */
  private async searchRows(ids: readonly string[]): Promise<{ table: string; rowid: number; page_id: string }[]> {
    if (ids.length === 0) return [];
    const rows: { table: string; rowid: number; page_id: string }[] = [];
    for (const table of ["search_content", "search_trigram"])
      for (const row of await this.sql.all<{ rowid: number; page_id: string }>(`SELECT rowid, page_id FROM ${table} WHERE page_id IN (SELECT value FROM json_each(?))`, [JSON.stringify(ids)]))
        rows.push({ table, ...row });
    return rows;
  }

  /** Every index row of a page but its search rows, which the caller deletes by rowid (`searchRows`). */
  private async deletePageRows(id: string, writes: Writes): Promise<void> {
    for (const table of ["page_aliases", "page_tags", "blocks", "tasks"]) await writes.run(`DELETE FROM ${table} WHERE page_id = ?`, [id]);
    await writes.run("DELETE FROM refs WHERE source_page_id = ?", [id]);
    await writes.run("DELETE FROM pages WHERE id = ?", [id]);
  }

  /** `prevId`: the page's row as `reconcileFiles` read it under the write lock, replaced here; `id`: from `startIds`. Its search rows are the caller's. */
  private async upsertPage({ path, prevId, doc, tasks, hash, size, mtimeMs }: ParsedPage, id: string, writes: Writes): Promise<void> {
    if (prevId !== undefined) await this.deletePageRows(prevId, writes);
    await writes.run("DELETE FROM index_warnings WHERE path = ?", [path]);
    const claimed = this.pageIdFor(doc);
    await writes.run(
      "INSERT INTO pages (id, claimed_id, path, path_key, title, title_key, content_hash, size, mtime_ms, page_date, stable_id, frontmatter_error, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
      [id, claimed, path, collisionKey(path), doc.title, titleKey(doc.title), hash, size, mtimeMs, doc.date ?? null, isStableId(id) ? 1 : 0, doc.frontmatterError ?? null, this.now()],
    );
    // Many rows per statement: a long page has a row per block.
    await this.insertRows(writes, "page_aliases (page_id, alias)", doc.aliases.map((alias) => [id, alias]));
    await this.insertRows(writes, "page_tags (page_id, tag)", doc.tags.map((tag) => [id, tag]));
    await this.insertRows(
      writes,
      "blocks (page_id, ord, type, anchor, start_line, end_line)",
      doc.blocks.map((block, ord) => [id, ord, block.type, block.anchor ?? null, block.range.startLine, block.range.endLine]),
    );
    await this.insertRows(
      writes,
      "refs (source_page_id, ord, syntax, target, fragment, external, resolution, target_path, line)",
      doc.references.map((ref, ord) => [id, ord, ref.syntax, ref.target, ref.fragment ?? null, ref.external ? 1 : 0, ref.external ? "external" : "unresolved", null, ref.range.startLine]),
    );
    await this.insertRows(
      writes,
      "tasks (page_id, ord, line, check_at, done, text, due, due_fixed, repeats, heading)",
      tasks.map((t, ord) => [id, ord, t.line, t.check, t.done ? 1 : 0, t.text, t.due, t.dueFixed ? 1 : 0, t.repeats ? 1 : 0, t.heading]),
    );
  }

  /** `INSERT INTO <into> VALUES (…), (…)…`, `INSERT_BATCH` rows per statement, in order. */
  private async insertRows(writes: Writes, into: string, rows: readonly (readonly SqlValue[])[]): Promise<void> {
    for (let i = 0; i < rows.length; i += INSERT_BATCH) {
      const batch = rows.slice(i, i + INSERT_BATCH);
      const tuple = `(${batch[0]!.map(() => "?").join(", ")})`;
      await writes.run(`INSERT INTO ${into} VALUES ${batch.map(() => tuple).join(", ")}`, batch.flat());
    }
  }

  /**
   * Index writes, queued and sent in order through `SqlDriver.batch` (on desktop one host round trip for about a hundred
   * pages, instead of a dozen per page), or one `run` each where the port has none. `flush` before reading what they
   * wrote; a failure surfaces at the `run` or `flush` that sent it, and the caller's transaction rolls it all back.
   */
  private writes(): Writes {
    const queue: [string, readonly SqlValue[]][] = [];
    let bytes = 0;
    const flush = async () => {
      const statements = queue.splice(0);
      bytes = 0;
      if (statements.length === 0) return;
      if (this.sql.batch) await this.sql.batch(statements);
      else for (const [sql, params] of statements) await this.sql.run(sql, params);
    };
    return {
      async run(sql, params) {
        queue.push([sql, params]);
        for (const p of params) bytes += typeof p === "string" ? p.length * 3 : p instanceof Uint8Array ? p.length : 8;
        if (queue.length >= WRITE_BATCH || bytes >= WRITE_BATCH_BYTES) await flush();
      },
      flush,
    };
  }

  /**
   * Resolves every link, or with `changed` only those it can affect: the links of the re-parsed `pages`, and those whose
   * target shares a key with a file, folder or alias that came or went (`targetKeys`). No other link resolves differently,
   * so a change to the resolution rules needs an `INDEX_SCHEMA_VERSION` bump: stored links are no longer all re-resolved.
   */
  private async resolveAllReferences(changed?: { keys: ReadonlySet<string>; pages: ReadonlySet<string> }): Promise<void> {
    const writes = this.writes();
    const pages = await this.sql.all<{ id: string; path: string }>("SELECT id, path FROM pages");
    const pathById = new Map(pages.map((p) => [p.id, p.path]));
    // An external link and a same-page one (`[[#heading]]`) resolve without the file set.
    const local = (ref: { external: number; target: string }) => ref.external === 0 && ref.target !== "";
    const refs = (
      await this.sql.all<{ source_page_id: string; ord: number; syntax: string; target: string; external: number; resolution: string; target_path: string | null }>(
        "SELECT source_page_id, ord, syntax, target, external, resolution, target_path FROM refs",
      )
    ).flatMap((ref) => {
      const from = pathById.get(ref.source_page_id);
      if (!from) return [];
      if (changed && !changed.pages.has(from) && !(local(ref) && (targetKeys(ref.target)?.some((key) => changed.keys.has(key)) ?? true))) return [];
      return [{ ...ref, from }];
    });
    if (refs.length === 0) return;
    // The resolver needs only the files and aliases that share a key with these links (no other can match them), and
    // every folder; with a link that can match any, or every link to resolve, all of them.
    const linked = refs.filter(local).map((ref) => targetKeys(ref.target));
    const keys = changed && !linked.includes(undefined) ? new Set(linked.flatMap((of) => of ?? [])) : undefined;
    const wanted = (path: string) => !keys || linkKeys(path).some((key) => keys.has(key));
    const files = [...pages.map((p) => p.path), ...(await this.sql.all<{ path: string }>("SELECT path FROM attachments")).map((a) => a.path)];
    const folders = new Set<string>();
    for (const path of files) for (let d = dirname(path); d !== "" && !folders.has(d); d = dirname(d)) folders.add(d);
    const aliases = new Map<string, string[]>();
    for (const row of await this.sql.all<{ page_id: string; alias: string }>("SELECT page_id, alias FROM page_aliases")) {
      const path = pathById.get(row.page_id);
      if (path && wanted(row.alias)) aliases.set(path, [...(aliases.get(path) ?? []), row.alias]);
    }
    const resolver = new LinkResolver(files.filter(wanted), [...aliases].map(([path, of]) => ({ path, aliases: of })), [...folders]);
    for (const ref of refs) {
      const result = resolver.resolve(ref.from, {
        syntax: ref.syntax as "wikilink",
        target: ref.target,
        external: ref.external === 1,
      });
      const targetPath = result.state === "resolved" ? result.path : null;
      // Most links resolve as they did, so only the changed ones are written (on a first open, every link).
      if (result.state === ref.resolution && targetPath === ref.target_path) continue;
      await writes.run("UPDATE refs SET resolution = ?, target_path = ? WHERE source_page_id = ? AND ord = ?", [result.state, targetPath, ref.source_page_id, ref.ord]);
    }
    await writes.flush();
  }

  private async flagDuplicateIds(report: ReconcileReport): Promise<void> {
    for (const row of await this.sql.all<{ path: string; code: string; message: string }>("SELECT path, code, message FROM index_warnings"))
      report.warnings.push(row);
  }

  // ------------------------------------------------------------------ reads

  async listPages(): Promise<PageSummary[]> {
    // `page_date` is NULL for a page with no valid frontmatter `date` (ADR-0051 rule 15).
    const rows = await this.sql.all<{ id: string; path: string; title: string; content_hash: string; size: number; mtime_ms: number; page_date: string | null }>("SELECT id, path, title, content_hash, size, mtime_ms, page_date FROM pages ORDER BY path");
    const aliases = await this.sql.all<{ page_id: string; alias: string }>("SELECT page_id, alias FROM page_aliases");
    const tags = await this.sql.all<{ page_id: string; tag: string }>("SELECT page_id, tag FROM page_tags");
    // Grouped once: filtering both lists per page is quadratic in a large Private Space, and Timeline lists them all.
    const byPage = <T extends { page_id: string }>(list: T[], value: (row: T) => string) => {
      const map = new Map<string, string[]>();
      for (const row of list) {
        const values = map.get(row.page_id);
        if (values) values.push(value(row));
        else map.set(row.page_id, [value(row)]);
      }
      return map;
    };
    const aliasesOf = byPage(aliases, (a) => a.alias);
    const tagsOf = byPage(tags, (t) => t.tag);
    return rows.map((r) => ({
      id: r.id,
      path: r.path,
      title: r.title,
      contentHash: r.content_hash,
      size: r.size,
      mtimeMs: r.mtime_ms,
      aliases: aliasesOf.get(r.id) ?? [],
      tags: tagsOf.get(r.id) ?? [],
      ...(r.page_date ? { date: r.page_date } : {}),
    }));
  }

  /** Open tasks (tasks across pages), dated first by date, then by path and line; `total` counts before limit/offset. */
  async listTasks(query: TaskQuery): Promise<{ rows: TaskRow[]; total: number }> {
    const { where, params } = taskFilter(query, query.due ?? "all");
    const from = `FROM tasks t JOIN pages p ON p.id = t.page_id WHERE ${where}`;
    const total = (await this.sql.get<{ n: number }>(`SELECT COUNT(*) AS n ${from}`, params))?.n ?? 0;
    const rows = await this.sql.all<{ page_id: string; path: string; title: string; content_hash: string; line: number; check_at: number; text: string; due: string | null; due_fixed: number; repeats: number; heading: string | null }>(
      `SELECT t.page_id, p.path, p.title, p.content_hash, t.line, t.check_at, t.text, t.due, t.due_fixed, t.repeats, t.heading ${from} ORDER BY t.due IS NULL, t.due, p.path, t.line LIMIT ? OFFSET ?`,
      [...params, query.limit, query.offset ?? 0],
    );
    return {
      total,
      rows: rows.map((r) => ({ pageId: r.page_id, path: r.path, title: r.title, hash: r.content_hash, line: r.line, check: r.check_at, text: r.text, due: r.due, dueFixed: r.due_fixed === 1, repeats: r.repeats === 1, heading: r.heading })),
    };
  }

  /** How many open tasks each due group has, and how many are ticked, after the same filters as `listTasks`. */
  async taskCounts(query: Omit<TaskQuery, "due" | "limit" | "offset">): Promise<{ overdue: number; today: number; upcoming: number; none: number; done: number }> {
    const { where, params } = taskFilter(query, "all", false);
    const row = await this.sql.get<{ overdue: number | null; today: number | null; upcoming: number | null; none: number | null; done: number | null }>(
      `SELECT SUM(t.done = 0 AND t.due < ?) AS overdue, SUM(t.done = 0 AND t.due = ?) AS today, SUM(t.done = 0 AND t.due > ?) AS upcoming, SUM(t.done = 0 AND t.due IS NULL) AS none, SUM(t.done = 1) AS done FROM tasks t JOIN pages p ON p.id = t.page_id WHERE ${where}`,
      [query.today, query.today, query.today, ...params],
    );
    return { overdue: row?.overdue ?? 0, today: row?.today ?? 0, upcoming: row?.upcoming ?? 0, none: row?.none ?? 0, done: row?.done ?? 0 };
  }

  /** One page's summary, as `listPages` gives it, without listing them all. */
  async pageByPath(path: string): Promise<PageSummary | undefined> {
    const r = await this.sql.get<{ id: string; path: string; title: string; content_hash: string; size: number; mtime_ms: number; page_date: string | null }>(
      "SELECT id, path, title, content_hash, size, mtime_ms, page_date FROM pages WHERE path = ?",
      [normalizeVaultPath(path)],
    );
    if (!r) return undefined;
    const aliases = await this.sql.all<{ alias: string }>("SELECT alias FROM page_aliases WHERE page_id = ?", [r.id]);
    const tags = await this.sql.all<{ tag: string }>("SELECT tag FROM page_tags WHERE page_id = ?", [r.id]);
    return {
      id: r.id,
      path: r.path,
      title: r.title,
      contentHash: r.content_hash,
      size: r.size,
      mtimeMs: r.mtime_ms,
      aliases: aliases.map((a) => a.alias),
      tags: tags.map((t) => t.tag),
      ...(r.page_date ? { date: r.page_date } : {}),
    };
  }

  async readPage(path: string): Promise<ReadResult> {
    const normalized = normalizeVaultPath(path);
    const stat = await this.fs.stat(normalized);
    if (!stat || stat.kind !== "file") throw new NotFoundError(`Page ${normalized}`);
    const bytes = await this.fs.readFile(normalized);
    const { text: source, editable } = decodeText(bytes);
    return { path: normalized, source, hash: sha256Hex(bytes), document: parsePage(normalized, source), editable, mtimeMs: stat.mtimeMs };
  }

  /**
   * The source and hash of many pages, in order; null for one that cannot be read. One host call per 256 paths where the
   * port reads many at once, else `readPage` each. No `document`: callers that want it parse what they keep.
   */
  async readSources(paths: readonly string[]): Promise<({ path: string; source: string; hash: string } | null)[]> {
    const normalized = paths.map((p) => normalizeVaultPath(p));
    const readFiles = this.fs.readFiles?.bind(this.fs);
    if (!readFiles) return Promise.all(normalized.map((p) => this.readPage(p).then(({ path, source, hash }) => ({ path, source, hash }), () => null)));
    const out: ({ path: string; source: string; hash: string } | null)[] = [];
    for (let i = 0; i < normalized.length; i += READ_MANY) {
      const chunk = normalized.slice(i, i + READ_MANY);
      const bytes = await readFiles(chunk);
      chunk.forEach((path, j) => {
        const b = bytes[j];
        out.push(b ? { path, source: decodeText(b).text, hash: sha256Hex(b) } : null);
      });
    }
    return out;
  }

  /**
   * Pages by words, those titled as the query first (`exact`). With `meaning` (a Private Space that searches all its
   * notes by meaning), the pages close in meaning are merged in as recall merges memories: by reciprocal rank fusion, a
   * meaning-only page below `sure` last, the exact titles still first. Without it, or when it has nothing or fails, the
   * answer is the words' alone.
   */
  async search(query: string, limit = 20, meaning?: PageMeaningSource): Promise<SearchHit[]> {
    const byWords = await this.searchWords(query, limit);
    if (!meaning) return byWords;
    let found: PageMeaningResult | null;
    try {
      found = await meaning.pages(query, limit);
    } catch {
      return byWords;
    }
    const close = found?.hits.filter((h) => h.similarity >= found.floor) ?? [];
    if (!found || close.length === 0) return byWords;
    const word = new Map(byWords.map((h) => [h.path, h]));
    const sim = new Map(close.map((h) => [h.path, h]));
    const merged = fuse(byWords.map((h) => h.path), close.map((h) => h.path), found.k);
    const results: SearchHit[] = [];
    const weak: SearchHit[] = [];
    for (const path of merged) {
      const hit = word.get(path);
      if (hit) {
        results.push(hit);
        continue;
      }
      const page = await this.sql.get<{ id: string; title: string }>("SELECT id, title FROM pages WHERE path = ?", [path]);
      if (!page) continue; // deleted since it was embedded
      const near = sim.get(path)!;
      const out: SearchHit = { id: page.id, path, title: page.title, snippet: near.snippet, meaningOnly: true };
      if (near.similarity < found.sure) weak.push({ ...out, weak: true });
      else results.push(out);
    }
    // Fusion ranks by words and meaning alone: the exact titles go back to the top, in the words' order.
    const exact = byWords.filter((h) => h.exact);
    return [...exact, ...results.filter((h) => !h.exact), ...weak].slice(0, limit);
  }

  private async searchWords(query: string, limit: number): Promise<SearchHit[]> {
    const key = titleKey(query);
    const exact = key === "" ? [] : await this.sql.all<{ id: string; path: string; title: string }>("SELECT id, path, title FROM pages WHERE title_key = ? ORDER BY path", [key]);
    const tokens = tokenize(query);
    // More candidates than `limit`, so the whole-word title tier below ranks before the cutoff, not inside it.
    // shortcut: a whole-word title ranked below `pool` by the index is missed; query titles first if that shows up.
    const pool = Math.max(limit * 4, 50);
    const hits = new Map<string, SearchHit>();
    const word = wordMatch(tokens);
    if (word) {
      for (const row of await this.sql.all<{ page_id: string; snippet: string }>(
        "SELECT page_id, snippet(search_content, 2, '[', ']', '…', 12) AS snippet FROM search_content WHERE search_content MATCH ? ORDER BY bm25(search_content, 0, 5, 1) LIMIT ?",
        [word, pool],
      ))
        hits.set(row.page_id, { id: row.page_id, path: "", title: "", snippet: row.snippet });
    }
    const tri = trigramMatch(tokens);
    if (tri && hits.size < pool) {
      for (const row of await this.sql.all<{ page_id: string; snippet: string }>(
        "SELECT page_id, snippet(search_trigram, 2, '[', ']', '…', 12) AS snippet FROM search_trigram WHERE search_trigram MATCH ? ORDER BY bm25(search_trigram, 0, 5, 1) LIMIT ?",
        [tri, pool],
      ))
        if (!hits.has(row.page_id)) hits.set(row.page_id, { id: row.page_id, path: "", title: "", snippet: row.snippet });
    }
    // A term under 3 characters has no index (and Thai has no spaces for the word index), so match substrings, as the server does.
    // Substring hits only fill the slots the word index left, so they never push out a page it found.
    if (!tri && tokens.length > 0 && hits.size < pool) {
      const patterns = tokens.map(likeAnywhere);
      const every = (column: string) => patterns.map(() => `${column} LIKE ? ESCAPE '\\'`).join(" AND ");
      // Cost: a full scan of the search table, only for such queries; LIMIT bounds the rows, not the scan.
      for (const row of await this.sql.all<{ page_id: string; start: number; part: string; len: number }>(
        `SELECT s.page_id, max(instr(lower(s.body), lower(?)) - 30, 1) AS start, substr(s.body, max(instr(lower(s.body), lower(?)) - 30, 1), 90) AS part, length(s.body) AS len
           FROM search_content s JOIN pages p ON p.id = s.page_id
          WHERE ${every("s.body")}
          ORDER BY (${every("s.title")}) DESC, p.mtime_ms DESC LIMIT ?`,
        [tokens[0]!, tokens[0]!, ...patterns, ...patterns, pool],
      ))
        if (!hits.has(row.page_id)) {
          const snippet = `${row.start > 1 ? "…" : ""}${markTerms(row.part.replace(/\s+/g, " ").trim(), tokens)}${row.start + 90 <= row.len ? "…" : ""}`;
          hits.set(row.page_id, { id: row.page_id, path: "", title: "", snippet });
        }
    }
    const pinned = exact.map((p): SearchHit => ({ ...p, snippet: hits.get(p.id)?.snippet ?? "", exact: true }));
    // One read for the whole pool, not one per hit.
    const pages = new Map(
      (await this.sql.all<{ id: string; path: string; title: string }>("SELECT id, path, title FROM pages WHERE id IN (SELECT value FROM json_each(?))", [JSON.stringify([...hits.keys()])])).map((p) => [p.id, p]),
    );
    const rest: SearchHit[] = [];
    for (const hit of hits.values()) {
      const page = pages.get(hit.id);
      if (page && !pinned.some((p) => p.id === hit.id)) rest.push({ ...hit, path: page.path, title: page.title });
    }
    // Then the titles that have every word of the query as a whole word ("Page 1" for "page 1", not "Page 10").
    const words = tokenize(key);
    const whole = (h: SearchHit) => {
      const own = tokenize(titleKey(h.title));
      return words.every((w) => own.includes(w));
    };
    rest.sort((a, b) => Number(whole(b)) - Number(whole(a)));
    return [...pinned, ...rest].slice(0, limit);
  }

  async backlinks(path: string): Promise<Backlink[]> {
    return (
      await this.sql.all<{ id: string; path: string; title: string; line: number; syntax: string }>(
        "SELECT p.id, p.path, p.title, r.line, r.syntax FROM refs r JOIN pages p ON p.id = r.source_page_id WHERE r.target_path = ? AND r.resolution = 'resolved' AND p.path <> ? ORDER BY p.path, r.line",
        [normalizeVaultPath(path), normalizeVaultPath(path)],
      )
    ).map((r) => ({ sourceId: r.id, sourcePath: r.path, sourceTitle: r.title, line: r.line, syntax: r.syntax }));
  }

  async outgoingLinks(path: string): Promise<{ target: string; fragment: string | null; resolution: string; targetPath: string | null; line: number }[]> {
    const page = await this.sql.get<{ id: string }>("SELECT id FROM pages WHERE path = ?", [normalizeVaultPath(path)]);
    if (!page) throw new NotFoundError(`Page ${path}`);
    return (
      await this.sql.all<{ target: string; fragment: string | null; resolution: string; target_path: string | null; line: number }>(
        "SELECT target, fragment, resolution, target_path, line FROM refs WHERE source_page_id = ? ORDER BY ord",
        [page.id],
      )
    ).map((r) => ({ target: r.target, fragment: r.fragment, resolution: r.resolution, targetPath: r.target_path, line: r.line }));
  }

  async unresolvedLinks(): Promise<{ sourcePath: string; target: string; resolution: string; line: number }[]> {
    return (
      await this.sql.all<{ path: string; target: string; resolution: string; line: number }>(
        "SELECT p.path, r.target, r.resolution, r.line FROM refs r JOIN pages p ON p.id = r.source_page_id WHERE r.resolution IN ('unresolved', 'ambiguous') ORDER BY p.path, r.line",
      )
    ).map((r) => ({ sourcePath: r.path, target: r.target, resolution: r.resolution, line: r.line }));
  }

  /** Pages (with tags and a one-line excerpt) and the resolved page-to-page links between them, for the Board. */
  async graph(): Promise<{ pages: GraphPage[]; links: GraphLink[] }> {
    // Only a bounded head of the body is read: enough for title + aliases + the first line (a very long title/alias list gives an empty excerpt).
    // One scan of the FTS table, joined in JS: its page_id is UNINDEXED, so a JOIN on it scans the whole table per page.
    const bodies = new Map<string, string>();
    for (const b of await this.sql.all<{ page_id: string; body: string | null }>("SELECT page_id, substr(body, 1, 2000) AS body FROM search_content"))
      bodies.set(b.page_id, b.body ?? "");
    const rows = (await this.sql.all<{ id: string; path: string; title: string; mtime_ms: number }>("SELECT id, path, title, mtime_ms FROM pages ORDER BY path")).map((r) => ({
      ...r,
      body: bodies.get(r.id) ?? null,
    }));
    const tags = new Map<string, string[]>();
    for (const t of await this.sql.all<{ page_id: string; tag: string }>("SELECT page_id, tag FROM page_tags ORDER BY rowid"))
      tags.set(t.page_id, [...(tags.get(t.page_id) ?? []), t.tag]);
    const aliases = new Map<string, string[]>();
    for (const a of await this.sql.all<{ page_id: string; alias: string }>("SELECT page_id, alias FROM page_aliases ORDER BY rowid"))
      aliases.set(a.page_id, [...(aliases.get(a.page_id) ?? []), a.alias]);
    const pages = rows.map((r): GraphPage => {
      // The search body is `title \n aliases \n asks \n plainText` (searchable); drop the title and aliases, skip the asks
      // line, then take the first non-empty line.
      const head = `${r.title}\n${(aliases.get(r.id) ?? []).join(" ")}\n`.length;
      const rest = (r.body ?? "").slice(head);
      const nl = rest.indexOf("\n");
      const excerpt = (nl === -1 ? "" : rest.slice(nl + 1)).split("\n").map((l) => l.trim()).find((l) => l && l !== r.title) ?? "";
      return { id: r.id, path: r.path, title: r.title, tags: tags.get(r.id) ?? [], excerpt: Array.from(excerpt).slice(0, 140).join(""), modifiedMs: r.mtime_ms };
    });
    // The JOIN on pages keeps attachments out; `external = 0` and `resolved` drop web links and unresolved ones.
    const links = await this.sql.all<{ from: string; to: string }>(
      'SELECT DISTINCT p.path AS "from", r.target_path AS "to" FROM refs r JOIN pages p ON p.id = r.source_page_id JOIN pages t ON t.path = r.target_path WHERE r.resolution = \'resolved\' AND r.external = 0 AND r.target_path <> p.path ORDER BY "from", "to"',
    );
    return { pages, links };
  }

  async listAttachments(): Promise<{ path: string; hash: string; size: number; mimeType: string }[]> {
    return (await this.sql.all<{ path: string; hash: string; size: number; mime_type: string }>("SELECT path, hash, size, mime_type FROM attachments ORDER BY path")).map(
      (r) => ({ path: r.path, hash: r.hash, size: r.size, mimeType: r.mime_type }),
    );
  }

  // ----------------------------------------------------------------- writes

  /**
   * Atomically writes a file with compare-and-swap on its content hash
   * (ADR-001 §5–7). Never overwrites a file changed since the caller read it.
   */
  async writeFileAtomic(path: string, data: Uint8Array, options: WriteOptions): Promise<string> {
    return this.exclusive(() => this.writeFileAtomicNow(path, data, options));
  }

  private async writeFileAtomicNow(path: string, data: Uint8Array, options: WriteOptions, reconcile = true): Promise<string> {
    const normalized = normalizeVaultPath(path);
    if (isReservedPath(normalized)) throw new Error("Refusing to write vault content into .thoth/");
    refuseObsidianSettings(normalized);
    const currentHash = await this.currentHash(normalized);
    if (currentHash !== options.expectedHash) throw new ConflictError(normalized, options.expectedHash, currentHash);

    const id = newStableId(this.now());
    const tempPath = journalTempPath(id);
    const newHash = sha256Hex(data);
    const entry: JournalEntry = { id, kind: "write-file", path: normalized, tempPath, expectedHash: options.expectedHash, newHash, createdAt: this.now() };
    await writeJournalEntry(this.fs, entry);
    try {
      await this.fs.writeFile(tempPath, data, { exclusive: true });
      await this.fs.mkdirp(dirname(normalized));
      // Re-check immediately before the rename to narrow the race with external editors.
      const latest = await this.currentHash(normalized);
      if (latest !== options.expectedHash) throw new ConflictError(normalized, options.expectedHash, latest);
      // The host compares and renames as one step, so another window's save that lands after the check above is a
      // conflict here rather than a write lost under this one (ADR-0019).
      const by = options.by === undefined ? {} : { by: options.by };
      await this.fs.rename(tempPath, normalized, options.expectedHash === null ? { noReplace: true, ...by } : { replaceHash: options.expectedHash, ...by });
    } catch (error) {
      await this.fs.remove(tempPath);
      await clearJournalEntry(this.fs, id);
      const code = (error as { code?: unknown }).code;
      if ((options.expectedHash === null && code === "EEXIST") || code === "CONFLICT") {
        throw new ConflictError(normalized, options.expectedHash, await this.currentHash(normalized));
      }
      throw error;
    }
    await clearJournalEntry(this.fs, id);
    if (reconcile) await this.reindexAfterChange([normalized]);
    return newHash;
  }

  /**
   * Brings the index up to date after a change to the files has landed. The change stands even if this fails (for
   * example the index stayed busy in another window past SQLite's wait, ADR-0019): the index is a cache, so the failure
   * is not the caller's, and a reconcile is queued to catch up (the watcher triggers more).
   */
  private async reindexAfterChange(paths?: readonly string[]): Promise<void> {
    try {
      await (paths ? this.reconcilePathsNow(paths) : this.reconcileNow());
    } catch {
      void this.reconcile().catch(() => undefined);
    }
  }

  /**
   * Deletes a file only if it still has `expectedHash` (compare-and-swap, ADR-0001 §5). The file is first
   * renamed to Thoth's own temp path under a `delete-file` journal entry and hashed there, so an edit that
   * lands before the rename is caught by the hash and one that lands after it creates a new file that is
   * left alone. A mismatch puts the bytes back and throws `ConflictError`; a crash at any point is undone
   * by recovery, which restores the file. Used by transfers to finalize a move (ADR-0006 §6).
   */
  async deleteFileAtomic(path: string, options: { expectedHash: string; by?: Writer }): Promise<void> {
    return this.exclusive(async () => {
      const normalized = normalizeVaultPath(path);
      if (isReservedPath(normalized)) throw new Error("Refusing to delete Thoth metadata through the content API");
      refuseObsidianSettings(normalized);
      const before = await this.currentHash(normalized);
      if (before !== options.expectedHash) throw new ConflictError(normalized, options.expectedHash, before);
      const id = newStableId(this.now());
      const tempPath = journalTempPath(id);
      await writeJournalEntry(this.fs, { id, kind: "delete-file", path: normalized, tempPath, expectedHash: options.expectedHash, newHash: null, createdAt: this.now() });
      await this.fs.rename(normalized, tempPath, options.by === undefined ? {} : { by: options.by });
      const moved = sha256Hex(await this.fs.readFile(tempPath));
      if (moved !== options.expectedHash) {
        try {
          await this.fs.rename(tempPath, normalized, { noReplace: true });
        } catch (error) {
          if ((error as { code?: unknown }).code !== "EEXIST") throw error;
          await this.fs.rename(tempPath, await this.freeSiblingPath(normalized, "recovered"), { noReplace: true });
        }
        await clearJournalEntry(this.fs, id);
        await this.reindexAfterChange();
        throw new ConflictError(normalized, options.expectedHash, moved);
      }
      await this.fs.remove(tempPath);
      await clearJournalEntry(this.fs, id);
      await this.reindexAfterChange([normalized]);
    });
  }

  /** `Name (label).md`, then `Name (label 2).md`… next to `path`, the first that does not exist. */
  private async freeSiblingPath(path: string, label: string): Promise<string> {
    const dir = dirname(path);
    const base = path.slice(dir === "" ? 0 : dir.length + 1);
    const dot = base.lastIndexOf(".");
    const [stem, ext] = dot > 0 ? [base.slice(0, dot), base.slice(dot)] : [base, ""];
    for (let n = 1; n < 1000; n++) {
      const name = `${stem} (${label}${n === 1 ? "" : ` ${n}`})${ext}`;
      const candidate = dir === "" ? name : `${dir}/${name}`;
      if (!(await this.fs.stat(candidate))) return candidate;
    }
    throw new Error(`No free name next to ${path}`);
  }

  // ------------------------------------------------------------ moves, folders

  /**
   * Moves (or renames) a page, an attachment or a folder inside the vault and updates the links that pointed at
   * what moved (ADR-0016 rule 4: a move in the tree is a file move, and links follow it).
   *
   * - The target must not exist (`ConflictError`), except a rename that only changes letter case.
   * - `expectedHash` (files only) is compare-and-swap on the source bytes, like every other write (ADR-0001 §5).
   * - `before` is called when only the rename itself is left to do; if it throws, nothing has moved.
   * - Links: every resolved link in the vault is resolved again against the file set after the move. A link that
   *   no longer reaches the same file is rewritten in place (`rewriteTargets`, byte for byte outside the target):
   *   a wikilink or embed to the shortest form that resolves, a Markdown link to a relative path. That includes
   *   relative links inside moved pages. Each rewrite is its own compare-and-swap write on the bytes just read; a
   *   page that changed meanwhile, is not UTF-8 or cannot carry the new target is left alone and reported.
   * - Boards: every `.canvas` node `file` that pointed at what moved is rewritten the same way (compare-and-swap); a
   *   board that changed meanwhile, is not UTF-8 or not JSON is left alone and reported.
   *
   * Crash safety: the rename is one atomic filesystem operation, so a page is always at its old path or its new
   * one, never lost or doubled. A crash after the rename and before every link is rewritten leaves some links
   * unresolved (they show as such and can be fixed), never lost content. Frontmatter (`title:`) is not touched.
   */
  async move(from: string, to: string, options: { expectedHash?: string; before?: () => void } = {}): Promise<MoveReport> {
    return this.exclusive(async () => {
      const src = normalizeVaultPath(from);
      const dst = normalizeVaultPath(to);
      if (isReservedPath(src) || isReservedPath(dst)) throw new Error("Refusing to move Thoth metadata (.thoth/)");
      refuseObsidianSettings(src, dst);
      if (src === dst) throw new Error("The source and the destination are the same");
      const stat = await this.fs.stat(src);
      if (!stat) throw new NotFoundError(`"${src}"`);
      if (stat.kind !== "file" && stat.kind !== "directory") throw new Error(`"${src}" is not a file or a folder`);
      const folder = stat.kind === "directory";
      const caseOnly = collisionKey(src) === collisionKey(dst);
      if (folder && collisionKey(dst).startsWith(`${collisionKey(src)}/`)) throw new Error("A folder cannot move into itself");
      if (caseOnly ? await this.existsExactly(dst) : await this.fs.stat(dst)) throw new ConflictError(dst, null, (await this.hashOrKind(dst)) ?? "exists");
      if (!folder && options.expectedHash !== undefined) {
        const current = await this.currentHash(src);
        if (current !== options.expectedHash) throw new ConflictError(src, options.expectedHash, current);
      }

      // The index is the "before" picture: bring it up to date, then remember every resolved link.
      await this.reconcileNow();
      const pages = await this.sql.all<{ id: string; path: string }>("SELECT id, path FROM pages");
      const attachments = await this.sql.all<{ path: string }>("SELECT path FROM attachments");
      const aliasRows = await this.sql.all<{ page_id: string; alias: string }>("SELECT page_id, alias FROM page_aliases");
      const refs = await this.sql.all<{ source_page_id: string; ord: number; syntax: string; target: string; target_path: string }>(
        "SELECT source_page_id, ord, syntax, target, target_path FROM refs WHERE resolution = 'resolved' AND external = 0 AND target_path IS NOT NULL ORDER BY source_page_id, ord",
      );
      const map = (path: string): string => (folder ? (path.startsWith(`${src}/`) ? dst + path.slice(src.length) : path) : path === src ? dst : path);

      await this.fs.mkdirp(dirname(dst));
      options.before?.();
      await this.fs.rename(src, dst, { noReplace: !folder && !caseOnly });
      const report: MoveReport = { moved: [{ from: src, to: dst }], rewritten: [], skipped: [] };

      const pathById = new Map(pages.map((p) => [p.id, p.path]));
      const aliases = new Map<string, string[]>();
      for (const row of aliasRows) {
        const path = pathById.get(row.page_id);
        if (path) aliases.set(map(path), [...(aliases.get(map(path)) ?? []), row.alias]);
      }
      const after = new LinkResolver(
        [...pages.map((p) => map(p.path)), ...attachments.map((a) => map(a.path))],
        pages.map((p) => ({ path: map(p.path), aliases: aliases.get(map(p.path)) ?? [] })),
      );
      // Pages (by their path after the move) with links that would now miss their target.
      const broken = new Map<string, { ord: number; syntax: string; target: string; want: string }[]>();
      for (const ref of refs) {
        const source = pathById.get(ref.source_page_id);
        if (!source) continue;
        const at = map(source);
        const want = map(ref.target_path);
        const now = after.resolve(at, { syntax: ref.syntax as ParsedReference["syntax"], target: ref.target, external: false });
        if (now.state === "resolved" && now.path === want) continue;
        broken.set(at, [...(broken.get(at) ?? []), { ord: ref.ord, syntax: ref.syntax, target: ref.target, want }]);
      }

      for (const [path, list] of broken) {
        try {
          const bytes = await this.fs.readFile(path);
          const { text, editable } = decodeText(bytes);
          if (!editable) {
            report.skipped.push({ path, reason: "not_utf8" });
            continue;
          }
          const doc = parsePage(path, text);
          const edits: TargetEdit[] = [];
          let unwritable = false;
          for (const item of list) {
            const reference = doc.references[item.ord];
            // The file must still say what the index saw; otherwise it changed underneath us.
            if (!reference || reference.syntax !== item.syntax || reference.target !== item.target) throw new ConflictError(path, null, sha256Hex(bytes));
            const target = newLinkTarget(after, path, reference, item.want);
            if (target === undefined) unwritable = true;
            else edits.push({ reference, newTarget: target });
          }
          if (unwritable) report.skipped.push({ path, reason: "link_not_rewritable" });
          if (edits.length === 0) continue;
          await this.writeFileAtomicNow(path, encodeText(rewriteTargets(text, edits)), { expectedHash: sha256Hex(bytes) }, false);
          report.rewritten.push(path);
        } catch (error) {
          report.skipped.push({ path, reason: error instanceof ConflictError ? "changed" : error instanceof Error ? error.message : String(error) });
        }
      }
      // Boards (JSON Canvas, also written by Obsidian) pin pages by path: follow the move in each `file`, keeping every
      // other byte's meaning and the key order. Located after the move, since a folder move may carry the board.
      for (const board of attachments) {
        if (extname(board.path) !== ".canvas") continue;
        const path = map(board.path);
        try {
          const bytes = await this.fs.readFile(path);
          const { text, editable } = decodeText(bytes);
          if (!editable) {
            report.skipped.push({ path, reason: "not_utf8" });
            continue;
          }
          let canvas: unknown;
          try {
            canvas = JSON.parse(text);
          } catch {
            report.skipped.push({ path, reason: "not_canvas" });
            continue;
          }
          const nodes: unknown[] = isRecord(canvas) && Array.isArray(canvas.nodes) ? canvas.nodes : [];
          let changed = false;
          for (const node of nodes) {
            if (!isRecord(node) || typeof node.file !== "string" || !isSafeVaultPath(node.file)) continue;
            // `./A.md` or another Unicode form names the same page; a pin that did not move keeps its spelling.
            const file = normalizeVaultPath(node.file);
            if (map(file) === file) continue;
            node.file = map(file);
            changed = true;
          }
          if (!changed) continue;
          await this.writeFileAtomicNow(path, encodeText(`${JSON.stringify(canvas, null, 2)}\n`), { expectedHash: sha256Hex(bytes) }, false);
          report.rewritten.push(path);
        } catch (error) {
          report.skipped.push({ path, reason: error instanceof ConflictError ? "changed" : error instanceof Error ? error.message : String(error) });
        }
      }
      await this.reindexAfterChange();
      return report;
    });
  }

  /** Every folder in the vault (also empty ones), sorted; the same folders `scanFiles` walks. */
  async listFolders(): Promise<string[]> {
    return (await this.entries())
      .filter((entry) => entry.kind === "directory")
      .map((entry) => entry.path)
      .sort();
  }

  /**
   * Creates an empty folder (and the folders above it that are missing). A name that is already taken is a
   * `ConflictError`: also one that differs only in letter case or Unicode form (`collisionKey`), because the vault
   * may sit on a case-insensitive volume or move to one, and a file where a folder is needed counts as taken.
   */
  async createFolder(path: string): Promise<void> {
    return this.exclusive(async () => void (await this.createFolderNow(path)));
  }

  /**
   * Creates an empty folder named `name` in `parent` ("" is the top level), or `name 2`, `name 3`… when that is
   * taken, and returns its vault path. The check and the creation happen under the same lock, so two calls never
   * get the same name.
   */
  async createUniqueFolder(parent: string, name: string): Promise<string> {
    return this.exclusive(async () => {
      const dir = parent === "" ? "" : normalizeVaultPath(parent);
      const parentStat = dir === "" ? undefined : await this.fs.stat(dir);
      if (parentStat && parentStat.kind !== "directory") throw new ConflictError(dir, null, parentStat.kind);
      for (let n = 1; n < 1000; n++) {
        const candidate = n === 1 ? name : `${name} ${n}`;
        try {
          return await this.createFolderNow(dir === "" ? candidate : `${dir}/${candidate}`);
        } catch (error) {
          if (!(error instanceof ConflictError)) throw error;
        }
      }
      throw new Error(`No free folder name like "${name}" in "${dir}"`);
    });
  }

  private async createFolderNow(path: string): Promise<string> {
    const normalized = normalizeVaultPath(path);
    if (isReservedPath(normalized)) throw new Error("The .thoth folder is reserved for Thoth");
    refuseObsidianSettings(normalized);
    // Every segment is compared the way the vault compares names (case and Unicode form), not the way the disk does:
    // on a case-sensitive disk (Linux) "Inbox/welcome.MD/x" would otherwise make a folder beside the page welcome.md.
    // A folder on the way that exists under another case is reused, as macOS and Windows do.
    const segments = normalized.split("/");
    let made = "";
    for (const [i, segment] of segments.entries()) {
      const key = collisionKey(segment);
      const clash = (await this.fs.list(made)).find((entry) => collisionKey(entry.name) === key);
      const here = made === "" ? (clash?.name ?? segment) : `${made}/${clash?.name ?? segment}`;
      if (!clash) {
        made = [here, ...segments.slice(i + 1)].join("/");
        break;
      }
      if (i === segments.length - 1 || clash.kind !== "directory") throw new ConflictError(here, null, clash.kind);
      made = here;
    }
    await this.fs.mkdirp(made);
    return made;
  }

  /** Removes a folder that holds nothing but empty folders (and `.DS_Store`); anything else throws. */
  async removeEmptyFolder(path: string): Promise<void> {
    return this.exclusive(async () => {
      const normalized = normalizeVaultPath(path);
      if (isReservedPath(normalized)) throw new Error("The .thoth folder is reserved for Thoth");
      refuseObsidianSettings(normalized);
      const stat = await this.fs.stat(normalized);
      if (!stat) return;
      if (stat.kind !== "directory") throw new Error(`"${normalized}" is not a folder`);
      const folders: string[] = [];
      const metadata: string[] = [];
      const collect = async (dir: string): Promise<void> => {
        for (const entry of await this.fs.list(dir)) {
          const child = `${dir}/${entry.name}`;
          if (entry.kind === "directory") await collect(child);
          else if (entry.kind === "file" && entry.name === ".DS_Store") metadata.push(child);
          else throw new Error("Folder is not empty");
        }
        folders.push(dir);
      };
      await collect(normalized);
      for (const file of metadata) await this.fs.remove(file, { only: "file" });
      for (const dir of folders) await this.fs.remove(dir, { only: "empty-directory" });
      await this.reindexAfterChange();
    });
  }

  /**
   * True when each folder on the way lists `path`'s next name spelled exactly so: a case-insensitive volume opens
   * `Plan.md` after it was renamed `plan.md`, and a write must not take the old spelling back.
   */
  async spelledExactly(path: string): Promise<boolean> {
    let dir = "";
    for (const name of normalizeVaultPath(path).split("/")) {
      if (!(await this.fs.list(dir)).some((e) => e.name === name)) return false;
      dir = dir ? `${dir}/${name}` : name;
    }
    return true;
  }

  /** True when the parent folder lists exactly this name (case-sensitive), whatever the volume's case rules. */
  private async existsExactly(path: string): Promise<boolean> {
    const dir = dirname(path);
    if (dir !== "" && !(await this.fs.stat(dir))) return false;
    return (await this.fs.list(dir)).some((e) => e.name === basename(path));
  }

  private async hashOrKind(path: string): Promise<string | null> {
    const stat = await this.fs.stat(path);
    if (!stat) return null;
    return stat.kind === "file" ? sha256Hex(await this.fs.readFile(path)) : stat.kind;
  }

  // --------------------------------------------------------------- records

  /** Writes a durable `.thoth/` JSON record (see `writeRecordAtomic`). Never page content or secrets. */
  async writeRecord(path: string, value: unknown): Promise<void> {
    await writeRecordAtomic(this.fs, path, encodeText(JSON.stringify(value, null, 2) + "\n"), newStableId(this.now()));
  }

  /** The parsed record, or undefined when it does not exist. Malformed JSON throws. */
  async readRecord(path: string): Promise<unknown> {
    const normalized = recordPath(path);
    const stat = await this.fs.stat(normalized);
    if (!stat) return undefined;
    if (stat.kind !== "file") throw new Error(`${normalized} is not a file`);
    return JSON.parse(decodeText(await this.fs.readFile(normalized)).text) as unknown;
  }

  /**
   * A record's bytes as text with their SHA-256, for a compare-and-swap write (`writeRecordIfUnchanged`); undefined
   * when it does not exist. Unlike `readRecord`, nothing is parsed, so a broken record can still be replaced.
   */
  async readRecordText(path: string): Promise<{ text: string; hash: string } | undefined> {
    const normalized = recordPath(path);
    const stat = await this.fs.stat(normalized);
    if (!stat) return undefined;
    if (stat.kind !== "file") throw new Error(`${normalized} is not a file`);
    const bytes = await this.fs.readFile(normalized);
    return { text: decodeText(bytes).text, hash: sha256Hex(bytes) };
  }

  /**
   * Writes a record only while it still has `expectedHash` (null: only while it does not exist), as one step with the
   * check for every writer through the same host (two windows, ADR-0019). Otherwise throws `ConflictError` and writes
   * nothing. Returns the new hash.
   */
  async writeRecordIfUnchanged(path: string, value: unknown, expectedHash: string | null): Promise<string> {
    const normalized = recordPath(path);
    const data = encodeText(JSON.stringify(value, null, 2) + "\n");
    try {
      await writeRecordAtomic(this.fs, normalized, data, newStableId(this.now()), expectedHash === null ? { noReplace: true } : { replaceHash: expectedHash });
    } catch (error) {
      const code = (error as { code?: unknown }).code;
      if (code === "EEXIST" || code === "CONFLICT") {
        const now = await this.fs.stat(normalized).then((st) => (st?.kind === "file" ? this.fs.readFile(normalized).then(sha256Hex) : null));
        throw new ConflictError(normalized, expectedHash, now);
      }
      throw error;
    }
    return sha256Hex(data);
  }

  /** Record file names (`*.json`) directly inside a `.thoth/` directory; empty when it does not exist. */
  async listRecords(dir: string): Promise<string[]> {
    const normalized = normalizeVaultPath(dir);
    if (!isReservedPath(normalized)) throw new Error("Records live under .thoth/");
    if (!(await this.fs.stat(normalized))) return [];
    return (await this.fs.list(normalized)).filter((e) => e.kind === "file" && e.name.endsWith(".json")).map((e) => e.name).sort();
  }

  async removeRecord(path: string): Promise<void> {
    await this.fs.remove(recordPath(path));
  }

  // ----------------------------------------------------------- projections

  /**
   * Index projections of durable records (ADR-0001 §2): `operation_journal`, `external_locations` and
   * `sync_state`. The records are the truth; these rows only make them queryable and are rebuilt from the
   * records by their owner (the transfer engine on open).
   */
  async projectOperation(row: { id: string; kind: string; state: string; updatedAt: number }): Promise<void> {
    await this.exclusive(() => this.sql.run("INSERT OR REPLACE INTO operation_journal (id, kind, state, updated_at) VALUES (?, ?, ?, ?)", [row.id, row.kind, row.state, row.updatedAt]));
  }

  async listOperationJournal(): Promise<{ id: string; kind: string; state: string; updatedAt: number }[]> {
    const rows = await this.sql.all<{ id: string; kind: string; state: string; updated_at: number }>("SELECT id, kind, state, updated_at FROM operation_journal ORDER BY id");
    return rows.map((r) => ({ id: r.id, kind: r.kind, state: r.state, updatedAt: r.updated_at }));
  }

  /** Replaces every projection row of one workspace (`workspaceUrl`) with `rows`. */
  async projectSyncRecords(workspaceUrl: string, rows: { pageId: string; remoteId: string; remoteRevision: string | null; baseHash: string | null }[]): Promise<void> {
    await this.exclusive(async () => {
      await this.sql.exec("BEGIN IMMEDIATE");
      try {
        await this.sql.run("DELETE FROM external_locations WHERE workspace_url = ?", [workspaceUrl]);
        await this.sql.run("DELETE FROM sync_state WHERE workspace_url = ?", [workspaceUrl]);
        for (const r of rows) {
          await this.sql.run("INSERT OR REPLACE INTO external_locations (page_id, workspace_url, remote_id) VALUES (?, ?, ?)", [r.pageId, workspaceUrl, r.remoteId]);
          await this.sql.run("INSERT OR REPLACE INTO sync_state (page_id, workspace_url, remote_revision, base_hash, pending) VALUES (?, ?, ?, ?, 0)", [r.pageId, workspaceUrl, r.remoteRevision, r.baseHash]);
        }
        await this.sql.exec("COMMIT");
      } catch (error) {
        await this.sql.exec("ROLLBACK");
        throw error;
      }
    });
  }

  async listExternalLocations(): Promise<{ pageId: string; workspaceUrl: string; remoteId: string }[]> {
    const rows = await this.sql.all<{ page_id: string; workspace_url: string; remote_id: string }>("SELECT page_id, workspace_url, remote_id FROM external_locations ORDER BY workspace_url, page_id");
    return rows.map((r) => ({ pageId: r.page_id, workspaceUrl: r.workspace_url, remoteId: r.remote_id }));
  }

  private async currentHash(path: string): Promise<string | null> {
    const stat = await this.fs.stat(path);
    if (!stat) return null;
    if (stat.kind !== "file") throw new Error(`"${path}" is not a regular file`);
    try {
      return sha256Hex(await this.fs.readFile(path));
    } catch (error) {
      // Moved or deleted between the stat and the read: gone, so a compare-and-swap on it is a conflict.
      if ((error as { code?: unknown }).code === "ENOENT") return null;
      throw error;
    }
  }

  async writePage(path: string, source: string, options: WriteOptions): Promise<string> {
    const normalized = normalizeVaultPath(path);
    if (!/\.(md|markdown)$/i.test(normalized)) throw new Error("Pages must use a .md extension");
    return this.writeFileAtomic(normalized, encodeText(source), options);
  }

  /**
   * Creates `<folder>/<name>.md`, else `<name> 2.md`, `<name> 3.md`…: the first name no file has, taken exclusively, so
   * two windows never both get one. `body` gets the chosen name. Returns the path.
   */
  async createUniquePage(folder: string, name: string, body: (name: string) => string, created?: (page: { id: string; hash: string; source: string }) => void): Promise<string> {
    const base = folder === "" ? "" : `${normalizeVaultPath(folder)}/`;
    for (let n = 1; n < 1000; n++) {
      const candidate = n === 1 ? name : `${name} ${n}`;
      try {
        const page = await this.createPage(`${base}${candidate}.md`, body(candidate));
        created?.(page);
        return `${base}${candidate}.md`;
      } catch (error) {
        if (!(error instanceof ConflictError)) throw error;
      }
    }
    throw new Error(`No free page name like "${name}" in "${folder}"`);
  }

  /** Creates a new page with a stable `thoth_id`. Refuses to replace an existing file. */
  async createPage(path: string, body: string, frontmatter: Record<string, unknown> = {}): Promise<{ id: string; hash: string; source: string }> {
    const id = newStableId(this.now());
    const source = updateFrontmatter(body, { thoth_id: id, ...frontmatter });
    const hash = await this.writePage(path, source, { expectedHash: null });
    return { id, hash, source };
  }

  /**
   * Adopts a page by writing a stable `thoth_id` into its frontmatter (ADR-003).
   * Only called explicitly (e.g. before a transfer), never as a side effect of indexing.
   */
  async adoptPage(path: string): Promise<string> {
    const current = await this.readPage(path);
    if (current.document.thothId) return current.document.thothId;
    if (!current.editable) throw new NotEditableError(current.path);
    const id = newStableId(this.now());
    await this.writePage(current.path, updateFrontmatter(current.source, { thoth_id: id }), { expectedHash: current.hash });
    return id;
  }
}

/**
 * A page's search body. graph() relies on this layout: `title \n aliases \n asks \n plainText`; change both together.
 * `asks` (agents' memory, ADR-0061) are searched like aliases but never resolve links: they are not in page_aliases.
 * FTS5 holds new rows in memory and writes them out as a segment when another statement of the transaction opens a
 * savepoint (a multi-row INSERT does), so a reconcile writes all search rows in one run: a segment per page made a
 * 10k first open seconds slower.
 */
function searchable(doc: PageDocument): string {
  return [doc.title, doc.aliases.join(" "), stringList(doc.frontmatter["asks"]).join(" "), doc.plainText].join("\n");
}

/**
 * The keys a file, folder or alias is found by in link resolution (`LinkResolver`): its last segment's, with and without
 * its extension. Every way a link matches one (whole or relative path, basename, path suffix, alias, folder) needs the
 * link's last segment to match it, and a key is per segment: no case mapping's context crosses "/". A new way to match
 * in `LinkResolver` must keep this true, or `resolveAllReferences` misses links it changes.
 */
function linkKeys(path: string): string[] {
  const base = basename(path);
  return [collisionKey(base), collisionKey(stripExtension(base))];
}

/** The keys a link target shares with any file, folder or alias it can match (`linkKeys`); undefined: it can match any. */
function targetKeys(target: string): string[] | undefined {
  const name = basename(target.replace(/\/+$/, ""));
  // `.` and `..` name a folder of the linking page.
  if (name === "" || name === "." || name === "..") return undefined;
  const key = collisionKey(name);
  // `[[Note]]` also looks for `Note.md`, by whole key or path suffix; a key is not per character (final sigma).
  return [key, `${key}.md`, collisionKey(`${name}.md`)];
}

/**
 * The target a link should carry to reach `want` from `from` after a move, or undefined when none resolves or
 * can be written. Wikilinks and embeds get the shortest form (`Name`, then the vault path, without `.md` for
 * pages); Markdown links get a relative path.
 */
function newLinkTarget(resolver: LinkResolver, from: string, reference: ParsedReference, want: string): string | undefined {
  const reaches = (target: string) => {
    const r = resolver.resolve(from, { syntax: reference.syntax, target, external: false });
    return r.state === "resolved" && r.path === want;
  };
  if (reference.syntax === "wikilink" || reference.syntax === "embed") {
    // A folder link (`[[Projects/]]`, ADR-0049) keeps its trailing slash.
    const candidates = want.endsWith("/") ? [`${basename(want.slice(0, -1))}/`, want] : isMarkdownPath(want) ? [stripExtension(basename(want)), stripExtension(want)] : [basename(want), want];
    return candidates.find((c) => !/[[\]|#\n]/.test(c) && reaches(c));
  }
  const relative = relativeLink(from, want);
  return reaches(relative) ? relative : undefined;
}

export type TaskDue = "overdue" | "today" | "upcoming" | "none" | "all";
export interface TaskQuery {
  /** The caller's local day, YYYY-MM-DD. */
  today: string;
  /** Default "all". */
  due?: TaskDue;
  /** Only under this folder: whole segments, letter case as written. */
  folder?: string;
  /** Every whitespace-separated word must be in the task's text or its page's title. */
  words?: string;
  /** Top-level folders left out, matched like `collisionKey` (Templates, the memory folder). */
  exclude?: readonly string[];
  limit: number;
  offset?: number;
}
export interface TaskRow {
  pageId: string;
  path: string;
  title: string;
  /** The page's content hash when the row was indexed: edits are bound to it. */
  hash: string;
  line: number;
  check: number;
  text: string;
  due: string | null;
  dueFixed: boolean;
  repeats: boolean;
  heading: string | null;
}

const trimSlashes = (folder: string) => folder.replace(/^\/+|\/+$/g, "");

/**
 * WHERE clause for open tasks (ticked ones too when `open` is false): folders by whole segments with substr, never
 * LIKE, so `%` and `_` are plain letters.
 */
function taskFilter(query: Omit<TaskQuery, "limit" | "offset">, due: TaskDue, open = true): { where: string; params: SqlValue[] } {
  const clauses = [open ? "t.done = 0" : "1"];
  const params: SqlValue[] = [];
  if (due === "overdue") clauses.push("t.due < ?"), params.push(query.today);
  else if (due === "today") clauses.push("t.due = ?"), params.push(query.today);
  else if (due === "upcoming") clauses.push("t.due > ?"), params.push(query.today);
  else if (due === "none") clauses.push("t.due IS NULL");
  for (const folder of query.exclude ?? []) {
    const prefix = `${collisionKey(trimSlashes(folder))}/`;
    if (prefix === "/") continue;
    clauses.push("substr(p.path_key, 1, length(?)) <> ?"), params.push(prefix, prefix);
  }
  const folder = trimSlashes(query.folder ?? "");
  if (folder) clauses.push("substr(p.path, 1, length(?)) = ?"), params.push(`${folder}/`, `${folder}/`);
  // shortcut: SQLite lower() is ASCII-only, so non-ASCII capitals match only as typed; add a folded column if users ask
  for (const word of (query.words ?? "").toLowerCase().split(/\s+/).filter(Boolean)) {
    clauses.push("(instr(lower(t.text), ?) > 0 OR instr(lower(p.title), ?) > 0)"), params.push(word, word);
  }
  return { where: clauses.join(" AND "), params };
}
