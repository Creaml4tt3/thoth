// Thoth's Sky at 10,000 pages (ADR-0066, release gate 5): the layout, the scene, one frame at each zoom level and the
// DOM layer's pick of buttons stay within a budget. The 2D context is a recording stub (every call a no-op, text 7 px a
// character), so this measures the JS work of a frame only, not the browser's paint or React's reconciling of the
// buttons; tests/e2e/sky-bench.e2e.ts measures real frames in Chromium.
import { describe, expect, it } from "vitest";
import { en } from "../src/strings/en.ts";
import { fitScale, paintSky, pickAt, rankStars, readSkyTheme, skyScene, starsInView, type SkyCamera, type SkyFrame, type SkyWords } from "../src/board/sky-draw.ts";
import { levelOf, levelScale, skyLayout, type SkyLevel, type SkyPageInput } from "../src/board/sky-model.ts";

const NOW = new Date(2026, 11, 15, 12).getTime();
const DAY = 86_400_000;
// Measured on a 2024 laptop: Sky about 5 ms, Stars and Scrolls about 3 ms when idle, about 13 ms with the whole test
// suite running beside it. The budgets leave about 3x over that for shared CI runners, and still fail if a frame starts
// doing per-page work it should not.
const BUDGET: Record<SkyLevel, number> = { sky: 60, stars: 40, scrolls: 40 };

function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A 2D context that does nothing and counts the calls. */
function stubContext() {
  let calls = 0;
  const gradient = { addColorStop() {} };
  const methods: Record<string, (...a: unknown[]) => unknown> = {
    measureText: (text) => ({ width: 7 * String(text).length }),
    createLinearGradient: () => gradient,
    createRadialGradient: () => gradient,
    createPattern: () => ({}),
  };
  const state: Record<string | symbol, unknown> = {};
  const ctx = new Proxy(state, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key !== "string") return undefined;
      const m = methods[key];
      return (...a: unknown[]) => (calls++, m?.(...a));
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls: () => calls };
}

describe("the Sky at 10,000 pages", () => {
  it("lays out, builds the scene and paints each zoom level within budget", () => {
    const r = mulberry32(20261215);
    const folders = Array.from({ length: 12 }, (_, i) => `F${i}`);
    const pages: SkyPageInput[] = Array.from({ length: 10_000 }, (_, i) => ({
      path: `${folders[i % 12]}/Page ${i}.md`,
      title: `Page ${i}`,
      tags: i % 4 ? [] : ["work", "draft"].slice(0, 1 + (i % 2)),
      excerpt: `The first line of page ${i}, a sentence long enough to wrap on a scroll.`,
      modifiedMs: NOW - r() * 3 * 365 * DAY,
    }));
    const links = pages.flatMap((p, i) => [
      { from: p.path, to: pages[Math.floor(r() * pages.length)]!.path },
      { from: p.path, to: pages[(i + 1) % pages.length]!.path },
    ]);
    const colors = ["blue", "green", "orange", "purple", "red", "yellow", "brown", "gray"];
    const folderColor = new Map(folders.map((f, i) => [f, colors[i % colors.length]!] as const));
    const withColor = pages.map((p) => ({ path: p.path, excerpt: p.excerpt, tags: p.tags, color: folderColor.get(p.path.slice(0, p.path.indexOf("/")))! }));
    const t = en.board.sky;
    const words: SkyWords = { rings: t.rings, today: t.rings.today, phases: t.phases, moonDay: t.moonDay, pages: t.pages, top: t.top, links: t.links };
    const theme = readSkyTheme(null);

    skyLayout(pages.slice(0, 500), links, NOW); // warm the JIT so the number is the layout's, not the compiler's
    let t0 = performance.now();
    const layout = skyLayout(pages, links, NOW);
    const layoutMs = performance.now() - t0;
    t0 = performance.now();
    const scene = skyScene(layout, withColor, links, null, folderColor);
    const sceneMs = performance.now() - t0;
    expect(scene.stars).toHaveLength(10_000);

    const f: SkyFrame = { w: 1440, h: 900, fit: fitScale(1440, 900) };
    const busiest = [...scene.stars].sort((a, b) => b.degree - a.degree)[0]!;
    // Stars and Scrolls are measured around a few places, the busiest by the Moon first; the slowest counts.
    const spots = [{ x: 0, y: 0 }, ...Array.from({ length: 4 }, () => scene.stars[Math.floor(r() * scene.stars.length)]!)];
    const out: string[] = [];
    for (const level of ["sky", "stars", "scrolls"] as const) {
      const s = levelScale(level, f.fit);
      const cams: SkyCamera[] = level === "sky" ? [{ x: 0, y: 0, s }] : spots.map((p) => ({ x: p.x, y: p.y, s }));
      let worst = 0;
      let calls = 0;
      for (const cam of cams) {
        expect(levelOf(cam.s, f.fit)).toBe(level);
        const { ctx, calls: count } = stubContext();
        const frame = () => paintSky(ctx, scene, cam, f, theme, { hover: null, current: busiest.path, hoverFolder: null, intro: 1, now: NOW }, words);
        frame(); // the first frame fills the label and wrap caches
        const times = Array.from({ length: 5 }, () => {
          const a = performance.now();
          frame();
          return performance.now() - a;
        }).sort((a, b) => a - b);
        worst = Math.max(worst, times[2]!);
        calls = Math.max(calls, count() / 6);
      }
      out.push(`${level} ${worst.toFixed(1)} ms (${Math.round(calls)} calls)`);
      expect(worst).toBeLessThan(BUDGET[level]);
    }
    // The DOM layer's pick per frame (SkyView's buttons): one walk over the ranked stars at each level.
    t0 = performance.now();
    const ranked = rankStars(scene.stars);
    const rankMs = performance.now() - t0;
    const keep = new Set([busiest.path]);
    let pickMs = 0;
    for (const level of ["sky", "stars", "scrolls"] as const) {
      const cam = { x: spots[1]!.x, y: spots[1]!.y, s: levelScale(level, f.fit) };
      starsInView(ranked, cam, f, keep, 400); // warm
      const times = Array.from({ length: 5 }, () => {
        const a = performance.now();
        const { kept } = starsInView(ranked, cam, f, keep, 400);
        expect(kept.length).toBeLessThanOrEqual(400);
        expect(kept[0]!.star.path).toBe(busiest.path);
        return performance.now() - a;
      }).sort((a, b) => a - b);
      pickMs = Math.max(pickMs, times[2]!);
    }
    out.push(`DOM layer pick ${pickMs.toFixed(1)} ms (ranking once per scene ${rankMs.toFixed(1)} ms)`);
    // Pointer hit testing (every pointermove and click): 200 points at each level, the slowest level's median.
    let hitMs = 0;
    for (const level of ["sky", "stars", "scrolls"] as const) {
      const cam = { x: spots[1]!.x, y: spots[1]!.y, s: levelScale(level, f.fit) };
      const points = Array.from({ length: 200 }, () => [r() * f.w, r() * f.h] as const);
      for (const [x, y] of points.slice(0, 20)) pickAt(scene, cam, f, x, y, busiest.path); // warm
      const times = points.map(([x, y]) => {
        const a = performance.now();
        pickAt(scene, cam, f, x, y, busiest.path);
        return performance.now() - a;
      }).sort((a, b) => a - b);
      hitMs = Math.max(hitMs, times[100]!);
    }
    out.push(`pointer hit test ${hitMs.toFixed(2)} ms`);
    // Measured about 0.5 ms on a busy machine; a pointermove must stay well inside a frame.
    expect(hitMs).toBeLessThan(4);
    expect(pickMs).toBeLessThan(10);
    expect(rankMs).toBeLessThan(100);
    console.log(`[sky-bench] 10k pages: layout ${Math.round(layoutMs)} ms, scene ${Math.round(sceneMs)} ms; frame at 1440x900 (median of 5, slowest place): ${out.join(", ")}`);
    expect(layoutMs).toBeLessThan(1500);
    expect(sceneMs).toBeLessThan(300);
  });

  it("builds the scene for 10,000 pages in 10,000 folders within budget (no per-folder pass over every star)", () => {
    const r = mulberry32(7);
    const pages: SkyPageInput[] = Array.from({ length: 10_000 }, (_, i) => ({ path: `Folder ${i}/Page ${i}.md`, title: `Page ${i}`, tags: [], excerpt: "", modifiedMs: NOW - r() * 365 * DAY }));
    const links = pages.map((p, i) => ({ from: p.path, to: pages[(i * 7919) % pages.length]!.path }));
    const withColor = pages.map((p) => ({ path: p.path, excerpt: p.excerpt, tags: p.tags, color: null }));
    const layout = skyLayout(pages, links, NOW);
    expect(layout.folders).toHaveLength(10_000);
    skyScene(layout, withColor.slice(0, 500), links.slice(0, 500), null, new Map()); // warm
    const t0 = performance.now();
    const scene = skyScene(layout, withColor, links, null, new Map());
    const sceneMs = performance.now() - t0;
    console.log(`[sky-bench] 10k pages in 10k folders: scene ${Math.round(sceneMs)} ms`);
    expect(scene.stars).toHaveLength(10_000);
    // A pass over every star per folder took about 490 ms; one grouping pass measured 74 ms on a busy shared machine.
    expect(sceneMs).toBeLessThan(150);
  });
});
