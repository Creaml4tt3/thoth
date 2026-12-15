/**
 * Thoth's Sky (ADR-0066), the Board Overview as plain data: every page is a star around the Moon. Its distance from the
 * centre is the time since its file was last modified (a log scale out to a year, then one outer "Older" band, still in
 * age order); each top-level folder is a constellation in its own slice of the ring. No DOM here: SkyView draws it.
 *
 * Stability: a folder's slice sits as near as it can to a home angle hashed from the folder's name, so a new folder
 * nudges its neighbours instead of reshuffling the ring. A page's angle in its slice is hashed from its path, and
 * crowded stars are spread within their own folder only, so pages of one folder never move another folder's stars.
 */

export interface SkyPageInput {
  path: string;
  title: string;
  tags: readonly string[];
  excerpt: string;
  modifiedMs: number;
}
export interface SkyLinkInput {
  from: string;
  to: string;
}

export interface SkyStar {
  path: string;
  title: string;
  /** Top-level folder, "" for a page at the top of the Space. */
  folder: string;
  x: number;
  y: number;
  ang: number;
  rad: number;
  /** Days since the last edit; the whole part is calendar days ago (`daysSince`). */
  days: number;
  /** Distinct pages linked to or from this one. */
  degree: number;
  /** The time band it sits in: 0 today, 1 this week, 2 this month, 3 three months, 4 this year, 5 older. */
  band: number;
}
export interface SkyFolder {
  name: string;
  /** The slice, in radians (canvas orientation: 0 points right, angles grow clockwise). */
  a0: number;
  a1: number;
  am: number;
  count: number;
}
export type SkyRingKey = "today" | "week" | "month" | "quarter" | "year" | "older";
export interface SkyRing {
  key: SkyRingKey;
  /** The age the ring marks; Infinity for the Older band (its radius is the band's middle, where its name goes). */
  days: number;
  radius: number;
}
export interface SkyLayout {
  stars: SkyStar[];
  folders: SkyFolder[];
  rings: SkyRing[];
  bounds: { minx: number; miny: number; maxx: number; maxy: number };
}

const YEAR = 365;
/** World radii: the Moon's edge (R0), a year (R1), the outer edge of the Older band (ARCH), the folder names' band. */
export const SKY = { R0: 900, R1: 5200, ARCH: 6000, BAND0: 6300, BAND1: 6820, R: 7500, YEAR } as const;
const { R0, R1, ARCH } = SKY;

/** Where an age sits: log scale out to a year; older ones fill one outer band, saturating at five years. */
export function radiusOf(days: number): number {
  return days <= YEAR
    ? R0 + ((R1 - R0) * Math.log1p(days / 7)) / Math.log1p(YEAR / 7)
    : R1 + (ARCH - R1) * Math.min(1, Math.log1p((days - YEAR) / YEAR) / Math.log1p(4));
}

/** Band edges in days: spreading never moves a star across one. */
const BANDS = [0, 1, 7, 30, 90, YEAR, Infinity];
const bandOf = (days: number) => {
  let i = 0;
  while (days >= BANDS[i + 1]!) i++;
  return i;
};
/** Half-open: a star never sits on the next band's edge. */
const bandRange = (i: number): [number, number] => [i ? radiusOf(BANDS[i]!) : R0 - 80, BANDS[i + 1] === Infinity ? ARCH + 80 : radiusOf(BANDS[i + 1]!) - 1];

const RINGS: [SkyRingKey, number][] = [["today", 0], ["week", 7], ["month", 30], ["quarter", 90], ["year", YEAR]];

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** FNV-1a over UTF-16 units with murmur3's finaliser (FNV alone puts short names like "A" and "B" side by side), in [0, 1). */
export function hash01(s: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

/** The page's top-level folder, "" at the top of the Space. */
export const topFolder = (path: string) => (path.includes("/") ? path.slice(0, path.indexOf("/")) : "");

const DAY_MS = 86_400_000;
const startOfDay = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

/**
 * Days since `modifiedMs` at `now` (local time): the whole part is calendar days ago, and the fraction puts a later edit
 * of the same day nearer. A time in the future (another device's clock) counts as now; one that is not a number, as today.
 */
export function daysSince(modifiedMs: number, now: number): number {
  if (!Number.isFinite(modifiedMs)) return 0;
  const at = Math.min(modifiedMs, now);
  const day = startOfDay(at);
  return Math.max(0, Math.round((startOfDay(now) - day) / DAY_MS)) + clamp(1 - (at - day) / DAY_MS, 0, 0.999);
}

/** How long ago, for "Edited …": the words come from the strings. */
export function editedAgo(modifiedMs: number, now: number): { unit: "today" | "yesterday" | "days" | "months" | "years"; n: number } {
  const d = Math.floor(daysSince(modifiedMs, now));
  if (d === 0) return { unit: "today", n: 0 };
  if (d === 1) return { unit: "yesterday", n: 1 };
  if (d < 60) return { unit: "days", n: d };
  if (d < 730) return { unit: "months", n: Math.round(d / 30.4) };
  return { unit: "years", n: Math.round(d / YEAR) };
}

export type SkyDate = "any" | "today" | "week" | "month" | "year" | "older";
export interface SkyFilter {
  date: SkyDate;
  /** "" for any tag. */
  tag: string;
  /** "" for any folder; else the folder and everything below it, at any depth (as the Overview's folder filter). */
  folder: string;
}
const WITHIN: Record<Exclude<SkyDate, "any" | "older">, number> = { today: 1, week: 7, month: 30, year: YEAR };

export function skyFilter({ date, tag, folder }: SkyFilter, now: number): (p: Pick<SkyPageInput, "path" | "tags" | "modifiedMs">) => boolean {
  return (p) => {
    if (tag && !p.tags.includes(tag)) return false;
    if (folder && !p.path.startsWith(`${folder}/`)) return false;
    if (date === "any") return true;
    const d = Math.floor(daysSince(p.modifiedMs, now));
    return date === "older" ? d >= YEAR : d < WITHIN[date];
  };
}

/**
 * Pages whose title (or path) holds `query`, case-insensitive: the exact path first (with or without ".md"), then the
 * exact title, a title that starts with it, a title that holds it, a path that holds it; most recent first within each,
 * then most linked. So a full path always finds its page, however many newer copies share its title.
 */
export function skySearch<T extends { path: string; title: string; degree: number; days: number }>(items: readonly T[], query: string, limit = 7): T[] {
  const q = query.trim().toLocaleLowerCase();
  if (!q) return [];
  const hits: { item: T; rank: number }[] = [];
  // ".md" is implied only when the query does not end in it: "Work/Plan.md" is not "Work/Plan.md.md".
  for (const item of items) {
    const title = item.title.toLocaleLowerCase();
    const path = item.path.toLocaleLowerCase();
    const rank = path === q || (!q.endsWith(".md") && path === `${q}.md`) ? 0 : title === q ? 1 : title.startsWith(q) ? 2 : title.includes(q) ? 3 : path.includes(q) ? 4 : -1;
    if (rank >= 0) hits.push({ item, rank });
  }
  hits.sort((a, b) => a.rank - b.rank || a.item.days - b.item.days || b.item.degree - a.item.degree || a.item.title.localeCompare(b.item.title) || (a.item.path < b.item.path ? -1 : 1));
  return hits.slice(0, limit).map((h) => h.item);
}

export type SkyLevel = "sky" | "stars" | "scrolls";
/** The zoom level at a camera scale, `fit` being the scale that shows the whole sky. */
export const levelOf = (scale: number, fit: number): SkyLevel => (scale < fit * 2.2 ? "sky" : scale < 1 ? "stars" : "scrolls");
/** The scale a level button flies to. */
export const levelScale = (level: SkyLevel, fit: number): number => (level === "sky" ? fit : level === "stars" ? Math.max(0.45, fit * 2.4) : 1.3);

export type SkyDirection = "left" | "right" | "up" | "down";
const UNIT: Record<SkyDirection, [number, number]> = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };

/** The candidate an arrow key goes to (screen space): ahead of `from`, nearest, sideways distance counting double. */
export function nearestInDirection<T extends { x: number; y: number }>(from: { x: number; y: number }, candidates: readonly T[], dir: SkyDirection): T | null {
  const [ux, uy] = UNIT[dir];
  let best: T | null = null;
  let score = Infinity;
  for (const c of candidates) {
    const dx = c.x - from.x;
    const dy = c.y - from.y;
    const along = dx * ux + dy * uy;
    if (along <= 0) continue;
    const s = along + 2 * Math.abs(dx * uy - dy * ux);
    if (s < score) {
      score = s;
      best = c;
    }
  }
  return best;
}

/** The free arc at the top of the ring, for the time rings' names (an atlas's meridian). */
const TOP_GAP = 0.16;
/** Share of the ring the slices take: the slack lets a new folder fit while the others stay near their homes. */
const FILL = 0.82;
/**
 * Folder weights go up in 10 % steps, so most added pages resize no slice and move no other folder's stars. A page that
 * takes a folder (or the 2.5 % floor) over a step resizes every slice a little, which shifts every star's angle.
 */
const step = (w: number) => 1.1 ** Math.ceil(Math.log(Math.max(1, w)) / Math.log(1.1) - 1e-9);

/**
 * Each folder's slice: widths by page count (at least 2.5 % of the pages), centred as near their hashed home angles as
 * they can be without overlapping, in the order of those homes. That is a least-squares fit with order and spacing
 * constraints, solved exactly by pool-adjacent-violators on the line from the top gap round to it again.
 */
function placeFolders(list: readonly { name: string; count: number }[], total: number): SkyFolder[] {
  const n = list.length;
  if (!n) return [];
  const L = 2 * Math.PI - TOP_GAP;
  const gap = n > 1 ? Math.min(0.05, 1.2 / (n - 1)) : 0;
  const floor = step(total * 0.025);
  const sorted = list.map((f) => ({ ...f, home: hash01(f.name) * L, weight: Math.max(step(f.count), floor) })).sort((a, b) => a.home - b.home || (a.name < b.name ? -1 : 1));
  const sum = sorted.reduce((t, f) => t + f.weight, 0);
  const room = (n > 1 ? FILL : 1) * (L - gap * (n - 1));
  const w = sorted.map((f) => (room * f.weight) / sum);
  // Centre i is s_i + off_i: the spacing becomes "s never decreases", fitted to home - off.
  const off = [0];
  for (let i = 1; i < n; i++) off.push(off[i - 1]! + (w[i - 1]! + w[i]!) / 2 + gap);
  const blocks: { sum: number; count: number }[] = [];
  for (let i = 0; i < n; i++) {
    let b = { sum: sorted[i]!.home - off[i]!, count: 1 };
    for (let top = blocks.at(-1); top && top.sum / top.count > b.sum / b.count; top = blocks.at(-1)) b = { sum: b.sum + top.sum, count: b.count + blocks.pop()!.count };
    blocks.push(b);
  }
  const lo = w[0]! / 2;
  const hi = L - w[n - 1]! / 2 - off[n - 1]!;
  const out: SkyFolder[] = [];
  let i = 0;
  for (const b of blocks)
    for (let k = 0; k < b.count; k++, i++) {
      const am = -Math.PI / 2 + TOP_GAP / 2 + clamp(b.sum / b.count, lo, hi) + off[i]!;
      out.push({ name: sorted[i]!.name, a0: am - w[i]! / 2, a1: am + w[i]! / 2, am, count: sorted[i]!.count });
    }
  return out;
}

const STALL = 0.97;
/** Push apart stars that sit too close, each kept in its folder's slice and its time band (moon.js's grid pass). */
function spread(stars: SkyStar[], f: SkyFolder): void {
  const n = stars.length;
  const span = f.a1 - f.a0;
  // 150 world units apart, less where a band's slice is crowded: 10,000 pages cannot all keep 150.
  const perBand = BANDS.slice(1).map(() => 0);
  for (const s of stars) perBand[s.band]!++;
  const needOf = perBand.map((c, b) => {
    const [lo, hi] = bandRange(b);
    return c ? Math.min(150, 0.7 * Math.sqrt((span * (hi * hi - lo * lo)) / 2 / c)) : 0;
  });
  const need = stars.map((s) => needOf[s.band]!);
  const cell = Math.max(1, ...needOf);
  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const place = () => {
    for (let i = 0; i < n; i++) {
      xs[i] = Math.cos(stars[i]!.ang) * stars[i]!.rad;
      ys[i] = Math.sin(stars[i]!.ang) * stars[i]!.rad;
    }
  };
  // Stops once few stars are still too close, or a pass no longer helps (bounded either way).
  for (let it = 0, prev = Infinity; n > 1 && it < 60; it++) {
    let moved = 0;
    place();
    const grid = new Map<number, number[]>();
    const keyOf = (cx: number, cy: number) => cx * 1e6 + cy;
    for (let i = 0; i < n; i++) {
      const k = keyOf(Math.floor(xs[i]! / cell), Math.floor(ys[i]! / cell));
      const list = grid.get(k);
      if (list) list.push(i);
      else grid.set(k, [i]);
    }
    for (let i = 0; i < n; i++) {
      const cx = Math.floor(xs[i]! / cell);
      const cy = Math.floor(ys[i]! / cell);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++)
          for (const j of grid.get(keyOf(cx + dx, cy + dy)) ?? []) {
            if (j <= i) continue;
            let ex = xs[j]! - xs[i]!;
            const ey = ys[j]! - ys[i]!;
            let d = Math.sqrt(ex * ex + ey * ey);
            if (d === 0) ex = d = 1e-3; // two stars on one spot still need a direction
            const nd = (need[i]! + need[j]!) / 2;
            if (d >= nd) continue;
            moved++;
            const p = (nd - d) / 2 / d;
            xs[i]! -= ex * p;
            ys[i]! -= ey * p;
            xs[j]! += ex * p;
            ys[j]! += ey * p;
          }
    }
    for (let i = 0; i < n; i++) {
      const s = stars[i]!;
      const [lo, hi] = bandRange(s.band);
      const pad = Math.min(60 / Math.max(s.rad, 1), span / 2);
      const a = Math.atan2(ys[i]!, xs[i]!);
      s.ang = clamp(s.ang + Math.atan2(Math.sin(a - s.ang), Math.cos(a - s.ang)), f.a0 + pad, f.a1 - pad);
      s.rad = clamp(Math.sqrt(xs[i]! * xs[i]! + ys[i]! * ys[i]!), lo, hi);
    }
    if (moved <= n * 0.02 || moved > prev * STALL) break;
    prev = moved;
  }
  for (const s of stars) {
    s.x = Math.cos(s.ang) * s.rad;
    s.y = Math.sin(s.ang) * s.rad;
  }
}

/** The Sky for these pages at `now`. The same input always gives the same sky; input order does not matter. */
export function skyLayout(pages: readonly SkyPageInput[], links: readonly SkyLinkInput[], now: number): SkyLayout {
  const known = new Set(pages.map((p) => p.path));
  const adj = new Map<string, Set<string>>();
  const add = (a: string, b: string) => (adj.get(a) ?? adj.set(a, new Set()).get(a)!).add(b);
  for (const { from, to } of links)
    if (from !== to && known.has(from) && known.has(to)) {
      add(from, to);
      add(to, from);
    }
  const stars: SkyStar[] = [];
  const groups = new Map<string, SkyStar[]>();
  for (const p of [...pages].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))) {
    const days = daysSince(p.modifiedMs, now);
    const star: SkyStar = { path: p.path, title: p.title, folder: topFolder(p.path), x: 0, y: 0, ang: 0, rad: 0, days, degree: adj.get(p.path)?.size ?? 0, band: bandOf(days) };
    stars.push(star);
    const g = groups.get(star.folder);
    if (g) g.push(star);
    else groups.set(star.folder, [star]);
  }
  const folders = placeFolders([...groups].map(([name, g]) => ({ name, count: g.length })), stars.length);
  for (const f of folders) {
    const g = groups.get(f.name)!;
    for (const s of g) {
      const [lo, hi] = bandRange(s.band);
      s.ang = f.a0 + (f.a1 - f.a0) * (0.06 + 0.88 * hash01(s.path));
      s.rad = clamp(radiusOf(s.days) + (hash01(s.path, 0x9e3779b9) - 0.5) * 40, lo, hi);
    }
    spread(g, f);
  }
  const rings: SkyRing[] = [...RINGS.map(([key, days]) => ({ key, days, radius: radiusOf(days) })), { key: "older", days: Infinity, radius: (R1 + ARCH) / 2 }];
  const R = SKY.R;
  return { stars, folders, rings, bounds: { minx: -R, miny: -R, maxx: R, maxy: R } };
}
