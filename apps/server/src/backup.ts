import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readdir, readFile, rename, rm, rmdir } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGunzip, createGzip, gunzipSync } from "node:zlib";
import { restorePglite, type PgliteDatabase } from "./db.ts";

/**
 * ADR-0065 rule 17: the one backup file of a PGlite server, made the same way by the admin page and the CLI. A gzipped
 * tar of, in this order:
 *
 *   thoth-backup.json      what it holds: {"format":1,"server":"0.18.0","attachments":true}
 *   db.tar                 the PGlite data folder (`dumpDataDir`), uncompressed: the gzip around everything compresses it
 *   blobs/aa/bb/<sha256>   every attachment's bytes, with BLOB_STORE=fs
 *
 * `restoreBackup` also reads the 0.17.0 file, which was the gzipped data folder alone.
 */
export const MANIFEST = "thoth-backup.json";
const FORMAT = 1;
const BLOCK = 512;
/** ustar's size field holds 11 octal digits. A data folder or one attachment (at most 1 GiB) stays far below. */
const MAX_ENTRY = 8 ** 11 - 1;
const BLOB_PATH = /^blobs\/([0-9a-f]{2})\/([0-9a-f]{2})\/(\1\2[0-9a-f]{60})$/;

interface Manifest {
  format: number;
  server: string;
  attachments: boolean;
}

/** The backup as a gzip stream. With PGlite the dump holds the one connection while it runs, so writes wait (rule 17). */
export function backupStream(db: PgliteDatabase, blobDir: string | undefined, server: string): Readable {
  const gzip = createGzip();
  // A failure mid-way destroys `gzip` with the error, so whoever reads it sees the error, not a short file.
  pipeline(Readable.from(entries(db, blobDir, server)), gzip).catch(() => undefined);
  return gzip;
}

async function* entries(db: PgliteDatabase, blobDir: string | undefined, server: string): AsyncGenerator<Uint8Array> {
  const manifest = Buffer.from(JSON.stringify({ format: FORMAT, server, attachments: blobDir !== undefined } satisfies Manifest));
  yield* entry(MANIFEST, manifest.length, [manifest]);
  const dump = await db.dump();
  yield* entry("db.tar", dump.size, dump.stream() as unknown as AsyncIterable<Uint8Array>);
  // shortcut: a blob that maintenance releases between the dump and this copy (only a workspace purge does) is missing
  // from the file; run backups and maintenance at different times. Upgrade: hold the blob lock if it ever matters.
  if (blobDir !== undefined) {
    for (const a of await names(blobDir)) {
      for (const b of await names(join(blobDir, a))) {
        for (const hash of await names(join(blobDir, a, b))) {
          const name = `blobs/${a}/${b}/${hash}`;
          if (!BLOB_PATH.test(name)) continue; // a temporary file of an upload in flight
          let handle;
          try {
            handle = await open(join(blobDir, a, b, hash));
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
            throw error;
          }
          const { size } = await handle.stat();
          yield* entry(name, size, handle.createReadStream());
        }
      }
    }
  }
  yield new Uint8Array(2 * BLOCK);
}

/** One tar entry: header, exactly `size` bytes, padding to the block. */
async function* entry(name: string, size: number, body: AsyncIterable<Uint8Array> | Iterable<Uint8Array>): AsyncGenerator<Uint8Array> {
  if (size > MAX_ENTRY) throw new Error(`${name} is too large for the backup file`);
  yield header(name, size);
  let sent = 0;
  for await (const chunk of body) {
    sent += chunk.length;
    if (sent > size) break;
    yield chunk;
  }
  if (sent !== size) throw new Error(`${name} changed size while it was being backed up`);
  if (size % BLOCK) yield new Uint8Array(BLOCK - (size % BLOCK));
}

function header(name: string, size: number): Buffer {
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

async function names(dir: string): Promise<string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

// ------------------------------------------------------------------ restore

/**
 * Restores a backup into a new or empty data folder (`into`) and, when it holds attachments, a new or empty
 * attachments folder (`blobsInto`). Everything is unpacked aside and checked (the gzip end, each attachment's
 * SHA-256, the database opening) before it is moved in; a failure leaves both folders as they were.
 */
export async function restoreBackup(from: string, into: string, blobsInto: string | undefined): Promise<{ attachments: number }> {
  try {
    return await restore(from, into, blobsInto);
  } catch (error) {
    if (typeof (error as NodeJS.ErrnoException).code === "string" && (error as NodeJS.ErrnoException).code!.startsWith("Z_")) {
      throw new Error(`${from} is not a complete backup (the gzip data is damaged or cut short)`);
    }
    throw error;
  }
}

async function restore(from: string, into: string, blobsInto: string | undefined): Promise<{ attachments: number }> {
  const gunzip = createGunzip();
  pipeline(createReadStream(from), gunzip).catch(() => undefined);
  const tar = reader(gunzip);
  try {
    const block = await tar.take(BLOCK);
    if (block.subarray(0, MANIFEST.length + 1).toString("latin1") !== `${MANIFEST}\0`) {
      // 0.17.0: the gzipped data folder alone. PGlite reads it whole; check the gzip first for a clear message.
      const archive = await readFile(from);
      gunzipSync(archive);
      await restorePglite(into, new Blob([archive]));
      return { attachments: 0 };
    }
    const first = parseHeader(block)!;
    const manifest = JSON.parse((await tar.take(first.size)).toString("utf8")) as Manifest;
    await tar.take(padding(first.size));
    if (manifest.format !== FORMAT) throw new Error(`${from} is a backup format this server does not know (${String(manifest.format)}); restore it with a newer server`);
    if (manifest.attachments && blobsInto === undefined) throw new Error("this backup holds attachments: pass --blobs-into <folder> as well, a new or empty folder for them");
    // Fail before unpacking anything; restorePglite checks `into` again under its lock.
    await mustBeEmpty(into);
    const blobsTarget = manifest.attachments ? resolve(blobsInto!) : undefined;
    if (blobsTarget !== undefined) await mustBeEmpty(blobsTarget);
    const staging = blobsTarget === undefined ? undefined : `${blobsTarget}.restoring`;
    try {
      if (staging !== undefined) {
        await rm(staging, { recursive: true, force: true });
        await mkdir(staging, { recursive: true, mode: 0o700 });
      }
      let database: Buffer<ArrayBuffer> | undefined;
      let attachments = 0;
      for (let h = parseHeader(await tar.take(BLOCK)); h !== null; h = parseHeader(await tar.take(BLOCK))) {
        const blob = BLOB_PATH.exec(h.name);
        if (h.name === "db.tar" && database === undefined) {
          const parts: Buffer[] = [];
          for await (const part of tar.chunks(h.size)) parts.push(part);
          database = Buffer.concat(parts);
        } else if (blob && staging !== undefined) {
          await writeBlob(join(staging, blob[1]!, blob[2]!, blob[3]!), blob[3]!, tar.chunks(h.size));
          attachments++;
        } else {
          throw new Error(`${from} holds something a Thoth backup does not (${h.name})`);
        }
        await tar.take(padding(h.size));
      }
      await tar.drain(); // reading to the end checks the gzip trailer
      if (database === undefined) throw new Error(`${from} holds no database`);
      await restorePglite(into, new Blob([database]));
      if (staging !== undefined) {
        await rmdir(blobsTarget!).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== "ENOENT") throw error;
        });
        await rename(staging, blobsTarget!);
      }
      return { attachments };
    } finally {
      if (staging !== undefined) await rm(staging, { recursive: true, force: true });
    }
  } finally {
    gunzip.destroy();
  }
}

async function writeBlob(path: string, hash: string, body: AsyncIterable<Buffer>): Promise<void> {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const sha = createHash("sha256");
  const handle = await open(path, "wx", 0o600);
  try {
    for await (const part of body) {
      sha.update(part);
      await handle.write(part);
    }
  } finally {
    await handle.close();
  }
  if (sha.digest("hex") !== hash) throw new Error(`the attachment ${hash} in the backup is damaged`);
}

async function mustBeEmpty(dir: string): Promise<void> {
  if ((await names(dir)).length > 0) throw new Error(`${dir} is not empty; restore into a new or empty folder`);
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
  return {
    async take(n: number): Promise<Buffer> {
      while (held.length < n) if (!(await fill())) throw short();
      const out = held.subarray(0, n);
      held = held.subarray(n);
      return out;
    },
    async *chunks(n: number): AsyncGenerator<Buffer> {
      while (n > 0) {
        if (held.length === 0 && !(await fill())) throw short();
        const part = held.subarray(0, Math.min(n, held.length));
        held = held.subarray(part.length);
        n -= part.length;
        yield part;
      }
    },
    async drain(): Promise<void> {
      while (await fill()) held = Buffer.alloc(0);
    },
  };
}
