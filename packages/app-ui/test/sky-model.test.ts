// Thoth's Sky layout (ADR-0066): deterministic, time as distance, stable folder places, filters, search, 10k budget.
import { describe, expect, it } from "vitest";
import { daysSince, editedAgo, levelOf, levelScale, nearestInDirection, radiusOf, SKY, skyFilter, skyLayout, skySearch, topFolder, type SkyLayout, type SkyPageInput } from "../src/board/sky-model.ts";

const NOW = new Date(2026, 11, 15, 12).getTime();
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const page = (path: string, daysAgo: number, over: Partial<SkyPageInput> = {}): SkyPageInput => ({
  path,
  title: path.replace(/^.*\//, "").replace(/\.md$/, ""),
  tags: [],
  excerpt: "",
  modifiedMs: NOW - daysAgo * DAY,
  ...over,
});
function mulberry32(a: number) {
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
/** `count` pages in each folder, ages spread over `spanDays`. */
function space(folders: readonly string[], count: number, spanDays = 200, seed = 7): SkyPageInput[] {
  const r = mulberry32(seed);
  return folders.flatMap((f) => Array.from({ length: count }, (_, i) => page(`${f}/p${i}.md`, r() * spanDays)));
}
const folderOf = (l: SkyLayout, name: string) => l.folders.find((f) => f.name === name)!;
const turn = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const BANDS = [0, 1, 7, 30, 90, 365, Infinity];

describe("skyLayout", () => {
  it("gives the same sky for the same pages, in any order", () => {
    const pages = space(["Journal", "Projects", "Ideas"], 60);
    const links = pages.slice(1).map((p, i) => ({ from: pages[i]!.path, to: p.path }));
    const a = skyLayout(pages, links, NOW);
    expect(skyLayout(pages, links, NOW)).toEqual(a);
    expect(skyLayout([...pages].reverse(), links, NOW)).toEqual(a);
    expect(a.stars).toHaveLength(180);
    expect(a.stars.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y))).toBe(true);
  });

  it("puts recent pages nearer the Moon, today's inside the week ring, and never moves a star across a ring", () => {
    const pages = [...space(["A", "B"], 150, 900), page("A/today.md", 0, { modifiedMs: NOW - 2 * HOUR }), page("A/old.md", 600)];
    const l = skyLayout(pages, [], NOW);
    const at = (p: string) => l.stars.find((s) => s.path === p)!;
    expect(at("A/today.md").rad).toBeLessThan(at("A/old.md").rad);
    expect(at("A/today.md").band).toBe(0);
    expect(at("A/today.md").rad).toBeLessThan(l.rings.find((r) => r.key === "week")!.radius);
    expect(at("A/old.md").band).toBe(5);
    for (const s of l.stars) {
      expect(s.days >= BANDS[s.band]! && s.days < BANDS[s.band + 1]!).toBe(true);
      expect(s.rad).toBeGreaterThanOrEqual(s.band ? radiusOf(BANDS[s.band]!) : SKY.R0 - 80);
      expect(s.rad).toBeLessThan(BANDS[s.band + 1] === Infinity ? SKY.ARCH + 81 : radiusOf(BANDS[s.band + 1]!));
    }
    expect(l.rings.map((r) => r.key)).toEqual(["today", "week", "month", "quarter", "year", "older"]);
  });

  it("keeps every star inside its folder's slice, and pages at the top of the Space as their own constellation", () => {
    const pages = [...space(["Journal", "Projects", "Meetings", "Research", "Reading"], 80, 500), page("Home.md", 3), page("Inbox.md", 40)];
    const l = skyLayout(pages, [], NOW);
    expect(l.folders.map((f) => f.name).sort()).toEqual(["", "Journal", "Meetings", "Projects", "Reading", "Research"]);
    expect(folderOf(l, "").count).toBe(2);
    for (const s of l.stars) {
      const f = folderOf(l, s.folder);
      expect(s.ang).toBeGreaterThanOrEqual(f.a0 - 1e-9);
      expect(s.ang).toBeLessThanOrEqual(f.a1 + 1e-9);
    }
    // Slices never overlap and keep the top gap free.
    const sorted = [...l.folders].sort((a, b) => a.a0 - b.a0);
    for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.a0).toBeGreaterThan(sorted[i - 1]!.a1);
    expect(sorted[0]!.a0).toBeGreaterThan(-Math.PI / 2);
    expect(sorted.at(-1)!.a1).toBeLessThan((3 * Math.PI) / 2);
  });

  it("keeps each folder's place when a folder is added: small moves, same order", () => {
    const sets = [
      ["Journal", "Projects", "Meetings", "Research", "Reading", "Ideas", "Clients", "Recipes"],
      ["A", "B", "C", "D", "E", "F", "G", "H"],
      ["งาน", "บันทึก", "Projects", "Areas", "Resources", "Archive", "Daily", "People"],
    ];
    // A new folder starts small; one as big as the others needs its share of the ring, so its neighbours give more.
    const worst = { small: 0, same: 0 };
    for (const names of sets)
      for (const extra of ["Travel", "Zeta", "ทริปเที่ยว", "Inbox", "I"])
        for (const [size, count] of [["small", 3], ["same", 40]] as const) {
          const before = skyLayout(space(names, 40), [], NOW);
          const after = skyLayout([...space(names, 40), ...space([extra], count)], [], NOW);
          for (const f of before.folders) worst[size] = Math.max(worst[size], Math.abs(turn(folderOf(after, f.name).am - f.am)));
          const order = (l: SkyLayout) => l.folders.filter((f) => names.includes(f.name)).map((f) => f.name);
          expect(order(after)).toEqual(order(before));
        }
    console.log(`[sky-bench] most a folder moved when one was added: ${worst.small.toFixed(2)} rad (small), ${worst.same.toFixed(2)} rad (same size)`);
    expect(worst.small).toBeLessThan(0.25);
    expect(worst.same).toBeLessThan(0.6);
  });

  it("does not move another folder's stars when a page is added", () => {
    const pages = space(["A", "B", "C", "D"], 50);
    const before = skyLayout(pages, [], NOW);
    const after = skyLayout([...pages, page("A/new.md", 2)], [], NOW);
    const of = (l: SkyLayout) => l.stars.filter((s) => s.folder !== "A");
    expect(of(after)).toEqual(of(before));
  });

  it("a page that takes its folder over a 10 % weight step resizes every slice a little; order, homes and rings hold", () => {
    // 54 to 55 pages crosses a step (1.1^42 ≈ 54.8): A's slice widens, so the others narrow and their stars shift.
    const base = [...space(["A"], 54), ...space(["B", "C", "D"], 50, 200, 9)];
    const before = skyLayout(base, [], NOW);
    const after = skyLayout([...base, page("A/new.md", 2)], [], NOW);
    expect(after.folders.map((f) => f.name)).toEqual(before.folders.map((f) => f.name));
    const at = new Map(after.stars.map((s) => [s.path, s]));
    const others = before.stars.filter((s) => s.folder !== "A");
    const moved = others.map((s) => Math.abs(turn(Math.atan2(at.get(s.path)!.y, at.get(s.path)!.x) - Math.atan2(s.y, s.x))));
    const middles = before.folders.filter((f) => f.name !== "A").map((f) => Math.abs(turn(folderOf(after, f.name).am - f.am)));
    console.log(`[sky-bench] a step crossing moved other folders' stars by at most ${Math.max(...moved).toFixed(3)} rad, their middles by ${Math.max(...middles).toFixed(3)} rad`);
    expect(Math.max(...moved)).toBeGreaterThan(0); // the case ADR-0066 rule 2 calls rare
    expect(Math.max(...moved)).toBeLessThan(0.1);
    expect(Math.max(...middles)).toBeLessThan(0.05);
    for (const s of others) expect(at.get(s.path)!.band).toBe(s.band);
  });

  it("counts distinct links as degree", () => {
    const pages = [page("a.md", 1), page("b.md", 1), page("c.md", 1)];
    const l = skyLayout(pages, [{ from: "a.md", to: "b.md" }, { from: "b.md", to: "a.md" }, { from: "a.md", to: "c.md" }, { from: "a.md", to: "gone.md" }, { from: "c.md", to: "c.md" }], NOW);
    expect(Object.fromEntries(l.stars.map((s) => [s.path, s.degree]))).toEqual({ "a.md": 2, "b.md": 1, "c.md": 1 });
  });

  it("lays out an empty Space, one page, and 200 folders", () => {
    const l = skyLayout([], [], NOW);
    expect(l.stars).toEqual([]);
    expect(l.folders).toEqual([]);
    expect(l.rings).toHaveLength(6);
    const one = skyLayout([page("Only.md", 2)], [], NOW);
    expect(one.folders).toEqual([expect.objectContaining({ name: "", count: 1 })]);
    const many = skyLayout(space(Array.from({ length: 200 }, (_, i) => `F${i}`), 2), [], NOW);
    expect(many.folders).toHaveLength(200);
    expect(many.stars.every((s) => Number.isFinite(s.x) && Number.isFinite(s.y))).toBe(true);
  });
});

describe("time", () => {
  it("counts calendar days, later edits of a day nearer, the future as now", () => {
    expect(Math.floor(daysSince(NOW - 2 * HOUR, NOW))).toBe(0);
    expect(daysSince(NOW - 2 * HOUR, NOW)).toBeLessThan(daysSince(NOW - 5 * HOUR, NOW));
    const lateYesterday = new Date(2026, 11, 14, 23, 30).getTime();
    expect(Math.floor(daysSince(lateYesterday, NOW))).toBe(1);
    expect(daysSince(NOW + 5 * DAY, NOW)).toBe(daysSince(NOW, NOW));
    expect(daysSince(Number.NaN, NOW)).toBe(0);
  });

  it("says how long ago", () => {
    expect(editedAgo(NOW - HOUR, NOW)).toEqual({ unit: "today", n: 0 });
    expect(editedAgo(new Date(2026, 11, 14, 9).getTime(), NOW)).toEqual({ unit: "yesterday", n: 1 });
    expect(editedAgo(new Date(2026, 11, 5, 12).getTime(), NOW)).toEqual({ unit: "days", n: 10 });
    expect(editedAgo(new Date(2026, 8, 15, 12).getTime(), NOW)).toEqual({ unit: "months", n: 3 });
    expect(editedAgo(new Date(2023, 11, 15, 12).getTime(), NOW)).toEqual({ unit: "years", n: 3 });
  });
});

describe("skyFilter", () => {
  const pages = [
    page("Projects/Plan.md", 0.1, { tags: ["work"] }),
    page("Projects/Deep/Spec.md", 20, { tags: ["work", "draft"] }),
    page("Projects2/Other.md", 3),
    page("Journal/2025-01-01.md", 500, { tags: ["daily"] }),
  ];
  const paths = (f: Parameters<typeof skyFilter>[0]) => pages.filter(skyFilter(f, NOW)).map((p) => p.path);

  it("filters by date, tag and folder (the folder and anything below it)", () => {
    expect(paths({ date: "any", tag: "", folder: "" })).toHaveLength(4);
    expect(paths({ date: "today", tag: "", folder: "" })).toEqual(["Projects/Plan.md"]);
    expect(paths({ date: "week", tag: "", folder: "" })).toEqual(["Projects/Plan.md", "Projects2/Other.md"]);
    expect(paths({ date: "month", tag: "", folder: "" })).toEqual(["Projects/Plan.md", "Projects/Deep/Spec.md", "Projects2/Other.md"]);
    expect(paths({ date: "year", tag: "", folder: "" })).toHaveLength(3);
    expect(paths({ date: "older", tag: "", folder: "" })).toEqual(["Journal/2025-01-01.md"]);
    expect(paths({ date: "any", tag: "work", folder: "" })).toEqual(["Projects/Plan.md", "Projects/Deep/Spec.md"]);
    expect(paths({ date: "any", tag: "", folder: "Projects" })).toEqual(["Projects/Plan.md", "Projects/Deep/Spec.md"]);
    expect(paths({ date: "any", tag: "", folder: "Projects/Deep" })).toEqual(["Projects/Deep/Spec.md"]);
    expect(paths({ date: "week", tag: "work", folder: "Projects" })).toEqual(["Projects/Plan.md"]);
  });

  it("names a page's top-level folder", () => {
    expect(topFolder("Projects/Deep/Spec.md")).toBe("Projects");
    expect(topFolder("Home.md")).toBe("");
  });
});

describe("skySearch", () => {
  const items = [
    { path: "Travel/เชียงใหม่.md", title: "เชียงใหม่", degree: 1, days: 5 },
    { path: "Notes/Plan B.md", title: "Plan B", degree: 1, days: 1 },
    { path: "Notes/Plan A.md", title: "Plan A", degree: 4, days: 30 },
    { path: "Notes/The plan.md", title: "The plan", degree: 9, days: 0 },
    { path: "Plans/Budget.md", title: "Budget", degree: 0, days: 2 },
  ];
  it("finds titles case-insensitively, Thai too, title starts first, then recent, then links", () => {
    expect(skySearch(items, "เชียง").map((i) => i.title)).toEqual(["เชียงใหม่"]);
    expect(skySearch(items, " PLAN ").map((i) => i.title)).toEqual(["Plan B", "Plan A", "The plan", "Budget"]);
    expect(skySearch(items, "plan", 2).map((i) => i.title)).toEqual(["Plan B", "Plan A"]);
    expect(skySearch(items, "   ")).toEqual([]);
    expect(skySearch(items, "nothing")).toEqual([]);
  });

  it("puts an exact path first, however many newer copies share its title and path", () => {
    const copies = [
      { path: "Work/Plan.md", title: "Plan", degree: 0, days: 40 },
      ...Array.from({ length: 7 }, (_, i) => ({ path: `Archive ${i + 1}/Work/Plan.md`, title: "Plan", degree: 5, days: i })),
    ];
    expect(skySearch(copies, "Work/Plan.md")[0]!.path).toBe("Work/Plan.md");
    expect(skySearch(copies, "work/plan")[0]!.path).toBe("Work/Plan.md");
    expect(skySearch(copies, "Archive 3/Work/Plan.md")[0]!.path).toBe("Archive 3/Work/Plan.md");
    // "Work/X.md" finds Work/X.md first and still finds Work/X.md.md second, ahead of newer pages that only hold it.
    const doubled = [
      { path: "Work/X.md", title: "X", degree: 0, days: 50 },
      { path: "Work/X.md.md", title: "X.md", degree: 0, days: 60 },
      ...Array.from({ length: 7 }, (_, i) => ({ path: `Work/X.md-${i}.md`, title: `X.md-${i}`, degree: 0, days: i })),
    ];
    expect(skySearch(doubled, "Work/X.md").slice(0, 2).map((i) => i.path)).toEqual(["Work/X.md", "Work/X.md.md"]);
    // The exact title beats a title that only starts with it.
    expect(skySearch([{ path: "A/Planning.md", title: "Planning", degree: 9, days: 0 }, ...copies.slice(0, 1)], "plan")[0]!.path).toBe("Work/Plan.md");
  });

  it("adds the implied .md only when the query does not end in it", () => {
    const both = [
      { path: "Work/Plan.md.md", title: "Plan.md", degree: 3, days: 0 },
      { path: "Work/Plan.md", title: "Plan", degree: 0, days: 40 },
    ];
    expect(skySearch(both, "Work/Plan.md")[0]!.path).toBe("Work/Plan.md");
    expect(skySearch(both, "Work/Plan.md.md")[0]!.path).toBe("Work/Plan.md.md");
    expect(skySearch(both, "Work/Plan")[0]!.path).toBe("Work/Plan.md");
  });
});

describe("levels and arrow keys", () => {
  it("names the zoom level and the scale each level flies to", () => {
    const fit = 0.06;
    expect(levelOf(fit, fit)).toBe("sky");
    expect(levelOf(0.45, fit)).toBe("stars");
    expect(levelOf(1.3, fit)).toBe("scrolls");
    for (const l of ["sky", "stars", "scrolls"] as const) expect(levelOf(levelScale(l, fit), fit)).toBe(l);
  });

  it("goes to the nearest candidate ahead, sideways distance counting double", () => {
    const from = { x: 0, y: 0 };
    const c = [
      { id: "right-far", x: 100, y: 0 },
      { id: "right-diag", x: 40, y: 40 },
      { id: "left", x: -10, y: 0 },
      { id: "down", x: 0, y: 50 },
    ];
    expect(nearestInDirection(from, c, "right")?.id).toBe("right-far");
    expect(nearestInDirection(from, c, "left")?.id).toBe("left");
    expect(nearestInDirection(from, c, "down")?.id).toBe("down");
    expect(nearestInDirection(from, c, "up")).toBeNull();
  });
});

describe("skyLayout at 10,000 pages", () => {
  it("lays out within budget, with stars spread apart", () => {
    const r = mulberry32(20261215);
    const folders = ["Journal", "Projects", "Meetings", "Research", "Reading", "Ideas", "Clients", "Recipes", "Travel", "People", "Archive", "งาน"];
    const pages = Array.from({ length: 10_000 }, (_, i) => page(`${folders[i % 12]}/Page ${i}.md`, r() * 3 * 365, { tags: i % 5 ? [] : ["tag"] }));
    const links = pages.flatMap((p, i) => [{ from: p.path, to: pages[Math.floor(r() * pages.length)]!.path }, { from: p.path, to: pages[(i + 1) % pages.length]!.path }]);
    skyLayout(pages.slice(0, 500), links, NOW); // warm the JIT so the number is the layout's, not the compiler's
    const t0 = performance.now();
    const l = skyLayout(pages, links, NOW);
    const ms = performance.now() - t0;
    console.log(`[sky-bench] layout 10k: ${Math.round(ms)} ms`);
    expect(l.stars).toHaveLength(10_000);
    expect(ms).toBeLessThan(1500);
    // Nearest star in the same band, through a grid: at least 95 % of stars keep 20 world units clear.
    const MIN = 20;
    const grid = new Map<string, typeof l.stars>();
    const key = (x: number, y: number) => `${Math.floor(x / MIN)},${Math.floor(y / MIN)}`;
    for (const s of l.stars) (grid.get(key(s.x, s.y)) ?? grid.set(key(s.x, s.y), []).get(key(s.x, s.y))!).push(s);
    let crowded = 0;
    for (const s of l.stars) {
      const cx = Math.floor(s.x / MIN);
      const cy = Math.floor(s.y / MIN);
      let near = false;
      for (let dy = -1; dy <= 1 && !near; dy++)
        for (let dx = -1; dx <= 1 && !near; dx++)
          for (const o of grid.get(`${cx + dx},${cy + dy}`) ?? []) if (o !== s && o.band === s.band && Math.hypot(o.x - s.x, o.y - s.y) < MIN) near = true;
      if (near) crowded++;
    }
    console.log(`[sky-bench] stars with a same-band neighbour under ${MIN} units: ${crowded} of 10000`);
    expect(crowded / l.stars.length).toBeLessThan(0.05);
  });
});
