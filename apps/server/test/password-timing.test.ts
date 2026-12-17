/**
 * Review M2: every failing password check costs the same work. Records each scrypt derive (its salt, key length and
 * N, r, p) and each constant-time compare through a pass-through mock of node:crypto, so the test sees the work
 * itself rather than a wall clock.
 */
import * as crypto from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("node:crypto", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:crypto")>();
  return { ...real, scrypt: vi.fn(real.scrypt), timingSafeEqual: vi.fn(real.timingSafeEqual) };
});

const { SCRYPT_PARAMS, hashPassword, verifyAccountPassword, verifyPassword } = await import("../src/password.ts");

const scrypt = vi.mocked(crypto.scrypt);
const compare = vi.mocked(crypto.timingSafeEqual);
const PW = "a password long enough";
const CURRENT = [SCRYPT_PARAMS.N, SCRYPT_PARAMS.r, SCRYPT_PARAMS.p];
const DUMMY_SALT = Buffer.alloc(16, 7);

/** The work since the last reset: one entry per derive ([N, r, p, key bytes, dummy salt?]) and per compare (bytes). */
function work() {
  const derives = scrypt.mock.calls.map((c) => {
    const options = c[3] as crypto.ScryptOptions;
    return [options.N, options.r, options.p, c[2], (c[1] as Buffer).equals(DUMMY_SALT)];
  });
  const compares = compare.mock.calls.map((c) => [(c[0] as Buffer).length, (c[1] as Buffer).length]);
  return { derives, compares };
}

const legacy = (pw: string) => {
  const salt = crypto.randomBytes(16);
  const key = crypto.scryptSync(pw, salt, 32, { N: 2 ** 15, r: 8, p: 3, maxmem: 2 * 128 * 2 ** 15 * 8 });
  return `scrypt$${2 ** 15}$8$3$${salt.toString("base64url")}$${key.toString("base64url")}`;
};

describe("a failing check costs the same on every path (review M2)", () => {
  let mine: string;
  beforeEach(async () => {
    mine = await hashPassword(PW);
    scrypt.mockClear();
    compare.mockClear();
  });

  it("unknown account, unknown format and a wrong password: one derive with the current tuple, one 32-byte compare", async () => {
    for (const stored of [null, "garbage", "scrypt$1048576$8$1$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", mine]) {
      scrypt.mockClear();
      compare.mockClear();
      expect((await verifyPassword("not the password", stored)).ok).toBe(false);
      const { derives, compares } = work();
      expect(derives.map((d) => d.slice(0, 4))).toEqual([[...CURRENT, 32]]);
      expect(compares).toEqual([[32, 32]]);
    }
  });

  it("a disabled account takes the dummy path, even with the right password", async () => {
    expect(await verifyAccountPassword(PW, { hash: mine, active: false })).toEqual({ ok: false, rehash: false });
    expect(work()).toEqual({ derives: [[...CURRENT, 32, true]], compares: [[32, 32]] });
    scrypt.mockClear();
    compare.mockClear();
    expect(await verifyAccountPassword(PW, undefined)).toEqual({ ok: false, rehash: false });
    expect(work()).toEqual({ derives: [[...CURRENT, 32, true]], compares: [[32, 32]] });
    scrypt.mockClear();
    compare.mockClear();
    expect(await verifyAccountPassword(PW, { hash: mine, active: true })).toEqual({ ok: true, rehash: false });
    expect(work()).toEqual({ derives: [[...CURRENT, 32, false]], compares: [[32, 32]] });
  });

  it("the legacy tuple fails with one derive at its own parameters and the same compare", async () => {
    expect((await verifyPassword("not the password", legacy(PW))).ok).toBe(false);
    expect(work()).toEqual({ derives: [[2 ** 15, 8, 3, 32, false]], compares: [[32, 32]] });
  });
});
