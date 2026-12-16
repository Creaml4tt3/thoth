import { createHash } from "node:crypto";
import { constants, createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, readFile, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip, gunzipSync } from "node:zlib";
import { loadPglite, lockPgliteFolder, type PgliteDatabase, type Queryable, RESTORE_MARKER } from "./db.ts";

export { RESTORE_MARKER };

/**
 * ADR-0065 rule 17: the one backup file of a PGlite server, made the same way by the admin page and the CLI. A gzipped
 * tar of, in this order:
 *
 *   thoth-backup.json      what it holds: {"format":1,"server":"0.18.0","attachments":true,"database":<bytes>,
 *                          "blobs":<count>,"blobBytes":<bytes>}
 *   db.tar                 the PGlite data folder (`dumpDataDir`), uncompressed: the gzip around everything compresses it
 *   blobs/aa/bb/<sha256>   with BLOB_STORE=fs, every attachment the database names, and nothing else
 *
 * then the tar end marker and nothing after it. `restoreBackup` also reads the 0.17.0 file, the gzipped data folder alone.
 */
export const MANIFEST = "thoth-backup.json";
const FORMAT = 1;
const BLOCK = 512;
/** ustar's size field holds 11 octal digits. One attachment (at most 1 GiB) stays far below. */
const MAX_ENTRY = 8 ** 11 - 1;
/** The manifest is a few dozen bytes; anything near this is not one. */
const MAX_MANIFEST = 64 * 1024;
/** Backup and restore hold the data folder in memory (PGlite dumps it to, and loads it from, one Blob; the peak is about twice its size). */
const MAX_DATABASE = 4 * 1024 ** 3;
const BLOB_PATH = /^blobs\/([0-9a-f]{2})\/([0-9a-f]{2})\/(\1\2[0-9a-f]{60})$/;

interface Manifest {
  format: number;
  server: string;
  attachments: boolean;
  database: number;
  blobs: number;
  blobBytes: number;
}

/** A backup that cannot be made now, or not whole; the message says why. */
export class BackupError extends Error {}
/** Another backup is being read. */
export class BackupBusy extends BackupError {}

/** The data folder is held in memory while a backup is read (see `startBackup`), so one at a time per process: the running one's token. */
let slot: symbol | null = null;

/**
 * Takes the snapshot, checks that every attachment it names is a regular file in `blobDir`, then resolves to the gzip
 * stream of the file. Refused (`BackupError`) while another backup is being read, and when an attachment is missing: a
 * file without it would look whole and restore to broken pages. With PGlite the dump holds the one connection while
 * it runs, so writes wait (rule 17). The data folder stays in memory until the stream ends or is destroyed, so the
 * caller reads it to the end or destroys it.
 */
export async function startBackup(db: PgliteDatabase, blobDir: string | undefined, server: string): Promise<Readable> {
  if (slot !== null) throw new BackupBusy("a backup is already running; try again when it has finished");
  const token = Symbol("backup");
  slot = token;
  // Only this backup's own token: a stream that ends after a newer backup started never frees the newer one's slot.
  const release = () => {
    if (slot === token) slot = null;
  };
  try {
    // Checked before the dump too, on the folder's size on disk, so a folder too large never gets into memory.
    const onDisk = await folderBytes(db.dir);
    if (onDisk > MAX_DATABASE) throw new BackupError(`the database folder (${onDisk} bytes) is too large for one backup file; copy the stopped data folder instead`);
    const { data, alongside: hashes } = await db.dump(async (q: Queryable) =>
      blobDir === undefined ? [] : (await q.query<{ hash: string }>("SELECT DISTINCT hash FROM attachments ORDER BY hash")).rows.map((r) => r.hash),
    );
    if (data.size > MAX_DATABASE) throw new BackupError(`the database (${data.size} bytes) is too large for one backup file; copy the stopped data folder instead`);
    const blobs: StoredBlob[] = [];
    for (const hash of hashes) blobs.push(await regularBlob(blobDir!, hash));
    const manifest: Manifest = { format: FORMAT, server, attachments: blobDir !== undefined, database: data.size, blobs: blobs.length, blobBytes: blobs.reduce((sum, b) => sum + b.size, 0) };
    const gzip = createGzip();
    gzip.once("end", release).once("close", release);
    // A failure mid-way destroys `gzip` with the error, so whoever reads it sees the error, not a short file.
    pipeline(Readable.from(entries(manifest, data, blobs)), gzip).catch(() => undefined);
    return gzip;
  } catch (error) {
    release();
    throw error;
  }
}

/** The bytes of every file under `dir` (PGlite's data folder: plain files and folders). */
async function folderBytes(dir: string): Promise<number> {
  let total = 0;
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) if (e.isFile()) total += (await lstat(join(e.parentPath, e.name))).size;
  return total;
}

interface StoredBlob {
  name: string;
  path: string;
  size: number;
}

/** The attachment `hash` in `blobDir`: through real folders to a regular file, never through a symlink. */
async function regularBlob(blobDir: string, hash: string): Promise<StoredBlob> {
  const [a, b] = [hash.slice(0, 2), hash.slice(2, 4)];
  const missing = () => new BackupError(`the attachment ${hash} is missing from the attachments folder (BLOB_DIR), so the backup would be incomplete`);
  for (const dir of [join(blobDir, a), join(blobDir, a, b)]) {
    const s = await lstatOrNull(dir);
    if (s === null) throw missing();
    if (!s.isDirectory()) throw new BackupError(`${dir} is not a folder (a symlink?); the backup copies the attachments folder's own files only`);
  }
  const path = join(blobDir, a, b, hash);
  const s = await lstatOrNull(path);
  if (s === null) throw missing();
  if (!s.isFile()) throw new BackupError(`${path} is not a regular file (a symlink?); the backup copies regular files only`);
  return { name: `blobs/${a}/${b}/${hash}`, path, size: s.size };
}

async function lstatOrNull(path: string) {
  try {
    return await lstat(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

async function* entries(manifest: Manifest, data: Blob, blobs: StoredBlob[]): AsyncGenerator<Uint8Array> {
  const json = Buffer.from(JSON.stringify(manifest));
  yield* entry(MANIFEST, json.length, [json]);
  yield* entry("db.tar", data.size, data.stream() as unknown as AsyncIterable<Uint8Array>);
  for (const blob of blobs) {
    // No symlink is followed, even one swapped in since the check, and a FIFO swapped in opens at once (then fails the
    // isFile check) instead of waiting for a writer. Gone meanwhile: a workspace purge released it.
    const handle = await open(blob.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK).catch((error: NodeJS.ErrnoException) => {
      throw error.code === "ENOENT" || error.code === "ELOOP" ? new BackupError(`the attachment ${blob.path} went away while the backup ran (maintenance?); make the backup again`) : error;
    });
    try {
      const s = await handle.stat();
      if (!s.isFile() || s.size !== blob.size) throw new BackupError(`the attachment ${blob.path} changed while the backup ran; make the backup again`);
      yield* entry(blob.name, blob.size, handle.createReadStream({ autoClose: false }));
    } finally {
      await handle.close();
    }
  }
  yield new Uint8Array(2 * BLOCK);
}

/** One tar entry: header, exactly `size` bytes, padding to the block. */
async function* entry(name: string, size: number, body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  if (size > MAX_ENTRY) throw new BackupError(`${name} is too large for the backup file`);
  yield tarHeader(name, size);
  let sent = 0;
  for await (const chunk of body) {
    sent += chunk.length;
    if (sent > size) break;
    yield chunk;
  }
  if (sent !== size) throw new BackupError(`${name} changed size while it was being backed up`);
  if (size % BLOCK) yield new Uint8Array(BLOCK - (size % BLOCK));
}

export function tarHeader(name: string, size: number): Buffer {
  const h = Buffer.alloc(BLOCK);
  h.write(name, 0, 100, "utf8");
  h.write("0000600\0", 100);
  h.write("0000000\0", 108);
  h.write("0000000\0", 116);
  h.write(`${size.toString(8).padStart(11, "0")}\0`, 124);
  h.write(`${Math.floor(Date.now() / 1000).toString(8).padStart(11, "0")}\0`, 136);
  h.write("0", 156);
  h.write("ustar\u000000", 257);
  h.write(`${checksum(h).toString(8).padStart(6, "0")}\0 `, 148);
  return h;
}

/** The header's byte sum with its own checksum field counted as spaces. */
const checksum = (h: Buffer) => h.reduce((sum, byte, i) => sum + (i >= 148 && i < 156 ? 32 : byte), 0);

// ------------------------------------------------------------------ restore

/**
 * Restores a backup into a new or empty data folder (`into`) and, when it holds attachments, a new or empty
 * attachments folder (`blobsInto`). Everything is unpacked into staging folders made inside those two and checked (the
 * file's whole structure and gzip end, each attachment's size and SHA-256, the database opening, every attachment the
 * database names being there) before anything is moved in. A failure leaves both folders as they were. The folders
 * themselves are never replaced, so they may be mount points.
 */
export async function restoreBackup(from: string, into: string, blobsInto: string | undefined): Promise<{ attachments: number; hasAttachments: boolean }> {
  try {
    return await restore(from, into, blobsInto);
  } catch (error) {
    if (typeof (error as NodeJS.ErrnoException).code === "string" && (error as NodeJS.ErrnoException).code!.startsWith("Z_")) {
      throw new Error(`${from} is not a complete backup (the gzip data is damaged or cut short)`);
    }
    throw error;
  }
}

async function restore(from: string, into: string, blobsInto: string | undefined): Promise<{ attachments: number; hasAttachments: boolean }> {
  const gunzip = createGunzip();
  pipeline(createReadStream(from), gunzip).catch(() => undefined);
  const tar = reader(gunzip);
  try {
    const block = await tar.take(BLOCK);
    if (block.subarray(0, MANIFEST.length + 1).toString("latin1") !== `${MANIFEST}\0`) {
      // 0.17.0: the gzipped data folder alone. PGlite reads it whole; check the gzip first for a clear message.
      const archive = await readFile(from);
      gunzipSync(archive);
      await staged(resolve(into), undefined, async (dbStage) => {
        await loadPglite(dbStage, new Blob([archive]), (q) => q.query("SELECT count(*) FROM schema_migrations"));
      });
      return { attachments: 0, hasAttachments: false };
    }
    const first = parseHeader(block)!;
    if (first.size > MAX_MANIFEST) throw new Error(`${from} is not a Thoth backup (its manifest is ${first.size} bytes)`);
    const manifest = manifestOf((await tar.take(first.size)).toString("utf8"), from);
    await tar.take(padding(first.size));
    if (manifest.attachments && blobsInto === undefined) throw new Error("this backup holds attachments: pass --blobs-into <folder> as well, a new or empty folder for them");
    const blobsTarget = manifest.attachments ? resolve(blobsInto!) : undefined;
    let attachments = 0;
    await staged(resolve(into), blobsTarget, async (dbStage, blobStage) => {
      const db = parseHeader(await tar.take(BLOCK));
      if (db?.name !== "db.tar") throw new Error(`${from} holds no database`);
      if (db.size !== manifest.database || db.size > MAX_DATABASE) throw new Error(`${from} is damaged: its database is ${db.size} bytes, its manifest says ${manifest.database}`);
      const parts: Uint8Array<ArrayBuffer>[] = [];
      for await (const part of tar.chunks(db.size)) parts.push(new Uint8Array(part));
      await tar.take(padding(db.size));
      const written = new Set<string>();
      let bytes = 0;
      for (let h = parseHeader(await tar.take(BLOCK)); h !== null; h = parseHeader(await tar.take(BLOCK))) {
        const blob = BLOB_PATH.exec(h.name);
        if (!blob || blobStage === undefined) throw new Error(`${from} holds something a Thoth backup does not (${h.name})`);
        bytes += h.size;
        if (written.size + 1 > manifest.blobs || bytes > manifest.blobBytes) throw new Error(`${from} is damaged: it holds more attachment data than its manifest says`);
        await writeBlob(join(blobStage, blob[1]!, blob[2]!, blob[3]!), blob[3]!, h.size, tar.chunks(h.size));
        written.add(blob[3]!);
        await tar.take(padding(h.size));
      }
      // The second zero block, then nothing but zeros to the gzip end (which reading to it checks too).
      await tar.rest();
      if (written.size !== manifest.blobs || bytes !== manifest.blobBytes) throw new Error(`${from} is not a complete backup: it holds ${written.size} of the ${manifest.blobs} attachment(s) its manifest names`);
      const named = await loadPglite(dbStage, new Blob(parts), async (q) => {
        await q.query("SELECT count(*) FROM schema_migrations");
        return (await q.query<{ hash: string }>("SELECT DISTINCT hash FROM attachments")).rows.map((r) => r.hash);
      });
      if (blobStage !== undefined) {
        const absent = named.filter((hash) => !written.has(hash));
        if (absent.length > 0) throw new Error(`${from} is not a complete backup: ${absent.length} attachment(s) its database names are missing (the first: ${absent[0]})`);
      }
      attachments = written.size;
    });
    return { attachments, hasAttachments: manifest.attachments };
  } finally {
    gunzip.destroy();
  }
}

function manifestOf(json: string, from: string): Manifest {
  let m: Partial<Manifest>;
  try {
    m = JSON.parse(json) as Partial<Manifest>;
  } catch {
    throw new Error(`${from} is not a Thoth backup (its manifest is not JSON)`);
  }
  if (m.format !== FORMAT) throw new Error(`${from} is a backup format this server does not know (${String(m.format)}); restore it with a newer server`);
  const count = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
  if (typeof m.server !== "string" || typeof m.attachments !== "boolean" || !count(m.database) || !count(m.blobs) || !count(m.blobBytes) || (!m.attachments && m.blobs !== 0)) {
    throw new Error(`${from} is not a Thoth backup (its manifest is incomplete)`);
  }
  return m as Manifest;
}

/**
 * Runs `fill` with staging folders made by this call (unique names) inside `into` and `blobsInto`, both new or empty,
 * then moves what they hold into those folders. Under the data folder's lock, so a server starting on it meanwhile is
 * refused. Whatever goes wrong, the staging folders go, and so do the targets if this call made them; nothing else is
 * ever deleted.
 */
async function staged(into: string, blobsInto: string | undefined, fill: (dbStage: string, blobStage: string | undefined) => Promise<void>): Promise<void> {
  const targets = blobsInto === undefined ? [into] : [into, blobsInto];
  for (const target of targets) await mustBeEmpty(target);
  const made: string[] = [];
  for (const target of targets) if ((await lstatOrNull(target)) === null) made.push(target);
  const unlock = lockPgliteFolder(into);
  const work: string[] = [];
  let ok = false;
  try {
    for (const target of targets) {
      await mkdir(target, { recursive: true, mode: 0o700 });
      await mustBeEmpty(target);
      work.push(await mkdtemp(join(target, ".restoring-")));
    }
    // PGlite makes its data folder itself; the attachments go straight into theirs.
    const dbStage = join(work[0]!, "db");
    await fill(dbStage, work[1]);
    await moveIn(blobsInto === undefined ? [[dbStage, into]] : [[dbStage, into], [work[1]!, blobsInto]]);
    ok = true;
  } finally {
    for (const dir of work) await rm(dir, { recursive: true, force: true });
    if (!ok) for (const dir of made) await rmdir(dir).catch(() => undefined);
    unlock();
  }
}

/**
 * Moves everything in each `[from, to]` pair's `from` into its `to`, one rename each (the staging folder sits inside
 * `to`, so one filesystem). The first pair's `to` is the data folder: `RESTORE_MARKER` is in it from before the first
 * move until after the last, so a server never starts on a half-restored folder (the process died part-way). When one
 * fails, the ones done are moved back and the marker goes; if moving back fails too, the error names what is left where
 * and the marker stays.
 */
export async function moveIn(pairs: [string, string][], move: (from: string, to: string) => Promise<void> = rename): Promise<void> {
  const marker = join(pairs[0]![1], RESTORE_MARKER);
  await writeFile(marker, "A restore is moving files into this folder. See the self-hosting guide, Restore.\n", { flag: "wx", mode: 0o600 });
  const moved: [string, string][] = [];
  try {
    for (const [from, to] of pairs) {
      for (const name of await readdir(from)) {
        // rename() would silently replace a file of that name.
        if ((await lstatOrNull(join(to, name))) !== null) throw new Error(`${join(to, name)} appeared while restoring; nothing was moved in`);
        await move(join(from, name), join(to, name));
        moved.push([join(from, name), join(to, name)]);
      }
    }
  } catch (error) {
    const left: string[] = [];
    for (const [from, to] of moved.reverse()) await move(to, from).catch(() => left.push(`${to} (it was to go back to ${from})`));
    if (left.length === 0) {
      await rm(marker);
      throw error;
    }
    throw new Error(
      `the restore failed (${(error as Error).message}) and could not be undone: ${left.join(", ")} ${left.length === 1 ? "is" : "are"} still in place. ` +
        `${marker} keeps the server from starting there. Empty the folders you restored into and run the restore again.`,
      { cause: error },
    );
  }
  await rm(marker);
}

/** Writes one attachment, every byte (a short write continues where it stopped), then checks its size and SHA-256. */
async function writeBlob(path: string, hash: string, size: number, body: AsyncIterable<Buffer>): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const sha = createHash("sha256");
  const handle = await open(path, "wx", 0o600);
  try {
    for await (const part of body) {
      sha.update(part);
      for (let at = 0; at < part.length; ) {
        const { bytesWritten } = await handle.write(part, at, part.length - at);
        if (bytesWritten <= 0) throw new Error(`could not write the attachment ${hash} (is the disk full?)`);
        at += bytesWritten;
      }
    }
    if ((await handle.stat()).size !== size) throw new Error(`could not write the attachment ${hash} in full (is the disk full?)`);
  } finally {
    await handle.close();
  }
  if (sha.digest("hex") !== hash) throw new Error(`the attachment ${hash} in the backup is damaged`);
}

async function mustBeEmpty(dir: string): Promise<void> {
  const held = await names(dir);
  if (held.includes(RESTORE_MARKER)) throw new Error(`${dir} holds a restore that did not finish (${RESTORE_MARKER}); empty it, and the attachments folder restored with it, then run the restore again`);
  if (held.length > 0) throw new Error(`${dir} is not empty; restore into a new or empty folder`);
}

async function names(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

const padding = (size: number) => (BLOCK - (size % BLOCK)) % BLOCK;

/** A header's name and size; `null` for the zero block that ends the archive. Anything else that is not ustar is refused. */
function parseHeader(h: Buffer): { name: string; size: number } | null {
  if (h.every((byte) => byte === 0)) return null;
  const field = (start: number, length: number) => h.subarray(start, start + length).toString("utf8").replace(/\0.*$/s, "").trim();
  const size = parseInt(field(124, 12), 8);
  const type = h[156];
  if (parseInt(field(148, 8), 8) !== checksum(h) || !Number.isSafeInteger(size) || (type !== 0x30 && type !== 0)) throw new Error("the file is not a Thoth backup");
  return { name: field(0, 100), size };
}

/** Exact byte counts from a stream of buffers. A stream that ends early is a cut-short backup. */
function reader(stream: AsyncIterable<Buffer>) {
  const it = stream[Symbol.asyncIterator]();
  let held: Buffer = Buffer.alloc(0);
  const fill = async () => {
    const next = await it.next();
    if (next.done) return false;
    held = held.length === 0 ? next.value : Buffer.concat([held, next.value]);
    return true;
  };
  const short = () => new Error("this is not a complete backup: it ends too early (the file is cut short)");
  const after = () => new Error("this file has data after the end of the backup; it is not one this server made");
  const take = async (n: number): Promise<Buffer> => {
    while (held.length < n) if (!(await fill())) throw short();
    const out = held.subarray(0, n);
    held = held.subarray(n);
    return out;
  };
  return {
    take,
    async *chunks(n: number): AsyncGenerator<Buffer> {
      while (n > 0) {
        if (held.length === 0 && !(await fill())) throw short();
        const part = held.subarray(0, Math.min(n, held.length));
        held = held.subarray(part.length);
        n -= part.length;
        yield part;
      }
    },
    /** After the first end block: the second, then nothing but zeros to the end. */
    async rest(): Promise<void> {
      if (!(await take(BLOCK)).every((byte) => byte === 0)) throw after();
      do {
        if (!held.every((byte) => byte === 0)) throw after();
        held = Buffer.alloc(0);
      } while (await fill());
    },
  };
}
