/**
 * Thoth's Sky (ADR-0066), painted: canvas drawing only, from the layout (sky-model.ts), a camera and a theme read from
 * the app's tokens. SkyView owns the camera, the input and the real DOM controls; this file never touches the DOM
 * beyond the offscreen canvases it paints once (grain, dust, the Moon's face, star sprites).
 *
 * The look is an engraved star atlas in a scribe's two inks (spec 2026-12-16-sky-atlas-design): warm ink-black sky at
 * night, papyrus paper by day (never blue), hairlines and stipple rather than glows. Ink carries structure; Moon orange
 * is only for today, the current page and live events; folder colours (ADR-0037) stay as tints. Each shape means one
 * thing: four-point stars in five classes are pages, shen rings are memories, graduated circles are time, cartouches
 * are folders. Layers drift a few px with the pointer (2.5D) under one light from the upper left.
 * `pickAt`, `starRadius`, `depthShift` and `scrollBox` are pure, so hit testing works without a 2D context (jsdom).
 */
import { SKY, hash01, type SkyFolder, type SkyLayout, type SkyLinkInput, type SkyRingKey, type SkyStar } from "./sky-model.ts";

export interface SkyCamera { x: number; y: number; s: number }
/** The viewport in CSS pixels and the scale that shows the whole sky. */
export interface SkyFrame { w: number; h: number; fit: number }

const COLORS = ["gray", "brown", "orange", "yellow", "green", "blue", "purple", "red"] as const;

export interface SkyTheme {
  night: boolean;
  font: string;
  bg0: string;
  bg1: string;
  ink: string;
  muted: string;
  rim: string;
  rimSoft: string;
  line: string;
  band: string;
  halo: string;
  count: string;
  accent: string;
  accentSoft: string;
  moonDark: string;
  /** Star and name tones per folder colour (--thoth-text-<colour>); `cream` is ink. */
  star: Record<string, string>;
  /** Soft washes per folder colour (--thoth-note-<colour>), for the day's glows. */
  soft: Record<string, string>;
  shadow: string;
}

// Papyrus Black (ADR-0053) as the prototype had it, for a token that is missing.
const NIGHT_TEXT: Record<string, string> = { gray: "#CAC6BE", brown: "#F2BB99", orange: "#FEB59A", yellow: "#EAC170", green: "#B5D088", blue: "#A2CAFA", purple: "#E3B8E8", red: "#FEB4A4" };
const DAY_TEXT: Record<string, string> = { gray: "#615E57", brown: "#835333", orange: "#A53C03", yellow: "#7A5905", green: "#4F661F", blue: "#3D608B", purple: "#77517B", red: "#9A4433" };
const DAY_SOFT: Record<string, string> = { gray: "#ECEAE5", brown: "#F1E3D6", orange: "#FDDFCB", yellow: "#FCEFB4", green: "#E2EDCB", blue: "#DCE8F5", purple: "#EEDFF0", red: "#F9DCD6" };

type RGB = [number, number, number];
/** "#rgb", "#rrggbb", "rgb(r g b)" or "r g b" (the --thoth-ink triplet); null for anything else. */
export function parseColor(value: string): RGB | null {
  const v = value.trim();
  let m = /^#([0-9a-f]{3})$/i.exec(v);
  if (m) return [...m[1]!].map((c) => parseInt(c + c, 16)) as RGB;
  m = /^#([0-9a-f]{6})/i.exec(v);
  if (m) return [0, 2, 4].map((i) => parseInt(m![1]!.slice(i, i + 2), 16)) as RGB;
  const nums = /^(?:rgba?\()?\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(v);
  return nums ? [Number(nums[1]), Number(nums[2]), Number(nums[3])] : null;
}
const rgba = (c: RGB, a: number) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
const mix = (a: RGB, b: RGB, t: number): RGB => [0, 1, 2].map((i) => Math.round(a[i]! + (b[i]! - a[i]!) * t)) as RGB;
const luminance = ([r, g, b]: RGB) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;

/** The theme from the tokens on `el` (read once per theme change); the prototype's values where a token is missing. */
export function readSkyTheme(el: Element | null): SkyTheme {
  const css = el && typeof getComputedStyle === "function" ? getComputedStyle(el) : null;
  const v = (name: string) => css?.getPropertyValue(name).trim() ?? "";
  const bg = parseColor(v("--thoth-bg"));
  const night = bg ? luminance(bg) < 0.35 : typeof matchMedia === "function" && matchMedia("(prefers-color-scheme: dark)").matches;
  const ink = parseColor(v("--thoth-ink")) ?? (night ? [232, 226, 216] : [31, 27, 20]);
  const moon = parseColor(v("--thoth-moon")) ?? [232, 89, 12];
  const star: Record<string, string> = {};
  const soft: Record<string, string> = {};
  for (const c of COLORS) {
    star[c] = v(`--thoth-text-${c}`) || (night ? NIGHT_TEXT : DAY_TEXT)[c]!;
    soft[c] = v(`--thoth-note-${c}`) || (night ? NIGHT_TEXT[c]! : DAY_SOFT[c]!);
  }
  // Pages in no coloured folder: ink at night; by day a warm brown ink, since near-black squares are harsh on papyrus.
  star.cream = night ? rgba(ink, 1) : "#5B4A3C";
  soft.cream = night ? rgba(ink, 1) : v("--thoth-note-cream") || "#FFF4D6";
  const font = v("--thoth-font-sans") || '"Inter Variable", Inter, "Noto Sans Thai", system-ui, sans-serif';
  return {
    night,
    font,
    bg0: night ? v("--thoth-bg-sidebar") || "#1A1715" : v("--thoth-bg") || "#FEFAF3",
    bg1: night ? v("--thoth-bg") || "#0B0A09" : "#F1E6D2",
    ink: rgba(ink, 1),
    muted: rgba(ink, night ? 0.66 : 0.64),
    rim: rgba(ink, night ? 0.55 : 0.5),
    rimSoft: rgba(ink, 0.14),
    line: rgba(ink, 0.16),
    band: rgba(ink, night ? 0.035 : 0.03),
    halo: night ? "rgba(14,12,11,.82)" : "rgba(254,250,243,.9)",
    count: rgba(ink, night ? 0.72 : 0.8),
    accent: rgba(night ? mix(moon, [255, 255, 255], 0.25) : mix(moon, [0, 0, 0], 0.22), 1),
    accentSoft: rgba(moon, night ? 0.16 : 0.12),
    moonDark: night ? "#211A16" : "#EADCC8",
    star,
    soft,
    shadow: night ? "rgba(0,0,0,.55)" : "rgba(31,27,20,.22)",
  };
}

/** Limestone whites, one per flake by its seed; lit stone by night and by day alike. */
const STONES: readonly RGB[] = ["#F3ECE0", "#EFE6D4", "#ECE2CC", "#F1E9DC", "#EADCC2", "#EFE4DC", "#E9E4D8"].map((c) => parseColor(c)!);
const BUFF: RGB = [0xd9, 0xc3, 0x9a];
const STONE_INK: RGB = [0x1c, 0x16, 0x10];
const agedRGB = (tint: number, wear: number) => mix(STONES[tint] ?? STONES[0]!, BUFF, 0.55 * wear);
/** The grain's soft mottles (multiplied over the face) where two overlap at their strongest: the darkest a face gets under its text, 1 px specks aside. */
const MOTTLE: RGB = [150, 125, 90];
const MOTTLE_PEAK = 0.2;
/** A flake's face as its grain darkens it at worst (wear 0 to 1): what the ink's 4.5:1 is measured against. */
export const grainedFace = (tint: number, wear: number) => {
  const k = MOTTLE_PEAK * (0.55 + 0.35 * wear);
  return rgba(agedRGB(tint, wear).map((c, i) => Math.round(c * (1 - k * (1 - MOTTLE[i]! / 255)))) as RGB, 1);
};
/** A flake's ink, faded with age but never under 4.5:1 on its face; `muted` for the excerpt and the count. */
export const agedInk = (wear: number, muted = false) => rgba(STONE_INK, muted ? 0.86 - 0.14 * wear : 0.94 - 0.22 * wear);

/** Words the canvas letters: from the strings, so Thai reads Thai. */
export interface SkyWords {
  rings: Record<SkyRingKey, string>;
  today: string;
  /** New Moon, Waxing crescent, … in that order (8). */
  phases: readonly string[];
  /** The day of the lunar month, `age` days after the new Moon: "day 9", or ขึ้น / แรม N ค่ำ in Thai. */
  moonDay(age: number, waxing: boolean): string;
  pages(n: number): string;
  /** The constellation of pages at the top of the Space. */
  top: string;
  links(n: number): string;
}

/** A memory as the Sky draws it: a small mark beside the page it links or mentions most. */
export interface SkyMark {
  path: string;
  x: number;
  y: number;
  /** A folder colour name (BoardView's KIND_COLOR). */
  color: string;
  fresh: boolean;
  fading: boolean;
  /** Its memory is stale, replaced or past its `until`: the ring is drawn dashed. */
  stale: boolean;
  /** The page it sits beside (its knot faces it); absent: it sits outside the Moon and faces that. */
  near?: { x: number; y: number; degree: number } | undefined;
  links: { x: number; y: number }[];
  dotted: { x: number; y: number }[];
}

/** What a frame draws, built once per change of data or filters (never per frame). */
export interface SkyScene {
  layout: SkyLayout;
  /** The stars that pass the filters, in layout order. */
  stars: SkyStar[];
  byPath: ReadonlyMap<string, SkyStar>;
  /** The folder colour name of each page, null for none (cream). */
  color: ReadonlyMap<string, string | null>;
  /** A constellation's colour: its own folder's. */
  folderColor: ReadonlyMap<string, string | null>;
  info: ReadonlyMap<string, { excerpt: string; tags: readonly string[] }>;
  /** Links within a folder, between shown stars: the constellation lines. */
  lines: [SkyStar, SkyStar][];
  /** Links between folders, between shown stars: the paths a meteor runs along. */
  cross: [SkyStar, SkyStar][];
  /** Shown stars linked with each shown star, most linked first. */
  neighbours: ReadonlyMap<string, SkyStar[]>;
  /** Shown pages per folder. */
  counts: ReadonlyMap<string, number>;
  /** Soft glows, one where each group of a constellation's stars gathers round a most-linked page (`hubGroups`). */
  clouds: { folder: string; x: number; y: number; r: number; w: number }[];
  marks: SkyMark[];
}

export function skyScene(
  layout: SkyLayout,
  pages: readonly { path: string; excerpt: string; tags: readonly string[]; color: string | null }[],
  links: readonly SkyLinkInput[],
  shown: ((path: string) => boolean) | null,
  folderColor: ReadonlyMap<string, string | null>,
  marks: SkyMark[] = [],
): SkyScene {
  const stars = shown ? layout.stars.filter((s) => shown(s.path)) : layout.stars;
  const byPath = new Map(stars.map((s) => [s.path, s]));
  const color = new Map(pages.map((p) => [p.path, p.color]));
  const info = new Map(pages.map((p) => [p.path, { excerpt: p.excerpt, tags: p.tags }]));
  const seen = new Set<string>();
  const lines: [SkyStar, SkyStar][] = [];
  const cross: [SkyStar, SkyStar][] = [];
  const near = new Map<string, Set<SkyStar>>();
  for (const { from, to } of links) {
    const a = byPath.get(from);
    const b = byPath.get(to);
    if (!a || !b || a === b) continue;
    (near.get(a.path) ?? near.set(a.path, new Set()).get(a.path)!).add(b);
    (near.get(b.path) ?? near.set(b.path, new Set()).get(b.path)!).add(a);
    const key = from < to ? `${from}\n${to}` : `${to}\n${from}`;
    if (seen.has(key)) continue;
    seen.add(key);
    (a.folder === b.folder ? lines : cross).push([a, b]);
  }
  const neighbours = new Map([...near].map(([p, set]) => [p, [...set].sort((a, b) => b.degree - a.degree || (a.path < b.path ? -1 : 1))]));
  const counts = new Map<string, number>();
  for (const s of stars) counts.set(s.folder, (counts.get(s.folder) ?? 0) + 1);
  const byFolder = new Map<string, SkyStar[]>();
  for (const s of stars) (byFolder.get(s.folder) ?? byFolder.set(s.folder, []).get(s.folder)!).push(s);
  const clouds: SkyScene["clouds"] = [];
  for (const f of layout.folders)
    for (const group of hubGroups(f.name, byFolder.get(f.name) ?? [], near)) {
      if (group.length < 3) continue;
      const x = group.reduce((t, s) => t + s.x, 0) / group.length;
      const y = group.reduce((t, s) => t + s.y, 0) / group.length;
      const r = Math.max(500, Math.sqrt(group.reduce((t, s) => t + (s.x - x) ** 2 + (s.y - y) ** 2, 0) / group.length) * 1.9);
      clouds.push({ folder: f.name, x, y, r, w: Math.min(1, group.length / 25) });
    }
  return { layout, stars, byPath, color, folderColor, info, lines, cross, neighbours, counts, clouds, marks };
}

/**
 * A folder's stars grouped round its most linked ones (hubs), as the prototype groups them: a star joins the best hub
 * among the stars it links to in its folder, so a group is linked through, directly or by way of another member. Stars
 * with no such path come back as one group without a hub.
 */
export function hubGroups(folder: string, stars: readonly SkyStar[], near: ReadonlyMap<string, ReadonlySet<SkyStar>>): SkyStar[][] {
  if (!stars.length) return [];
  const k = Math.min(stars.length, clamp(Math.round(stars.length / 8), 3, 14));
  const hubs = [...stars].sort((a, b) => b.degree - a.degree || (a.path < b.path ? -1 : 1)).slice(0, k);
  const hubOf = new Map<SkyStar, SkyStar>(hubs.map((h) => [h, h]));
  // One pass per link step out from the hubs; a hub's reach in one folder is short, so a cap costs nothing real.
  for (let changed = true, pass = 0; changed && pass < 32; pass++) {
    changed = false;
    for (const s of stars) {
      if (hubOf.has(s)) continue;
      let best: SkyStar | undefined;
      for (const m of near.get(s.path) ?? []) {
        const h = m.folder === folder ? hubOf.get(m) : undefined;
        if (h && (!best || h.degree > best.degree)) best = h;
      }
      if (best) (hubOf.set(s, best), (changed = true));
    }
  }
  const groups = new Map<SkyStar | null, SkyStar[]>();
  for (const s of stars) {
    const h = hubOf.get(s) ?? null;
    (groups.get(h) ?? groups.set(h, []).get(h)!).push(s);
  }
  return [...groups.values()];
}

// ---------------------------------------------------------------- geometry (pure)

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
/** The Moon's radius in world units. */
export const MOON_R = 640;
const BANDM = (SKY.BAND0 + SKY.BAND1) / 2;
/** A scroll is this big against the world at scale 1. */
const CARD = 0.62;
const CARD_W = 168;
const CARD_H = 116;

/** The scale that shows the whole sky in this viewport. */
export function fitScale(w: number, h: number): number {
  const span = 2 * SKY.R;
  // The stage already sits below the bar, so the same small margin on every side.
  return Math.min(Math.max(w * 0.6, w - 60) / span, Math.max(h * 0.6, h - 60) / span);
}
/** How far the Scrolls show (0 to 1): above it a page is a scroll, not a star. */
export const scrollsAlpha = (s: number) => smooth(0.85, 1.05, s);
/**
 * Layers and light (2.5D): each kind of mark sits at a depth `z`, and the smoothed pointer (−1 to 1 on each axis) shifts
 * it by z × DRIFT px. Far stipple −0.6, dust −0.3, rings and band 0, the Moon 0.5, stars 0.2 to 1 by class, memories 1.2.
 * paintSky and pickAt both shift by `depthShift`, so what is drawn is what is clicked.
 */
export const DRIFT = 4;
export const depthShift = (z: number, drift: { x: number; y: number }): [number, number] => [drift.x * z * DRIFT, drift.y * z * DRIFT];
export const starDepth = (cls: number) => 0.2 + (cls - 1) * 0.2;
const Z_MEMORY = 1.2;
const Z_MOON = 0.5;
/** Which way a mark drawn at (x, y) faces: toward its page (or the Moon) where `at` draws that, drift and all. */
const knotAngle = (m: SkyMark, x: number, y: number, at: (wx: number, wy: number, z: number) => readonly [number, number]) => {
  const to = m.near ?? { x: 0, y: 0, degree: -1 };
  const [tx, ty] = at(to.x, to.y, to.degree < 0 ? Z_MOON : starDepth(starClass(to.degree)));
  return Math.atan2(ty - y, tx - x);
};
/** How far past a mark's ring its knot (and a fresh one's spark on it) sits. */
const KNOT_OUT = 1.6;
/** A fresh memory's spark. */
const SPARK_R = 3.2;
const Z_DUST = -0.3;
const Z_FAR = -0.6;
const NO_DRIFT = { x: 0, y: 0 } as const;
/** A page's star class by its links, as atlases group stars by brightness: 0, 1–2, 3–5, 6–9 and 10 or more. */
export const starClass = (degree: number): 1 | 2 | 3 | 4 | 5 => (degree < 1 ? 1 : degree < 3 ? 2 : degree < 6 ? 3 : degree < 10 ? 4 : 5);
/** Each class's size is that of one degree standing for it. */
const CLASS_DEGREE = [0, 0, 1.5, 4, 7.5, 12];
/** A star's radius on screen: the same for every page of a class. */
export const starRadius = (degree: number, s: number) => Math.max(2.2, (13 + 6 * Math.sqrt(CLASS_DEGREE[starClass(degree)]!)) * s);
/** A memory mark's half height on screen: it stays a small mark at every zoom, never as big as a star or a scroll. */
export const markRadius = (s: number) => Math.min(9, Math.max(5, 40 * s));
const cardScale = (degree: number) => 1 + Math.min(0.4, degree / 40);
/** A scroll's box on screen, rods included, centred on (sx, sy). */
export function scrollBox(degree: number, sx: number, sy: number, s: number): { x0: number; y0: number; x1: number; y1: number } {
  const k = s * CARD;
  const sz = cardScale(degree);
  const [w, h] = [CARD_W * sz * k, CARD_H * sz * k];
  // The margins grow with the card: the flake inside is the whole outline scaled.
  return { x0: sx - w / 2 - 6 * k * sz, y0: sy - h / 2 - 9.4 * k * sz, x1: sx + w / 2 + 6 * k * sz, y1: sy + h / 2 + 9.4 * k * sz };
}
/** A scroll's ostracon: its outline in card units (origin at the text's top-left, before turning), turn in radians, tint 0–6, wear 0–1. */
export interface Flake {
  pts: readonly (readonly [number, number])[];
  turn: number;
  tint: number;
  wear: number;
}
/** The text's area in card units: no chip or wear ever comes within 3 units of it. */
export const FLAKE_TEXT = { x0: 13, y0: 12, x1: CARD_W - 13, y1: CARD_H - 4 } as const;
const flakes = new Map<string, Flake>();
/**
 * A page's ostracon, the same every time for the same page and age: the box's rect shrunk by 4 units (so the turn stays
 * in the box), walked clockwise from the top-left corner (3 points along the top and bottom, 4 down each side), each point
 * pushed in up to J = 6 + 9 × wear (a corner 1.7×, one corner chipped deeper, two when worn past half), never within 3
 * units of the text. Wear is days / 900 in steps of 0.05.
 */
export function flakeOf(path: string, days: number): Flake {
  const wear = Math.round(Math.min(1, Math.max(0, days) / 900) * 20) / 20;
  const key = `${wear}|${path}`;
  const had = flakes.get(key);
  if (had) return had;
  const r = seeded(hash01(path) * 4294967296);
  const turn = (r() - 0.5) * 0.0804;
  const tint = Math.min(6, Math.floor(r() * 7));
  const J = 6 + 9 * wear;
  const [L, T, R, B] = [-6 + 4, -9.4 + 4, CARD_W + 6 - 4, CARD_H + 9.4 - 4];
  // How far in each edge may come: 3 units short of the text.
  const [inL, inT, inR, inB] = [FLAKE_TEXT.x0 - 3, FLAKE_TEXT.y0 - 3, FLAKE_TEXT.x1 + 3, FLAKE_TEXT.y1 + 3];
  const deep = Math.floor(r() * 4);
  const corner = (i: number, x: number, y: number, dx: number, dy: number) => {
    const d = 0.7 * (r() * J * 1.7 + (i === deep || (wear > 0.5 && i === (deep + 2) % 4) ? 0.8 * J : 0));
    return [dx > 0 ? Math.min(inL, x + d) : Math.max(inR, x - d), dy > 0 ? Math.min(inT, y + d) : Math.max(inB, y - d)] as const;
  };
  const along = (n: number, i: number) => (i + 1 + (r() - 0.5) * 0.5) / (n + 1);
  const pts: (readonly [number, number])[] = [corner(0, L, T, 1, 1)];
  for (let i = 0; i < 3; i++) pts.push([L + (R - L) * along(3, i), Math.min(inT, T + r() * J)]);
  pts.push(corner(1, R, T, -1, 1));
  for (let i = 0; i < 4; i++) pts.push([Math.max(inR, R - r() * J), T + (B - T) * along(4, i)]);
  pts.push(corner(2, R, B, -1, -1));
  for (let i = 0; i < 3; i++) pts.push([R - (R - L) * along(3, i), Math.max(inB, B - r() * J)]);
  pts.push(corner(3, L, B, 1, -1));
  for (let i = 0; i < 4; i++) pts.push([Math.min(inL, L + r() * J), B - (B - T) * along(4, i)]);
  const f: Flake = { pts, turn, tint, wear };
  if (flakes.size > 50_000) flakes.clear();
  flakes.set(key, f);
  return f;
}
/** Whether the screen point is on the flake drawn centred at (sx, sy) at zoom s: undo the place, the scale and the turn, then even-odd. */
export function inFlake(f: Flake, degree: number, sx: number, sy: number, s: number, px: number, py: number): boolean {
  const k = s * CARD * cardScale(degree);
  const [c, n] = [Math.cos(f.turn), Math.sin(f.turn)];
  const [dx, dy] = [px - sx, py - sy];
  const x = (dx * c + dy * n) / k + CARD_W / 2;
  const y = (-dx * n + dy * c) / k + CARD_H / 2;
  let inside = false;
  for (let i = 0, j = f.pts.length - 1; i < f.pts.length; j = i++) {
    const [xi, yi] = f.pts[i]!;
    const [xj, yj] = f.pts[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** A link from a to b shortened to stop 2 px short of each star (radii ra, rb); null when nothing is left. */
export function trimSegment(ax: number, ay: number, bx: number, by: number, ra: number, rb: number): [number, number, number, number] | null {
  const d = Math.hypot(bx - ax, by - ay);
  const [da, db] = [ra + 2, rb + 2];
  if (d <= da + db) return null;
  const [ux, uy] = [(bx - ax) / d, (by - ay) / d];
  return [ax + ux * da, ay + uy * da, bx - ux * db, by - uy * db];
}
export const toScreen = (cam: SkyCamera, f: SkyFrame, x: number, y: number) => ({ x: (x - cam.x) * cam.s + f.w / 2, y: (y - cam.y) * cam.s + f.h / 2 });
export const toWorld = (cam: SkyCamera, f: SkyFrame, sx: number, sy: number) => ({ x: (sx - f.w / 2) / cam.s + cam.x, y: (sy - f.h / 2) / cam.s + cam.y });

/** Most linked first, then most recent: the DOM layer's order of preference, sorted once per scene. */
export const rankStars = <S extends SkyStar>(stars: readonly S[]): S[] => [...stars].sort((a, b) => b.degree - a.degree || a.days - b.days);

/**
 * The stars that get a button in the DOM layer: the first `cap` of `ranked` on screen, with `keep` (the selected and
 * hovered) first wherever they are, at their screen places; and how many are on screen. One walk, no sort, per frame.
 */
export function starsInView<S extends SkyStar>(ranked: readonly S[], cam: SkyCamera, f: SkyFrame, keep: ReadonlySet<string>, cap: number): { kept: { star: S; x: number; y: number }[]; inView: number } {
  const must: { star: S; x: number; y: number }[] = [];
  const rest: { star: S; x: number; y: number }[] = [];
  let inView = 0;
  for (const s of ranked) {
    const x = (s.x - cam.x) * cam.s + f.w / 2;
    const y = (s.y - cam.y) * cam.s + f.h / 2;
    const on = x >= 0 && x <= f.w && y >= 0 && y <= f.h;
    if (on) inView++;
    if (keep.has(s.path)) must.push({ star: s, x, y });
    else if (on && rest.length < cap) rest.push({ star: s, x, y });
  }
  return { kept: [...must, ...rest.slice(0, Math.max(0, cap - must.length))], inView };
}

export type SkyHit = { kind: "star"; path: string } | { kind: "memory"; path: string } | { kind: "folder"; name: string };

/**
 * Paint order of scrolls, shared by paintSky and pickAt so a click opens the scroll on top: lower on screen is drawn
 * later, the current page last of all. Negative when `a` is drawn under `b`; a stable sort keeps layout order on ties.
 */
export const scrollOrder = (a: SkyStar, b: SkyStar, current: string | null) => Number(a.path === current) - Number(b.path === current) || a.y - b.y;

/** The scrolls paintSky draws, in paint order (last on top): those whose box, shadow included, meets the screen. pickAt picks from these only. */
export function scrollsOnScreen<S extends SkyStar>(stars: readonly S[], cam: SkyCamera, f: SkyFrame, current: string | null): S[] {
  const m = 30 * cam.s * CARD; // the shadow's reach
  const vis = stars.filter((p) => {
    const b = scrollBox(p.degree, (p.x - cam.x) * cam.s + f.w / 2, (p.y - cam.y) * cam.s + f.h / 2, cam.s);
    return b.x1 > -m && b.x0 < f.w + m && b.y1 > -m && b.y0 < f.h + m;
  });
  return vis.sort((a, b) => scrollOrder(a, b, current));
}

/** A constellation's hit area reaches this far past the band (world units); its card sits within it. */
export const FOLDER_REACH = 200;

/** How visible a layer must be for a click to land on it: a scroll as it fades in over the stars, the stars as they fade out. */
const PICKABLE = 0.3;

/**
 * What is under the screen point, by what is painted there, topmost first: a memory mark whose ring holds the point;
 * else a scroll shown at more than PICKABLE (the one drawn last); else, of the stars shown at more than PICKABLE and the
 * marks, one whose painted shape holds the point (the nearest to its own centre, for its size), else the nearest within
 * reach; else a constellation. A star's size is as painted: the current page's at 1.5×.
 */
export function pickAt(scene: SkyScene, cam: SkyCamera, f: SkyFrame, px: number, py: number, current: string | null = null, drift: { x: number; y: number } = NO_DRIFT): SkyHit | null {
  const s = cam.s;
  const X = (x: number) => (x - cam.x) * s + f.w / 2;
  const Y = (y: number) => (y - cam.y) * s + f.h / 2;
  // The best so far: `inside` (the point is on what is painted) beats reach; then the smaller score wins (the distance
  // over the painted radius inside, the distance in reach).
  let best: SkyHit | null = null;
  let bestIn = false;
  let bestScore = Infinity;
  const offer = (hit: SkyHit, d: number, painted: number, reach: number) => {
    if (d >= reach) return;
    const inside = d <= painted;
    const score = inside ? d / painted : d;
    if ((inside && !bestIn) || (inside === bestIn && score < bestScore)) (best = hit), (bestIn = inside), (bestScore = score);
  };
  const [mdx, mdy] = depthShift(Z_MEMORY, drift);
  // A mark's ring, its knot and a little ink round them; a fresh one's spark on the knot as well, on that side only.
  const ringR = 0.6 * markRadius(s);
  const placed = (wx: number, wy: number, z: number) => {
    const [a, b] = depthShift(z, drift);
    return [X(wx) + a, Y(wy) + b] as const;
  };
  for (const m of scene.marks) {
    const [cx, cy] = [X(m.x) + mdx, Y(m.y) + mdy];
    offer({ kind: "memory", path: m.path }, Math.hypot(cx - px, cy - py), ringR + 2.5, markRadius(s) + 5);
    if (m.fresh) {
      const th = knotAngle(m, cx, cy, placed);
      const out = ringR + KNOT_OUT;
      offer({ kind: "memory", path: m.path }, Math.hypot(cx + Math.cos(th) * out - px, cy + Math.sin(th) * out - py), SPARK_R + 2, SPARK_R + 5);
    }
  }
  if (bestIn) return best;
  const cardsA = scrollsAlpha(s);
  if (cardsA > PICKABLE) {
    // Only the scrolls painted, and the one drawn last is on top.
    let top: SkyStar | null = null;
    for (const st of scrollsOnScreen(scene.stars, cam, f, current)) {
      if (inFlake(flakeOf(st.path, st.days), st.degree, X(st.x), Y(st.y), s, px, py)) top = st;
    }
    if (top) return { kind: "star", path: top.path };
  }
  if (1 - cardsA > PICKABLE)
    for (const st of scene.stars) {
      const [dx, dy] = depthShift(starDepth(starClass(st.degree)), drift);
      const r = starRadius(st.degree, s) * (st.path === current ? 1.5 : 1);
      offer({ kind: "star", path: st.path }, Math.hypot(X(st.x) + dx - px, Y(st.y) + dy - py), r, Math.max(9, r + 5));
    }
  if (best) return best;
  if (s < f.fit * 2.6) {
    const dx = px - X(0);
    const dy = py - Y(0);
    const r = Math.hypot(dx, dy) / s;
    if (r > SKY.R0 - 100 && r < SKY.BAND1 + FOLDER_REACH) {
      const a = Math.atan2(dy, dx);
      for (const fo of scene.layout.folders) if (inSlice(a, fo)) return { kind: "folder", name: fo.name };
    }
  }
  return null;
}
const inSlice = (a: number, f: SkyFolder) => {
  let x = a;
  while (x < f.a0) x += 2 * Math.PI;
  while (x > f.a0 + 2 * Math.PI) x -= 2 * Math.PI;
  return x <= f.a1;
};

/**
 * Where a memory mark goes: beside the page it is about, on the arc left of it (never the right, where its name is), or
 * just outside the Moon when it has none. `slot`: this mark is the i-th of n about the same page (in path order), so a
 * crowd is spread evenly along the arc; without it, a hashed place on the arc. As a centre, a distance and an angle.
 */
function markSpot(path: string, near: SkyStar | undefined, slot?: { i: number; n: number }): { cx: number; cy: number; d: number; a: number } {
  const a = hash01(path) * 2 * Math.PI;
  if (!near) return { cx: 0, cy: 0, d: MOON_R + 90 + hash01(path, 0x9e3779b9) * 120, a };
  const left = Math.PI * (0.6 + 0.8 * (slot ? (slot.i + 0.5) / slot.n : hash01(path, 0x85ebca6b)));
  // A crowd stands farther off, so its rings keep apart along the longer arc.
  return { cx: near.x, cy: near.y, d: 110 * Math.max(1, Math.sqrt((slot?.n ?? 1) / 3)), a: left };
}
export function markPlace(path: string, near: SkyStar | undefined, slot?: { i: number; n: number }): { x: number; y: number } {
  const { cx, cy, d, a } = markSpot(path, near, slot);
  return { x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d };
}
/** World units a mark keeps between its centre and a star's drawn edge (its ring at the Stars zoom and a gap), and another crowd's mark. */
export const MARK_CLEAR = 34;
export const MARK_APART = 40;
/**
 * Every memory mark's place (markPlace), each nudged along its arc, then farther out, until it clears every star in
 * `stars` (at its size as the current page) and every mark placed before it. A crowd about one page keeps its even spread
 * where nothing is in the way. Deterministic: the same marks and stars give the same places. With nowhere clear, the first place.
 */
export function placeMarks(items: readonly { path: string; near: SkyStar | undefined; slot?: { i: number; n: number } }[], stars: readonly SkyStar[]): { x: number; y: number }[] {
  const CELL = 256;
  const grid = new Map<number, number[]>();
  const cellOf = (x: number, y: number) => (Math.floor(x / CELL) + 32768) * 65536 + (Math.floor(y / CELL) + 32768);
  /** [x, y, clearance] three at a time: the stars, then each mark as it is placed. */
  const put = (x: number, y: number, r: number) => {
    const k = cellOf(x, y);
    (grid.get(k) ?? grid.set(k, []).get(k)!).push(x, y, r);
  };
  let reach = MARK_APART;
  for (const p of stars) {
    const r = starRadius(p.degree, 1) * 1.5 + MARK_CLEAR;
    reach = Math.max(reach, r);
    put(p.x, p.y, r);
  }
  const blocked = (x: number, y: number) => {
    for (let gx = Math.floor((x - reach) / CELL); gx <= Math.floor((x + reach) / CELL); gx++)
      for (let gy = Math.floor((y - reach) / CELL); gy <= Math.floor((y + reach) / CELL); gy++) {
        const q = grid.get((gx + 32768) * 65536 + (gy + 32768));
        // Every star, and every mark placed before (its own crowd's too: a nudged mark must not land on a neighbour).
        if (q) for (let i = 0; i < q.length; i += 3) if (Math.hypot(q[i]! - x, q[i + 1]! - y) < q[i + 2]!) return true;
      }
    return false;
  };
  return items.map(({ path, near, slot }) => {
    const { cx, cy, d, a } = markSpot(path, near, slot);
    // Steps of about 36 world units along the arc, and less than a third of the way to a crowd's next mark.
    const spread = slot && slot.n > 1 ? (0.8 * Math.PI) / slot.n / 3 : Infinity;
    let at = { x: cx + Math.cos(a) * d, y: cy + Math.sin(a) * d };
    search: for (const out of [1, 1.3, 1.6, 2])
      for (const k of [0, 1, -1, 2, -2, 3, -3]) {
        const da = d * out;
        const b = a + k * Math.min(36 / da, spread);
        const [x, y] = [cx + Math.cos(b) * da, cy + Math.sin(b) * da];
        if (!blocked(x, y)) {
          at = { x, y };
          break search;
        }
      }
    put(at.x, at.y, MARK_APART);
    return at;
  });
}

// ---------------------------------------------------------------- tonight's Moon

const MONTH = 29.530588853;
/**
 * The Moon's phase at `now`: days since a known new Moon (2000-01-06 18:14 UTC) over the mean synodic month.
 * shortcut: mean synodic month, good to about a day; use an ephemeris if it must be exact.
 */
export function moonPhase(now: number): { lit: number; waxing: boolean; index: number; age: number } {
  const age = ((((now - Date.UTC(2000, 0, 6, 18, 14)) / 864e5) % MONTH) + MONTH) % MONTH;
  return { lit: (1 - Math.cos((2 * Math.PI * age) / MONTH)) / 2, waxing: age < MONTH / 2, index: Math.round((age / MONTH) * 8) % 8, age };
}

// ---------------------------------------------------------------- painted once

function offscreen(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] | null {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  const g = c.getContext("2d");
  return g ? [c, g] : null;
}
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const painted = new Map<string, HTMLCanvasElement | null>();
const once = (key: string, paint: () => HTMLCanvasElement | null) => (painted.has(key) ? painted.get(key)! : (painted.set(key, paint()), painted.get(key)!));

/** Limestone grain, multiplied over a flake's face: soft mottles, speckle and a few small pits. */
const limestone = () =>
  once("limestone", () => {
    const o = offscreen(256, 256);
    if (!o) return null;
    const [c, g] = o;
    const r = seeded(7);
    g.fillStyle = "#fff";
    g.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 70; i++) {
      const [x, y, R] = [r() * 256, r() * 256, 8 + r() * 40];
      const m = g.createRadialGradient(x, y, 0, x, y, R);
      m.addColorStop(0, `rgba(150,125,90,${0.05 + r() * 0.06})`);
      m.addColorStop(1, "rgba(150,125,90,0)");
      g.fillStyle = m;
      g.fillRect(x - R, y - R, 2 * R, 2 * R);
    }
    for (let i = 0; i < 2600; i++) {
      const v = (110 + r() * 90) | 0;
      g.fillStyle = `rgba(${v},${v - 12},${v - 30},${0.08 + r() * 0.18})`;
      g.fillRect(r() * 256, r() * 256, r() < 0.9 ? 1 : 2, r() < 0.9 ? 1 : 2);
    }
    for (let i = 0; i < 40; i++) {
      const [x, y] = [r() * 256, r() * 256];
      g.fillStyle = "rgba(90,70,45,.35)";
      g.beginPath();
      g.arc(x, y, 0.6 + r() * 1.1, 0, 7);
      g.fill();
      g.fillStyle = "rgba(255,255,255,.6)";
      g.beginPath();
      g.arc(x + 0.7, y + 0.7, 0.5, 0, 7);
      g.fill();
    }
    return c;
  });
/** The Moon's face. */
const moonFace = () =>
  once("moon", () => {
    const o = offscreen(256, 256);
    if (!o) return null;
    const [c, g] = o;
    const r = seeded(5);
    const base = g.createRadialGradient(100, 90, 10, 128, 128, 128);
    base.addColorStop(0, "#FFD3B0");
    base.addColorStop(0.6, "#F7893F");
    base.addColorStop(1, "#D9500A");
    g.fillStyle = base;
    g.beginPath();
    g.arc(128, 128, 128, 0, 7);
    g.fill();
    g.save();
    g.clip();
    for (let k = 0; k < 14; k++) {
      const [x, y, rr] = [40 + r() * 176, 40 + r() * 176, 14 + r() * 34];
      const m = g.createRadialGradient(x, y, 0, x, y, rr);
      m.addColorStop(0, "rgba(140,45,5,.22)");
      m.addColorStop(1, "rgba(140,45,5,0)");
      g.fillStyle = m;
      g.fillRect(x - rr, y - rr, 2 * rr, 2 * rr);
    }
    for (let k = 0; k < 26; k++) {
      const [x, y, rr] = [r() * 256, r() * 256, 2 + r() * 7];
      g.strokeStyle = "rgba(255,225,200,.22)";
      g.beginPath();
      g.arc(x, y, rr, 0, 7);
      g.stroke();
    }
    g.restore();
    return c;
  });
/** The fine dust: one tile of tiny stars, repeated at screen scale. */
const dust = (night: boolean) =>
  once(`dust-${night}`, () => {
    const o = offscreen(512, 512);
    if (!o) return null;
    const [c, g] = o;
    const r = seeded(13);
    for (let i = 0; i < 260; i++) {
      const a = 0.08 + r() * r() * 0.6;
      g.fillStyle = night ? `rgba(240,234,224,${a})` : `rgba(31,27,20,${a * 0.35})`;
      const z = r() < 0.05 ? 1.6 : 0.7 + r() * 0.5;
      g.fillRect(r() * 512, r() * 512, z, z);
    }
    return c;
  });
/**
 * The far sky, engraved: a Milky Way of stipple (about 6,000 seeded dots along a wavy band), at night a dark waterway
 * along its spine (Nut's Milky Way), and fine stars round it. Painted once per theme and drawn behind everything,
 * turning slowly and moving less than the near sky. No gradients and no `ctx.filter` (older WKWebView has none).
 */
export const DEEP_PX = 1400;
const deepSky = (night: boolean) =>
  once(`deep-${night}`, () => {
    const o = offscreen(DEEP_PX, DEEP_PX);
    if (!o) return null;
    const [c, g] = o;
    const r = seeded(9);
    const half = DEEP_PX / 2;
    g.translate(half, half);
    g.rotate(-0.5);
    const wave = (x: number) => Math.sin(x / 260) * 70;
    // Drawn at about 0.6× at the whole-Sky zoom: dots of 0.8 to 2 px here are 0.5 to 1.2 px on screen. Denser toward
    // the band's spine.
    for (let i = 0; i < 6000; i++) {
      const x = (r() - 0.5) * 1400;
      const y = (r() + r() + r() - 1.5) * 75 + wave(x);
      const a = night ? 0.05 + r() * 0.12 : 0.06 + r() * 0.14;
      g.fillStyle = night ? `rgba(241,233,219,${a})` : `rgba(122,90,58,${a})`;
      const z = 0.8 + r() * 1.2;
      g.fillRect(x, y, z, z);
    }
    if (night) {
      g.strokeStyle = "rgba(6,5,4,.5)";
      g.lineWidth = 5;
      g.lineCap = "round";
      g.beginPath();
      for (let x = -480; x <= 480; x += 10) g.lineTo(x, wave(x) + Math.sin(x / 90) * 9);
      g.stroke();
    }
    for (let i = 0; i < 1100; i++) {
      const [x, y] = [(r() - 0.5) * 1500, (r() - 0.5) * 1500];
      g.fillStyle = night ? `rgba(240,234,224,${0.08 + r() * 0.4})` : `rgba(31,27,20,${0.04 + r() * 0.12})`;
      const z = r() < 0.03 ? 1.8 : 0.5 + r() * 0.7;
      g.fillRect(x, y, z, z);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalCompositeOperation = "destination-in";
    const fade = g.createRadialGradient(half, half, 300, half, half, half);
    fade.addColorStop(0, "rgba(0,0,0,1)");
    fade.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = fade;
    g.fillRect(0, 0, DEEP_PX, DEEP_PX);
    return c;
  });
/**
 * A tile of faint grey noise laid over the sky's background gradient: dark gradients across a wide screen step one
 * 8-bit level at a time, and the steps show as rings; under a level of noise they do not.
 */
const dither = () =>
  once("dither", () => {
    const o = offscreen(128, 128);
    if (!o || typeof o[1].createImageData !== "function") return null;
    const [c, g] = o;
    const img = g.createImageData(128, 128);
    const r = seeded(21);
    for (let i = 0; i < img.data.length; i += 4) (img.data[i] = img.data[i + 1] = img.data[i + 2] = 128), (img.data[i + 3] = Math.round(r() * 4));
    g.putImageData(img, 0, 0);
    return c;
  });
const ditherFills = new WeakMap<CanvasRenderingContext2D, CanvasPattern | null>();

/** One constellation glow: a soft round wash whose edge falls off smoothly (no ring where a two-stop gradient bends). */
function cloud(g: CanvasRenderingContext2D, x: number, y: number, r: number, col: RGB, a: number, night: boolean) {
  const peak = (night ? 0.085 : 0.9) * a;
  const m = g.createRadialGradient(x, y, 0, x, y, r);
  m.addColorStop(0, rgba(col, peak));
  m.addColorStop(0.22, rgba(col, peak * 0.72));
  m.addColorStop(0.45, rgba(col, peak * 0.4));
  m.addColorStop(0.7, rgba(col, peak * 0.14));
  m.addColorStop(1, rgba(col, 0));
  g.fillStyle = m;
  g.fillRect(x - r, y - r, 2 * r, 2 * r);
}
const cloudColor = (scene: SkyScene, th: SkyTheme, folder: string): RGB => {
  const name = scene.folderColor.get(folder) ?? "cream";
  return parseColor(th.night ? th.star[name]! : th.soft[name]!) ?? [128, 128, 128];
};
/** A soft glow per colour. */
const glow = (color: string) =>
  once(`glow-${color}`, () => {
    const o = offscreen(64, 64);
    const rgb = parseColor(color);
    if (!o || !rgb) return null;
    const [c, g] = o;
    const grd = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    grd.addColorStop(0, "rgba(255,255,255,1)");
    grd.addColorStop(0.18, color);
    grd.addColorStop(0.45, rgba(rgb, 0.35));
    grd.addColorStop(1, rgba(rgb, 0));
    g.fillStyle = grd;
    g.fillRect(0, 0, 64, 64);
    return c;
  });

// ---------------------------------------------------------------- text

const THAI = /[\u0E00-\u0E7F]/;
const graphemes = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "grapheme" }) : null;
const thaiWords = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("th", { granularity: "word" }) : null;
const words = typeof Intl.Segmenter === "function" ? new Intl.Segmenter(undefined, { granularity: "word" }) : null;
/** Without Intl.Segmenter: code points, each combining mark (Thai tone marks, upper and lower vowels and sara am too) and joiner kept with the one before. */
const splitGraphemes = (s: string): string[] => {
  if (graphemes) return [...graphemes.segment(s)].map((x) => x.segment);
  const out: string[] = [];
  let join = false;
  for (const ch of s) {
    if (out.length && (join || /[\p{M}\u0E33\u0EB3\u200D\uFE0F]/u.test(ch))) out[out.length - 1] += ch;
    else out.push(ch);
    join = ch === "\u200D";
  }
  return out;
};
const widths = new Map<string, number>();
/** Bumped when a font finishes loading: lettering measured before it (widths, page-name placements) is stale. */
let fontGen = 0;
/** What a `loadingdone` on document.fonts does (exported for tests). */
export const fontsLoaded = () => void (fontGen++, widths.clear(), names.clear(), wraps.clear());
if (typeof document !== "undefined") document.fonts?.addEventListener?.("loadingdone", fontsLoaded);
const widthOf = (ctx: CanvasRenderingContext2D, text: string) => {
  const key = `${ctx.font}|${ctx.letterSpacing}|${text}`;
  let w = widths.get(key);
  if (w === undefined) widths.set(key, (w = ctx.measureText(text).width));
  return w;
};

/** Thai is never letterspaced: whatever tracking a caller asks for, a line with Thai in it is set solid. */
const trackOf = (text: string, track: number) => (THAI.test(text) ? 0 : track);
/** The length `arcText` lays `text` along its circle. */
const arcLength = (ctx: CanvasRenderingContext2D, text: string, track: number) => {
  const tr = trackOf(text, track);
  return splitGraphemes(text).reduce((t, ch) => t + widthOf(ctx, ch) + tr, 0) - tr;
};

/** Text set along a circle, upright and left to right on both the top and the bottom of the sky. */
function arcText(ctx: CanvasRenderingContext2D, text: string, cx: number, cy: number, r: number, mid: number, tracking: number, halo: string | null, upto = 1, along?: 1 | -1) {
  const track = trackOf(text, tracking);
  const glyphs = splitGraphemes(text).map((ch) => ({ ch, w: widthOf(ctx, ch) + track }));
  const L = glyphs.reduce((t, g) => t + g.w, 0) - track;
  // Upright on the bottom of the sky, unless `along` says which way (text that continues another's line).
  const dir = along ?? (Math.sin(mid) > 0.15 ? -1 : 1);
  // Written in left to right as `upto` runs from 0 to 1, each grapheme fading in as the pen reaches it.
  const shown = glyphs.length * upto;
  let acc = 0;
  ctx.textAlign = "center";
  for (const [i, g] of glyphs.entries()) {
    if (i >= shown) break;
    const a = mid + (dir * (acc + (g.w - track) / 2 - L / 2)) / r;
    acc += g.w;
    ctx.save();
    ctx.globalAlpha *= clamp(shown - i, 0, 1);
    ctx.translate(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    ctx.rotate(a + (dir * Math.PI) / 2);
    if (halo) (ctx.lineWidth = 4), (ctx.strokeStyle = halo), (ctx.lineJoin = "round"), ctx.strokeText(g.ch, 0, 0);
    ctx.fillText(g.ch, 0, 0);
    ctx.restore();
  }
  ctx.textAlign = "left";
  return L;
}

/** A folder's name as the band letters it: uppercase and tracked in Latin; Thai as written, cut only at a word's end. */
interface BandName { thai: boolean; track: number; glyphs: string[]; cuts: Set<number>; w100: number[] | null; ell100: number }
const names = new Map<string, BandName>();
function bandName(text: string): BandName {
  let n = names.get(text);
  if (n) return n;
  const thai = THAI.test(text);
  const label = thai ? text : text.toLocaleUpperCase();
  const glyphs = splitGraphemes(label);
  const ends = new Set<number>();
  if (thai && thaiWords) {
    let at = 0;
    for (const w of thaiWords.segment(label)) ends.add((at += splitGraphemes(w.segment).length));
  }
  const cuts = new Set<number>();
  // Latin names of several words are cut only at a word's end; a single word anywhere between graphemes.
  const spaced = !thai && /\S\s+\S/.test(label);
  const ok = (k: number) => (thai ? !thaiWords || ends.has(k) : !spaced || k === glyphs.length || /\s/.test(glyphs[k]!));
  for (let k = 1; k <= glyphs.length; k++) if (ok(k) && !LEADING_VOWEL.test(glyphs.slice(0, k).join("").trimEnd())) cuts.add(k);
  // Thai is never tracked.
  n = { thai, track: thai ? 0 : 0.16, glyphs, cuts, w100: null, ell100: 0 };
  names.set(text, n);
  return n;
}

/** A Thai vowel written before its consonant (U+0E40 to U+0E44) never ends a cut. */
const LEADING_VOWEL = /[\u0E40-\u0E44]$/;
/**
 * `line` cut to fit `maxW` with an ellipsis: whole words dropped from the end (Thai words too, by Intl.Segmenter); a
 * single word too long for the line is cut between graphemes, never inside one.
 */
export function ellipsize(ctx: CanvasRenderingContext2D, line: string, maxW: number): string {
  const fits = (t: string) => ctx.measureText(`${t.trimEnd()}…`).width <= maxW;
  if (fits(line)) return `${line.trimEnd()}…`;
  const parts = words ? [...words.segment(line)].map((x) => x.segment) : line.split(/(?<=\s)/);
  while (parts.length > 1) {
    parts.pop();
    const t = parts.join("");
    if (t.trim() && !LEADING_VOWEL.test(t.trimEnd()) && fits(t)) return `${t.trimEnd()}…`;
  }
  // Down to the ellipsis alone when not even one grapheme fits; never a lone leading vowel.
  const gs = splitGraphemes(parts[0] ?? "");
  while (gs.length > 0 && (!fits(gs.join("")) || LEADING_VOWEL.test(gs.join("").trimEnd()))) gs.pop();
  return `${gs.join("").trimEnd()}…`;
}

/** Lines of `text` that fit `maxW`, wrapped at words (Thai too), the last one cut with an ellipsis. */
const wraps = new Map<string, string[]>();
function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number, maxLines: number): string[] {
  const key = `${ctx.font}|${maxW}|${maxLines}|${text}`;
  const hit = wraps.get(key);
  if (hit) return hit;
  // A word too long for a whole line (a long Thai run with no break) is cut between graphemes, on any line.
  const parts = (words ? [...words.segment(text)].map((s) => s.segment) : text.split(/(?<=\s)/)).flatMap((p) => (ctx.measureText(p.trim()).width > maxW ? splitGraphemes(p) : [p]));
  const lines: string[] = [];
  let cur = "";
  let over = false;
  for (const part of parts) {
    const t = cur + part;
    if (!cur || /^[\s,.;:!?…)]/.test(part) || ctx.measureText(t).width <= maxW) {
      cur = t;
      continue;
    }
    lines.push(cur.trimEnd());
    cur = part.trimStart();
    if (lines.length === maxLines) {
      over = true;
      break;
    }
  }
  if (!over && cur) lines.push(cur);
  if (over || lines.length > maxLines) {
    lines.length = maxLines;
    lines[maxLines - 1] = ellipsize(ctx, lines[maxLines - 1]!, maxW);
  }
  wraps.set(key, lines);
  return lines;
}

// ---------------------------------------------------------------- the frame

export interface SkyPaintState {
  /** The page or memory under the pointer. */
  hover: string | null;
  /** The page shown as current: hovered, else focused or selected. Its links are drawn in Moon orange. */
  current: string | null;
  hoverFolder: string | null;
  /** The intro, 0 to 1 (1 with reduced motion). */
  intro: number;
  now: number;
  /** The frame's clock in ms (performance.now): what moves on its own reads it. 0 when nothing should move. */
  time?: number;
  /** Motion is allowed: meteors, flares, draw-ons, running light, the ripple. False under reduced motion or the app's setting. */
  moving?: boolean;
  /**
   * The sky's own loop runs (on screen, window shown and focused, motion on). False on a frame drawn for the camera
   * alone (a glide, a flight after a blur): `time` is then frozen, nothing grows in over time and no meteor starts.
   * Defaults to `moving`.
   */
  ambient?: boolean;
  /** The pointer over the sky, in CSS pixels; null when it is elsewhere. The time ring under it brightens. */
  pointer?: { x: number; y: number } | null;
  /** What moves across frames (SkyView keeps one per view); without it nothing moves on its own. */
  motion?: SkyMotion | null;
  /** A box on screen (the status pill) that page names keep 8 px clear of. */
  avoid?: { x0: number; y0: number; x1: number; y1: number } | null;
}

/** What a frame lettered: each page name's box on screen (x0, y0, x1, y1). */
export interface SkyPainted { labels: readonly (readonly number[])[] }

/** Motion that lasts across frames: a meteor on its way, pages it reached (flaring), the current page's links drawing out, the ripple of a click. */
export interface SkyMotion {
  meteor: { a: SkyStar; b: SkyStar; t0: number } | null;
  nextMeteor: number;
  flares: Map<string, number>;
  focus: string | null;
  focusAt: number;
  ripple: { path: string; at: number } | null;
  /**
   * The draw-ons seen, keyed `mem:<path>` (a fresh memory's ring closing) or `ray:<path>@<day>` (a page edited on that
   * day, its rays drawing out): `at`, when it started on the frame's clock, -Infinity once it is shown complete; `day`, the
   * day it was first seen. Kept by day, not by what is shown, so a filter that hides a page and shows it again does not
   * draw it on again; dropped two days after it was first seen.
   */
  since: Map<string, { at: number; day: number }>;
  /** The pointer's drift (−1 to 1 on each axis), eased each frame of the sky's own loop; what pickAt must be given. */
  drift: { x: number; y: number };
}
export const skyMotion = (): SkyMotion => ({ meteor: null, nextMeteor: 3500, flares: new Map(), focus: null, focusAt: -1e9, ripple: null, since: new Map(), drift: { x: 0, y: 0 } });
/** How long a fresh memory's ring and a today page's rays take to draw on (ms). */
const DRAW_ON_MS = 600;
/** The day each motion last pruned `since` on. */
const sincePruned = new WeakMap<SkyMotion, number>();
const DAY_MS = 864e5;
/** Motions whose draw-ons were all marked done when motion stopped, and not started since. */
const settled = new WeakSet<SkyMotion>();
/**
 * Every draw-on begun counts as done, also those of pages no frame draws now (filtered, off screen, in the Scrolls), and
 * the current page's ticks and links: none resumes half drawn when motion comes back. Also called when the tab hides,
 * since its frames (and the clock) stop then without a frame to say so.
 */
export function settleMotion(motion: SkyMotion): void {
  for (const e of motion.since.values()) e.at = -Infinity;
  motion.focusAt = -1e9;
  settled.add(motion);
}
/**
 * A draw-on's progress (0 to 1) for `key`, from its entry in `since`, starting it now when there is none. With no motion
 * or no ambient clock it is shown complete and marked done, so it never plays again, nor partly when motion comes back.
 */
function drawOn(motion: SkyMotion, key: string, live: boolean, t: number, day: number): number {
  const e = motion.since.get(key);
  if (!live) {
    if (e?.at !== -Infinity) motion.since.set(key, { at: -Infinity, day: e?.day ?? day });
    return 1;
  }
  if (!e) return motion.since.set(key, { at: t, day }), 0;
  return clamp((t - e.at) / DRAW_ON_MS, 0, 1);
}
/** How long a flare lasts, and how many may be alight at once (the oldest go first). */
export const FLARE_MS = 900;
export const MAX_FLARES = 32;
/** A meteor's flight. */
const METEOR_MS = 1500;
/** Pages edited today whose rays a frame draws at most. */
const MAX_RAYS = 600;
/**
 * Stars this far behind the intro's wavefront (world units) are lit by its crest, those nearest it first. In an intro
 * frame at most MAX_CREST stars are drawn one by one (crest-lit, large or linked alike); the rest are batched.
 */
const CREST_BAND = 520;
export const MAX_CREST = 300;
/** Page names a frame considers at most (the current page's, then the most linked in view). */
export const MAX_LABELS = 400;
/** Names keep this clear of the status pill (px). */
const PILL_CLEAR = 8;

/** Per scene: its stars' distances from the Moon, sorted (the crest's window), and each star's rank (most linked first). */
const sceneIndex = new WeakMap<SkyScene, { rads: Float64Array; rank: Int32Array }>();
function indexOf(scene: SkyScene) {
  let ix = sceneIndex.get(scene);
  if (!ix) {
    const order = scene.stars.map((_, i) => i).sort((a, b) => scene.stars[b]!.degree - scene.stars[a]!.degree || scene.stars[a]!.days - scene.stars[b]!.days || a - b);
    const rank = new Int32Array(scene.stars.length);
    for (const [r, i] of order.entries()) rank[i] = r;
    ix = { rads: Float64Array.from(scene.stars, (p) => p.rad).sort(), rank };
    sceneIndex.set(scene, ix);
  }
  return ix;
}
/** The first index in `xs` (sorted) whose value is above `v`. */
const above = (xs: Float64Array, v: number) => {
  let [lo, hi] = [0, xs.length];
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (xs[mid]! <= v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};
/** The names a still frame lettered, kept per scene with what placed them: a frame that only moves the sky's own motion reuses them. */
type Placed = { path: string; title: string; x: number; y: number; z: number; font: string; track: string; a: number; box: number[] };
const placements = new WeakMap<SkyScene, { key: string; placed: Placed[]; paths: Set<string> }>();
/** Names that are never left out for want of a place clear of the stars: the first this many (by rank) in view, and every hub's. */
export const SURE_NAMES = 8;

function fourPoint(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number) {
  ctx.beginPath();
  fourPath(ctx, x, y, r, rot);
}
/** A four-point star added to the current path, as its own closed subpath. */
function fourPath(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number) {
  for (let i = 0; i < 8; i++) {
    const a = rot + (i * Math.PI) / 4;
    const rr = i % 2 ? r * 0.3 : r;
    if (i) ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
    else ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
  }
  ctx.closePath();
}
/**
 * The lit facets of a four-point star added to the current path: on each point, the half (centre, tip, inner corner)
 * whose inner corner lies toward the light at the upper left; both halves of a point aimed straight at it.
 */
function litFacets(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, rot: number) {
  for (let k = 0; k < 4; k++) {
    const tip = rot + (k * Math.PI) / 2;
    const [tx, ty] = [x + Math.cos(tip) * r, y + Math.sin(tip) * r];
    const toLight = (a: number) => -Math.cos(a) - Math.sin(a);
    const [a0, a1] = [tip - Math.PI / 4, tip + Math.PI / 4];
    const [d0, d1] = [toLight(a0), toLight(a1)];
    for (const [a, d, other] of [[a0, d0, d1], [a1, d1, d0]] as const) {
      if (d < other - 1e-6) continue;
      ctx.moveTo(x, y);
      ctx.lineTo(tx, ty);
      ctx.lineTo(x + Math.cos(a) * r * 0.3, y + Math.sin(a) * r * 0.3);
      ctx.closePath();
    }
  }
}

/** Sprite radii (CSS px), each √2 the last: a star is drawn from the smallest at least its size, scaled down at most √2. */
const SPRITE_R = [4, 5.66, 8, 11.3, 16, 22.6, 32];
/** Hairlines in a sprite are this much heavier, so scaled by 1/√2 to 1 they stay within about ±20 % of their width. */
const SPRITE_LINE = 1.19;
const sprites = new Map<string, { img: HTMLCanvasElement; half: number; R: number } | null>();
/** The theme and pixel ratio the sprites were painted for: another drops them all. */
let spritesFor = "";
/** Sprites kept at most: one zoom's set is about 9 colours × 5 classes × 2 rotations × 2 steps; the oldest go first. */
const MAX_SPRITES = 400;
/** Drops every cached star sprite (SkyView calls it when the Sky unmounts). */
export const releaseSkySprites = () => void (sprites.clear(), (spritesFor = ""), painted.delete("limestone"));
/**
 * A page star with its shadow, lit facets, ink outline, short rays (class 4–5) and a hub's second contour, painted once
 * per class, colour, rotation, theme, pixel ratio and size step, so a frame draws each star as one image. Null without
 * offscreen canvases (tests) or for a star larger than the largest step: it is then drawn as paths. `half`: half the
 * image's width in CSS px, the star at its centre.
 */
function starSprite(cls: number, color: string, rot: number, night: boolean, dpr: number, rd: number) {
  const R = SPRITE_R.find((l) => l >= rd);
  if (R === undefined) return null;
  const set = `${night}|${dpr}`;
  if (set !== spritesFor) (sprites.clear(), (spritesFor = set));
  const key = `${cls}|${color}|${rot}|${R}`;
  const hit = sprites.get(key);
  if (hit !== undefined) return hit;
  // A whole number of device pixels, with the star drawn at the image's true centre.
  const px = Math.ceil(2 * (R + 7) * dpr);
  const half = px / 2 / dpr;
  const o = offscreen(px, px);
  let out: { img: HTMLCanvasElement; half: number; R: number } | null = null;
  if (o) {
    const [c, g] = o;
    g.scale(dpr, dpr);
    drawStar(g, half, half, R, rot, cls, color, night, SPRITE_LINE);
    out = { img: c, half, R };
  }
  if (sprites.size >= MAX_SPRITES) sprites.delete(sprites.keys().next().value!);
  sprites.set(key, out);
  return out;
}
/** One star as the atlas draws it: shadow (class 3+), body, lit facets and ink outline (class 3+), rays (4+), contour (5). */
function drawStar(g: CanvasRenderingContext2D, x: number, y: number, rd: number, rot: number, cls: number, color: string, night: boolean, line = 1) {
  if (cls >= 3) {
    const k = 1 + 0.35 * cls;
    g.fillStyle = night ? "rgba(0,0,0,.5)" : "rgba(61,56,48,.18)";
    fourPoint(g, x + k, y + 1.4 * k, rd, rot);
    g.fill();
  }
  g.fillStyle = color;
  fourPoint(g, x, y, rd, rot);
  g.fill();
  if (cls < 3) return;
  g.save();
  g.globalAlpha *= night ? 0.3 : 0.2;
  g.fillStyle = "#FFFFFF";
  g.beginPath();
  litFacets(g, x, y, rd, rot);
  g.fill();
  g.restore();
  g.lineWidth = 0.6 * line;
  g.strokeStyle = night ? "rgba(241,233,219,.4)" : "#1A1715";
  fourPoint(g, x, y, rd, rot);
  g.stroke();
  if (cls >= 4) {
    g.lineWidth = 0.7 * line;
    g.strokeStyle = color;
    g.beginPath();
    for (let k = 0; k < 4; k++) {
      const ang = rot + Math.PI / 4 + (k * Math.PI) / 2;
      g.moveTo(x + Math.cos(ang) * rd * 0.45, y + Math.sin(ang) * rd * 0.45);
      g.lineTo(x + Math.cos(ang) * rd * 0.85, y + Math.sin(ang) * rd * 0.85);
    }
    g.stroke();
  }
  if (cls === 5) {
    g.lineWidth = 0.6 * line;
    g.strokeStyle = color;
    fourPoint(g, x, y, rd + 2.4, rot);
    g.stroke();
  }
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
/** A link's curve bends a little toward the Moon: by at most a tenth of its length, so a long link never loops wide. */
const ctrl = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  const [mx, my] = [(a.x + b.x) / 2, (a.y + b.y) / 2];
  const d = Math.hypot(mx, my);
  const k = d > 0 ? Math.min(0.15 * d, 0.1 * Math.hypot(a.x - b.x, a.y - b.y)) / d : 0;
  return { x: mx * (1 - k), y: my * (1 - k) };
};
const bez = (a: { x: number; y: number }, c: { x: number; y: number }, b: { x: number; y: number }, u: number) => ({
  x: (1 - u) * (1 - u) * a.x + 2 * (1 - u) * u * c.x + u * u * b.x,
  y: (1 - u) * (1 - u) * a.y + 2 * (1 - u) * u * c.y + u * u * b.y,
});
/** How close the pointer is to a ring, 0 to 1, in world units; the brightening falls off over about a ring's spacing. */
const nearRing = (pr: number, rr: number) => (pr > 0 ? Math.exp(-(((pr - rr) / 260) ** 2)) : 0);
/** A time ring's graduation: days of a week, days of a month, weeks of a quarter, months of a year; none on the others. */
export const ringTicks = (key: SkyRingKey): number => ({ today: 0, week: 7, month: 30, quarter: 13, year: 12, older: 0 })[key];
/** The ring the pointer is on (an index into the layout's rings), or -1: SkyView asks for a frame only when it changes. */
export function ringAt(layout: SkyLayout, cam: SkyCamera, f: SkyFrame, px: number, py: number): number {
  if (1 - smooth(0.6, 1, cam.s) < 0.01) return -1;
  const pr = Math.hypot(px - ((0 - cam.x) * cam.s + f.w / 2), py - ((0 - cam.y) * cam.s + f.h / 2)) / cam.s;
  return layout.rings.findIndex((r) => r.key !== "today" && nearRing(pr, r.radius) > 0.5);
}

/**
 * Where a ring's name goes beside the pointer: of the places either side of it along the ring (nearest first) where the
 * name is wholly on screen, the one with fewest stars under it; with none on screen, at the pointer. Kept per scene,
 * ring, camera, the name's width and font, with the pointer's angle to a degree.
 */
const ringLabels = new WeakMap<SkyScene, { key: string; mid: number }>();
export function ringLabelAt(scene: SkyScene, ring: number, rr: number, pa: number, half: number, fs: number, X: (x: number) => number, Y: (y: number) => number, cx: number, cy: number, W: number, H: number): number {
  // The name's width (`half`, its size and the font generation): a font that loads late measures it again.
  const key = `${ring}|${rr}|${cx}|${cy}|${W}|${H}|${Math.round((pa * 180) / Math.PI)}|${half}|${fs}|${fontGen}`;
  const known = ringLabels.get(scene);
  if (known?.key === key) return known.mid;
  // Stars near the ring's lettering, by angle in 2° bins.
  const BINS = 180;
  const bins = new Uint16Array(BINS);
  const band = fs + 8;
  for (const p of scene.stars) {
    const [x, y] = [X(p.x), Y(p.y)];
    if (x < 0 || x > W || y < 0 || y > H || Math.abs(Math.hypot(x - cx, y - cy) - (rr - 5)) > band) continue;
    const b = Math.floor((((Math.atan2(y - cy, x - cx) / (2 * Math.PI)) % 1) + 1) % 1 * BINS) % BINS;
    bins[b] = Math.min(65535, bins[b]! + 1);
  }
  const count = (mid: number) => {
    let n = 0;
    const [b0, b1] = [Math.floor(((mid - half) / (2 * Math.PI)) * BINS), Math.floor(((mid + half) / (2 * Math.PI)) * BINS)];
    for (let b = b0; b <= b1; b++) n += bins[((b % BINS) + BINS) % BINS]!;
    return n;
  };
  // The name's arc, at its ends and every few degrees between, a line's height either side of where it is set.
  const onScreen = (mid: number) => {
    for (let u = -1; u <= 1.001; u += 0.25)
      for (const d of [-5 - fs, -5 + fs]) {
        const a = mid + u * half;
        const [x, y] = [cx + Math.cos(a) * (rr + d), cy + Math.sin(a) * (rr + d)];
        if (x < 0 || x > W || y < 0 || y > H) return false;
      }
    return true;
  };
  const step = half + 30 / rr;
  let mid = pa;
  let best = Infinity;
  for (const k of [1, -1, 2, -2, 3, -3]) {
    const m = pa + k * step;
    if (!onScreen(m)) continue;
    const n = count(m);
    if (n < best) (best = n), (mid = m);
    if (n === 0) break;
  }
  ringLabels.set(scene, { key, mid });
  return mid;
}

/** Paints one frame of the sky. */
export function paintSky(ctx: CanvasRenderingContext2D, scene: SkyScene, cam: SkyCamera, f: SkyFrame, th: SkyTheme, st: SkyPaintState, w: SkyWords): SkyPainted {
  let painted: Placed[] = [];
  const { w: W, h: H, fit } = f;
  const s = cam.s;
  const X = (x: number) => (x - cam.x) * s + W / 2;
  const Y = (y: number) => (y - cam.y) * s + H / 2;
  const cx = X(0);
  const cy = Y(0);
  const font = (weight: number, px: number) => `${weight} ${px}px ${th.font}`;
  const { BAND0, BAND1, R, R0 } = SKY;
  const t = st.time ?? 0;
  const motion = st.moving && st.motion ? st.motion : null;
  const ambient = st.ambient ?? !!st.moving;
  const today = Math.floor(st.now / DAY_MS);
  if (st.motion && sincePruned.get(st.motion) !== today) {
    sincePruned.set(st.motion, today);
    for (const [k, e] of st.motion.since) if (e.day < today - 1) st.motion.since.delete(k);
  }
  /** Today, local time: a page edited today draws its rays on once on this day. */
  const localDay = new Date(st.now).setHours(0, 0, 0, 0);
  /** Draw-ons play: motion is allowed and the sky's own clock runs. */
  const live = !!st.moving && ambient;
  // The depth drift: eased toward the pointer on each frame of the sky's own loop, back to 0 when it leaves, fading out
  // toward the Scrolls, and none at all without motion.
  if (st.motion) {
    const d = st.motion.drift;
    // Without the sky's own clock (a frame for the camera alone, after a blur) it is put back to 0, so a click lands where
    // this frame draws: pickAt is given this same drift.
    if (!live) {
      d.x = 0;
      d.y = 0;
      // Once per stop: draw-ons this frame shows are marked done by drawOn too.
      if (!settled.has(st.motion)) settleMotion(st.motion);
    } else {
      settled.delete(st.motion);
      const k = 1 - scrollsAlpha(s);
      const [tx, ty] = st.pointer ? [clamp((st.pointer.x - W / 2) / (W / 2), -1, 1) * k, clamp((st.pointer.y - H / 2) / (H / 2), -1, 1) * k] : [0, 0];
      d.x += (tx - d.x) * 0.08;
      d.y += (ty - d.y) * 0.08;
      if (Math.abs(d.x) < 1e-4 && Math.abs(d.y) < 1e-4 && !st.pointer) (d.x = 0), (d.y = 0);
    }
  }
  const drift = st.moving && st.motion ? st.motion.drift : NO_DRIFT;
  /** Where something at depth z is drawn: its place plus its drift. */
  const DX = (z: number) => drift.x * z * DRIFT;
  const DY = (z: number) => drift.y * z * DRIFT;
  // The intro: the Moon rises, then light runs outward from today to the oldest pages, tracing each constellation's
  // lines, and the band is drawn round with each name written in as it is reached.
  const g = st.intro;
  const ph = (a: number, b: number) => clamp((g - a) / (b - a), 0, 1);
  const moonIn = easeOut(ph(0, 0.25));
  const wave = R0 * 0.6 + (BAND1 - R0 * 0.6) * easeInOut(ph(0.12, 0.72));
  const waveOn = g < 0.8;
  // The ring under the pointer: the same test SkyView asks a frame by, so a ring is never left lit without a frame.
  const litRing = st.pointer ? ringAt(scene.layout, cam, f, st.pointer.x, st.pointer.y) : -1;

  const bg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.9 + R * s);
  bg.addColorStop(0, th.bg0);
  bg.addColorStop(1, th.bg1);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  const noise = dither();
  if (noise) {
    if (!ditherFills.has(ctx)) ditherFills.set(ctx, ctx.createPattern(noise, "repeat"));
    const fill = ditherFills.get(ctx);
    if (fill) (ctx.fillStyle = fill), ctx.fillRect(0, 0, W, H);
  }

  // The far sky turns slowly and moves less than the near one; it fades out once it would be stretched past its grain.
  const deep = deepSky(th.night);
  if (deep) {
    const sd = Math.pow(s, 0.55) * Math.pow(fit, 0.45);
    const sz = SKY.R * 2.2 * sd;
    const fade = 1 - smooth(DEEP_PX * 0.9, DEEP_PX * 1.5, sz);
    if (fade > 0.01) {
      ctx.save();
      ctx.globalAlpha = (0.35 + 0.65 * moonIn) * fade;
      ctx.translate(W / 2 - cam.x * 0.55 * sd + DX(Z_FAR), H / 2 - cam.y * 0.55 * sd + DY(Z_FAR));
      ctx.rotate(t * 4e-6);
      ctx.drawImage(deep, -sz / 2, -sz / 2, sz, sz);
      ctx.restore();
    }
  }
  const tile = dust(th.night);
  if (tile) {
    const ox = ((((-cam.x * s * 0.25 + DX(Z_DUST)) % 512) + 512) % 512) - 512;
    const oy = ((((-cam.y * s * 0.25 + DY(Z_DUST)) % 512) + 512) % 512) - 512;
    ctx.globalAlpha = (0.6 + 0.4 * smooth(fit, fit * 4, s)) * moonIn;
    for (let x = ox; x < W; x += 512) for (let y = oy; y < H; y += 512) ctx.drawImage(tile, Math.round(x), Math.round(y));
    ctx.globalAlpha = 1;
  }

  // The hovered constellation's glow, as hover feedback: only those of its glows on screen.
  if (st.hoverFolder !== null) {
    const na = ph(0.3, 0.9);
    ctx.globalCompositeOperation = th.night ? "lighter" : "source-over";
    for (const c of scene.clouds) {
      if (c.folder !== st.hoverFolder) continue;
      const [x, y, r] = [X(c.x), Y(c.y), c.r * s];
      if (x < -r || x > W + r || y < -r || y > H + r) continue;
      cloud(ctx, x, y, r, cloudColor(scene, th, c.folder), c.w * na * 0.9, th.night);
    }
    ctx.globalCompositeOperation = "source-over";
  }

  // Time rings: solid hairlines graduated inward in their unit, each broken where its name is lettered; the one under
  // the pointer, or the one the intro's light is passing, brightens, and its ticks near the pointer most of all.
  const rings = scene.layout.rings;
  const ringsA = 1 - smooth(0.6, 1, s);
  const passing = (rr: number) => (g < 1 ? Math.exp(-(((wave - rr) / 500) ** 2)) * 1.4 : 0);
  // Where each ring's name goes (its middle and half its angle) and how strongly: worked out before the rings are
  // stroked, so a ring leaves a gap for it; lettered after the stars.
  const ringNames: ({ mid: number; half: number; a: number; ink: boolean } | null)[] = [];
  const ringFs = Math.round(clamp(11 * Math.sqrt(s / fit), 11, 14));
  if (ringsA > 0.01) {
    ctx.font = font(500, ringFs);
    for (const [i, ring] of rings.entries()) {
      ringNames.push(null);
      if (ring.key === "today") continue;
      const rr = ring.radius * s;
      const half = widthOf(ctx, w.rings[ring.key]) / 2 / rr;
      const fits = smooth(0.9, 0.6, (2 * half * rr) / (0.16 * rr));
      // On or off near the pointer: a half-faded name is unreadable.
      const close = i === litRing ? 1 : 0;
      const a = Math.min(1, Math.max(fits, passing(ring.radius), close));
      if (a < 0.02) continue;
      const mid = close > fits && st.pointer ? ringLabelAt(scene, i, rr, Math.atan2(st.pointer.y - cy, st.pointer.x - cx), half, ringFs, X, Y, cx, cy, W, H) : -Math.PI / 2;
      ringNames[i] = { mid, half, a, ink: close > fits };
    }
  }
  /** A ring's path: its circle less the gap under its name, and its ticks (all, or those within `near` of angle `at`). */
  const ringPath = (i: number, rr: number, ticks: number, circle: boolean, at = 0, near = Infinity) => {
    const nm = ringNames[i];
    const pad = 6 / rr;
    const [g0, g1] = nm && nm.a > 0.3 ? [nm.mid - nm.half - pad, nm.mid + nm.half + pad] : [0, 0];
    const inGap = (a: number) => g1 > g0 && Math.abs(((a - (g0 + g1) / 2 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) < (g1 - g0) / 2;
    if (circle) {
      ctx.moveTo(cx + Math.cos(g1) * rr, cy + Math.sin(g1) * rr);
      ctx.arc(cx, cy, rr, g1, g1 > g0 ? g0 + 2 * Math.PI : g1 + 2 * Math.PI);
    }
    for (let k = 0; k < ticks; k++) {
      const a = -Math.PI / 2 + (k * 2 * Math.PI) / ticks;
      if (inGap(a) || Math.abs(((a - at + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) > near) continue;
      const len = k % 5 === 0 ? 5 : 2.5;
      ctx.moveTo(cx + Math.cos(a) * rr, cy + Math.sin(a) * rr);
      ctx.lineTo(cx + Math.cos(a) * (rr - len), cy + Math.sin(a) * (rr - len));
    }
  };
  if (ringsA > 0.01) {
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = th.rimSoft;
    ctx.globalAlpha = ringsA * (g < 1 ? ph(0.35, 0.8) : 1);
    for (const [i, ring] of rings.entries()) {
      if (ring.key === "today" || ring.key === "older" || ring.radius > wave) continue;
      ctx.beginPath();
      ringPath(i, ring.radius * s, ringTicks(ring.key), true);
      ctx.stroke();
    }
    ctx.strokeStyle = th.rim;
    for (const [i, ring] of rings.entries()) {
      if (ring.key === "today") continue;
      const k = Math.max(i === litRing ? 1 : 0, passing(ring.radius)) * 0.8;
      if (k < 0.02) continue;
      ctx.lineWidth = 0.7;
      ctx.globalAlpha = Math.min(1, ringsA * k);
      ctx.beginPath();
      ringPath(i, ring.radius * s, ringTicks(ring.key), true);
      ctx.stroke();
      if (i === litRing && st.pointer) {
        ctx.lineWidth = 0.9;
        ctx.globalAlpha = ringsA;
        ctx.beginPath();
        ringPath(i, ring.radius * s, ringTicks(ring.key), false, Math.atan2(st.pointer.y - cy, st.pointer.x - cx), (20 * Math.PI) / 180);
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
  }

  // The band at the rim, drawn round during the intro: two engraved rules with a hairline outside each, one segment per
  // constellation, and a small star in the middle of each gap between them.
  const folders = scene.layout.folders;
  {
    // The last few percent of the ease would leave a thin gap at the top for a while: close it there.
    const eased = easeInOut(ph(0.62, 0.9));
    const sweep = eased > 0.97 ? 1 : eased;
    const [r0, r1] = [BAND0 * s, BAND1 * s];
    const top = -Math.PI / 2;
    const end = top + 2 * Math.PI * sweep;
    // Closed, the band is whole circles: an arc that ends where it started leaves a seam at the join.
    const arc = (rr: number) => (sweep >= 1 ? ctx.arc(cx, cy, rr, 0, 2 * Math.PI) : ctx.arc(cx, cy, rr, top, end));
    if (sweep > 0) {
      ctx.fillStyle = th.band;
      ctx.beginPath();
      if (sweep >= 1) (ctx.arc(cx, cy, r1, 0, 2 * Math.PI), ctx.moveTo(cx + r0, cy), ctx.arc(cx, cy, r0, 2 * Math.PI, 0, true));
      else (ctx.arc(cx, cy, r1, top, end), ctx.arc(cx, cy, r0, end, top, true));
      ctx.fill();
      // Each rule engraved: a darker line 1 px down and right under it, a faint highlight 1 px up and left over it.
      const engrave = (dx: number, col: string, lw: number) => {
        ctx.strokeStyle = col;
        ctx.lineWidth = lw;
        for (const rr of [r0, r1]) {
          ctx.beginPath();
          if (sweep >= 1) ctx.arc(cx + dx, cy + dx, rr, 0, 2 * Math.PI);
          else ctx.arc(cx + dx, cy + dx, rr, top, end);
          ctx.stroke();
        }
      };
      engrave(1, th.night ? "rgba(0,0,0,.35)" : "rgba(61,56,48,.18)", 1);
      engrave(-1, th.night ? "rgba(255,255,255,.08)" : "rgba(255,255,255,.5)", 0.5);
      ctx.strokeStyle = th.rim;
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = 1.2;
      for (const rr of [r0, r1]) (ctx.beginPath(), arc(rr), ctx.stroke());
      const gap = 7 * Math.sqrt(s / fit);
      ctx.lineWidth = 0.6;
      ctx.globalAlpha = 0.45;
      for (const rr of [r0 - gap, r1 + gap]) (ctx.beginPath(), arc(Math.max(1, rr)), ctx.stroke());
      ctx.globalAlpha = 1;
      ctx.fillStyle = th.rim;
      const TAU = 2 * Math.PI;
      const sorted = [...folders].sort((a, b) => a.a0 - b.a0);
      for (const [i, fo] of sorted.entries()) {
        if (sorted.length < 2) break;
        const prev = sorted[(i + sorted.length - 1) % sorted.length]!;
        const span = (((fo.a0 - prev.a1) % TAU) + TAU) % TAU;
        const a = prev.a1 + span / 2;
        if ((((a - top) % TAU) + TAU) % TAU > TAU * sweep + 0.01 && sweep < 1) continue;
        fourPoint(ctx, cx + Math.cos(a) * BANDM * s, cy + Math.sin(a) * BANDM * s, (r1 - r0) * 0.16, 0);
        ctx.fill();
      }
      const lit = st.hoverFolder !== null && folders.find((fo) => fo.name === st.hoverFolder);
      if (lit) {
        ctx.fillStyle = th.accentSoft;
        ctx.beginPath();
        ctx.arc(cx, cy, r1, lit.a0, lit.a1);
        ctx.arc(cx, cy, r0, lit.a1, lit.a0, true);
        ctx.fill();
      }
    }
  }

  // Constellation lines (links within a folder), traced outward from each page like a pen stroke during the intro.
  const current = st.current ? scene.byPath.get(st.current) : undefined;
  const constA = (1 - smooth(0.5, 0.9, s) * 0.6) * ph(0.1, 0.3);
  // Each a hairline stopping 2 px short of the stars it joins (their drawn radii, the current page's at 1.5×), between
  // where they are drawn.
  const drawnR = (p: SkyStar) => starRadius(p.degree, s) * (p === current ? 1.5 : 1);
  const SX = (p: SkyStar) => X(p.x) + DX(starDepth(starClass(p.degree)));
  const SY = (p: SkyStar) => Y(p.y) + DY(starDepth(starClass(p.degree)));
  if (scene.lines.length && constA > 0.01) {
    ctx.strokeStyle = th.line;
    ctx.globalAlpha = constA * (current ? 0.35 : 1);
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    for (const [a, b] of scene.lines) {
      const [p, q] = a.rad < b.rad ? [a, b] : [b, a];
      const u = wave >= BAND0 ? 1 : clamp((wave - p.rad) / (q.rad - p.rad + 1), 0, 1);
      if (u <= 0) continue;
      const seg = trimSegment(SX(p), SY(p), SX(q), SY(q), drawnR(p), drawnR(q));
      if (!seg) continue;
      const [x0, y0, x1, y1] = seg;
      ctx.moveTo(x0, y0);
      ctx.lineTo(lerp(x0, x1, u), lerp(y0, y1, u));
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }
  // The current page's links in Moon orange: drawn out from it when it becomes current, then a light runs along each.
  const linked = current ? (scene.neighbours.get(current.path) ?? []) : [];
  // Without the sky's own clock the links are drawn out at once: a frozen clock would leave them undrawn.
  if (st.motion && st.motion.focus !== (current?.path ?? null)) (st.motion.focus = current?.path ?? null), (st.motion.focusAt = ambient ? t : t - 1e4);
  if (current && linked.length) {
    const grow = motion ? easeOut(clamp((t - motion.focusAt) / 500, 0, 1)) : 1;
    ctx.save();
    ctx.strokeStyle = th.accent;
    ctx.lineWidth = 1.6;
    ctx.globalAlpha = 0.85;
    ctx.lineCap = "round";
    if (th.night) (ctx.shadowColor = th.accent), (ctx.shadowBlur = 8);
    // On screen, each curve's ends stopped 2 px short of its stars, along the curve's own direction there.
    const short = (p: { x: number; y: number }, c: { x: number; y: number }, d: number) => {
      const [dx, dy] = [c.x - p.x, c.y - p.y];
      const l = Math.hypot(dx, dy) || 1;
      return { x: p.x + (dx / l) * d, y: p.y + (dy / l) * d };
    };
    // Links within its folder solid, those to another folder dashed.
    for (const across of [false, true]) {
      if (!linked.some((n) => (n.folder !== current.folder) === across)) continue;
      if (across) ctx.setLineDash([2, 3]);
      ctx.beginPath();
      for (const n of linked) {
        if ((n.folder !== current.folder) !== across) continue;
        const c = ctrl(current, n);
        const [a, cc, b] = [{ x: SX(current), y: SY(current) }, { x: X(c.x), y: Y(c.y) }, { x: SX(n), y: SY(n) }];
        if (Math.hypot(b.x - a.x, b.y - a.y) <= drawnR(current) + drawnR(n) + 4) continue;
        const [p0, p1] = [short(a, cc, drawnR(current) + 2), short(b, cc, drawnR(n) + 2)];
        ctx.moveTo(p0.x, p0.y);
        if (grow >= 1) ctx.quadraticCurveTo(cc.x, cc.y, p1.x, p1.y);
        else
          for (let k = 1; k <= 24; k++) {
            const p = bez(p0, cc, p1, (grow * k) / 24);
            ctx.lineTo(p.x, p.y);
          }
      }
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
    if (motion && grow >= 1) {
      const spark = th.night ? glow("#FFB596") : null;
      ctx.globalCompositeOperation = th.night ? "lighter" : "source-over";
      ctx.fillStyle = th.accent;
      for (const [i, n] of linked.slice(0, 60).entries()) {
        const u = ((t - motion.focusAt) / 1800 + i * 0.137) % 1;
        const p = bez(current, ctrl(current, n), n, u);
        ctx.globalAlpha = Math.sin(u * Math.PI);
        if (spark) ctx.drawImage(spark, X(p.x) - 9, Y(p.y) - 9, 18, 18);
        else (ctx.beginPath(), ctx.arc(X(p.x), Y(p.y), 2.2, 0, 7), ctx.fill());
      }
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }
  }

  // Now and then a light travels a real link between two constellations, and the page it reaches flares. A meteor whose
  // link left the scene (deleted, filtered out) is dropped with no flare; flares go out by time, wherever their page is.
  const cardsA = scrollsAlpha(s);
  if (motion) {
    const m = motion.meteor;
    if (m) {
      const [a, b] = [scene.byPath.get(m.a.path), scene.byPath.get(m.b.path)];
      if (!a || !b || !(scene.neighbours.get(a.path)?.includes(b) ?? false)) motion.meteor = null;
      else if (t - m.t0 >= METEOR_MS) {
        motion.meteor = null;
        motion.flares.delete(b.path);
        motion.flares.set(b.path, t);
      } else Object.assign(m, { a, b });
    }
    for (const [p, at] of motion.flares) if (t - at >= FLARE_MS || !scene.byPath.has(p)) motion.flares.delete(p);
    for (const p of motion.flares.keys()) {
      if (motion.flares.size <= MAX_FLARES) break;
      motion.flares.delete(p);
    }
  }
  if (motion && g >= 1 && cardsA < 0.5 && scene.cross.length) {
    const on = (n: SkyStar) => X(n.x) > 0 && X(n.x) < W && Y(n.y) > 0 && Y(n.y) < H;
    if (ambient && !motion.meteor && t > motion.nextMeteor) {
      for (let k = 0; k < 30; k++) {
        const [a, b] = scene.cross[Math.floor(Math.random() * scene.cross.length)]!;
        if (on(a) && on(b) && Math.hypot(X(a.x) - X(b.x), Y(a.y) - Y(b.y)) > 120) {
          motion.meteor = Math.random() < 0.5 ? { a, b, t0: t } : { a: b, b: a, t0: t };
          break;
        }
      }
      motion.nextMeteor = t + 2400 + Math.random() * 2600;
    }
    const m = motion.meteor;
    if (m) {
      // An engraved streak, as in the 1833 Leonids plates: a tapered wedge in the target constellation's colour, fading
      // to nothing behind its head; no glow.
      const u = clamp((t - m.t0) / METEOR_MS, 0, 1);
      const c = ctrl(m.a, m.b);
      const e = easeInOut(u);
      const du = 70 / Math.max(70, Math.hypot(X(m.a.x) - X(m.b.x), Y(m.a.y) - Y(m.b.y)));
      const [hp, tp] = [bez(m.a, c, m.b, e), bez(m.a, c, m.b, Math.max(0, e - du))];
      const [hx, hy, tx, ty] = [X(hp.x), Y(hp.y), X(tp.x), Y(tp.y)];
      const l = Math.hypot(hx - tx, hy - ty);
      if (l > 1) {
        const [nx, ny] = [(-(hy - ty) / l) * 1.3, ((hx - tx) / l) * 1.3];
        const tone = parseColor(th.star[scene.folderColor.get(m.b.folder) ?? "cream"] ?? th.ink) ?? [128, 128, 128];
        const grd = ctx.createLinearGradient(tx, ty, hx, hy);
        grd.addColorStop(0, rgba(tone, 0));
        grd.addColorStop(1, rgba(tone, 0.9));
        ctx.fillStyle = grd;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.lineTo(hx + nx, hy + ny);
        ctx.lineTo(hx - nx, hy - ny);
        ctx.closePath();
        ctx.fill();
      }
    }
  }

  // Memory marks: lines to their pages (dotted for a mention), then the marks over the stars below.
  if (scene.marks.length) {
    ctx.lineWidth = 1;
    ctx.strokeStyle = th.muted;
    // From where the mark is drawn (depth 1.2) to where its pages are (a page's star by its class; a point as is).
    const [mdx, mdy] = [DX(Z_MEMORY), DY(Z_MEMORY)];
    const end = (p: { x: number; y: number }) => {
      const z = "degree" in p ? starDepth(starClass((p as SkyStar).degree)) : 0;
      return [X(p.x) + DX(z), Y(p.y) + DY(z)] as const;
    };
    for (const m of scene.marks) {
      ctx.globalAlpha = m.fading ? 0.15 : 0.45;
      ctx.setLineDash([]);
      ctx.beginPath();
      for (const p of m.links) (ctx.moveTo(X(m.x) + mdx, Y(m.y) + mdy), ctx.lineTo(...end(p)));
      ctx.stroke();
      ctx.setLineDash([2, 4]);
      ctx.beginPath();
      for (const p of m.dotted) (ctx.moveTo(X(m.x) + mdx, Y(m.y) + mdy), ctx.lineTo(...end(p)));
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
  }

  // The Moon floats a little above the rings (depth 0.5).
  const [mx, my] = [cx + DX(Z_MOON), cy + DY(Z_MOON)];
  // The Moon, in tonight's real phase, its unlit side faint in earthshine and its lit side glowing at night.
  const mr = MOON_R * s * moonIn;
  const phase = moonPhase(st.now);
  /** Past the ring of lunar days and its longest tick. */
  const dayRing = mr * 1.3 + 11;
  if (mr > 0.5) {
    const moon = parseColor(th.accent) ?? [232, 89, 12];
    if (th.night) {
      // A faint glow, so the Moon still lights the night sky (stops at 0.7, 1.3, 1.6, 2.4, 3.2 and 4 radii).
      const halo = ctx.createRadialGradient(mx, my, mr * 0.7, mx, my, mr * 4);
      for (const [at, a] of [[0, 0.46], [0.18, 0.34], [0.27, 0.24], [0.52, 0.09], [0.76, 0.03], [1, 0]] as const) halo.addColorStop(at, rgba(moon, a / 3));
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(mx, my, mr * 4, 0, 7);
      ctx.fill();
    }
    // The ring of lunar days: a hairline just outside the disc with 29 ticks outward, clockwise from the top; today's
    // is longer and heavier. Below it, faint, the crescent Thoth's disc rests on.
    const ring = mr * 1.3;
    ctx.strokeStyle = th.accent;
    ctx.globalAlpha = 0.8 * moonIn;
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.arc(mx, my, ring, 0, 2 * Math.PI);
    // Today's tick: day 1 to 29, as the caption names it (a month is 29.53 days, so its last half day is day 29 too).
    const todayTick = Math.min(28, Math.floor(phase.age));
    for (let i = 0; i < 29; i++) {
      if (i === todayTick) continue;
      const a = -Math.PI / 2 + (i * 2 * Math.PI) / 29;
      ctx.moveTo(mx + Math.cos(a) * ring, my + Math.sin(a) * ring);
      ctx.lineTo(mx + Math.cos(a) * (ring + 2.5), my + Math.sin(a) * (ring + 2.5));
    }
    ctx.stroke();
    {
      const a = -Math.PI / 2 + (todayTick * 2 * Math.PI) / 29;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(mx + Math.cos(a) * ring, my + Math.sin(a) * ring);
      ctx.lineTo(mx + Math.cos(a) * (ring + 6), my + Math.sin(a) * (ring + 6));
      ctx.stroke();
    }
    ctx.globalAlpha = 0.2 * moonIn;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(mx, my + mr * 0.3, ring, 0.18 * Math.PI, 0.82 * Math.PI);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = th.moonDark;
    ctx.beginPath();
    ctx.arc(mx, my, mr, 0, 7);
    ctx.fill();
    const face = moonFace();
    if (face) {
      ctx.save();
      ctx.clip();
      ctx.globalAlpha = 0.14;
      ctx.drawImage(face, mx - mr, my - mr, 2 * mr, 2 * mr);
      ctx.restore();
      ctx.save();
      ctx.translate(mx, my);
      if (!phase.waxing) ctx.scale(-1, 1);
      const rx = mr * Math.abs(1 - 2 * phase.lit);
      ctx.beginPath();
      ctx.arc(0, 0, mr, -Math.PI / 2, Math.PI / 2);
      if (phase.lit < 0.5) ctx.ellipse(0, 0, rx, mr, 0, Math.PI / 2, -Math.PI / 2, true);
      else ctx.ellipse(0, 0, rx, mr, 0, Math.PI / 2, (3 * Math.PI) / 2);
      if (th.night) (ctx.shadowColor = "rgba(255,150,90,.9)"), (ctx.shadowBlur = Math.min(24, mr * 0.6)), (ctx.fillStyle = "#F7893F"), ctx.fill(), (ctx.shadowBlur = 0), (ctx.shadowColor = "transparent");
      ctx.clip();
      ctx.drawImage(face, -mr, -mr, 2 * mr, 2 * mr);
      // Lit as a sphere: brightest toward the lit limb's upper side, a darker rim at the terminator and the edge.
      const sphere = ctx.createRadialGradient(0.35 * mr, -0.35 * mr, 0, 0.35 * mr, -0.35 * mr, 1.35 * mr);
      sphere.addColorStop(0, "rgba(255,246,230,.55)");
      sphere.addColorStop(0.45, "rgba(247,137,63,0)");
      sphere.addColorStop(1, "rgba(110,35,5,.45)");
      ctx.fillStyle = sphere;
      ctx.fillRect(-mr, -mr, 2 * mr, 2 * mr);
      ctx.restore();
    }
  }

  // Today and the phase round the Moon, measured before the stars so a star under them fades.
  const cap = (() => {
    const ma = mr > 0.5 ? moonIn * (1 - smooth(0.35, 0.6, s)) : 0;
    // With the Moon off screen its lettering would poke in at an edge, naming nothing.
    if (ma <= 0.01 || mx < 0 || mx > W || my < 0 || my > H) return null;
    const fs = Math.round(clamp(14 * Math.sqrt(s / fit), 12, 20));
    const thai = THAI.test(w.today);
    const today = thai ? w.today : w.today.toLocaleUpperCase();
    const todayTrack = thai ? 0 : fs * 0.14;
    const [todayFs, phaseFs] = [Math.round(fs * 0.78), Math.round(fs * 0.8)];
    ctx.font = font(700, todayFs);
    const todayLen = arcLength(ctx, today, todayTrack);
    const todayR = Math.max(mr + fs * 0.9, dayRing, todayLen / 1.2);
    const phaseText = `${w.phases[phase.index]} · ${w.moonDay(phase.age, phase.waxing)}`;
    ctx.font = font(500, phaseFs);
    const phaseLen = arcLength(ctx, phaseText, 0.8);
    // At the bottom the letters stand toward the Moon: the baseline sits a line plus a gap outside its edge.
    const phaseR = Math.max(mr + fs * 1.6, dayRing + phaseFs + 2, phaseLen / 2.2 + fs * 0.6);
    // Where the lettering is: the angle each side of its middle, and the radii it spans (with a few px to spare).
    const zones = [
      { mid: -Math.PI / 2, half: todayLen / 2 / todayR, r0: todayR - 3, r1: todayR + todayFs + 3 },
      { mid: Math.PI / 2, half: phaseLen / 2 / phaseR, r0: phaseR - phaseFs - 3, r1: phaseR + 4 },
    ];
    return { ma, fs, today, todayTrack, todayFs, todayR, phaseText, phaseFs, phaseR, zones };
  })();
  /** How far a ring round (x, y) may grow before it meets the lettering round the Moon (Infinity when it cannot). */
  const roomFromCaption = (x: number, y: number, grow: number): number => {
    if (!cap) return Infinity;
    const d = Math.hypot(x - mx, y - my);
    const ang = Math.atan2(y - my, x - mx);
    let room = Infinity;
    for (const z of cap.zones) {
      const off = Math.abs(((ang - z.mid + 3 * Math.PI) % (2 * Math.PI)) - Math.PI);
      if (off > z.half + grow / Math.max(d, 1)) continue;
      room = Math.min(room, d > z.r1 ? d - z.r1 : d < z.r0 ? z.r0 - d : 0);
    }
    return room;
  };

  // Stars, then scrolls up close. A star shows once the intro's light has reached it, brightest as the light passes;
  // pages edited today carry rays, and a page a meteor reached flares.
  const labelA = smooth(0.3, 0.45, s) * (1 - cardsA);
  const hubA = smooth(fit * 1.5, fit * 2.4, s) * (1 - cardsA);
  const near = new Set(linked.map((n) => n.path));
  const dim = (p: SkyStar) => st.hover !== null && current !== undefined && p !== current && !near.has(p.path);
  const labels: { p: SkyStar; x: number; y: number; r: number; a: number; big: boolean; i: number; rank: number }[] = [];
  // The stars drawn (x, y, r), only while names may show: a name never sits on a star. `maxR`: the largest of them.
  const drawn: number[] | null = labelA > 0.02 || hubA > 0.02 ? [] : null;
  let maxR = 0;
  if (cardsA < 0.98) {
    // shortcut: tiny stars are plain squares batched by colour with no glow, so 10,000 pages stay smooth; a WebGL layer would keep the glow.
    const batch = new Map<string, number[]>();
    // Rays of pages edited today, batched by colour: [x0, y0, x1, y1, …].
    const rays = new Map<string, number[]>();
    let rayed = 0;
    // Only stars the light has just reached are lit by its crest, the MAX_CREST nearest behind it at most (ties in
    // layout order); those well behind it are batched again.
    let crestFrom = wave - CREST_BAND;
    let crests = 0;
    // One budget for every star drawn on its own in an intro frame, to its last (crest-lit, large and the current one
    // alike, which keeps its place in it): the rest are batched.
    const inIntro = g < 1;
    let singles = current ? 1 : 0;
    // A star that has a name does not flare: it would grow under its name. That is one the last placement lettered, or
    // one ranked for a name this frame (so the first frame names show in does not flare a star it is about to name).
    const named = placements.get(scene)?.paths;
    if (waveOn) {
      const { rads } = indexOf(scene);
      const lo = above(rads, wave) - MAX_CREST;
      if (lo >= 0) crestFrom = Math.max(crestFrom, rads[lo]!);
    }
    const ix = drawn ? indexOf(scene) : null;
    // What the stars draw, batched: their shadows, glows, bodies, lit facets, ink outlines and short rays are each one
    // path (or draw) per colour and strength, drawn after the walk in that order; a few marks (a hub's contour, a flare,
    // the current page's reticle) are drawn one by one after them.
    const add = (m: Map<string, number[]>, key: string) => m.get(key) ?? m.set(key, []).get(key)!;
    const shadows = new Map<string, number[]>();
    const glows: [HTMLCanvasElement, number, number, number, number][] = [];
    const bodies = new Map<string, number[]>();
    const facets = new Map<string, number[]>();
    const outlines = new Map<string, number[]>();
    const spokes = new Map<string, number[]>();
    const extras: { p: SkyStar; x: number; y: number; rd: number; rot: number; color: string; a: number; at: number | undefined; flare: number }[] = [];
    const shadowInk = th.night ? "0,0,0,.5" : "61,56,48,.18";
    // Stars drawn from sprites: [image, x, y, size, alpha, …].
    const drawnSprites: (HTMLCanvasElement | number)[] = [];
    const dpr = Math.round((ctx.getTransform?.()?.a || 1) * 100) / 100;
    for (const [i, p] of scene.stars.entries()) {
      // `ux, uy`: its place, where names are placed; `x, y`: where it is drawn, its drift added.
      const [ux, uy] = [X(p.x), Y(p.y)];
      if (ux < -40 || ux > W + 40 || uy < -40 || uy > H + 40 || p.rad > wave) continue;
      const cls = starClass(p.degree);
      const z = starDepth(cls);
      const [x, y] = [ux + DX(z), uy + DY(z)];
      const crest = waveOn && p.rad >= crestFrom && crests < MAX_CREST ? Math.exp(-(((wave - p.rad) / 260) ** 2)) : 0;
      if (crest) crests++;
      const at = motion?.flares.get(p.path);
      const la = p.degree >= 10 ? Math.max(hubA, labelA) : labelA;
      const forName = la > 0.02 && !dim(p);
      const flare = at === undefined || forName || named?.has(p.path) ? 0 : Math.max(0, 1 - (t - at) / FLARE_MS);
      const r = starRadius(p.degree, s) * (1 + 0.8 * crest);
      // A star under the lettering round the Moon fades with it: the caption stays readable.
      const under = cap && roomFromCaption(x, y, r) < r ? 1 - cap.ma : 1;
      // By day a dimmed star needs more ink to stay readable on papyrus; still clearly behind the current page's.
      const a = (1 - cardsA) * (dim(p) ? (th.night ? 0.2 : 0.38) : 1) * under;
      const tone = th.star[scene.color.get(p.path) ?? "cream"]!;
      const color = p === current ? th.accent : tone;
      const rot = (Math.PI / 4) * (hash01(p.path) < 0.5 ? 0 : 1);
      const rd = r * (p === current ? 1.5 : 1);
      let tiny = r < 4 && p !== current && p.degree < 10 && !crest && !flare;
      if (!tiny && inIntro && p !== current) {
        if (singles < MAX_CREST) singles++;
        else tiny = true;
      }
      if (tiny) {
        const key = `${color}|${a.toFixed(2)}`;
        add(batch, key).push(x - r * 0.55, y - r * 0.55, r * 1.1);
      } else {
        const ak = a.toFixed(2);
        const gl = th.night ? glow(tone) : null;
        if (gl) glows.push([gl, x - r * 2.4, y - r * 2.4, r * 4.8, Math.min(1, a * (0.6 + crest + flare)) * 0.4]);
        // A flare brightens the star a moment (no bloom).
        const sp = p === current ? null : starSprite(cls, color, rot, th.night, dpr, rd);
        if (sp) {
          const k = rd / sp.R;
          drawnSprites.push(sp.img, x - sp.half * k, y - sp.half * k, 2 * sp.half * k, Math.min(1, a * (1 + 0.3 * flare)));
          if (flare && at !== undefined) extras.push({ p, x, y, rd, rot, color, a, at, flare });
        }
        // Light from the upper left: a star of class 3 or more casts a shadow down and right, `1 + 0.35 × class` px.
        else if (cls >= 3) {
          const k = 1 + 0.35 * cls;
          add(shadows, ak).push(x + k, y + 1.4 * k, rd, rot);
          add(facets, ak).push(x, y, rd, rot);
          add(outlines, ak).push(x, y, rd, rot);
        }
        if (!sp) {
          add(bodies, `${color}|${Math.min(1, a * (1 + 0.3 * flare)).toFixed(2)}`).push(x, y, rd, rot);
          if (cls >= 4) add(spokes, `${color}|${ak}`).push(x, y, rd, rot);
          if (cls === 5 || p === current || (flare && at !== undefined)) extras.push({ p, x, y, rd, rot, color, a, at, flare });
        }
      }
      // A page edited today: four hairline rays carry each point on out, drawn out once (at once without motion).
      // shortcut: at most MAX_RAYS pages a frame get rays, so a sky of same-day pages stays smooth; batch them on the GPU if more must show.
      if (p.days < 1 && a > 0.3 && r >= 3 && rayed < MAX_RAYS) {
        // It counts toward the cap from the frame its draw-on starts.
        rayed++;
        const u = st.motion ? easeOut(drawOn(st.motion, `ray:${p.path}@${localDay}`, live, t, today)) : 1;
        if (u > 0) {
          const [r0, r1] = [rd + 2, rd + 2 + (2.6 * rd - rd - 2) * u];
          const q = add(rays, `${tone}|${(a * 0.7).toFixed(2)}`);
          for (let k = 0; k < 4; k++) {
            const ang = rot + (k * Math.PI) / 2;
            q.push(x + Math.cos(ang) * r0, y + Math.sin(ang) * r0, x + Math.cos(ang) * r1, y + Math.sin(ang) * r1);
          }
        }
      }
      if (drawn) {
        if (la > 0.02 && !dim(p) && under === 1) labels.push({ p, x: ux, y: uy, r, a: la, big: p.degree >= 10, i: drawn.length, rank: p === current ? -1 : ix!.rank[i]! });
        const shown = starRadius(p.degree, s) * (p === current ? 1.5 : 1);
        drawn.push(ux, uy, shown);
        maxR = Math.max(maxR, shown);
      }
    }
    /** Fills or strokes one path of four-point stars [x, y, r, rot, …] per key ("colour|alpha", or the alpha alone with `ink`). */
    const stars4 = (m: Map<string, number[]>, paint: "fill" | "stroke", ink?: string) => {
      for (const [key, q] of m) {
        const [col, al] = ink ? [ink, key] : key.split("|");
        ctx.globalAlpha = Number(al);
        if (paint === "fill") ctx.fillStyle = col!;
        else ctx.strokeStyle = col!;
        ctx.beginPath();
        for (let i = 0; i < q.length; i += 4) fourPath(ctx, q[i]!, q[i + 1]!, q[i + 2]!, q[i + 3]!);
        if (paint === "fill") ctx.fill();
        else ctx.stroke();
      }
    };
    ctx.globalCompositeOperation = "source-over";
    stars4(shadows, "fill", `rgba(${shadowInk})`);
    if (glows.length) {
      ctx.globalCompositeOperation = th.night ? "lighter" : "source-over";
      for (const [img, gx, gy, gs, ga] of glows) (ctx.globalAlpha = ga), ctx.drawImage(img, gx, gy, gs, gs);
      ctx.globalCompositeOperation = "source-over";
    }
    for (let i = 0; i < drawnSprites.length; i += 5) {
      ctx.globalAlpha = drawnSprites[i + 4] as number;
      const sz = drawnSprites[i + 3] as number;
      ctx.drawImage(drawnSprites[i] as HTMLCanvasElement, drawnSprites[i + 1] as number, drawnSprites[i + 2] as number, sz, sz);
    }
    stars4(bodies, "fill");
    // The lit facet: on each point, the half that faces the light, in white.
    for (const [al, q] of facets) {
      ctx.globalAlpha = Number(al) * (th.night ? 0.3 : 0.2);
      ctx.fillStyle = "#FFFFFF";
      ctx.beginPath();
      for (let i = 0; i < q.length; i += 4) litFacets(ctx, q[i]!, q[i + 1]!, q[i + 2]!, q[i + 3]!);
      ctx.fill();
    }
    ctx.lineWidth = 0.6;
    stars4(outlines, "stroke", th.night ? "rgba(241,233,219,.4)" : "#1A1715");
    // Classes 4 and 5: four short rays between the points.
    ctx.lineWidth = 0.7;
    for (const [key, q] of spokes) {
      const [col, al] = key.split("|");
      ctx.globalAlpha = Number(al);
      ctx.strokeStyle = col!;
      ctx.beginPath();
      for (let i = 0; i < q.length; i += 4)
        for (let k = 0; k < 4; k++) {
          const ang = q[i + 3]! + Math.PI / 4 + (k * Math.PI) / 2;
          ctx.moveTo(q[i]! + Math.cos(ang) * q[i + 2]! * 0.45, q[i + 1]! + Math.sin(ang) * q[i + 2]! * 0.45);
          ctx.lineTo(q[i]! + Math.cos(ang) * q[i + 2]! * 0.85, q[i + 1]! + Math.sin(ang) * q[i + 2]! * 0.85);
        }
      ctx.stroke();
    }
    for (const { p, x, y, rd, rot, color, a, at, flare } of extras) {
      ctx.globalAlpha = a;
      if (flare && at !== undefined) {
        // A flare redraws the star's ink outline round it, once.
        const sweep = clamp((t - at) / 400, 0, 1);
        const per = 8 * (rd + 1.5) * Math.sqrt(1 + 0.09 - 0.6 * Math.cos(Math.PI / 4));
        ctx.lineWidth = 0.9;
        ctx.strokeStyle = th.night ? "rgba(241,233,219,.8)" : "#1A1715";
        ctx.setLineDash([per * sweep, per]);
        fourPoint(ctx, x, y, rd + 1.5, rot);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (p.degree >= 10 && (p === current || !starSprite(starClass(p.degree), color, rot, th.night, dpr, rd))) {
        // A hub: a second contour round the star.
        ctx.lineWidth = 0.6;
        ctx.strokeStyle = color;
        fourPoint(ctx, x, y, rd + 2.4, rot);
        ctx.stroke();
      }
      if (p === current) {
        // The current page's reticle: four orange ticks on the axes, drawn out when it becomes current.
        const u = motion ? easeOut(clamp((t - motion.focusAt) / 200, 0, 1)) : 1;
        if (u > 0) {
          ctx.lineWidth = 1.2;
          ctx.strokeStyle = th.accent;
          ctx.beginPath();
          for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
            ctx.moveTo(x + dx * (rd + 3), y + dy * (rd + 3));
            ctx.lineTo(x + dx * (rd + 3 + 4 * u), y + dy * (rd + 3 + 4 * u));
          }
          ctx.stroke();
        }
      }
    }
    if (th.night) ctx.globalCompositeOperation = "lighter";
    for (const [key, q] of batch) {
      const [col, al] = key.split("|");
      ctx.globalAlpha = Number(al);
      ctx.fillStyle = col!;
      ctx.beginPath();
      for (let i = 0; i < q.length; i += 3) ctx.rect(q[i]!, q[i + 1]!, q[i + 2]!, q[i + 2]!);
      ctx.fill();
    }
    ctx.lineWidth = 0.7;
    for (const [key, q] of rays) {
      const [col, al] = key.split("|");
      ctx.globalAlpha = Number(al);
      ctx.strokeStyle = col!;
      ctx.beginPath();
      for (let i = 0; i < q.length; i += 4) (ctx.moveTo(q[i]!, q[i + 1]!), ctx.lineTo(q[i + 2]!, q[i + 3]!));
      ctx.stroke();
    }
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    // The wavefront itself, during the intro, at night.
    if (waveOn && th.night && wave * s > mr) {
      ctx.globalCompositeOperation = "lighter";
      ctx.strokeStyle = "rgba(255,200,140,.5)";
      ctx.globalAlpha = 1 - ph(0.6, 0.8);
      ctx.lineWidth = 2;
      ctx.shadowColor = "#FFB27F";
      ctx.shadowBlur = 16;
      ctx.beginPath();
      ctx.arc(cx, cy, wave * s, 0, 7);
      ctx.stroke();
      ctx.shadowBlur = 0;
      ctx.shadowColor = "transparent";
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = 1;
    }
  }

  // Ring names along each ring in the free arc at the top (or beside the pointer on the ring it is on), then Today and
  // the phase round the Moon.
  if (ringsA > 0.01) {
    ctx.font = font(500, ringFs);
    for (const [i, ring] of rings.entries()) {
      const nm = ringNames[i];
      if (!nm || ring.key === "today") continue;
      ctx.globalAlpha = ringsA * nm.a;
      ctx.fillStyle = nm.ink ? th.ink : th.muted;
      arcText(ctx, w.rings[ring.key], cx, cy, ring.radius * s + (ring.key === "older" ? 0 : -5), nm.mid, 0.2, th.halo);
    }
    ctx.globalAlpha = 1;
  }
  if (cap) {
    ctx.globalAlpha = cap.ma;
    // Both hug the Moon like the lettering on a dial, bending at most ~125° round it so they never wrap its sides.
    ctx.font = font(700, cap.todayFs);
    ctx.fillStyle = th.accent;
    arcText(ctx, cap.today, mx, my, cap.todayR, -Math.PI / 2, cap.todayTrack, th.halo);
    ctx.font = font(500, cap.phaseFs);
    ctx.fillStyle = th.ink;
    arcText(ctx, cap.phaseText, mx, my, cap.phaseR, Math.PI / 2, 0.8, th.halo);
    ctx.globalAlpha = 1;
  }

  // Page names at the Stars level, the current page's first, then the most linked (MAX_LABELS of them at most), each
  // placed before the ones ranked below it. A name goes right of its star, else left, above or below it, and only where
  // it is wholly on screen, clear of names placed before it, of every other star (4 px round it) and of the status pill.
  // The first SURE_NAMES and every hub's are not left out for a star in the way: with no clear place they may cross the
  // halo of a smaller star than their own (never its core, never a larger one), else go farther off. Placed once per camera, scene, size, hover and font load: a frame
  // where only the sky's own motion moves letters the same names again.
  if (labels.length && drawn) {
    // Memory marks are in the way of names too (their ring and knot).
    for (const m of scene.marks) {
      const [mx0, my0] = [X(m.x), Y(m.y)];
      if (mx0 > -20 && mx0 < W + 20 && my0 > -20 && my0 < H + 20) drawn.push(mx0, my0, 0.6 * markRadius(s) + 3), (maxR = Math.max(maxR, 0.6 * markRadius(s) + 3));
    }
    const av = st.avoid;
    const key = [cam.x, cam.y, s, W, H, th.font, fontGen, current?.path ?? "", st.hover ?? "", waveOn ? wave : -1, labelA.toFixed(3), hubA.toFixed(3), av ? `${av.x0},${av.y0},${av.x1},${av.y1}` : ""].join("|");
    const known = placements.get(scene);
    if (known?.key === key) painted = known.placed;
    else {
      let cand = labels;
      if (cand.length > MAX_LABELS) {
        const cut = Int32Array.from(cand, (l) => l.rank).sort()[MAX_LABELS - 1]!;
        cand = cand.filter((l) => l.rank <= cut);
      }
      cand.sort((a, b) => a.rank - b.rank);
      const CELL = 64;
      const grid = new Map<number, number[]>();
      const cellKey = (gx: number, gy: number) => (gx + 1024) * 4096 + (gy + 1024);
      for (let i = 0; i < drawn.length; i += 3) {
        const k = cellKey(Math.floor(drawn[i]! / CELL), Math.floor(drawn[i + 1]! / CELL));
        (grid.get(k) ?? grid.set(k, []).get(k)!).push(i);
      }
      // A star reaches into the box from as far as the largest star's radius (plus its 4 px) beyond it.
      const reach = maxR + 4;
      // `under`: stars smaller than this radius may have their halo crossed, never their core (a sure name with no clear place).
      const onStar = (b: number[], self: number, under = 0) => {
        for (let gx = Math.floor((b[0]! - reach) / CELL); gx <= Math.floor((b[2]! + reach) / CELL); gx++)
          for (let gy = Math.floor((b[1]! - reach) / CELL); gy <= Math.floor((b[3]! + reach) / CELL); gy++)
            for (const i of grid.get(cellKey(gx, gy)) ?? []) {
              if (i === self) continue;
              // The star's disc (and 4 px round it, but for a smaller star a sure name may cross) against the box.
              const [x, y, r0] = [drawn[i]!, drawn[i + 1]!, drawn[i + 2]!];
              const r = r0 < under ? r0 : r0 + 4;
              if (Math.hypot(clamp(x, b[0]!, b[2]!) - x, clamp(y, b[1]!, b[3]!) - y) < r) return true;
            }
        return false;
      };
      const placed: number[][] = [];
      painted = [];
      for (const [n, it] of cand.entries()) {
        // A hub's name is engraved: tracked capitals, a step smaller. Thai is never capitalised or tracked.
        // Engraved capitals are wider: with no place for them a hub's name is tried once more set solid, a step smaller.
        const thai = THAI.test(it.p.title);
        let found: { title: string; nameFont: string; track: string; at: { x: number; y: number; pad: number[]; box: number[] } } | null = null;
        for (const solid of it.big && !thai ? [false, true] : [true]) {
          const engraved = it.big && !thai;
          const big = it.big ? (thai ? 14 : solid ? 12 : 13) : 12;
          const title = engraved ? it.p.title.toLocaleUpperCase() : it.p.title;
          const [nameFont, track] = [font(it.big ? 600 : 500, big), engraved && !solid ? "1px" : "0px"];
          ctx.font = nameFont;
          ctx.letterSpacing = track;
          const tw = widthOf(ctx, title);
          ctx.letterSpacing = "0px";
          // Right, left, above and below the star (x, baseline), `g` px off its disc.
          const spots = (g: number): [number, number][] => [
            [it.x + it.r + g, it.y + 4],
            [it.x - it.r - g - tw, it.y + 4],
            [it.x - tw / 2, it.y - it.r - g],
            [it.x - tw / 2, it.y + it.r + g - 2 + big * 0.8],
          ];
          const sure = n < SURE_NAMES || it.big;
          const own = drawn[it.i + 2]!;
          let at: { x: number; y: number; pad: number[]; box: number[] } | null = null;
          // A sure name with no clear place: across a smaller star's halo, then farther off; only then left out.
          for (const [under, g] of sure ? [[0, 6], [own, 6], [own, 22], [own, 40]] : [[0, 6]]) {
            for (const [x, y] of spots(g!)) {
              const text = [x, y - big * 0.8, x + tw, y + 3];
              if (text[0]! < 0 || text[2]! > W || text[1]! < 0 || text[3]! > H) continue;
              if (av && text[0]! < av.x1 + PILL_CLEAR && text[2]! > av.x0 - PILL_CLEAR && text[1]! < av.y1 + PILL_CLEAR && text[3]! > av.y0 - PILL_CLEAR) continue;
              const pad = [x - 6, y - big - 2, x + tw + 6, y + 5];
              if (placed.some((q) => pad[0]! < q[2]! && pad[2]! > q[0]! && pad[1]! < q[3]! && pad[3]! > q[1]!)) continue;
              if (onStar(text, it.i, under)) continue;
              at = { x, y, pad, box: text };
              break;
            }
            if (at) break;
          }
          if (at) {
            found = { title, nameFont, track, at };
            break;
          }
        }
        if (!found) continue;
        const { title, nameFont, track, at } = found;
        placed.push(at.pad);
        painted.push({ path: it.p.path, title, x: at.x, y: at.y, z: starDepth(starClass(it.p.degree)), font: nameFont, track, a: it.a, box: at.box });
      }
      placements.set(scene, { key, placed: painted, paths: new Set(painted.map((n) => n.path)) });
    }
    ctx.lineWidth = 3.5;
    ctx.lineJoin = "round";
    for (const n of painted) {
      ctx.font = n.font;
      ctx.letterSpacing = n.track;
      ctx.globalAlpha = n.a;
      ctx.strokeStyle = th.halo;
      // Placed where the star is, drawn where it drifts to.
      const [nx, ny] = [n.x + DX(n.z), n.y + DY(n.z)];
      ctx.strokeText(n.title, nx, ny);
      ctx.fillStyle = th.ink;
      ctx.fillText(n.title, nx, ny);
    }
    ctx.letterSpacing = "0px";
    ctx.globalAlpha = 1;
  }

  // A ripple where a page was clicked.
  // Without the sky's own clock it would hang at its start: it is dropped instead.
  if (motion?.ripple && !ambient) motion.ripple = null;
  const rp = motion?.ripple;
  if (rp) {
    // A single hairline that runs out to 60 px and fades, so it never rests as a ring.
    const k = (t - rp.at) / 500;
    const at = scene.byPath.get(rp.path);
    if (k >= 1 || !at) motion!.ripple = null;
    else if (k >= 0) {
      ctx.strokeStyle = th.accent;
      ctx.globalAlpha = (1 - k) * 0.8;
      ctx.lineWidth = 1;
      ctx.beginPath();
      const z = starDepth(starClass(at.degree));
      ctx.arc(X(at.x) + DX(z), Y(at.y) + DY(z), 10 + easeOut(k) * 50, 0, 7);
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }

  // Scrolls as ostraca: a flake of limestone per page, its outline from its path, lit from the upper left (a chipped rim,
  // its thickness on the lower right, a shadow on the sky), with the scribe's tick, the title, a brushed underline, the
  // first lines, one tag and the link count. Orange only on the lit scroll's tick.
  if (cardsA > 0.02) {
    const k = s * CARD;
    const vis = scrollsOnScreen(scene.stars, cam, f, st.current);
    const tile = limestone();
    const grain = tile ? ctx.createPattern(tile, "repeat") : null;
    const outline = (pts: Flake["pts"], dx = 0, dy = 0) => {
      ctx.beginPath();
      for (let i = 0; i < pts.length; i++) (i ? ctx.lineTo : ctx.moveTo).call(ctx, pts[i]![0] + dx, pts[i]![1] + dy);
      ctx.closePath();
    };
    for (const p of vis) {
      const sz = cardScale(p.degree);
      const fl = flakeOf(p.path, p.days);
      const face = agedRGB(fl.tint, fl.wear);
      const edge = mix(face, [0x6e, 0x5a, 0x3e], 0.55);
      const quiet = dim(p);
      ctx.save();
      ctx.globalAlpha = cardsA * (quiet ? 0.35 : 1);
      ctx.translate(X(p.x), Y(p.y));
      ctx.rotate(fl.turn);
      ctx.scale(k * sz, k * sz);
      ctx.translate(-CARD_W / 2, -CARD_H / 2);
      // The shadow on the sky, down and to the right; then the stone's thickness, darker toward its back.
      ctx.shadowColor = th.shadow;
      ctx.shadowBlur = 18 * k;
      ctx.shadowOffsetX = 7 * k;
      ctx.shadowOffsetY = 11 * k;
      ctx.fillStyle = rgba(edge, 1);
      outline(fl.pts, 3.2, 4.4);
      ctx.fill();
      ctx.shadowColor = "transparent";
      // One solid slab: each edge of the face joined to its back by a side face, darker toward the lower right.
      const sides = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
      sides.addColorStop(0, rgba(edge, 1));
      sides.addColorStop(1, rgba(mix(edge, [0x3a, 0x2e, 0x20], 0.3), 1));
      ctx.fillStyle = sides;
      ctx.beginPath();
      for (let i = 0; i < fl.pts.length; i++) {
        const [ax, ay] = fl.pts[i]!;
        const [bx, by] = fl.pts[(i + 1) % fl.pts.length]!;
        // Every side face wound the same way, so where two overlap the nonzero fill keeps both.
        const keep = (bx - ax) * 4.4 - (by - ay) * 3.2 >= 0;
        const [qx, qy, px, py] = keep ? [ax, ay, bx, by] : [bx, by, ax, ay];
        ctx.moveTo(qx, qy);
        ctx.lineTo(px, py);
        ctx.lineTo(px + 3.2, py + 4.4);
        ctx.lineTo(qx + 3.2, qy + 4.4);
        ctx.closePath();
      }
      ctx.fill("nonzero");
      // The face, lighter at the upper left.
      const lg = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
      lg.addColorStop(0, rgba(mix(face, [255, 255, 255], 0.35), 1));
      lg.addColorStop(0.55, rgba(face, 1));
      lg.addColorStop(1, rgba(mix(face, [0xa8, 0x8f, 0x66], 0.22), 1));
      ctx.fillStyle = lg;
      outline(fl.pts);
      ctx.fill();
      ctx.save();
      ctx.clip();
      if (grain) {
        // Each flake shows its own part of the grain.
        const [ox, oy] = [fl.pts[1]![0] * 7, fl.pts[2]![1] * 11];
        ctx.globalCompositeOperation = "multiply";
        ctx.globalAlpha *= 0.55 + 0.35 * fl.wear;
        ctx.translate(-ox, -oy);
        ctx.fillStyle = grain;
        ctx.fillRect(ox - 10, oy - 12, CARD_W + 20, CARD_H + 24);
        ctx.translate(ox, oy);
        ctx.globalCompositeOperation = "source-over";
        ctx.globalAlpha = cardsA * (quiet ? 0.35 : 1);
      }
      // The chipped rim: lit on the upper left, in shade on the lower right.
      const rg = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
      rg.addColorStop(0, "rgba(255,253,246,.95)");
      rg.addColorStop(0.48, "rgba(255,252,242,0)");
      rg.addColorStop(0.52, "rgba(80,60,35,0)");
      rg.addColorStop(1, "rgba(80,60,35,.45)");
      ctx.strokeStyle = rg;
      ctx.lineWidth = 6;
      outline(fl.pts);
      ctx.stroke();
      ctx.restore();
      // A dimmed scroll shows blank stone: faded text cannot be read anyway.
      if (!quiet) {
        const info = scene.info.get(p.path);
        const [ink, muted] = [agedInk(fl.wear), agedInk(fl.wear, true)];
        // The second ink: the folder's colour as it reads on light stone.
        const name = scene.color.get(p.path);
        const rubric = name ? (th.night ? DAY_TEXT[name] ?? ink : th.star[name]!) : ink;
        const { x0, x1 } = FLAKE_TEXT;
        // The scribe's tick before the title: orange on the lit scroll, the only orange on a scroll.
        ctx.strokeStyle = p === current ? th.accent : rubric;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x0, 21);
        ctx.lineTo(x0 + 3.5, 25);
        ctx.lineTo(x0 + 9.5, 15.5);
        ctx.stroke();
        ctx.font = font(600, 14);
        ctx.fillStyle = ink;
        let iy = 27;
        for (const l of wrap(ctx, p.title, x1 - x0 - 16, 2)) (ctx.fillText(l, x0 + 16, iy), (iy += 18));
        // A brushed underline under the title.
        ctx.strokeStyle = rgba(STONE_INK, 0.45 - 0.15 * fl.wear);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x0 + 16, iy - 12);
        ctx.bezierCurveTo(x0 + 60, iy - 14, x1 - 50, iy - 10, x1 - 4, iy - 13);
        ctx.stroke();
        iy += 4;
        ctx.font = font(400, 12);
        ctx.fillStyle = muted;
        for (const l of wrap(ctx, info?.excerpt ?? "", x1 - x0, 2)) (ctx.fillText(l, x0, iy), (iy += 16));
        ctx.font = font(500, 11);
        const count = w.links(p.degree);
        const room = x1 - widthOf(ctx, count) - 13;
        const ty = CARD_H - 12;
        // One tag as rubric: italic, in the second ink, no chip.
        const tag = info?.tags[0];
        if (tag) {
          ctx.font = `italic ${font(500, 11)}`;
          if (x0 + widthOf(ctx, `#${tag}`) <= room - 12) (ctx.fillStyle = rubric), ctx.fillText(`#${tag}`, x0, ty + 1);
          ctx.font = font(500, 11);
        }
        ctx.fillStyle = muted;
        ctx.textAlign = "right";
        ctx.fillText(count, x1, ty + 1);
        ctx.textAlign = "left";
        // A small star before the link count.
        ctx.fillStyle = rubric;
        fourPoint(ctx, x1 - widthOf(ctx, count) - 7, ty - 3, 4, 0);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  // Memory marks: a shen ring in the kind's colour, its knot (a short bar) on the side facing its page, or the Moon for
  // one about no page, and a dot in the middle. Stale: dashed. Fading: open a quarter, faint. Fresh: an orange spark at
  // the knot, the ring drawing itself closed once and the dot breathing. Hovered or current: orange.
  const placedAt = (wx: number, wy: number, z: number) => [X(wx) + DX(z), Y(wy) + DY(z)] as const;
  for (const m of scene.marks) {
    const [x, y] = [X(m.x) + DX(Z_MEMORY), Y(m.y) + DY(Z_MEMORY)];
    if (x < -20 || x > W + 20 || y < -20 || y > H + 20) continue;
    const r = 0.6 * markRadius(s);
    const th0 = knotAngle(m, x, y, placedAt);
    const tone = th.star[m.color] ?? th.ink;
    const lit = m.path === st.current || m.path === st.hover;
    const col = lit ? th.accent : tone;
    let grow = 1;
    if (m.fresh && st.motion) grow = drawOn(st.motion, `mem:${m.path}`, live, t, today);
    const base = m.fading ? 0.35 : 1;
    if (th.night) {
      const gl = glow(tone);
      if (gl) (ctx.globalAlpha = 0.18 * base), ctx.drawImage(gl, x - r * 3, y - r * 3, r * 6, r * 6);
    }
    // Its shadow, about 2 px down and right (a little less, so it reads as depth, not as a second ring).
    ctx.globalAlpha = base;
    ctx.strokeStyle = th.night ? "rgba(0,0,0,.5)" : "rgba(61,56,48,.18)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(x + 1.2, y + 1.7, r, 0, 2 * Math.PI);
    ctx.stroke();
    ctx.strokeStyle = col;
    ctx.lineWidth = lit ? 2 : 1.5;
    if (m.stale) ctx.setLineDash([1.5, 2]);
    ctx.beginPath();
    if (m.fading) ctx.arc(x, y, r, 0.75 * Math.PI, 2.05 * Math.PI);
    else ctx.arc(x, y, r, th0, th0 + 2 * Math.PI * grow);
    ctx.stroke();
    if (m.stale) ctx.setLineDash([]);
    // The knot: a bar across the ring's radius toward its page, just outside the ring.
    const [kx, ky] = [x + Math.cos(th0) * (r + KNOT_OUT), y + Math.sin(th0) * (r + KNOT_OUT)];
    const [tx, ty] = [-Math.sin(th0) * r * 0.75, Math.cos(th0) * r * 0.75];
    ctx.beginPath();
    ctx.moveTo(kx - tx, ky - ty);
    ctx.lineTo(kx + tx, ky + ty);
    ctx.stroke();
    ctx.fillStyle = col;
    ctx.beginPath();
    ctx.arc(x, y, 1.4 * (m.fresh && motion && ambient ? 1 + 0.25 * Math.sin(t / 700) : 1), 0, 2 * Math.PI);
    ctx.fill();
    if (m.fresh) {
      ctx.fillStyle = th.accent;
      fourPoint(ctx, kx, ky, SPARK_R, 0);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;

  // Constellation names, lettered along the band, with their page counts.
  const nameA = (1 - smooth(fit * 2.2, fit * 3.6, s)) * ph(0.64, 0.74);
  if (nameA > 0.02) {
    const bandPx = (BAND1 - BAND0) * s;
    const fos = scene.layout.folders;
    const TAU = 2 * Math.PI;
    // The small stars in the band's gaps (as the band draws them): each folder's room before the one on either side.
    const byAngle = [...fos].sort((a, b) => a.a0 - b.a0);
    const gapStar = (a: SkyFolder, b: SkyFolder) => a.a1 + ((((b.a0 - a.a1) % TAU) + TAU) % TAU) / 2;
    const gaps = new Map(byAngle.map((fo, i) => [fo.name, byAngle.length < 2 ? null : { before: gapStar(byAngle[(i + byAngle.length - 1) % byAngle.length]!, fo), after: gapStar(fo, byAngle[(i + 1) % byAngle.length]!) }]));
    const angTo = (from: number, to: number, way: 1 | -1) => ((((to - from) * way) % TAU) + TAU) % TAU;
    fos.forEach((fo, i) => {
      const n = bandName(fo.name.trim() || w.top);
      const lit = st.hoverFolder === fo.name;
      // A name may use the band up to halfway to each neighbour's centre (not only its own slice), so a small folder's
      // name still fits; neighbours' names never meet. Capped so one folder alone does not letter half the ring.
      const prev = fos.length > 1 ? (((fo.am - fos[(i + fos.length - 1) % fos.length]!.am) % TAU) + TAU) % TAU || TAU : TAU;
      const next = fos.length > 1 ? (((fos[(i + 1) % fos.length]!.am - fo.am) % TAU) + TAU) % TAU || TAU : TAU;
      const span = Math.min(prev, next, 1.2) * BANDM * s;
      let fs = Math.min(clamp((n.thai ? 15 : 13) * Math.sqrt(s / fit), n.thai ? 13 : 11, n.thai ? 26 : 22), bandPx * 0.5);
      if (!n.w100) {
        ctx.font = font(600, 100);
        n.w100 = n.glyphs.map((ch) => ctx.measureText(ch).width);
        n.ell100 = ctx.measureText("…").width;
      }
      const gw = n.w100;
      const wAt = (k: number, z: number) => gw.slice(0, k).reduce((t, x) => t + (x * z) / 100 + z * n.track, 0);
      if (wAt(gw.length, fs) > span * 0.9) fs = Math.max(9, (fs * span * 0.9) / wAt(gw.length, fs));
      let label = n.glyphs.join("");
      if (wAt(gw.length, fs) > span * 0.9) {
        let k = gw.length;
        const ell = (n.ell100 * fs) / 100 + fs * n.track;
        while (k > 0 && (wAt(k, fs) + ell > span * 0.9 || !n.cuts.has(k))) k--;
        label = k ? `${n.glyphs.slice(0, k).join("").trimEnd()}…` : "";
      }
      const bottom = Math.sin(fo.am) > 0.15;
      // Written in as the band is drawn round to it.
      const writeIn = clamp((g - 0.66 - (0.2 * ((((fo.am + Math.PI / 2) % TAU) + TAU) % TAU)) / TAU) / 0.14, 0, 1);
      const rText = BANDM * s + (bottom ? fs * 0.33 : -fs * 0.33);
      // The count goes inside the cartouche's end, after the name on its arc, when both fit the name's room.
      const countText = w.pages(scene.counts.get(fo.name) ?? 0);
      const countFont = font(500, Math.max(10, Math.round(fs * 0.62)));
      ctx.font = countFont;
      const countLen = arcLength(ctx, countText, 0.4);
      ctx.font = font(600, Math.round(fs));
      const nameLen = label ? arcLength(ctx, label, fs * n.track) : 0;
      const gap = fs * 0.6;
      // Reading on: increasing angle at the top, decreasing at the bottom (arcText's direction).
      const dir = bottom ? -1 : 1;
      // The cartouche: two hairlines along the band either side of the lettering, joined by a half circle (radius rc) at
      // each end. Each end, its cap included, stays clear of the gap star on its side (its tips and 3 px): the room each
      // way is the angle from the name's middle to where an end may go.
      const g2 = gaps.get(fo.name);
      const rc = 0.75 * fs;
      const Rm = BANDM * s;
      const room = (way: 1 | -1) => (g2 ? angTo(fo.am, way > 0 ? g2.after : g2.before, way) - (rc + bandPx * 0.16 + 3) / Rm : Infinity);
      const [ahead, behind] = [room(dir), room(dir > 0 ? -1 : 1)];
      const half = nameLen / 2 / rText;
      const far = (gap + countLen) / rText;
      // Room round the lettering, less where the gap stars are close; none left, no frame (the name stays).
      const pad = Math.min((0.5 * rc) / Rm, ahead - half, behind - half);
      const framed = !!label && pad >= 0;
      // The count inside only if the frame keeps its whole pad and still clears the gap star ahead.
      const inside = framed && nameLen + gap + countLen <= span * 0.9 && pad >= (0.5 * rc) / Rm && half + far + pad <= ahead;
      if (framed) {
        const along = inside ? far : 0;
        const [e0, e1] = dir > 0 ? [fo.am - half - pad, fo.am + half + along + pad] : [fo.am - half - along - pad, fo.am + half + pad];
        // It comes in as the name's last letters are written.
        ctx.globalAlpha = nameA * smooth(0.7, 1, writeIn) * 0.5;
        ctx.strokeStyle = th.ink;
        ctx.lineWidth = 0.6;
        ctx.beginPath();
        ctx.arc(cx, cy, Rm + rc, e0, e1);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, Rm - rc, e0, e1);
        ctx.stroke();
        for (const [e, from] of [[e1, e1], [e0, e0 + Math.PI]] as const) {
          ctx.beginPath();
          ctx.arc(cx + Math.cos(e) * Rm, cy + Math.sin(e) * Rm, rc, from, from + Math.PI);
          ctx.stroke();
        }
      }
      ctx.globalAlpha = nameA * (st.hoverFolder !== null && !lit ? 0.8 : 1);
      ctx.fillStyle = lit ? th.accent : th.ink;
      if (label) arcText(ctx, label, cx, cy, rText, fo.am, fs * n.track, th.night ? th.halo : null, writeIn);
      ctx.globalAlpha = nameA;
      if (inside && writeIn >= 1) {
        ctx.fillStyle = th.count;
        ctx.font = countFont;
        arcText(ctx, countText, cx, cy, rText, fo.am + (dir * (nameLen / 2 + gap + countLen / 2)) / rText, 0.4, null, 1, dir);
      } else if (bandPx > 46 && writeIn >= 1) {
        ctx.fillStyle = th.count;
        ctx.font = countFont;
        arcText(ctx, countText, cx, cy, BANDM * s + (bottom ? -fs * 0.55 : fs * 0.6), fo.am, 0.4, null);
      }
    });
    ctx.globalAlpha = 1;
  }

  // A soft vignette.
  const vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.4, W / 2, H / 2, Math.max(W, H) * 0.78);
  vg.addColorStop(0, "rgba(0,0,0,0)");
  vg.addColorStop(1, th.night ? "rgba(4,3,3,.5)" : "rgba(120,90,50,.1)");
  ctx.fillStyle = vg;
  ctx.fillRect(0, 0, W, H);
  return { labels: painted.map((n) => n.box) };
}
