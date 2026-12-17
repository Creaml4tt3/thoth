import { randomBytes, randomInt, scrypt, timingSafeEqual, type ScryptOptions } from "node:crypto";
import type { Queryable } from "./db.ts";
import { blocklistText } from "./password-blocklist.ts";
import { hit } from "./ratelimit.ts";
import { sha256Hex } from "./signin/secrets.ts";

/**
 * ADR-0067 rules 11, 14 and 15: password rules (NIST SP 800-63B-4), the bundled blocklist, scrypt hashing, the one queue
 * every hash goes through, and the always-on admission limits every hashing POST passes first.
 */

export const SCRYPT_PARAMS = { N: 2 ** 16, r: 8, p: 2 } as const;
/** The parameter sets this server writes. Any other stored tuple is an unknown format and takes the dummy path. */
export const ALLOWED_SCRYPT: ReadonlyArray<readonly [number, number, number]> = [
  [2 ** 16, 8, 2],
  [2 ** 15, 8, 3],
];
const KEY_BYTES = 32;
const SALT_BYTES = 16;
const STORED = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;

export class ServerBusy extends Error {
  constructor() {
    super("The server is busy, try again in a minute");
  }
}

/** A bounded queue: `running` at once, `waiting` more, and anything past that is refused at once with `ServerBusy`. */
export class HashQueue {
  private active = 0;
  private readonly queue: Array<() => void> = [];
  private readonly running: number;
  private readonly waiting: number;
  constructor(running = 2, waiting = 16) {
    this.running = running;
    this.waiting = waiting;
  }

  /** Jobs running or waiting. */
  get size(): number {
    return this.active + this.queue.length;
  }

  run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.running && this.queue.length >= this.waiting) return Promise.reject(new ServerBusy());
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        this.active++;
        fn()
          .then(resolve, reject)
          .finally(() => {
            this.active--;
            this.queue.shift()?.();
          });
      };
      if (this.active < this.running) start();
      else this.queue.push(start);
    });
  }
}

/** The one queue for every scrypt call in this process (rule 15). */
export const hashQueue = new HashQueue();

function derive(password: string, salt: Buffer, N: number, r: number, p: number): Promise<Buffer> {
  // Explicit: Node's default maxmem (32 MiB) refuses N = 2^16, r = 8.
  const options: ScryptOptions = { N, r, p, maxmem: 2 * 128 * N * r };
  return new Promise((resolve, reject) => scrypt(password, salt, KEY_BYTES, options, (error, key) => (error ? reject(error) : resolve(key))));
}

const encode = (N: number, r: number, p: number, salt: Buffer, key: Buffer) => `scrypt$${N}$${r}$${p}$${salt.toString("base64url")}$${key.toString("base64url")}`;

/** Hashes the NFC form of `password` with `SCRYPT_PARAMS`. Never call it inside a transaction (PGlite has one connection). */
export async function hashPassword(password: string, queue: HashQueue = hashQueue): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const { N, r, p } = SCRYPT_PARAMS;
  return encode(N, r, p, salt, await queue.run(() => derive(password.normalize("NFC"), salt, N, r, p)));
}

/** A fixed hash for unknown accounts and unknown formats, so they cost the same as a real check. */
const DUMMY = { salt: Buffer.alloc(SALT_BYTES, 7), key: Buffer.alloc(KEY_BYTES, 7) };

/**
 * Checks `password` against a stored hash. A missing or unknown-format hash (a tuple outside `ALLOWED_SCRYPT` included)
 * does the same work against a dummy and fails. `rehash` is true when the hash verified with older parameters.
 */
export async function verifyPassword(password: string, stored: string | null, queue: HashQueue = hashQueue): Promise<{ ok: boolean; rehash: boolean }> {
  const m = stored === null ? null : STORED.exec(stored);
  const tuple = m ? ([Number(m[1]), Number(m[2]), Number(m[3])] as const) : null;
  const allowed = tuple !== null && ALLOWED_SCRYPT.some(([N, r, p]) => N === tuple[0] && r === tuple[1] && p === tuple[2]);
  const nfc = password.normalize("NFC");
  if (!allowed || !m) {
    const { N, r, p } = SCRYPT_PARAMS;
    // The same fixed-size compare as a real check (review M2); its answer is ignored.
    timingSafeEqual(await queue.run(() => derive(nfc, DUMMY.salt, N, r, p)), DUMMY.key);
    return { ok: false, rehash: false };
  }
  const [N, r, p] = tuple;
  const key = await queue.run(() => derive(nfc, Buffer.from(m[4]!, "base64url"), N, r, p));
  const ok = timingSafeEqual(key, Buffer.from(m[5]!, "base64url"));
  return { ok, rehash: ok && (N !== SCRYPT_PARAMS.N || r !== SCRYPT_PARAMS.r || p !== SCRYPT_PARAMS.p) };
}

/** `verifyPassword` for a sign-in: an unknown or inactive account takes the dummy path, whatever its stored hash (review M2). */
export function verifyAccountPassword(password: string, account: { hash: string; active: boolean } | undefined, queue: HashQueue = hashQueue): Promise<{ ok: boolean; rehash: boolean }> {
  return verifyPassword(password, account?.active ? account.hash : null, queue);
}

const TEMP_ALPHABET = "abcdefghijkmnpqrstuvwxyz23456789";
/** A temporary password: 20 characters from a 32-character alphabet (100 bits). */
export function temporaryPassword(): string {
  return Array.from({ length: 20 }, () => TEMP_ALPHABET[randomInt(TEMP_ALPHABET.length)]).join("");
}

/** The lower-cased username, or null when it breaks rule 6 (3 to 64 of `a-z 0-9 . _ -`, starting with a letter or digit). */
export function normalizeUsername(raw: string): string | null {
  const name = raw.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{2,63}$/.test(name) ? name : null;
}

let list: ReadonlySet<string> | undefined;
/** The bundled blocklist (line 1 is the pointer line, skipped by position). Read once, on first use. */
export function blocklist(): ReadonlySet<string> {
  if (list === undefined) {
    const lines = blocklistText().split("\n");
    list = new Set(lines.slice(1).filter((line) => line.length > 0));
  }
  return list;
}

const SUFFIX = /^(\d{1,4}|[!@#.])$/;

/** Why `password` is refused (the text shown to the user), or null when it meets rule 14. */
export function passwordProblem(password: string, context: { username?: string; displayName?: string; host?: string }): string | null {
  const nfc = password.normalize("NFC");
  const length = [...nfc].length;
  if (length < 15) return "Use at least 15 characters.";
  if (length > 256) return "Use at most 256 characters.";
  if (new Set(nfc).size === 1) return "Don't repeat one character.";
  const lower = nfc.toLowerCase();
  if (blocklist().has(lower)) return "This password is too common. Choose another.";
  const host = context.host?.toLowerCase();
  const entries = [context.username, context.displayName, host, ...(host?.split(".") ?? []), "thoth", "thothnotes"]
    .filter((e): e is string => e !== undefined && e.length > 0)
    .map((e) => e.normalize("NFC").toLowerCase());
  for (const e of entries) {
    for (const base of [e, e + e]) {
      if (lower === base || (lower.startsWith(base) && SUFFIX.test(lower.slice(base.length)))) return "This password is too close to your name or this server's name.";
    }
  }
  return null;
}

/** Rule 11. Not settings: always on, whatever the rate-limit variables say. Windows in seconds. */
export const PASSWORD_LIMITS = {
  ip: { limit: 20, window: 900 },
  name: { limit: 10, window: 900 },
  starts: { limit: 60, window: 900 },
  setup: { limit: 10, window: 900 },
} as const;

export type Admission = { ok: true } | { ok: false; minutes: number; first: boolean };

async function admit(db: Queryable, key: string, rule: { limit: number; window: number }): Promise<Admission> {
  const decision = await hit(db, key, rule.limit, rule.window);
  return decision.allowed ? { ok: true } : { ok: false, minutes: Math.ceil(decision.retryAfterSeconds / 60), first: decision.count === rule.limit + 1 };
}

/**
 * Admission for a POST that would hash: per IP, then per typed username (trimmed and lower-cased, so it is the same key
 * for a real, an unknown and a disabled account). A refusal by IP does not count against the name. `first` marks the
 * first refusal of the window (one `signin.limited` audit per key and window).
 */
export async function admitPassword(db: Queryable, input: { ip: string; username: string }): Promise<Admission> {
  const byIp = await admit(db, `pw-ip:${sha256Hex(input.ip)}`, PASSWORD_LIMITS.ip);
  if (!byIp.ok) return byIp;
  return admit(db, `pw-name:${sha256Hex(input.username.trim().toLowerCase())}`, PASSWORD_LIMITS.name);
}

/** Form starts (`/auth/authorize?provider=password`, the change and setup page GETs): 60 per 15 minutes per IP. */
export const admitStart = (db: Queryable, ip: string): Promise<Admission> => admit(db, `pw-start:${sha256Hex(ip)}`, PASSWORD_LIMITS.starts);

/** Setup POSTs, every method: 10 per 15 minutes per IP, before the code is looked up or any lock taken. */
export const admitSetup = (db: Queryable, ip: string): Promise<Admission> => admit(db, `setup-ip:${sha256Hex(ip)}`, PASSWORD_LIMITS.setup);
