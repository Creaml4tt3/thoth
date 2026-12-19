import { afterEach, describe, expect, it, vi } from "vitest";
import { wordBoundary, type WordDirection } from "../src/editor/word-bounds.ts";
import type { Platform } from "../src/keyboard/shortcuts.ts";

const walk = (text: string, from: number, dir: WordDirection, platform: Platform): number[] => {
  const out: number[] = [];
  let at = from;
  for (;;) {
    const next = wordBoundary(text, at, dir, platform);
    if (next === null || next === at) return out;
    out.push(next);
    at = next;
  }
};

describe("wordBoundary", () => {
  const s = "ฉันชอบกินข้าวผัด";
  it("walks Thai words on mac", () => {
    expect(walk(s, 0, "forward", "mac")).toEqual([3, 6, 9, 13, 16]);
    expect(walk(s, 16, "backward", "mac")).toEqual([13, 9, 6, 3, 0]);
  });
  it("lands on the next word's start elsewhere", () => {
    expect(walk("ฉันชอบ กิน", 0, "forward", "other")).toEqual([3, 7, 10]);
  });
  it("leaves English alone", () => {
    expect(wordBoundary("hello world", 0, "forward", "mac")).toBeNull();
  });
  it("skips a space before Thai, then Thai decides", () => {
    expect(wordBoundary("go ไป", 2, "forward", "mac")).toBe(5);
  });
  it("returns null when digits come next", () => {
    expect(wordBoundary("ไทย123", 3, "forward", "mac")).toBeNull();
  });
  it("never splits a tone mark", () => {
    const t = "ก่อนนี้";
    const ok = new Set([...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(t)].map((g) => g.index).concat(t.length));
    for (const dir of ["forward", "backward"] as const)
      for (const p of ["mac", "other"] as const)
        for (const r of [walk(t, dir === "forward" ? 0 : t.length, dir, p)].flat()) expect(ok.has(r)).toBe(true);
  });
  it("steps over punctuation between Thai words", () => {
    expect(walk("ครับ, ค่ะ", 0, "forward", "mac")).toEqual([4, 9]);
  });
  describe("without Intl.Segmenter", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.resetModules();
    });
    it("returns null", async () => {
      vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
      vi.resetModules();
      const m = await import("../src/editor/word-bounds.ts");
      expect(m.wordBoundary(s, 0, "forward", "mac")).toBeNull();
    });
  });
});
