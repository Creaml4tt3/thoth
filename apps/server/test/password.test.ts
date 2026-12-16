import { createHash, randomBytes, scryptSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { HashQueue, ServerBusy, SCRYPT_PARAMS, blocklist, hashPassword, normalizeUsername, passwordProblem, temporaryPassword, verifyPassword } from "../src/password.ts";

const LIST = new URL("../assets/password-blocklist.txt", import.meta.url);
const LICENSE = new URL("../assets/password-blocklist.LICENSE", import.meta.url);
const POINTER = "# SecLists 2d5dc7504a40962c53f932a6d9d5ece4b213dfc6, Passwords/Common-Credentials/10-million-password-list-top-1000000.txt; MIT, see password-blocklist.LICENSE";
const b64u = (b: Buffer) => b.toString("base64url");

/** A stored hash with any parameters, made the slow way only for the cheap tuples the tests use. */
function stored(N: number, r: number, p: number, password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${N}$${r}$${p}$${b64u(salt)}$${b64u(scryptSync(password.normalize("NFC"), salt, 32, { N, r, p, maxmem: 2 * 128 * N * r * p + 2 ** 20 }))}`;
}

describe("hashing (ADR-0067 rule 15)", () => {
  it("hash format and parameters", async () => {
    const hash = await hashPassword("correct horse battery staple");
    expect(hash).toMatch(/^scrypt\$65536\$8\$2\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);
    expect(await verifyPassword("correct horse battery staple", hash)).toEqual({ ok: true, rehash: false });
    expect((await verifyPassword("correct horse battery stapler", hash)).ok).toBe(false);
  });

  it("explicit maxmem: the default limit refuses these parameters", async () => {
    expect(SCRYPT_PARAMS).toEqual({ N: 2 ** 16, r: 8, p: 2 });
    expect(() => scryptSync("x", randomBytes(16), 32, { N: 2 ** 16, r: 8, p: 2 })).toThrow();
    await expect(hashPassword("a password long enough")).resolves.toMatch(/^scrypt\$/);
  });

  it("stored parameters are an allow-list of exact tuples", async () => {
    const pw = "a password long enough";
    // Cheap tuples outside the allow-list: refused (an attacker-written row cannot pick its own cost).
    expect(await verifyPassword(pw, stored(1024, 8, 1, pw))).toEqual({ ok: false, rehash: false });
    expect(await verifyPassword(pw, stored(2 ** 16, 8, 1, pw))).toEqual({ ok: false, rehash: false });
    expect(await verifyPassword(pw, "scrypt$1048576$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA")).toEqual({ ok: false, rehash: false });
    // The older allowed tuple verifies and asks for a rehash.
    expect(await verifyPassword(pw, stored(2 ** 15, 8, 3, pw))).toEqual({ ok: true, rehash: true });
  });

  it("the dummy path: unknown and malformed hashes do the same work and fail", async () => {
    const pw = "a password long enough";
    const real = await (async () => { const t = performance.now(); await verifyPassword(pw, await hashPassword(pw)); return performance.now() - t; })();
    for (const hash of [null, "garbage", "scrypt$65536$8$2$short$short"]) {
      const t = performance.now();
      expect(await verifyPassword(pw, hash)).toEqual({ ok: false, rehash: false });
      // Same order of cost as a real verify (a fast refusal would tell an attacker the name is unknown).
      expect(performance.now() - t).toBeGreaterThan(real / 4);
    }
  });

  it("the queue: 2 running, 16 waiting, then ServerBusy at once", async () => {
    const queue = new HashQueue(2, 16);
    const gates: Array<() => void> = [];
    const started: number[] = [];
    const jobs = Array.from({ length: 18 }, (_, i) => queue.run(() => new Promise<number>((resolve) => { started.push(i); gates.push(() => resolve(i)); })));
    await new Promise((r) => setImmediate(r));
    expect(started).toEqual([0, 1]);
    await expect(queue.run(async () => 99)).rejects.toBeInstanceOf(ServerBusy);
    gates.shift()!();
    await jobs[0];
    await new Promise((r) => setImmediate(r));
    expect(started).toEqual([0, 1, 2]);
    // One place freed: one more may wait.
    const extra = queue.run(async () => 100);
    while (gates.length > 0) { gates.shift()!(); await new Promise((r) => setImmediate(r)); }
    expect(await Promise.all(jobs)).toHaveLength(18);
    expect(await extra).toBe(100);
  });

  it("NFC: a password typed in another normalization form verifies (Review Focus 2)", async () => {
    const nfd = "café au lait, s'il vous plait";
    const nfc = nfd.normalize("NFC");
    expect(nfd).not.toBe(nfc);
    expect((await verifyPassword(nfc, await hashPassword(nfd))).ok).toBe(true);
    expect((await verifyPassword(nfd, await hashPassword(nfc))).ok).toBe(true);
    // 15 code points as typed, 14 after NFC: too short.
    const short = "é" + "x".repeat(10) + "yz1";
    expect([...short].length).toBe(15);
    expect(passwordProblem(short, {})).toMatch(/at least 15/);
  });
});

describe("password rules (ADR-0067 rule 14)", () => {
  it("length 15 to 256 code points, one repeated character refused", () => {
    expect(passwordProblem("fourteen chars", {})).toMatch(/at least 15/);
    expect(passwordProblem("fifteen chars!!", {})).toBeNull();
    expect(passwordProblem("a".repeat(20), {})).toMatch(/repeat/);
    const long = Array.from({ length: 256 }, (_, i) => "abcdefghij"[i % 10]).join("");
    expect(passwordProblem(long, {})).toBeNull();
    expect(passwordProblem(long + "k", {})).toMatch(/256/);
    // Code points, not UTF-16 units: 15 emoji are 15 characters.
    const emoji = "🔑🐦📓🌙🦩📚🪶🌊🧭🍵🎐🪁🧩🦉🐙";
    expect([...emoji].length).toBe(15);
    expect(passwordProblem(emoji, {})).toBeNull();
    expect(passwordProblem([...emoji].slice(1).join(""), {})).toMatch(/at least 15/);
  });

  it("the blocklist matches whole passwords only", () => {
    const entry = [...blocklist()][1234]!;
    expect(passwordProblem(entry, {})).toMatch(/common/);
    expect(passwordProblem(entry.toUpperCase(), {})).toMatch(/common/);
    expect(passwordProblem(`${entry} and more words`, {})).toBeNull();
  });

  it("context entries and their derivatives", () => {
    const context = { username: "alexander-hamilton", displayName: "Alexander Hamilton", host: "notes.example.org" };
    for (const refused of ["alexander-hamilton", "alexander-hamilton2026", "notes.example.org!", "thothnotesthothnotes", "thothnotesthothnotes1234", "Alexander Hamilton", "alexander hamilton#"]) {
      expect(passwordProblem(refused, context), refused).toMatch(/name|server/);
    }
    for (const accepted of ["alexander-hamilton12345", "my notes.example.org diary"]) expect(passwordProblem(accepted, context), accepted).toBeNull();
  });

  it("temporary passwords are 20 characters from the 32-character alphabet and pass the rules", () => {
    for (let i = 0; i < 50; i++) {
      const temp = temporaryPassword();
      expect(temp).toMatch(/^[abcdefghijkmnpqrstuvwxyz23456789]{20}$/);
      expect(passwordProblem(temp, {})).toBeNull();
    }
  });

  it("usernames", () => {
    expect(normalizeUsername(" Admin ")).toBe("admin");
    expect(normalizeUsername("a.b_c-9")).toBe("a.b_c-9");
    for (const bad of ["ab", "-ab", ".ab", "a b", "a".repeat(65), "äbc", ""]) expect(normalizeUsername(bad), bad).toBeNull();
    expect(normalizeUsername("a".repeat(64))).toBe("a".repeat(64));
  });
});

describe("the bundled blocklist", () => {
  it("is the pinned file: whole-file SHA-256, pointer line, sorted NFC entries in range, MIT notice", () => {
    const bytes = readFileSync(LIST);
    expect(bytes.length).toBe(171_648);
    expect(createHash("sha256").update(bytes).digest("hex")).toBe("ed009713c0e43fc92e7866f61c583d0bdf2ba655ed1c844fcff264a1f669d2c7");
    const lines = bytes.toString("utf8").split("\n");
    expect(lines.pop()).toBe("");
    expect(lines[0]).toBe(POINTER);
    const entries = lines.slice(1);
    expect(entries).toHaveLength(9_728);
    expect([...entries].sort()).toEqual(entries);
    for (const e of entries) {
      expect(e.normalize("NFC")).toBe(e);
      expect(e.toLowerCase()).toBe(e);
      expect([...e].length).toBeGreaterThanOrEqual(15);
      expect([...e].length).toBeLessThanOrEqual(256);
    }
    expect(blocklist().size).toBe(9_728);
    expect(blocklist().has(POINTER)).toBe(false);
    expect(readFileSync(LICENSE, "utf8")).toContain("Copyright (c) 2018 Daniel Miessler");
  });
});
