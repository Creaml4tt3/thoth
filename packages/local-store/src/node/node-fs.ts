import { constants } from "node:fs";
import * as fs from "node:fs/promises";
import * as nodePath from "node:path";
import { normalizeVaultPath, sha256Hex, UnsafePathError } from "@thoth/domain";
import type { DirEntry, EntryKind, FileStat, ScanEntry, VaultFs } from "../ports.ts";
import { scanByListing } from "../scan.ts";

function kindOf(s: { isFile(): boolean; isDirectory(): boolean; isSymbolicLink(): boolean }): EntryKind {
  if (s.isSymbolicLink()) return "symlink";
  if (s.isFile()) return "file";
  if (s.isDirectory()) return "directory";
  return "other";
}

/**
 * Node implementation of VaultFs rooted at an absolute directory.
 * Symlinks are reported, never followed, and never traversed for writes.
 */
export class NodeVaultFs implements VaultFs {
  readonly root: string;
  private readonly link: (from: string, to: string) => Promise<void>;
  private canonicalRoot: Promise<string> | undefined;

  /** `link` is injectable so tests can simulate filesystems without hardlinks. */
  constructor(root: string, options: { link?: (from: string, to: string) => Promise<void> } = {}) {
    this.root = nodePath.resolve(root);
    this.link = options.link ?? fs.link;
  }

  /** Absolute path for a vault path; "" means the root. */
  abs(path: string): string {
    if (path === "") return this.root;
    const rel = normalizeVaultPath(path);
    const full = nodePath.join(this.root, ...rel.split("/"));
    if (!full.startsWith(this.root + nodePath.sep)) throw new UnsafePathError(path, "escapes vault root");
    return full;
  }

  /**
   * `abs`, with each name as it is stored on disk. Linux keeps names as bytes, so a name written in NFD (copied from a
   * Mac, unzipped) does not answer to the NFC spelling `list` reports; macOS and Windows match both, so there the
   * first check succeeds. A name with no entry stays as it is (it is about to be created).
   */
  private async onDisk(path: string): Promise<string> {
    if (path === "" || /^[\x00-\x7f]*$/.test(path) || (await fs.lstat(this.abs(path)).then(() => true, () => false))) return this.abs(path);
    let current = this.root;
    for (const segment of normalizeVaultPath(path).split("/")) {
      const names = await fs.readdir(current).catch(() => [] as string[]);
      current = nodePath.join(current, names.find((name) => name.normalize("NFC") === segment) ?? segment);
    }
    return current;
  }

  /** Refuses to operate through a symlinked ancestor directory. */
  private async assertNoSymlinkAncestors(path: string): Promise<void> {
    const segments = normalizeVaultPath(path).split("/");
    let current = this.root;
    for (const segment of segments.slice(0, -1)) {
      current = nodePath.join(current, segment);
      const s = await fs.lstat(current).catch(() => undefined);
      if (!s) return;
      if (s.isSymbolicLink()) throw new UnsafePathError(path, "symlinked directory in path");
    }
  }

  async stat(path: string): Promise<FileStat | undefined> {
    if (path !== "") await this.assertNoSymlinkAncestors(path);
    const s = await fs.lstat(await this.onDisk(path)).catch((e: NodeJS.ErrnoException) => {
      if (e.code === "ENOENT" || e.code === "ENOTDIR") return undefined;
      throw e;
    });
    return s ? { kind: kindOf(s), size: s.size, mtimeMs: s.mtimeMs } : undefined;
  }

  readFiles(paths: readonly string[]): Promise<(Uint8Array | null)[]> {
    return Promise.all(paths.map((p) => this.readFile(p).catch(() => null)));
  }

  async readFile(path: string): Promise<Uint8Array> {
    await this.assertNoSymlinkAncestors(path);
    const handle = await fs.open(await this.onDisk(path), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      return new Uint8Array(await handle.readFile());
    } finally {
      await handle.close();
    }
  }

  /** In-process, so the walk costs no round trips; the Rust host's `fs.scan` walks the same way. */
  scan(skipDirs: readonly string[], stats: boolean): Promise<ScanEntry[]> {
    return scanByListing(this, skipDirs, stats);
  }

  async list(dir: string): Promise<DirEntry[]> {
    const entries = await fs.readdir(await this.onDisk(dir), { withFileTypes: true });
    return entries.map((e) => ({ name: e.name.normalize("NFC"), kind: kindOf(e) }));
  }

  async mkdirp(dir: string): Promise<void> {
    if (dir === "") return;
    await this.assertNoSymlinkAncestors(`${dir}/x`);
    await fs.mkdir(await this.onDisk(dir), { recursive: true });
  }

  async writeFile(path: string, data: Uint8Array, options: { exclusive?: boolean } = {}): Promise<void> {
    await this.assertNoSymlinkAncestors(path);
    const flags = constants.O_WRONLY | constants.O_CREAT | constants.O_NOFOLLOW | (options.exclusive ? constants.O_EXCL : constants.O_TRUNC);
    const handle = await fs.open(await this.onDisk(path), flags, 0o644);
    try {
      await handle.writeFile(data);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async rename(from: string, to: string, options: { noReplace?: boolean; replaceHash?: string } = {}): Promise<void> {
    const expected = options.replaceHash;
    if (expected === undefined) return this.renameNow(from, to, options);
    // Compare and rename as one step for every NodeVaultFs on this folder in this process (the Node host's windows),
    // keyed by the folder's real path so two spellings of it (a symlink, `/var` and `/private/var`) share one lock.
    this.canonicalRoot ??= fs.realpath(this.root).catch((error: unknown) => {
      this.canonicalRoot = undefined; // try again next time (the folder may come back)
      throw error;
    });
    return underRootLock(await this.canonicalRoot, async () => {
      await this.assertNoSymlinkAncestors(to);
      let current: string | null = null;
      try {
        current = sha256Hex(await this.readFile(to));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      }
      if (current !== expected) throw Object.assign(new Error(`CONFLICT: "${to}" changed before it could be replaced`), { code: "CONFLICT" });
      await this.renameNow(from, to, {});
    });
  }

  private async renameNow(from: string, to: string, options: { noReplace?: boolean }): Promise<void> {
    await this.assertNoSymlinkAncestors(from);
    await this.assertNoSymlinkAncestors(to);
    if (options.noReplace) {
      // link() fails with EEXIST if the target exists, giving an atomic no-replace rename.
      // Filesystems without hardlinks (exFAT, FAT, some SMB mounts) fall back to an
      // exclusive copy, which also fails with EEXIST rather than replacing.
      try {
        await this.link(await this.onDisk(from), await this.onDisk(to));
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== "EPERM" && code !== "ENOTSUP" && code !== "EOPNOTSUPP" && code !== "EXDEV" && code !== "ENOSYS") throw error;
        await fs.copyFile(await this.onDisk(from), await this.onDisk(to), constants.COPYFILE_EXCL);
      }
      await fs.unlink(await this.onDisk(from));
    } else {
      await fs.rename(await this.onDisk(from), await this.onDisk(to));
    }
    const dir = nodePath.dirname(await this.onDisk(to));
    const handle = await fs.open(dir, constants.O_RDONLY).catch(() => undefined);
    if (handle) {
      await handle.sync().catch(() => undefined);
      await handle.close();
    }
  }

  async remove(path: string, { only }: { only?: "file" | "empty-directory" } = {}): Promise<void> {
    await this.assertNoSymlinkAncestors(path);
    const entry = await this.onDisk(path);
    if (!only) return fs.rm(entry, { force: true, recursive: true });
    try {
      await (only === "empty-directory" ? fs.rmdir(entry) : fs.unlink(entry));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}

/** One compare-and-rename at a time per vault folder (its real path) in this process. */
const rootLocks = new Map<string, Promise<unknown>>();
function underRootLock<T>(root: string, task: () => Promise<T>): Promise<T> {
  const run = (rootLocks.get(root) ?? Promise.resolve()).then(task, task);
  const settled = run.catch(() => undefined);
  rootLocks.set(root, settled);
  void settled.then(() => {
    if (rootLocks.get(root) === settled) rootLocks.delete(root);
  });
  return run;
}
