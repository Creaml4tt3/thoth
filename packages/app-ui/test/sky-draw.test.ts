// Thoth's Sky, the drawing's pure parts (ADR-0066): the scroll on top is the one a click opens, and a scroll's last line
// is cut at a word (Thai too) or, for one word too long for the line, between graphemes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { ellipsize, hubGroups, paintSky, pickAt, readSkyTheme, ringAt, scrollBox, scrollOrder, skyMotion, skyScene, type SkyFrame, type SkyWords } from "../src/board/sky-draw.ts";
import { skyLayout, type SkyLayout, type SkyStar } from "../src/board/sky-model.ts";

const star = (path: string, x: number, y: number, degree = 0): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 0, days: 1, degree, band: 1 });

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

/** A 2D context that draws nothing and records the text it is asked to fill. */
function recorder() {
  const texts: string[] = [];
  const noop = () => undefined;
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get(t, k) {
      if (k in t) return t[k];
      if (k === "fillText") return (text: string) => void texts.push(text);
      if (k === "measureText") return (text: string) => ({ width: 7 * text.length });
      if (k === "createRadialGradient" || k === "createLinearGradient") return () => ({ addColorStop: noop });
      if (k === "createPattern") return () => null;
      return noop;
    },
    set(t, k, v) {
      t[k] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, texts };
}
const words: SkyWords = { rings: { today: "Today", week: "Week", month: "Month", quarter: "Quarter", year: "Year", older: "Older" }, today: "Today", phases: Array(8).fill("Moon"), pages: (n) => `${n} pages`, top: "Top", links: (n) => `${n} links` };

describe("scrolls at maximum zoom", () => {
  // The current page sits below the screen, its big scroll's top edge just inside it, over a visible scroll.
  const cam = { x: 0, y: 0, s: 3 };
  const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
  const visible = star("Visible.md", 0, (500 - 300) / 3);
  const below = star("Below.md", 0, (760 - 300) / 3, 40);
  const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [visible, below] };
  const scene = skyScene(layout, [], [], null, new Map());

  it("picks only a scroll it paints, and the one painted last under the point", () => {
    const { ctx, texts } = recorder();
    paintSky(ctx, scene, cam, f, readSkyTheme(null), { hover: null, current: "Below.md", hoverFolder: null, intro: 1, now: 0 }, words);
    // In the order they were drawn (a title can be filled more than once; its last fill counts).
    const painted = ["Visible.md", "Below.md"].filter((t) => texts.includes(t)).sort((x, y) => texts.lastIndexOf(x) - texts.lastIndexOf(y));
    for (const py of [560, 595, 599]) {
      const hit = pickAt(scene, cam, f, 400, py, "Below.md");
      expect(hit?.kind).toBe("star");
      expect(painted).toContain((hit as { path: string }).path);
    }
    // The current scroll is drawn last, so where both are it is the one picked.
    expect(pickAt(scene, cam, f, 400, 599, "Below.md")).toEqual({ kind: "star", path: painted.at(-1) });
  });
});

describe("constellation glows and meteor paths", () => {
  const inF = (path: string, degree: number, folder = "F"): SkyStar => ({ ...star(path, 0, 0, degree), folder });
  it("groups a folder's stars round its most linked ones, through links within the folder; the rest is one loose group", () => {
    // The three most linked are the hubs (three at least, an eighth of the folder at most 14).
    const [hub, a, b] = [inF("F/hub.md", 5), inF("F/a.md", 4), inF("F/b.md", 3)];
    const [l1, l2] = [inF("F/l1.md", 2), inF("F/l2.md", 1)];
    const loose = [inF("F/x.md", 0), inF("F/y.md", 1)];
    const other = inF("G/o.md", 1, "G");
    const near = new Map<string, Set<SkyStar>>([
      [l1.path, new Set([hub, l2, a])], // the better hub wins
      [l2.path, new Set([l1])], // reaches the hub through l1
      [loose[1]!.path, new Set([other])], // a link out of the folder joins nothing
    ]);
    const groups = hubGroups("F", [hub, a, b, l1, l2, ...loose], near).map((g) => g.map((s) => s.path).sort());
    expect(groups).toContainEqual(["F/hub.md", "F/l1.md", "F/l2.md"]);
    expect(groups).toContainEqual(["F/a.md"]);
    expect(groups).toContainEqual(["F/x.md", "F/y.md"]);
  });

  it("keeps links within a folder as constellation lines and links between folders as meteor paths", () => {
    const pages = ["A/1.md", "A/2.md", "B/3.md"].map((path, i) => ({ path, title: path, tags: [], excerpt: "", modifiedMs: i * 1000 }));
    const links = [{ from: "A/1.md", to: "A/2.md" }, { from: "A/2.md", to: "B/3.md" }, { from: "B/3.md", to: "A/2.md" }];
    const scene = skyScene(skyLayout(pages, links, 10_000), [], links, null, new Map());
    expect(scene.lines.map(([a, b]) => [a.path, b.path].sort())).toEqual([["A/1.md", "A/2.md"]]);
    expect(scene.cross.map(([a, b]) => [a.path, b.path].sort())).toEqual([["A/2.md", "B/3.md"]]);
  });
});

describe("the sky's own motion", () => {
  const DAY = 86_400_000;
  const pages = ["Q/1.md", "Q/2.md", "Q/3.md", "Z/4.md", "Z/5.md"].map((path, i) => ({ path, title: path, tags: [], excerpt: "", modifiedMs: 100 * DAY - i * 9 * DAY }));
  const links = [{ from: "Q/1.md", to: "Z/4.md" }, { from: "Q/2.md", to: "Z/5.md" }];
  const layout = skyLayout(pages, links, 100 * DAY);
  const scene = skyScene(layout, [], links, null, new Map());
  const f: SkyFrame = { w: 1200, h: 800, fit: 0.05 };
  // The stars level near the pages: everything on screen, scrolls not yet shown.
  const cx = layout.stars.reduce((t, s) => t + s.x, 0) / layout.stars.length;
  const cy = layout.stars.reduce((t, s) => t + s.y, 0) / layout.stars.length;
  const cam = { x: cx, y: cy, s: 0.08 };
  const paint = (time: number, motion = skyMotion(), extra: { moving?: boolean; intro?: number } = {}) => {
    const { ctx, texts } = recorder();
    paintSky(ctx, scene, cam, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: extra.intro ?? 1, now: 0, time, moving: extra.moving ?? true, motion }, words);
    return texts;
  };

  it("sends a meteor along a link between constellations, and the page it reaches flares", () => {
    const motion = skyMotion();
    paint(motion.nextMeteor + 1, motion);
    const m = motion.meteor!;
    expect(m).not.toBeNull();
    expect(links.some((l) => (l.from === m.a.path && l.to === m.b.path) || (l.to === m.a.path && l.from === m.b.path))).toBe(true);
    paint(m.t0 + 1600, motion);
    expect(motion.meteor).toBeNull();
    expect(motion.flares.has(m.b.path)).toBe(true);
  });

  it("moves nothing on its own when motion is not allowed", () => {
    const motion = skyMotion();
    motion.ripple = { path: "Q/1.md", at: 0 };
    paint(motion.nextMeteor + 1, motion, { moving: false });
    expect(motion.meteor).toBeNull();
    expect(motion.ripple).not.toBeNull();
  });

  it("lets a click's ripple run out", () => {
    const motion = skyMotion();
    motion.ripple = { path: "Q/1.md", at: 100 };
    paint(500, motion);
    expect(motion.ripple).not.toBeNull();
    paint(1100, motion);
    expect(motion.ripple).toBeNull();
  });

  it("writes each constellation's name in as the intro's band reaches it", () => {
    const whole = { x: 0, y: 0, s: f.fit };
    const names = (intro: number) => {
      const { ctx, texts } = recorder();
      paintSky(ctx, scene, whole, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro, now: 0, time: 0, moving: true, motion: skyMotion() }, words);
      return texts;
    };
    // Names are lettered one grapheme at a time.
    expect(names(0.6)).not.toContain("Q");
    expect(names(1)).toContain("Q");
    expect(names(1)).toContain("Z");
  });

  it("finds the time ring under the pointer, and none far from every ring", () => {
    const whole = { x: 0, y: 0, s: f.fit };
    const week = layout.rings.findIndex((r) => r.key === "week");
    const at = (r: number) => ringAt(layout, whole, f, f.w / 2 + r * whole.s, f.h / 2);
    expect(at(layout.rings[week]!.radius)).toBe(week);
    expect(at(0)).toBe(-1);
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

  it("leaves the ellipsis alone when nothing fits, never a lone leading vowel", () => {
    expect(ellipsize(ctx, "เกรงใจ", 15)).toBe("…");
    expect(ellipsize(ctx, "เกรงใจ", 25)).toBe("…");
    expect(ellipsize(ctx, "เกรงใจ", 30)).toBe("เก…");
    expect(ellipsize(ctx, "Word", 5)).toBe("…");
  });
});

describe("ellipsize without Intl.Segmenter", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  it("still cuts between graphemes, Thai marks kept with their consonant", async () => {
    const { Segmenter } = Intl;
    vi.stubGlobal("Intl", { ...Intl, Segmenter: undefined });
    vi.resetModules();
    const draw = await import("../src/board/sky-draw.ts");
    const ctx = { measureText: (t: string) => ({ width: 10 * t.length }) } as unknown as CanvasRenderingContext2D;
    const word = "กิ๊กก๊อกก้ำกึ่งกิ๊กก๊อกก้ำกึ่ง";
    const gs = [...new Segmenter(undefined, { granularity: "grapheme" }).segment(word)].map((x) => x.segment);
    const prefixes = gs.map((_, i) => gs.slice(0, i + 1).join(""));
    for (const w of [40, 60, 80, 120, 160]) {
      const out = draw.ellipsize(ctx, word, w).slice(0, -1);
      if (out) expect(prefixes).toContain(out);
    }
    expect(draw.ellipsize(ctx, "เกรงใจ", 25)).toBe("…");
  });
});
