/**
 * Platform ports (ADR-008). Domain logic talks to the filesystem and SQLite
 * only through these interfaces so the same code can run on Node (tests, CLI)
 * and behind Tauri commands (desktop).
 *
 * All paths are vault-relative POSIX paths; implementations must refuse any
 * path that escapes the vault root.
 */
export type EntryKind = "file" | "directory" | "symlink" | "other";

export interface FileStat {
  kind: EntryKind;
  size: number;
  mtimeMs: number;
}

export interface DirEntry {
  name: string;
  kind: EntryKind;
}

/** One entry of `VaultFs.scan`: a vault path, with the size and mtime of a file. */
export interface ScanEntry {
  path: string;
  kind: EntryKind;
  size?: number;
  mtimeMs?: number;
}

/**
 * Who wrote a version of a page (ADR-0059), as the window tells the host on a write. "outside" and "first" are the
 * host's own (an outside change, the first version it saw) and are refused from a window.
 */
export type Writer =
  | { kind: "you" }
  | { kind: "app"; app: string; via: "memory" | "proposal" | "assistant" }
  | { kind: "import" }
  | { kind: "transfer" }
  /** `undo`: the Undo of a Bring back or Go back (the host then keeps the edits since as `beforeUndo`). */
  | { kind: "restore"; from: number; at: number; undo?: true }
  | { kind: "outside"; closed: boolean }
  | { kind: "first" }
  /** Your edits since a Bring back or Go back, kept by its Undo. Only the host writes it. */
  | { kind: "beforeUndo" };

export interface VaultFs {
  /**
   * Every entry under the vault root in one call, without following symlinks and without entering a directory whose
   * name is in `skipDirs`: what walking `list` from "" gives, in any order, with each file's `stat` when `stats` is set.
   * Optional: the vault walks with `list` and `stat` when a port has none (on desktop that is one round trip per folder
   * and per file).
   */
  scan?(skipDirs: readonly string[], stats: boolean): Promise<ScanEntry[]>;
  stat(path: string): Promise<FileStat | undefined>;
  readFile(path: string): Promise<Uint8Array>;
  /**
   * Many files in one call, each as `readFile` reads it, or null when it cannot be read (gone, a folder, a symlink).
   * Optional: on desktop it saves a round trip per file; at most 256 paths a call.
   */
  readFiles?(paths: readonly string[]): Promise<(Uint8Array | null)[]>;
  list(dir: string): Promise<DirEntry[]>;
  mkdirp(dir: string): Promise<void>;
  /** Writes and fsyncs. Fails if the file exists when `exclusive` is set. */
  writeFile(path: string, data: Uint8Array, options?: { exclusive?: boolean }): Promise<void>;
  /**
   * Atomic rename within the vault volume. Replaces `to` unless `noReplace`, in which case an existing target fails with
   * an error whose `code` is "EEXIST". With `replaceHash` (a SHA-256 hex digest), `to` is replaced only while its bytes
   * still have that hash; otherwise (changed, or gone) it fails with `code` "CONFLICT" and nothing moves. The check and
   * the rename are one step for every writer that goes through the same host (two windows of the app, ADR-0019); an
   * editor outside Thoth can still land in between, as ADR-0001 accepts. `by` says who is writing, for the page's
   * history (ADR-0059); a port without history ignores it.
   */
  rename(from: string, to: string, options?: { noReplace?: boolean; replaceHash?: string; by?: Writer }): Promise<void>;
  /** With `only`, remove a single entry of the specified kind without descending into it. */
  remove(path: string, options?: { only?: "file" | "empty-directory" }): Promise<void>;
}

export type SqlValue = string | number | bigint | null | Uint8Array;
export type SqlRow = Record<string, SqlValue>;

export interface SqlDriver {
  exec(sql: string): Promise<void>;
  run(sql: string, params?: readonly SqlValue[]): Promise<{ changes: number }>;
  /**
   * Many `run`s in order, stopping at the first that fails. Optional: on desktop it is one round trip instead of one per
   * statement (an indexed page has about a dozen); at most 10,000 statements a call.
   */
  batch?(statements: readonly (readonly [string, readonly SqlValue[]])[]): Promise<void>;
  all<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlValue[]): Promise<T[]>;
  get<T extends SqlRow = SqlRow>(sql: string, params?: readonly SqlValue[]): Promise<T | undefined>;
  close(): Promise<void>;
}
