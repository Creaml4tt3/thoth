// Thoth's Sky, the drawing's pure parts (ADR-0066): the scroll on top is the one a click opens, and a scroll's last line
// is cut at a word (Thai too) or, for one word too long for the line, between graphemes.
import { describe, expect, it } from "vitest";
import { ellipsize, pickAt, scrollBox, scrollOrder, skyScene, type SkyFrame } from "../src/board/sky-draw.ts";
import { skyLayout, type SkyLayout, type SkyStar } from "../src/board/sky-model.ts";

const star = (path: string, x: number, y: number): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 0, days: 1, degree: 0, band: 1 });

describe("overlapping scrolls", () => {
  const upper = star("Upper.md", 0, 0);
  const lower = star("Lower.md", 0, 40);
  const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [upper, lower] };
  const scene = skyScene(layout, [], [], null, new Map());
  const cam = { x: 0, y: 0, s: 1.3 };
  const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
  // A point inside both scrolls.
  const b = scrollBox(0, 400, 300 + 40 * 1.3, 1.3);
  const [px, py] = [400, b.y0 + 4];

  it("picks the scroll painted on top: the lower one, or the current page above all", () => {
    expect(pickAt(scene, cam, f, px, py)).toEqual({ kind: "star", path: "Lower.md" });
    expect(pickAt(scene, cam, f, px, py, "Upper.md")).toEqual({ kind: "star", path: "Upper.md" });
  });

  it("paints in the order it picks: the last drawn is the one picked", () => {
    for (const current of [null, "Upper.md", "Lower.md"]) {
      const painted = [upper, lower].sort((a, c) => scrollOrder(a, c, current));
      expect(pickAt(scene, cam, f, px, py, current)).toEqual({ kind: "star", path: painted.at(-1)!.path });
    }
  });
});

describe("ellipsize", () => {
  // 10 px a UTF-16 unit: Thai combining marks count, so a cut that splits a grapheme would show.
  const ctx = { measureText: (t: string) => ({ width: 10 * t.length }) } as unknown as CanvasRenderingContext2D;
  const graphemes = (s: string) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].map((x) => x.segment);
  const wordPrefixes = (s: string) => {
    const parts = [...new Intl.Segmenter(undefined, { granularity: "word" }).segment(s)].map((x) => x.segment);
    return parts.map((_, i) => parts.slice(0, i + 1).join("").trimEnd());
  };

  it("drops whole words, Thai too", () => {
    for (const text of ["The quick brown fox jumps", "วันนี้อากาศดีมากเราจะไปเที่ยวทะเลกัน"]) {
      const out = ellipsize(ctx, text, 160);
      expect(out.endsWith("…")).toBe(true);
      expect(ctx.measureText(out).width).toBeLessThanOrEqual(160);
      expect(wordPrefixes(text)).toContain(out.slice(0, -1));
    }
  });

  it("cuts one word too long for the line between graphemes, never inside one", () => {
    const word = "กิ๊กก๊อกก้ำกึ่งกิ๊กก๊อกก้ำกึ่ง";
    const out = ellipsize(ctx, word, 120).slice(0, -1);
    expect(out.length).toBeGreaterThan(0);
    const gs = graphemes(word);
    expect(gs.map((_, i) => gs.slice(0, i + 1).join(""))).toContain(out);
  });
});
