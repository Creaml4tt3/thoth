// Thoth's Sky, the drawing's pure parts (ADR-0066): the scroll on top is the one a click opens, and a scroll's last line
// is cut at a word (Thai too) or, for one word too long for the line, between graphemes.
import { afterEach, describe, expect, it, vi } from "vitest";
import { agedInk, grainedFace, depthShift, DRIFT, ellipsize, FLAKE_TEXT, flakeOf, type Flake, inFlake, FLARE_MS, fontsLoaded, hubGroups, MARK_APART, MARK_CLEAR, markPlace, MAX_CREST, MAX_FLARES, MOON_R, moonPhase, paintSky, pickAt, placeMarks, readSkyTheme, ringAt, ringLabelAt, scrollBox, scrollOrder, settleMotion, skyMotion, skyScene, ringTicks, starClass, starRadius, toScreen, trimSegment, type SkyFrame, type SkyMark, type SkyPaintState, type SkyWords } from "../src/board/sky-draw.ts";
import { daysSince, SKY, skyLayout, type SkyLayout, type SkyStar } from "../src/board/sky-model.ts";
import { en } from "../src/strings/en.ts";
import { th as thai } from "../src/strings/th.ts";

const star = (path: string, x: number, y: number, degree = 0): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 0, days: 1, degree, band: 1 });

describe("overlapping scrolls", () => {
  const upper = star("Upper.md", 0, 0);
  const lower = star("Lower.md", 0, 40);
  const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [upper, lower] };
  const scene = skyScene(layout, [], [], null, new Map());
  const cam = { x: 0, y: 0, s: 1.3 };
  const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
  // A point inside both scrolls, midway down their overlap (clear of any chipped edge).
  const b = scrollBox(0, 400, 300 + 40 * 1.3, 1.3);
  const [px, py] = [400, (b.y0 + scrollBox(0, 400, 300, 1.3).y1) / 2];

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

describe("memory marks", () => {
  const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [] };
  const mark = { path: "Memory/M.md", x: 0, y: 0, color: "cream", fresh: false, fading: false, stale: false, links: [], dotted: [] };
  const scene = skyScene(layout, [], [], null, new Map(), [mark]);
  const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };

  it("stay small when zoomed in: only a point on the mark picks it, not one 30 px away", () => {
    for (const s of [0.9, 1.3, 3]) {
      const cam = { x: 0, y: 0, s };
      expect(pickAt(scene, cam, f, 404, 300)).toEqual({ kind: "memory", path: "Memory/M.md" });
      expect(pickAt(scene, cam, f, 430, 300)).toBeNull();
    }
  });
});

/**
 * A 2D context that draws nothing and records the text it is asked to fill, and in `calls` every method called with its
 * arguments and every property set (as `["fillStyle=", [value]]`), in order.
 */
function recorder() {
  const texts: string[] = [];
  const calls: [string, unknown[]][] = [];
  const noop = () => undefined;
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get(t, k) {
      if (k in t) return t[k];
      const name = String(k);
      if (k === "fillText") return (text: string, ...rest: unknown[]) => void (texts.push(text), calls.push([name, [text, ...rest]]));
      if (k === "measureText") return (text: string) => ({ width: 7 * text.length });
      if (k === "createRadialGradient" || k === "createLinearGradient") return (...a: unknown[]) => (calls.push([name, a]), { addColorStop: noop });
      if (k === "createPattern") return () => null;
      return (...a: unknown[]) => void calls.push([name, a]);
    },
    set(t, k, v) {
      t[k] = v;
      calls.push([`${String(k)}=`, [v]]);
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, texts, calls };
}
const words: SkyWords = { rings: { today: "Today", week: "Week", month: "Month", quarter: "Quarter", year: "Year", older: "Older" }, today: "Today", phases: Array(8).fill("Moon"), moonDay: (age) => `day ${Math.floor(age) + 1}`, pages: (n) => `${n} pages`, top: "Top", links: (n) => `${n} links` };

describe("scrolls at maximum zoom", () => {
  // The current page sits below the screen, its big scroll's top edge just inside it, over a visible scroll.
  const cam = { x: 0, y: 0, s: 3 };
  const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
  const visible = star("Visible.md", 0, (500 - 300) / 3);
  const below = star("Below.md", 0, (700 - 300) / 3, 40);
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

describe("ostraca geometry", () => {
  const paths = Array.from({ length: 400 }, (_, i) => `F${i % 9}/Page ${i}.md`);
  const [CW, CH, K] = [168, 116, 0.62];
  const sizeOf = (degree: number) => 1 + Math.min(0.4, degree / 40);
  // The same transform inFlake undoes: card units about the card's centre, scaled, turned, then placed at (sx, sy).
  const screenPts = (fl: Flake, degree: number, sx: number, sy: number, s: number) => {
    const k = K * s * sizeOf(degree);
    const [c, n] = [Math.cos(fl.turn), Math.sin(fl.turn)];
    return fl.pts.map(([x, y]) => {
      const [u, v] = [(x - CW / 2) * k, (y - CH / 2) * k];
      return [sx + u * c - v * n, sy + u * n + v * c] as const;
    });
  };
  const toScreenPt = (fl: Flake, degree: number, sx: number, sy: number, s: number, x: number, y: number) => screenPts({ ...fl, pts: [[x, y]] }, degree, sx, sy, s)[0]!;
  // Every edge, sampled finely, stays outside the rect grown by m.
  const polygonClearOf = (pts: Flake["pts"], r: typeof FLAKE_TEXT, m: number) =>
    pts.every(([ax, ay], i) => {
      const [bx, by] = pts[(i + 1) % pts.length]!;
      for (let t = 0; t <= 1; t += 1 / 40) {
        const [x, y] = [ax + (bx - ax) * t, ay + (by - ay) * t];
        if (x > r.x0 - m && x < r.x1 + m && y > r.y0 - m && y < r.y1 + m) return false;
      }
      return true;
    });

  it("the same page always gets the same flake, and pages differ", () => {
    expect(flakeOf("A/b.md", 10)).toEqual(flakeOf("A/b.md", 10));
    expect(flakeOf("A/b.md", 10).pts).not.toEqual(flakeOf("A/c.md", 10).pts);
  });

  it("no chip or wear ever reaches the text area, at any age (RF 2)", () => {
    for (const p of paths) for (const days of [0, 30, 400, 2000]) expect(polygonClearOf(flakeOf(p, days).pts, FLAKE_TEXT, 3)).toBe(true);
  });

  it("turned, the flake stays inside the scroll's box", () => {
    for (const p of paths)
      for (const degree of [0, 5, 40]) {
        const b = scrollBox(degree, 400, 300, 1.3);
        for (const [x, y] of screenPts(flakeOf(p, 0), degree, 400, 300, 1.3)) expect(x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1).toBe(true);
      }
  });

  it("turn is within ±2.3°, tint 0–6, wear 0 when new and 1 at 900 days or more", () => {
    for (const p of paths) {
      const fl = flakeOf(p, 0);
      expect(Math.abs(fl.turn)).toBeLessThanOrEqual(0.0402);
      expect(fl.tint).toBeGreaterThanOrEqual(0);
      expect(fl.tint).toBeLessThanOrEqual(6);
      expect(fl.wear).toBe(0);
    }
    expect(flakeOf("x.md", 900).wear).toBe(1);
    expect(flakeOf("x.md", 5000).wear).toBe(1);
    expect(new Set(paths.map((p) => flakeOf(p, 0).tint)).size).toBe(7);
  });

  it("a click in a chipped corner's gap is not the scroll; inside the face is (RF 5)", () => {
    // The top-left corner of the outline's walk; a page whose first point (that corner) is chipped at least 4 units in.
    const corner = [-6 + 4, -9.4 + 4] as const;
    const p = paths.find((q) => Math.hypot(flakeOf(q, 0).pts[0]![0] - corner[0], flakeOf(q, 0).pts[0]![1] - corner[1]) >= 4)!;
    expect(p).toBeDefined();
    const fl = flakeOf(p, 0);
    const st = star(p, 0, 0, 0);
    const scene = skyScene({ ...skyLayout([], [], 0), stars: [st] }, [], [], null, new Map());
    const cam = { x: 0, y: 0, s: 1.3 };
    const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
    const [gx, gy] = toScreenPt(fl, 0, 400, 300, 1.3, corner[0] + 0.5, corner[1] + 0.5);
    expect(inFlake(fl, 0, 400, 300, 1.3, gx, gy)).toBe(false);
    expect(pickAt(scene, cam, f, gx, gy)).toBeNull();
    const [cx, cy] = toScreenPt(fl, 0, 400, 300, 1.3, CW / 2, CH / 2);
    expect(inFlake(fl, 0, 400, 300, 1.3, cx, cy)).toBe(true);
    expect(pickAt(scene, cam, f, cx, cy)).toEqual({ kind: "star", path: p });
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

  it("drops a meteor whose link left the scene, with no flare, and takes the link's stars from the scene as it is", () => {
    const motion = skyMotion();
    paint(motion.nextMeteor + 1, motion);
    const m = motion.meteor!;
    expect(m).not.toBeNull();
    // The link is deleted (both pages stay): the meteor goes and its page does not flare.
    const kept = links.filter((l) => !((l.from === m.a.path && l.to === m.b.path) || (l.to === m.a.path && l.from === m.b.path)));
    const without = skyScene(layout, [], kept, null, new Map());
    paintSky(recorder().ctx, without, cam, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: m.t0 + 200, moving: true, motion }, words);
    expect(motion.meteor).toBeNull();
    paintSky(recorder().ctx, without, cam, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: m.t0 + 1600, moving: true, motion }, words);
    expect(motion.flares.size).toBe(0);
  });

  it("puts flares out by time even where no star is drawn, and keeps at most MAX_FLARES", () => {
    const motion = skyMotion();
    for (let i = 0; i < 100; i++) motion.flares.set(i % 2 ? "Q/1.md" : `Gone/${i}.md`, 1000);
    motion.flares.set("Q/2.md", 1000);
    motion.flares.set("Z/4.md", 1000);
    // Far from every star: none is drawn, so only the sweep can put them out.
    const away = { x: 1e6, y: 1e6, s: 0.08 };
    const at = (time: number) => paintSky(recorder().ctx, scene, away, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time, moving: true, motion }, words);
    at(1100);
    expect([...motion.flares.keys()].sort()).toEqual(["Q/1.md", "Q/2.md", "Z/4.md"]); // pages gone have no flare
    at(1000 + FLARE_MS);
    expect(motion.flares.size).toBe(0);
    for (let i = 0; i < 100; i++) motion.flares.set(`Q/${i}.md`, 2000);
    const many = skyScene({ ...layout, stars: Array.from({ length: 100 }, (_, i) => ({ ...layout.stars[0]!, path: `Q/${i}.md` })) }, [], [], null, new Map());
    paintSky(recorder().ctx, many, away, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 2001, moving: true, motion }, words);
    expect(motion.flares.size).toBe(MAX_FLARES);
    expect(motion.flares.has("Q/99.md")).toBe(true); // the newest stay
  });

  it("freezes on a frame drawn for the camera alone: no meteor starts and the current page's links are drawn out at once", () => {
    const motion = skyMotion();
    const { ctx } = recorder();
    paintSky(ctx, scene, cam, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: motion.nextMeteor + 1, moving: true, ambient: false, motion }, words);
    expect(motion.meteor).toBeNull();
    paintSky(ctx, scene, cam, f, readSkyTheme(null), { hover: null, current: "Q/1.md", hoverFolder: null, intro: 1, now: 0, time: 5000, moving: true, ambient: false, motion }, words);
    expect(5000 - motion.focusAt).toBeGreaterThanOrEqual(500);
    motion.ripple = { path: "Q/1.md", at: 5000 };
    paintSky(ctx, scene, cam, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 5000, moving: true, ambient: false, motion }, words);
    expect(motion.ripple).toBeNull();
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

/** A 2D context that draws nothing and records what a frame asks for: fills, ring strokes (0.7 px, by colour), and text with its place. */
function counter() {
  const out = { fills: 0, ringStrokes: [] as string[], dashes: [] as string[], texts: [] as { text: string; x: number; y: number; font: string }[], points: [] as [number, number][] };
  let dash: number[] = [];
  const noop = () => undefined;
  const t: Record<string | symbol, unknown> = {};
  const ctx = new Proxy(t, {
    get(_, k) {
      if (k in t) return t[k];
      if (k === "fill") return () => void out.fills++;
      if (k === "lineTo") return (x: number, y: number) => void out.points.push([x, y]);
      if (k === "setLineDash") return (d: number[]) => void ((dash = d), out.dashes.push(d.join()));
      if (k === "stroke") return () => void (dash.length === 0 && t.lineWidth === 0.7 && out.ringStrokes.push(String(t.strokeStyle)));
      if (k === "fillText") return (text: string, x: number, y: number) => void out.texts.push({ text, x, y, font: String(t.font) });
      if (k === "measureText") return (text: string) => ({ width: 7 * text.length });
      if (k === "createRadialGradient" || k === "createLinearGradient") return () => ({ addColorStop: noop });
      if (k === "createPattern") return () => null;
      return noop;
    },
    set(_, k, v) {
      t[k] = v;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, out };
}

describe("paint costs and placement", () => {
  const DAY = 86_400_000;
  const words2: SkyWords = { rings: { today: "Today", week: "Week", month: "Month", quarter: "Quarter", year: "Year", older: "Older" }, today: "Today", phases: Array(8).fill("Moon"), moonDay: (age) => `day ${Math.floor(age) + 1}`, pages: (n) => `${n} pages`, top: "Top", links: (n) => `${n} links` };
  const th = readSkyTheme(null);

  it("during the intro, only stars near the wavefront are drawn one by one; those behind it are batched again", () => {
    const now = 2000 * DAY;
    const pages = Array.from({ length: 3000 }, (_, i) => ({ path: `F${i % 6}/${i}.md`, title: `${i}`, tags: [], excerpt: "", modifiedMs: now - (i % 1500) * DAY }));
    const layout = skyLayout(pages, [], now);
    const scene = skyScene(layout, [], [], null, new Map());
    const f: SkyFrame = { w: 1200, h: 800, fit: 0.05 };
    const { ctx, out } = counter();
    // The light is past most of the sky (but not the band yet): almost every star is behind it.
    paintSky(ctx, scene, { x: 0, y: 0, s: f.fit }, f, th, { hover: null, current: null, hoverFolder: null, intro: 0.6, now, time: 0 }, words2);
    const reached = layout.stars.filter((s) => s.rad <= 900 * 0.6 + (6820 - 900 * 0.6) * 0.86).length;
    expect(reached).toBeGreaterThan(2000);
    expect(out.fills).toBeLessThan(reached / 3);
  });

  it("during the intro, at most MAX_CREST stars a frame are drawn one by one, even with 10,000 pages from the same day", () => {
    const now = 2000 * DAY;
    const pages = Array.from({ length: 10_000 }, (_, i) => ({ path: `F${i % 12}/${i}.md`, title: `${i}`, tags: [], excerpt: "", modifiedMs: now - ((i * 7919) % 86_000) * 1000 }));
    const layout = skyLayout(pages, [], now);
    const scene = skyScene(layout, [], [], null, new Map());
    const f: SkyFrame = { w: 1200, h: 800, fit: 0.05 };
    for (const intro of [0.2, 0.29, 0.4]) {
      const { ctx, out } = counter();
      paintSky(ctx, scene, { x: 0, y: 0, s: f.fit }, f, th, { hover: null, current: null, hoverFolder: null, intro, now, time: 0 }, words2);
      expect(out.fills).toBeLessThan(MAX_CREST + 120);
    }
  });

  it("lights a time ring only where the pointer is on it by the same test that asks for a frame (none just beside it)", () => {
    const now = 400 * DAY;
    const pages = Array.from({ length: 40 }, (_, i) => ({ path: `F/${i}.md`, title: `${i}`, tags: [], excerpt: "", modifiedMs: now - i * 10 * DAY }));
    const layout = skyLayout(pages, [], now);
    const scene = skyScene(layout, [], [], null, new Map());
    const f: SkyFrame = { w: 1200, h: 800, fit: 0.05 };
    const cam = { x: 0, y: 0, s: f.fit };
    const week = layout.rings.find((r) => r.key === "week")!;
    const lit = (dr: number) => {
      const { ctx, out } = counter();
      const pointer = { x: f.w / 2 + (week.radius + dr) * cam.s, y: f.h / 2 };
      paintSky(ctx, scene, cam, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now, time: 0, pointer }, words2);
      return { brighter: out.ringStrokes.filter((c) => c === th.rim).length, asks: ringAt(layout, cam, f, pointer.x, pointer.y) };
    };
    expect(lit(0)).toEqual({ brighter: 1, asks: layout.rings.indexOf(week) });
    // About 330 units off the ring: its light would fall to a fifth, but no frame is asked there, so it is not lit at all.
    expect(lit(330)).toEqual({ brighter: 0, asks: -1 });
  });

  it("keeps a name off a large star whose centre is far from it, and 8 px clear of the status pill", () => {
    const st = (path: string, x: number, y: number, degree: number): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 2000, days: 3, degree, band: 1 });
    const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
    const s = 0.6;
    const cam = { x: 0, y: 0, s };
    const X = (x: number) => (x - cam.x) * s + f.w / 2;
    const a = st("Name", -200, 0, 12);
    // A hub (class 5, radius about 20 px) whose centre is 15 px below where the name goes on the right, so its disc covers it.
    const rA = (13 + 6 * Math.sqrt(12)) * s;
    const hub = st("H", -200 + (rA + 6 + 14) / s, (4 + 3 + 15) / s, 300);
    const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [a, hub] };
    const scene = skyScene(layout, [], [], null, new Map());
    const paint = (avoid: NonNullable<SkyPaintState["avoid"]> | null) => {
      const { ctx, out } = counter();
      const res = paintSky(ctx, scene, cam, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 0, avoid }, words2);
      return { at: out.texts.find((x) => x.text === "NAME"), res }; // a hub's name, in capitals
    };
    const { at, res } = paint(null);
    expect(at!.x).toBeLessThan(X(a.x)); // moved to the left of its star
    expect(res.labels.length).toBeGreaterThan(0);
    // A pill where the name now goes, 5 px off its box: the name goes elsewhere (or is left out), 8 px clear of it.
    const box = res.labels.find((b) => b[0]! < X(a.x))!;
    const pill = { x0: box[0]! - 30, y0: box[3]! + 5, x1: box[2]! + 30, y1: box[3]! + 25 };
    const moved = paint(pill);
    for (const b of moved.res.labels) expect(b[0]! >= pill.x1 + 8 || b[2]! <= pill.x0 - 8 || b[1]! >= pill.y1 + 8 || b[3]! <= pill.y0 - 8).toBe(true);
    expect(moved.at?.x).not.toBe(at!.x);
    expect(paint({ x0: box[0]! - 30, y0: box[3]! + 9, x1: box[2]! + 30, y1: box[3]! + 25 }).at).toEqual(at);
  });

  it("letters the names placed before on a frame where only the sky's own motion moved: they are not placed again", () => {
    const st = (path: string, x: number, y: number): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 2000, days: 3, degree: 12, band: 1 });
    const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
    const cam = { x: 0, y: 0, s: 0.6 };
    const one = st("One", 0, 0);
    const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [one, st("Two", 300, 200)] };
    const scene = skyScene(layout, [], [], null, new Map());
    const texts = (time: number, c = cam) => {
      const { ctx, out } = counter();
      paintSky(ctx, scene, c, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time, moving: true, motion: skyMotion() }, words2);
      return out.texts.map((x) => x.text);
    };
    // Hubs' names, in capitals.
    expect(texts(0)).toContain("ONE");
    // A placement is reused, not redone: a title changed under it shows only once the camera moves.
    (one as { title: string }).title = "Renamed";
    expect(texts(500)).toContain("ONE");
    expect(texts(500, { ...cam, x: 1 })).toContain("RENAMED");
  });

  it("never letters a page's name over another star or off the screen; it moves to the star's left or is left out", () => {
    const st = (path: string, x: number, y: number): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 2000, days: 3, degree: 12, band: 1 });
    const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
    const s = 0.5;
    const cam = { x: 0, y: 0, s };
    // "Blocked" has a star where its name would go on the right; "Edge" sits at the right edge; "Free" has room.
    const blocked = st("Blocked", -400, -200);
    const blocker = st("x", -400 + 60 / s, -200);
    const edge = st("Edge name", (790 - 400) / s, 200);
    const free = st("Free", 0, 300);
    const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [blocked, blocker, edge, free] };
    const scene = skyScene(layout, [], [], null, new Map());
    const { ctx, out } = counter();
    paintSky(ctx, scene, cam, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 0 }, words2);
    // Hubs' names, in capitals.
    const at = (t: string) => out.texts.find((x) => x.text === t.toUpperCase());
    const X = (x: number) => (x - cam.x) * s + f.w / 2;
    expect(at("Free")!.x).toBeGreaterThan(X(free.x));
    expect(at("Blocked")!.x).toBeLessThan(X(blocked.x)); // moved to the left of its star
    const e = at("Edge name");
    expect(!e || e.x + 7 * "Edge name".length <= f.w).toBe(true);
    for (const t of out.texts.filter((x) => layout.stars.some((p) => p.title.toUpperCase() === x.text))) {
      const w = 7 * t.text.length;
      for (const p of layout.stars) {
        if (p.title.toUpperCase() === t.text) continue;
        const [px, py] = [X(p.x), (p.y - cam.y) * s + f.h / 2];
        const r = Math.max(2.2, (13 + 6 * Math.sqrt(p.degree)) * s) + 4;
        expect(Math.hypot(Math.max(t.x, Math.min(px, t.x + w)) - px, Math.max(t.y - 13, Math.min(py, t.y + 3)) - py)).toBeGreaterThanOrEqual(r - 0.01);
      }
    }
  });
  it("an intro frame draws at most MAX_CREST stars one by one in all, large and linked ones too", () => {
    const now = 2000 * DAY;
    const pages = Array.from({ length: 501 }, (_, i) => ({ path: `F${i % 6}/${i}.md`, title: `${i}`, tags: [], excerpt: "", modifiedMs: now - (i % 300) * DAY }));
    const links = pages.flatMap((p, i) => [1, 2, 3, 4, 5].map((k) => ({ from: p.path, to: pages[(i + k) % 501]!.path })));
    const layout = skyLayout(pages, links, now);
    expect(layout.stars.every((s) => s.degree >= 10)).toBe(true);
    const scene = skyScene(layout, [], links, null, new Map());
    const f: SkyFrame = { w: 1200, h: 800, fit: 0.05 };
    // Every intro frame to its last, the fade-out after the wave too, and with a current page.
    for (const intro of [0.5, 0.7, 0.85, 0.95, 0.999])
      for (const current of [null, layout.stars[0]!.path]) {
        const { ctx, out } = counter();
        paintSky(ctx, scene, { x: 0, y: 0, s: f.fit }, f, th, { hover: null, current, hoverFolder: null, intro, now, time: 0 }, words2);
        expect(out.fills).toBeLessThan(MAX_CREST + 120);
      }
  });

  it("letters a top-ranked name even with smaller stars on every side of it, never over a larger one", () => {
    const st = (path: string, x: number, y: number, degree: number): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 2000, days: 3, degree, band: 1 });
    const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
    const s = 0.5;
    const cam = { x: 0, y: 0, s };
    // A hub with small stars right, left, above and below where its name could go.
    const hub = st("Hub", 0, 0, 20);
    const ring = [[36, 0], [-36, 0], [0, -30], [0, 30]].map(([dx, dy], i) => st(`s${i}`, dx! / s, dy! / s, 0));
    const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [hub, ...ring] };
    const scene = skyScene(layout, [], [], null, new Map());
    const { ctx, out } = counter();
    paintSky(ctx, scene, cam, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 0 }, words2);
    const name = out.texts.find((t) => t.text === "HUB");
    expect(name).toBeDefined();
    // It may cross a small star's halo, never its core (so a click on the lettering does not open the small page).
    for (const r of ring) {
      const [px, py, rr] = [(r.x - cam.x) * s + 400, (r.y - cam.y) * s + 300, Math.max(2.2, 13 * s)];
      const [x0, y0, x1, y1] = [name!.x, name!.y - 13 * 0.8, name!.x + 7 * 3, name!.y + 3];
      expect(Math.hypot(Math.max(x0, Math.min(px, x1)) - px, Math.max(y0, Math.min(py, y1)) - py)).toBeGreaterThanOrEqual(rr);
    }
    // The same small stars round a page with fewer links than a big star in the way: its name goes farther off, never
    // over the big star (nor its 4 px).
    const small = st("Small", 0, 0, 0);
    const big = st("Big", 36 / s, 0, 30);
    const others = [[-36, 0], [0, -30], [0, 30]].map(([dx, dy], i) => st(`o${i}`, dx! / s, dy! / s, 0));
    const scene2 = skyScene({ ...skyLayout([], [], 0), stars: [small, big, ...others] }, [], [], null, new Map());
    const c2 = counter();
    paintSky(c2.ctx, scene2, cam, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 0 }, words2);
    const sm = c2.out.texts.find((t) => t.text === "Small");
    expect(sm).toBeDefined();
    const [bx, by, br] = [36 + 400, 300, (13 + 6 * Math.sqrt(12)) * s + 4]; // class 5
    const [x0, y0, x1, y1] = [sm!.x, sm!.y - 12 * 0.8, sm!.x + 7 * 5, sm!.y + 3];
    expect(Math.hypot(Math.max(x0, Math.min(bx, x1)) - bx, Math.max(y0, Math.min(by, y1)) - by)).toBeGreaterThanOrEqual(br);
  });

  it("paints every scroll in view, under the fixed preview card too: paint, pick and the buttons agree", () => {
    const st = (path: string, x: number, y: number): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 2000, days: 3, degree: 1, band: 1 });
    const f: SkyFrame = { w: 1200, h: 800, fit: 0.05 };
    const cam = { x: 0, y: 0, s: 1.3 };
    const under = st("Under", 450 / 1.3, -250 / 1.3);
    const free = st("Free", -300 / 1.3, 0);
    const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [under, free] };
    const scene = skyScene(layout, [], [], null, new Map());
    // A state that still carries the card's box (round 4 left scrolls under it out): it is not a paint input now.
    const card = { x0: 1200 - 16 - 280, y0: 16, x1: 1200 - 16, y1: 16 + 260 };
    const state: SkyPaintState = Object.assign({ hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 0 }, { cover: card });
    const { ctx, out } = counter();
    paintSky(ctx, scene, cam, f, th, state, words2);
    expect(out.texts.map((t) => t.text)).toEqual(expect.arrayContaining(["Under", "Free"]));
    const p = toScreen(cam, f, under.x, under.y);
    expect(pickAt(scene, cam, f, p.x, p.y)).toMatchObject({ kind: "star", path: "Under" });
  });

  it("places the names again once a font has loaded, even with the camera still", () => {
    const st = (path: string, x: number, y: number): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 2000, days: 3, degree: 12, band: 1 });
    const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
    const cam = { x: 0, y: 0, s: 0.6 };
    const one = st("Font", 0, 0);
    const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [one] };
    const scene = skyScene(layout, [], [], null, new Map());
    const texts = () => {
      const { ctx, out } = counter();
      paintSky(ctx, scene, cam, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 0 }, words2);
      return out.texts.map((x) => x.text);
    };
    expect(texts()).toContain("FONT");
    (one as { title: string }).title = "Loaded";
    expect(texts()).toContain("FONT"); // reused while nothing changed
    fontsLoaded();
    expect(texts()).toContain("LOADED");
  });

  it("a star with a name does not flare under it", () => {
    const st = (path: string, x: number, y: number, degree: number): SkyStar => ({ path, title: path, folder: "", x, y, ang: 0, rad: 2000, days: 3, degree, band: 1 });
    const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
    const cam = { x: 0, y: 0, s: 0.6 };
    const a = st("Named", 0, 0, 12);
    const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [a] };
    const scene = skyScene(layout, [], [], null, new Map());
    const motion = skyMotion();
    const reach = () => {
      const { ctx, out } = counter();
      paintSky(ctx, scene, cam, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 1000, moving: true, ambient: false, motion }, words2);
      return { named: out.texts.some((t) => t.text === "NAMED"), r: Math.max(...out.points.filter(([x, y]) => Math.hypot(x - 400, y - 300) < 80).map(([x, y]) => Math.hypot(x - 400, y - 300))) };
    };
    const still = reach();
    expect(still.named).toBe(true);
    motion.flares.set("Named", 1000);
    const lit = reach();
    expect(lit.named).toBe(true);
    expect(lit.r).toBeCloseTo(still.r, 6);
    // The first frame its name shows in, with no placement before it: no flare either.
    const fresh = skyScene({ ...layout, stars: [st("Named", 0, 0, 12)] }, [], [], null, new Map());
    const { ctx, out } = counter();
    paintSky(ctx, fresh, cam, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 1000, moving: true, ambient: false, motion }, words2);
    expect(out.texts.some((t) => t.text === "NAMED")).toBe(true);
    expect(Math.max(...out.points.filter(([x, y]) => Math.hypot(x - 400, y - 300) < 80).map(([x, y]) => Math.hypot(x - 400, y - 300)))).toBeCloseTo(still.r, 6);
  });

  it("a ring's name beside the pointer is wholly on screen", () => {
    const now = 400 * DAY;
    const pages = Array.from({ length: 40 }, (_, i) => ({ path: `F/${i}.md`, title: `${i}`, tags: [], excerpt: "", modifiedMs: now - i * 10 * DAY }));
    const layout = skyLayout(pages, [], now);
    const scene = skyScene(layout, [], [], null, new Map());
    const [W, H] = [800, 600];
    // The Moon off the left edge; a ring of 700 px radius crosses the screen; the pointer on it near the bottom edge.
    const [cx, cy, rr, fs] = [-300, 300, 700, 12];
    const half = 0.12;
    const pa = Math.asin((H - 20 - cy) / rr);
    const X = (x: number) => x * 0.1 + cx;
    const Y = (y: number) => y * 0.1 + cy;
    const mid = ringLabelAt(scene, 1, rr, pa, half, fs, X, Y, cx, cy, W, H);
    for (let u = -1; u <= 1; u += 0.25) {
      const a = mid + u * half;
      const [x, y] = [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr];
      expect(x >= 0 && x <= W && y >= 0 && y <= H).toBe(true);
    }
    // The same spot with a wider name (a font loaded and measured it again): placed again, not the narrow name's place.
    const wide = ringLabelAt(scene, 1, rr, pa, 0.3, fs, X, Y, cx, cy, W, H);
    const fresh = ringLabelAt({ ...scene }, 1, rr, pa, 0.3, fs, X, Y, cx, cy, W, H);
    expect(fresh).not.toBeCloseTo(mid, 6);
    expect(wide).toBeCloseTo(fresh, 9);
    // A font load alone places it again too.
    fontsLoaded();
    expect(ringLabelAt(scene, 1, rr, pa, 0.3, fs, X, Y, cx, cy, W, H)).toBeCloseTo(fresh, 9);
  });
});

describe("shen-ring memory marks", () => {
  const page = star("P.md", 300, 0, 4);
  const layout: SkyLayout = { ...skyLayout([], [], 0), stars: [page] };
  const th = readSkyTheme(null);
  const mk = (path: string, extra: Partial<SkyMark>): SkyMark => ({ path, x: 300 - 110, y: 0, color: "purple", fresh: false, fading: false, stale: false, links: [page], dotted: [], ...extra });
  const paint = (m: SkyMark, st: Partial<SkyPaintState> = {}) => {
    const r = recorder();
    paintSky(r.ctx, skyScene(layout, [], [], null, new Map(), [m]), { x: 250, y: 0, s: 0.9 }, { w: 800, h: 600, fit: 0.05 }, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, ...st }, words);
    return r.calls;
  };
  it("a stale mark strokes a dashed ring", () => {
    expect(paint(mk("M/s.md", { stale: true })).some(([k, a]) => k === "setLineDash" && (a[0] as number[]).length > 0)).toBe(true);
    // A plain one: no dash but the mention lines' own.
    expect(paint(mk("M/n.md", {})).some(([k, a]) => k === "setLineDash" && (a[0] as number[]).join() === "1.5,2")).toBe(false);
  });
  it("a fading mark draws an open arc (less than a full turn)", () => {
    const arcs = paint(mk("M/f.md", { fading: true })).filter(([k]) => k === "arc").map(([, a]) => (a[4] as number) - (a[3] as number));
    expect(arcs.some((span) => span > Math.PI && span < 2 * Math.PI - 0.1)).toBe(true);
  });
  it("a fresh mark draws an orange spark; a plain one has no orange", () => {
    const orange = (c: [string, unknown[]][]) => c.some(([k, a]) => k === "fillStyle=" && a[0] === th.accent);
    expect(orange(paint(mk("M/fr.md", { fresh: true })))).toBe(true);
    expect(orange(paint(mk("M/pl.md", {})))).toBe(false);
  });
  it("a ring round a dot: one stroked arc of the ring's radius, its knot a bar facing the page", () => {
    // Linked to a page on its left, but placed beside the page on its right: the knot faces the page it sits by.
    const calls = paint(mk("M/r.md", { near: page, links: [{ x: page.x - 400, y: 0 }] }));
    // The mark at screen (346, 300), its page at (436, 300): the knot's bar is on its right.
    const ring = calls.filter(([k, a]) => k === "arc" && Math.abs((a[0] as number) - 346) < 0.01 && (a[2] as number) > 2);
    expect(ring.length).toBeGreaterThan(0);
    const bar = calls.filter(([k, a]) => (k === "moveTo" || k === "lineTo") && (a[0] as number) > 346 + 3 && (a[0] as number) < 346 + 12 && Math.abs((a[1] as number) - 300) < 6);
    expect(bar.length).toBeGreaterThanOrEqual(2);
  });
});

it("spreads memories about one page evenly; one with no page sits outside the Moon", () => {
  const p = star("P.md", 500, 0, 3);
  const at = Array.from({ length: 12 }, (_, i) => markPlace(`M/${i}.md`, p, { i, n: 12 }));
  const angles = at.map((q) => Math.atan2(q.y - p.y, q.x - p.x)).map((a) => (a < 0 ? a + 2 * Math.PI : a)).sort((a, b) => a - b);
  for (let i = 1; i < 12; i++) expect(angles[i]! - angles[i - 1]!).toBeGreaterThan(0.05);
  const lone = markPlace("M/x.md", undefined);
  expect(Math.hypot(lone.x, lone.y)).toBeGreaterThan(MOON_R);
});

describe("page stars in classes", () => {
  it("star sizes come in five classes", () => {
    expect([0, 1, 2, 3, 5, 6, 9, 10, 40].map(starClass)).toEqual([1, 2, 2, 3, 3, 4, 4, 5, 5]);
    expect(starRadius(3, 1)).toBe(starRadius(5, 1));
    expect(starRadius(10, 1)).toBe(starRadius(40, 1));
    expect(starRadius(2, 1)).toBeLessThan(starRadius(3, 1));
  });

  // One page edited today at screen (400, 300), alone, at the Stars zoom.
  const today = { ...star("T.md", 2000, 0, 0), days: 0.5 };
  const scene = skyScene({ ...skyLayout([], [], 0), stars: [today] }, [], [], null, new Map());
  const cam = { x: 2000, y: 0, s: 0.5 };
  const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
  const r = starRadius(0, 0.5);
  const rays = (calls: [string, unknown[]][]) => calls.filter(([k, a]) => k === "lineTo" && Math.abs(Math.hypot((a[0] as number) - 400, (a[1] as number) - 300) - 2.6 * r) < 0.01).length;
  const paint = (st: Partial<SkyPaintState>) => {
    const rec = recorder();
    paintSky(rec.ctx, scene, cam, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, ...st }, words);
    return rec.calls;
  };
  it("under reduced motion, a page edited today draws its rays complete on the first frame and no breathing ring", () => {
    const calls = paint({ time: 1000, moving: false, motion: skyMotion() });
    expect(rays(calls)).toBe(4);
    expect(calls.some(([k, a]) => k === "arc" && Math.abs((a[0] as number) - 400) < 0.01 && Math.abs((a[1] as number) - 300) < 0.01 && (a[2] as number) > r)).toBe(false);
  });
  it("with motion, its rays draw out once from the first frame it shows, then stay", () => {
    const motion = skyMotion();
    expect(rays(paint({ time: 1000, moving: true, motion }))).toBe(0);
    expect(rays(paint({ time: 1300, moving: true, motion }))).toBe(0);
    expect(rays(paint({ time: 1600, moving: true, motion }))).toBe(4);
    expect(rays(paint({ time: 9000, moving: true, motion }))).toBe(4);
  });
});

describe("hubs and the current page", () => {
  const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
  const cam = { x: 2000, y: 0, s: 0.5 };
  const paint = (stars: SkyStar[], st: Partial<SkyPaintState> = {}) => {
    const rec = recorder();
    paintSky(rec.ctx, skyScene({ ...skyLayout([], [], 0), stars }, [], [], null, new Map()), cam, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, ...st }, words);
    return rec;
  };
  it("letters a hub's name in tracked capitals; a Thai one as written, never tracked", () => {
    const latin = paint([star("Release plan", 2000, 0, 12)]);
    expect(latin.texts).toContain("RELEASE PLAN");
    const thai = paint([star("แผนงาน", 2000, 0, 12)]);
    expect(thai.texts).toContain("แผนงาน");
    let track = "0px";
    for (const [k, a] of thai.calls) {
      if (k === "letterSpacing=") track = String(a[0]);
      if (k === "fillText" && a[0] === "แผนงาน") expect(track).toBe("0px");
    }
  });
  it("marks the current page with four orange ticks on the axes, r + 3 to r + 7", () => {
    const th = readSkyTheme(null);
    const { calls } = paint([star("Cur.md", 2000, 0, 4)], { current: "Cur.md" });
    const r = starRadius(4, 0.5) * 1.5;
    let col = "";
    const ends: [number, number][] = [];
    for (const [k, a] of calls) {
      if (k === "strokeStyle=") col = String(a[0]);
      if (k === "lineTo" && col === th.accent) ends.push([a[0] as number, a[1] as number]);
    }
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) expect(ends.some(([x, y]) => Math.abs(x - (400 + dx! * (r + 7))) < 0.01 && Math.abs(y - (300 + dy! * (r + 7))) < 0.01)).toBe(true);
  });
});

describe("the Moon's lunar days", () => {
  const new2000 = Date.UTC(2000, 0, 6, 18, 14);
  it("knows the Moon's age in days", () => {
    expect(moonPhase(new2000 + 8.5 * 864e5).age).toBeCloseTo(8.5, 6);
  });
  it("names the day in English and the Thai way", () => {
    expect(en.board.sky.moonDay(8.5, true)).toBe("day 9");
    expect(thai.board.sky.moonDay(8.5, true)).toBe("ขึ้น 9 ค่ำ");
    expect(thai.board.sky.moonDay(17.0, false)).toBe("แรม 3 ค่ำ");
  });
  it("letters the phase and the day under the Moon, no longer the lit %", () => {
    const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
    const rec = recorder();
    paintSky(rec.ctx, skyScene({ ...skyLayout([], [], 0), stars: [] }, [], [], null, new Map()), { x: 0, y: 0, s: f.fit }, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: new2000 + 8.5 * 864e5 }, words);
    expect(rec.texts.join("")).toContain("Moon · day 9");
    expect(rec.texts.join("")).not.toContain("%");
  });
});

describe("graduated time rings", () => {
  it("ticks a ring by its unit: days of a week, days of a month, weeks of a quarter, months of a year", () => {
    expect((["today", "week", "month", "quarter", "year", "older"] as const).map(ringTicks)).toEqual([0, 7, 30, 13, 12, 0]);
  });
  it("draws the rings solid at the whole-Sky zoom, never dotted", () => {
    const DAY = 86_400_000;
    const now = 400 * DAY;
    const pages = Array.from({ length: 40 }, (_, i) => ({ path: `F/${i}.md`, title: `${i}`, tags: [], excerpt: "", modifiedMs: now - i * 10 * DAY }));
    const layout = skyLayout(pages, [], now);
    const f: SkyFrame = { w: 1200, h: 800, fit: 0.05 };
    const { ctx, out } = counter();
    paintSky(ctx, skyScene(layout, [], [], null, new Map()), { x: 0, y: 0, s: f.fit }, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now, time: 0 }, words);
    expect(out.dashes).not.toContain("1,5");
    expect(out.ringStrokes.length).toBeGreaterThan(0);
  });
});

describe("folder names in cartouches", () => {
  const DAY = 86_400_000;
  const now = 400 * DAY;
  const pages = Array.from({ length: 12 }, (_, i) => ({ path: `งานเขียน/${i}.md`, title: `${i}`, tags: [], excerpt: "", modifiedMs: now - i * 20 * DAY }));
  const layout = skyLayout(pages, [], now);
  const f: SkyFrame = { w: 1200, h: 900, fit: 0.05 };
  const s = 0.08;
  const rec = recorder();
  paintSky(rec.ctx, skyScene(layout, [], [], null, new Map()), { x: 0, y: 0, s }, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now, time: 0 }, words);
  const [cx, cy, R] = [600, 450, ((SKY.BAND0 + SKY.BAND1) / 2) * s];
  const arcs = rec.calls.filter(([k]) => k === "arc").map(([, a]) => ({ x: a[0] as number, y: a[1] as number, r: a[2] as number, a0: a[3] as number, a1: a[4] as number }));

  it("letters a Thai folder's name as written, never tracked", () => {
    expect(rec.texts.join("")).toContain("งานเขียน");
    let track = "0px";
    for (const [k, a] of rec.calls) {
      if (k === "letterSpacing=") track = String(a[0]);
      if (k === "fillText" && /[\u0E00-\u0E7F]/.test(String(a[0]))) expect(track).toBe("0px");
    }
  });
  it("frames the name with two hairlines along the band, one each side of it, joined by half-circle caps", () => {
    const band = (SKY.BAND1 - SKY.BAND0) * s;
    const lines = arcs.filter((a) => Math.abs(a.x - cx) < 0.01 && Math.abs(a.y - cy) < 0.01 && Math.abs(a.r - R) > 1 && Math.abs(a.r - R) < band * 0.45);
    expect(lines.length).toBe(2);
    const rc = Math.abs(lines[0]!.r - R);
    expect(Math.abs(lines[1]!.r - R)).toBeCloseTo(rc, 6);
    expect(lines[0]!.r + lines[1]!.r).toBeCloseTo(2 * R, 6);
    // Both span the folder's middle angle.
    const am = layout.folders[0]!.am;
    for (const l of lines) {
      const [lo, hi] = [Math.min(l.a0, l.a1), Math.max(l.a0, l.a1)];
      expect([am, am + 2 * Math.PI, am - 2 * Math.PI].some((x) => x > lo && x < hi)).toBe(true);
    }
    const caps = arcs.filter((a) => Math.abs(a.r - rc) < 0.01 && Math.abs(Math.abs(a.a1 - a.a0) - Math.PI) < 0.01);
    expect(caps.length).toBe(2);
  });
});

describe("the far sky in stipple", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });
  it("with no constellation hovered, draws no texture of the constellations' glows", async () => {
    // Offscreen canvases that work: a recorder for a context, image data the size asked.
    const canvas = () => {
      const c = { width: 0, height: 0, getContext: () => ctx2d() };
      return c;
    };
    const ctx2d = () => {
      const r = recorder();
      Object.assign(r.ctx, { createImageData: (w: number, h: number) => ({ data: new Uint8ClampedArray(w * h * 4) }), getImageData: () => null });
      return r.ctx;
    };
    vi.stubGlobal("document", { createElement: canvas });
    vi.resetModules();
    const draw = await import("../src/board/sky-draw.ts");
    const pages = Array.from({ length: 60 }, (_, i) => ({ path: `F${i % 3}/${i}.md`, title: `${i}`, tags: [], excerpt: "", modifiedMs: 400 * 864e5 - i * 3 * 864e5 }));
    const links = pages.slice(1).map((p) => ({ from: p.path, to: pages[(Number(p.title) % 3)]!.path }));
    const layout = skyLayout(pages, links, 400 * 864e5);
    const scene = draw.skyScene(layout, [], links, null, new Map());
    expect(scene.clouds.length).toBeGreaterThan(0);
    const f: SkyFrame = { w: 1200, h: 800, fit: 0.05 };
    for (const night of [false, true]) {
      const th = { ...draw.readSkyTheme(null), night };
      const rec = recorder();
      draw.paintSky(rec.ctx, scene, { x: 0, y: 0, s: f.fit }, f, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 0 }, words);
      const sizes = rec.calls.filter(([k]) => k === "drawImage").map(([, a]) => (a[0] as { width: number }).width);
      expect(sizes).toContain(draw.DEEP_PX);
      // The far sky, the dust tile, the Moon's face, the stars' sprites and glows: never a texture of the glows (1024 px).
      expect(sizes).not.toContain(1024);
    }
  });
});

describe("links as engraved strokes", () => {
  it("stops a link 2 px short of each star", () => {
    expect(trimSegment(0, 0, 100, 0, 3, 5)).toEqual([5, 0, 93, 0]);
    expect(trimSegment(0, 0, 6, 0, 3, 3)).toBeNull();
  });
  it("dashes the current page's links that cross folders, not those within its folder", () => {
    const a = { ...star("A/1.md", 2000, 0, 2), folder: "A" };
    const b = { ...star("A/2.md", 2100, 50, 2), folder: "A" };
    const c = { ...star("B/3.md", 1900, -80, 2), folder: "B" };
    const links = [{ from: a.path, to: b.path }, { from: a.path, to: c.path }];
    const scene = skyScene({ ...skyLayout([], [], 0), stars: [a, b, c] }, [], links, null, new Map());
    const dashes = (current: string) => {
      const rec = recorder();
      paintSky(rec.ctx, scene, { x: 2000, y: 0, s: 0.5 }, { w: 800, h: 600, fit: 0.05 }, readSkyTheme(null), { hover: null, current, hoverFolder: null, intro: 1, now: 0 }, words);
      return rec.calls.filter(([k]) => k === "setLineDash").map(([, x]) => (x[0] as number[]).join());
    };
    expect(dashes("A/1.md")).toContain("2,3");
    expect(dashes("A/2.md")).not.toContain("2,3");
  });
});

describe("ostraca in two inks", () => {
  const a = { ...star("G/Plan.md", 0, 0, 3), folder: "G" };
  const scene = skyScene({ ...skyLayout([], [], 0), stars: [a] }, [{ path: a.path, excerpt: "A line", tags: ["plan", "q1"], color: "green" }], [], null, new Map([["G", "green"]]));
  const th = readSkyTheme(null);
  const paint = (current: string | null) => {
    const rec = recorder();
    paintSky(rec.ctx, scene, { x: 0, y: 0, s: 1.3 }, { w: 1200, h: 800, fit: 0.05 }, th, { hover: null, current, hoverFolder: null, intro: 1, now: 0 }, words);
    let [fill, stroke] = ["", ""];
    const tagInk: string[] = [];
    const strokes: string[] = [];
    const fills: string[] = [];
    // Only the flake's own calls: from its turn to the restore after its link count (the today ring is orange too).
    const from = rec.calls.findIndex(([k, x]) => k === "rotate" && x[0] === flakeOf(a.path, a.days).turn);
    const count = rec.calls.findIndex(([k, x]) => k === "fillText" && x[0] === "3 links");
    const to = rec.calls.findIndex(([k], i) => i > count && k === "restore");
    expect(from).toBeGreaterThan(-1);
    for (const [k, x] of rec.calls.slice(from, to)) {
      if (k === "fillStyle=") fill = String(x[0]);
      if (k === "strokeStyle=") stroke = String(x[0]);
      if (k === "fillText" && x[0] === "#plan") tagInk.push(fill);
      if (k === "stroke") strokes.push(stroke);
      if (k === "fill" || k === "fillText" || k === "fillRect") fills.push(fill);
    }
    return { tagInk, strokes, fills, texts: rec.texts, roundRects: rec.calls.filter(([k]) => k === "roundRect").length };
  };
  it("the lit scroll's only orange is its tick; tags stay in the folder's colour, with no chips and no rods", () => {
    const lit = paint(a.path);
    expect(lit.strokes.filter((c) => c === th.accent)).toHaveLength(1);
    expect(lit.fills).not.toContain(th.accent);
    expect(lit.tagInk).toEqual([th.star.green]);
    expect(lit.roundRects).toBe(0);
  });
  it("a scroll that is not lit ticks in its folder's colour and has no orange at all", () => {
    const plain = paint(null);
    expect(plain.strokes).toContain(th.star.green);
    expect([...plain.strokes, ...plain.fills]).not.toContain(th.accent);
    expect(plain.tagInk).toEqual([th.star.green]);
  });
  it("shows one tag, as the spec's foot has it", () => {
    expect(paint(null).texts).not.toContain("#q1");
  });
  it("the stone's thickness is one solid slab: every edge joined to its back, not stepped copies of the outline", () => {
    const rec = recorder();
    paintSky(rec.ctx, scene, { x: 0, y: 0, s: 1.3 }, { w: 1200, h: 800, fit: 0.05 }, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0 }, words);
    const fl = flakeOf(a.path, a.days);
    const near = (x: unknown, v: number) => Math.abs(Number(x) - v) < 1e-9;
    const at = (k: string, x: number, y: number) => rec.calls.some(([c, v]) => c === k && near(v[0], x) && near(v[1], y));
    // Each point of the face meets its back corner (3.2, 4.4) down and to the right.
    for (const [x, y] of fl.pts) expect(at("lineTo", x + 3.2, y + 4.4) || at("moveTo", x + 3.2, y + 4.4)).toBe(true);
    // No outline is redrawn a quarter or a half of the way back.
    const [x0, y0] = fl.pts[0]!;
    expect(at("moveTo", x0 + 0.8, y0 + 1.1) || at("moveTo", x0 + 1.6, y0 + 2.2)).toBe(false);
  });
  it("an overlong Thai word on the title's first line breaks between graphemes, inside the text area (review I5)", () => {
    const long = { ...star("G/Long.md", 0, 0, 3), title: "ฅ".repeat(60) };
    const sc = skyScene({ ...skyLayout([], [], 0), stars: [long] }, [], [], null, new Map());
    const rec = recorder();
    paintSky(rec.ctx, sc, { x: 0, y: 0, s: 1.3 }, { w: 1200, h: 800, fit: 0.05 }, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0 }, words);
    const lines = rec.texts.filter((t) => t.startsWith("ฅ"));
    expect(lines.length).toBe(2);
    // The recorder measures 7 px a character; the title's measure is FLAKE_TEXT less the tick's 16.
    for (const l of lines) expect(7 * l.length).toBeLessThanOrEqual(FLAKE_TEXT.x1 - FLAKE_TEXT.x0 - 16);
  });

  it("the excerpt keeps to two lines, even on the biggest flake, so it never runs into the foot", () => {
    const big = { ...star("G/Big.md", 0, 0, 40), title: "A title long enough to take two lines here" };
    const excerpt = Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ");
    const sc = skyScene({ ...skyLayout([], [], 0), stars: [big] }, [{ path: big.path, excerpt, tags: [], color: null }], [], null, new Map());
    const rec = recorder();
    paintSky(rec.ctx, sc, { x: 0, y: 0, s: 1.3 }, { w: 1200, h: 800, fit: 0.05 }, th, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0 }, words);
    expect(rec.texts.filter((t) => t.startsWith("word")).length).toBe(2);
  });

  it("old ink stays readable: at least 4.5:1 on its aged face, title and excerpt alike", () => {
    const rgbaOf = (c: string) => {
      const m = /rgba?\(([\d.]+),([\d.]+),([\d.]+)(?:,([\d.]+))?\)/.exec(c.replace(/\s/g, ""));
      if (m) return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
      const h = c.replace("#", "");
      return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16)).concat(1);
    };
    const lum = (rgb: number[]) => {
      const [r, g, b] = rgb.map((v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
    };
    const contrast = (ink: string, face: string) => {
      const [fr, fg, fb] = rgbaOf(face);
      const [r, g, b, al] = rgbaOf(ink);
      const over = [r! * al! + fr! * (1 - al!), g! * al! + fg! * (1 - al!), b! * al! + fb! * (1 - al!)];
      const [x, y] = [lum(over), lum([fr!, fg!, fb!])];
      return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
    };
    for (let tint = 0; tint < 7; tint++)
      for (const wear of [0, 0.5, 1]) {
        // Against the face as the grain's soft mottles darken it at their densest, not the flat tint (review I6).
        expect(contrast(agedInk(wear), grainedFace(tint, wear))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(agedInk(wear, true), grainedFace(tint, wear))).toBeGreaterThanOrEqual(4.5);
      }
  });
});

describe("layers and light", () => {
  it("depth shifts by z × 4 px per unit of drift", () => {
    expect(DRIFT).toBe(4);
    expect(depthShift(1, { x: 1, y: -0.5 })).toEqual([4, -2]);
    expect(depthShift(0, { x: 1, y: 1 })).toEqual([0, 0]);
  });

  const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
  const cam = { x: 2000, y: 0, s: 0.15 };
  const hub = star("Hub.md", 2000, 0, 12);
  const scene = skyScene({ ...skyLayout([], [], 0), stars: [hub] }, [], [], null, new Map());

  it("a click lands on a star where it is drawn while the sky drifts", () => {
    const drift = { x: 1, y: 0 };
    // Class 5 sits at depth 1: drawn 4 px right of its place.
    expect(pickAt(scene, cam, f, 404, 300, null, drift)).toEqual({ kind: "star", path: "Hub.md" });
    // 12 px left of where it is drawn (8 px left of its place, which would hit without the drift): no star.
    expect(starRadius(12, cam.s) + 5).toBeLessThan(12);
    expect(pickAt(scene, cam, f, 392, 300, null, drift)).toBeNull();
    expect(pickAt(scene, cam, f, 392, 300)).toEqual({ kind: "star", path: "Hub.md" });
    // And it is painted there: its points centred on (404, 300). The pointer at the right edge holds the drift at 1.
    const motion = skyMotion();
    motion.drift = { ...drift };
    const rec = recorder();
    paintSky(rec.ctx, scene, cam, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time: 0, moving: true, ambient: true, pointer: { x: 800, y: 300 }, motion }, words);
    const r = starRadius(12, cam.s);
    const tips = rec.calls.filter(([k, a]) => k === "lineTo" && Math.abs(Math.hypot((a[0] as number) - 404, (a[1] as number) - 300) - r) < 0.01);
    expect(tips.length).toBeGreaterThanOrEqual(4);
  });

  it("drift stays 0 without motion, and eases back to 0 when the pointer leaves", () => {
    const frame = (motion: ReturnType<typeof skyMotion>, pointer: { x: number; y: number } | null, moving: boolean, time: number) =>
      paintSky(recorder().ctx, scene, cam, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now: 0, time, moving, pointer, motion }, words);
    const still = skyMotion();
    for (let i = 0; i < 20; i++) frame(still, { x: 800, y: 300 }, false, i * 33);
    expect(still.drift).toEqual({ x: 0, y: 0 });
    const m = skyMotion();
    for (let i = 0; i < 30; i++) frame(m, { x: 800, y: 300 }, true, i * 33);
    expect(m.drift.x).toBeGreaterThan(0.5);
    for (let i = 30; i < 90; i++) frame(m, null, true, i * 33);
    expect(Math.abs(m.drift.x)).toBeLessThan(0.05);
    // Motion turned off mid-drift: it is 0 at once.
    for (let i = 0; i < 30; i++) frame(m, { x: 800, y: 300 }, true, i * 33);
    frame(m, { x: 800, y: 300 }, false, 9999);
    expect(m.drift).toEqual({ x: 0, y: 0 });
  });

  it("by day, shadows are warm ink, not black; at night black", () => {
    const three = star("Three.md", 2000, 0, 4);
    const sc = skyScene({ ...skyLayout([], [], 0), stars: [three] }, [], [], null, new Map());
    const fills = (night: boolean) => {
      const rec = recorder();
      paintSky(rec.ctx, sc, { x: 2000, y: 0, s: 0.5 }, f, { ...readSkyTheme(null), night }, { hover: null, current: null, hoverFolder: null, intro: 1, now: 0 }, words);
      return rec.calls.filter(([k]) => k === "fillStyle=").map(([, a]) => String(a[0]));
    };
    expect(fills(false).some((c) => c.startsWith("rgba(61,56,48,"))).toBe(true);
    expect(fills(false).some((c) => c.startsWith("rgba(0,0,0,.5"))).toBe(false);
    expect(fills(true).some((c) => c.startsWith("rgba(0,0,0,.5"))).toBe(true);
  });
});

describe("the second review's fixes", () => {
  const f: SkyFrame = { w: 800, h: 600, fit: 0.05 };
  const mk = (path: string, x: number, y: number): SkyMark => ({ path, x, y, color: "purple", fresh: false, fading: false, stale: false, links: [], dotted: [] });

  it("a click on a memory's centre opens that memory, not a neighbour within reach", () => {
    // At scale 0.05, 129.4 world units are 6.47 px: inside each other's 10 px reach.
    const scene = skyScene({ ...skyLayout([], [], 0), stars: [] }, [], [], null, new Map(), [mk("M/a.md", 2000, 0), mk("M/b.md", 2129.4, 0)]);
    const cam = { x: 2000, y: 0, s: 0.05 };
    expect(pickAt(scene, cam, f, 406.47, 300)).toEqual({ kind: "memory", path: "M/b.md" });
    expect(pickAt(scene, cam, f, 400, 300)).toEqual({ kind: "memory", path: "M/a.md" });
  });

  it("a click on the current star's painted point opens it, not the nearer-centred neighbour", () => {
    const a = star("A.md", 0, 0, 12);
    const b = star("B.md", 37.5, 0, 0);
    const scene = skyScene({ ...skyLayout([], [], 0), stars: [a, b] }, [], [], null, new Map());
    // A at (400, 300), B at (430, 300): (416, 300) is 16 px from A, inside its painted point, and 14 px from B.
    expect(pickAt(scene, { x: 0, y: 0, s: 0.8 }, f, 416, 300, "A.md")).toEqual({ kind: "star", path: "A.md" });
  });

  it("a scroll fading in is clickable on its paper", () => {
    const p = star("P.md", 0, 0, 0);
    const scene = skyScene({ ...skyLayout([], [], 0), stars: [p] }, [], [], null, new Map());
    const s = 0.94;
    const b = scrollBox(0, 400, 300, s);
    // On the paper near its top-left, in from any chipped corner.
    expect(pickAt(scene, { x: 0, y: 0, s }, f, b.x0 + 0.2 * (b.x1 - b.x0), b.y0 + 0.2 * (b.y1 - b.y0))).toEqual({ kind: "star", path: "P.md" });
  });

  it("a draw-on cut short by a blur shows complete and never replays, even after a filter hides its page", () => {
    const today = { ...star("T.md", 0, 0, 4), days: 0.5 };
    const shown = skyScene({ ...skyLayout([], [], 0), stars: [today] }, [], [], null, new Map());
    const hidden = skyScene({ ...skyLayout([], [], 0), stars: [] }, [], [], null, new Map());
    const motion = skyMotion();
    const now = Date.UTC(2026, 11, 16, 12);
    const frame = (scene: typeof shown, time: number, ambient: boolean) =>
      paintSky(recorder().ctx, scene, { x: 0, y: 0, s: 0.5 }, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now, time, moving: true, ambient, motion }, words);
    frame(shown, 100, true);
    const key = [...motion.since.keys()].find((k) => k.startsWith("ray:T.md"))!;
    expect(motion.since.get(key)!.at).toBe(100);
    frame(shown, 200, false);
    expect(motion.since.get(key)!.at).toBe(-Infinity);
    frame(hidden, 300, true);
    frame(shown, 400, true);
    expect(motion.since.get(key)!.at).toBe(-Infinity);
  });

  it("motion stopping mid draw-on finishes it, even for a page that frame does not draw", () => {
    const today = { ...star("T.md", 0, 0, 4), days: 0.5 };
    const shown = skyScene({ ...skyLayout([], [], 0), stars: [today] }, [], [], null, new Map());
    const hidden = skyScene({ ...skyLayout([], [], 0), stars: [] }, [], [], null, new Map());
    const motion = skyMotion();
    const now = Date.UTC(2026, 11, 16, 12);
    const frame = (scene: typeof shown, time: number, ambient: boolean) =>
      paintSky(recorder().ctx, scene, { x: 0, y: 0, s: 0.5 }, f, readSkyTheme(null), { hover: null, current: "T.md", hoverFolder: null, intro: 1, now, time, moving: true, ambient, motion }, words);
    frame(shown, 100, true);
    // Begun, not done: the ray drawing out and the reticle growing.
    expect([...motion.since.values()].map((e) => e.at)).toEqual([100]);
    expect(motion.focusAt).toBe(100);
    frame(hidden, 150, false);
    expect([...motion.since.values()].map((e) => e.at)).toEqual([-Infinity]);
    // Shown whole: far longer ago than the reticle's 500 ms.
    expect(150 - motion.focusAt).toBeGreaterThanOrEqual(1e4);
  });

  it("a tab hidden mid draw-on, with no frame after, finishes it too", () => {
    const today = { ...star("T.md", 0, 0, 4), days: 0.5 };
    const scene = skyScene({ ...skyLayout([], [], 0), stars: [today] }, [], [], null, new Map());
    const motion = skyMotion();
    paintSky(recorder().ctx, scene, { x: 0, y: 0, s: 0.5 }, f, readSkyTheme(null), { hover: null, current: "T.md", hoverFolder: null, intro: 1, now: Date.UTC(2026, 11, 16, 12), time: 100, moving: true, ambient: true, motion }, words);
    settleMotion(motion);
    expect([...motion.since.values()].map((e) => e.at)).toEqual([-Infinity]);
    expect(motion.focusAt).toBe(-1e9);
  });

  it("a page edited today keeps one ray timer all day, however often the scene is rebuilt", () => {
    // Off UTC, so a day key worked out from the shrinking `days` would cross a UTC midnight during the day.
    const tz = process.env.TZ;
    process.env.TZ = "Asia/Bangkok";
    try {
      const motion = skyMotion();
      for (const [hour, min] of [[0, 30], [23, 30]] as const) {
        const now = new Date(2026, 11, 16, hour, min).getTime();
        const p = { ...star("T.md", 0, 0, 4), days: daysSince(new Date(2026, 11, 16, 0, 10).getTime(), now) };
        const scene = skyScene({ ...skyLayout([], [], 0), stars: [p] }, [], [], null, new Map());
        paintSky(recorder().ctx, scene, { x: 0, y: 0, s: 0.5 }, f, readSkyTheme(null), { hover: null, current: null, hoverFolder: null, intro: 1, now, time: hour, moving: true, ambient: true, motion }, words);
      }
      expect([...motion.since.keys()].filter((k) => k.startsWith("ray:T.md"))).toHaveLength(1);
    } finally {
      if (tz === undefined) delete process.env.TZ;
      else process.env.TZ = tz;
    }
  });

  it("a fresh memory's spark is clickable over the scroll beneath it", () => {
    const p = star("P.md", 0, 0, 0);
    const scene = skyScene({ ...skyLayout([], [], 0), stars: [p] }, [], [], null, new Map(), [{ ...mk("M/f.md", 0, 0), fresh: true }]);
    const cam = { x: 0, y: 0, s: 0.94 };
    // At 0.94 the spark sits 7 px right of the mark's centre (toward the Moon, here straight right); the scroll's paper is under it too.
    expect(pickAt(scene, cam, f, 409, 300)).toEqual({ kind: "memory", path: "M/f.md" });
    // Not fresh, or on the side with no spark: the scroll.
    const plain = skyScene({ ...skyLayout([], [], 0), stars: [p] }, [], [], null, new Map(), [mk("M/f.md", 0, 0)]);
    expect(pickAt(plain, cam, f, 409, 300)).not.toEqual({ kind: "memory", path: "M/f.md" });
    expect(pickAt(scene, cam, f, 391, 300)).not.toEqual({ kind: "memory", path: "M/f.md" });
  });

  it("a fresh memory's spark is picked on the side facing its page", () => {
    const p = star("P.md", 0, 0, 0);
    const up = star("U.md", 0, -400, 0);
    const scene = skyScene({ ...skyLayout([], [], 0), stars: [p, up] }, [], [], null, new Map(), [{ ...mk("M/f.md", 0, 0), fresh: true, near: up }]);
    const cam = { x: 0, y: 0, s: 0.94 };
    expect(pickAt(scene, cam, f, 400, 291)).toEqual({ kind: "memory", path: "M/f.md" });
    expect(pickAt(scene, cam, f, 409, 300)).not.toEqual({ kind: "memory", path: "M/f.md" });
  });

  it("English never names a day the 29-tick dial does not have", () => {
    expect(en.board.sky.moonDay(29.5, false)).toBe("day 29");
    expect(en.board.sky.moonDay(0, true)).toBe("day 1");
  });

  it("a memory is nudged off a star that sits where it would go, the same way every time", () => {
    const p = star("P.md", 0, 0, 3);
    const spot = markPlace("M/a.md", p);
    const q = star("Q.md", spot.x, spot.y, 0);
    const placed = placeMarks([{ path: "M/a.md", near: p }], [p, q]);
    expect(Math.hypot(placed[0]!.x - q.x, placed[0]!.y - q.y)).toBeGreaterThanOrEqual(starRadius(0, 1) * 1.5 + MARK_CLEAR);
    expect(placeMarks([{ path: "M/a.md", near: p }], [p, q])).toEqual(placed);
  });

  it("a crowd nudged round a star never lands one ring on another", () => {
    const p = star("P.md", 0, 0, 3);
    const items = Array.from({ length: 5 }, (_, i) => ({ path: `M/${i}.md`, near: p, slot: { i, n: 5 } }));
    // A small star right where the third ring would go pushes it along the arc, toward its neighbours.
    const spot = markPlace("M/2.md", p, { i: 2, n: 5 });
    const placed = placeMarks(items, [p, star("Q.md", spot.x, spot.y, 0)]);
    for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) expect(Math.hypot(placed[i]!.x - placed[j]!.x, placed[i]!.y - placed[j]!.y)).toBeGreaterThanOrEqual(MARK_APART);
  });
});
