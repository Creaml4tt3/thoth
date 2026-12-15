/**
 * Thoth's Sky (ADR-0066): the Board Overview's default view. Every page is a star around the Moon, nearer the more
 * recently it was edited; each top-level folder is a constellation (sky-model.ts lays it out, sky-draw.ts paints it).
 *
 * - One `<canvas aria-hidden>` draws; over it, inside a `role="application"` region with instructions, every page and
 *   memory in view is a real button on its star (capped, most linked first), one Tab stop with arrow keys between them.
 *   Its name says what the star or scroll shows (title, first line, tags, links) and when it was edited (WCAG 2.5.3).
 *   The search combobox and the List view reach every page without panning or zooming.
 * - Drag pans, the wheel zooms (a trackpad's two-finger scroll pans, pinch or Ctrl/Cmd zooms), + / - / 0 on the sky.
 *   A click or Enter flies to the page, then opens it; Cmd/Ctrl opens it in a new tab at once. A drag, the wheel or a
 *   zoom key during the flight stops it there and still opens the page. Escape, or a flight elsewhere (another star,
 *   a constellation, a zoom level, 0), drops the open and says so. Reduced motion (or the app's
 *   setting): no intro and no flight, the page opens at once.
 * - The sky moves on its own (meteors along real links, today's pages breathing, the far sky turning, light along the
 *   current page's links) only while it is on screen, the window is shown and focused, and motion is allowed; once
 *   nothing has moved for a few seconds that loop drops to about 30 fps. Otherwise frames are drawn on demand only:
 *   on input, a data or theme change, a resize, a font load, and while a flight, a glide or the intro runs.
 * - The Memory layer: each memory is a small mark beside the page it links or mentions most (a ring outside the Moon
 *   when none), with lines to its pages (dotted for a mention). Focused, its card offers Link for each mention;
 *   Escape in the card, or a link made, puts focus back on the mark.
 */
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { useStrings } from "../strings/index.ts";
import { clickOpens } from "../tabs/open-keys.ts";
import { motionOff } from "../ui/presence.ts";
import { KIND_COLOR, track, type BoardActions, type MemoryLayerProps } from "./BoardView.tsx";
import type { MemoryCard } from "./memory-model.ts";
import { folderColor, type GraphLink } from "./model.ts";
import { editedAgo, levelOf, levelScale, nearestInDirection, radiusOf, skyLayout, skySearch, SKY, type SkyDirection, type SkyLevel, type SkyStar } from "./sky-model.ts";
import { fitScale, FOLDER_REACH, markPlace, MOON_R, moonPhase, paintSky, pickAt, rankStars, readSkyTheme, ringAt, scrollBox, scrollsAlpha, skyMotion, skyScene, starRadius, starsInView, toScreen, toWorld, type SkyCamera, type SkyFrame, type SkyHit, type SkyMark, type SkyWords } from "./sky-draw.ts";

export interface SkyPage { path: string; title: string; tags: readonly string[]; excerpt: string; modifiedMs: number }

/** Buttons in the DOM layer at most: the DOM stays small at 10,000 pages; search and List reach the rest. */
export const SKY_BUTTONS = 400;
const MAX_ZOOM = 3;
const INTRO_MS = 3600;
/** After this long with nothing moving but the sky's own motion, its loop paints at about 30 fps. */
export const STILL_MS = 3000;
export const IDLE_FRAME_MS = 1000 / 30;
/** Whether the sky animates on its own: only while it is on screen, the window is shown and focused, and motion is allowed. */
export const skyAnimates = (s: { reduced: boolean; onScreen: boolean; shown: boolean; focused: boolean }): boolean => !s.reduced && s.onScreen && s.shown && s.focused;
/** Whether a frame of that loop paints: every frame for STILL_MS after the last movement, then about one in 1000/30 ms. */
export const frameDue = (time: number, lastPaint: number, busyAt: number): boolean => time - busyAt < STILL_MS || time - lastPaint >= IDLE_FRAME_MS - 4;
const FOCUS_MARGIN = 16;
const HIT = 24;
const ANNOUNCE_MS = 100;
/** The pointer preview stays this long after the pointer leaves its star (or the card), so it can be reached (WCAG 1.4.13). */
export const HOVER_GRACE_MS = 200;
/** The preview card's largest size, for placing it before it is measured. */
const CARD_BOX = { w: 320, h: 260 };
/** jsdom and a region not laid out yet measure 0×0. */
const FALLBACK = { w: 1200, h: 800 };
const LEVELS: SkyLevel[] = ["sky", "stars", "scrolls"];
const ARROWS: Record<string, SkyDirection> = { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" };

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);
const easeOut = (t: number) => 1 - (1 - t) ** 3;
const hitKey = (h: SkyHit | null) => (h ? `${h.kind}:${h.kind === "folder" ? h.name : h.path}` : "");
/** A drag, the wheel or + / - stops a flight where it is, but the page it was flying to still opens: the status already said so. */
const stopFlight = (fly: { current: Fly | null }) => {
  const f = fly.current;
  fly.current = null;
  f?.done?.();
};
const raf = (f: (now: number) => void): number => (typeof requestAnimationFrame === "function" ? requestAnimationFrame(f) : (setTimeout(() => f(performance.now()), 16) as unknown as number));
const unraf = (id: number) => (typeof cancelAnimationFrame === "function" ? cancelAnimationFrame(id) : clearTimeout(id));

/**
 * Where the pointer preview goes (left, top): beside the pointer, or for a constellation outside the band by its name,
 * just past the rim and within the constellation's hit area (`reach`, its outer radius in px), so the pointer reaches
 * the card without leaving the constellation. Never over the band where the names are lettered when a place clear of it
 * fits on screen; else the first place that fits.
 */
export function cardPlace(pointer: { x: number; y: number }, view: { w: number; h: number }, card: { w: number; h: number }, band: { x: number; y: number; r0: number; r1: number; reach?: number } | null, folderAngle?: number): { left: number; top: number } {
  const { w, h } = card;
  const m = 12;
  // A star's card keeps 16 px off the band; a constellation's starts 4 px inside its hit area (2 px past the rim at least).
  const past = band ? Math.max(band.r1 + 2, Math.min(band.r1 + 16, (band.reach ?? Infinity) - 4)) : 0;
  const clear = (x: number, y: number, out = band ? band.r1 + 16 : 0) => {
    if (!band) return true;
    const near = Math.hypot(clamp(band.x, x, x + w) - band.x, clamp(band.y, y, y + h) - band.y);
    const far = Math.max(...[x, x + w].flatMap((cx) => [y, y + h].map((cy) => Math.hypot(cx - band.x, cy - band.y))));
    return far < band.r0 - 8 || near > out - 0.5;
  };
  const fits = (x: number, y: number) => x >= m && y >= m && x + w <= view.w - m && y + h <= view.h - m;
  const spots: [number, number][] = [];
  const folder = band && folderAngle !== undefined;
  if (folder) {
    // Past the rim by the name; failing that (no room on screen), just inside the band, facing in.
    const [ux, uy] = [Math.cos(folderAngle), Math.sin(folderAngle)];
    const at = (r: number, out: number): [number, number] => {
      const [ax, ay] = [band.x + ux * r, band.y + uy * r];
      return [Math.abs(ux) < 0.3 ? ax - w / 2 : ux * out > 0 ? ax : ax - w, Math.abs(uy) < 0.3 ? ay - h / 2 : uy * out > 0 ? ay : ay - h];
    };
    spots.push(at(past, 1), at(band.r0 - 8, -1));
  }
  const { x: px, y: py } = pointer;
  spots.push([px + 18, py + 18], [px - w - 18, py + 18], [px + 18, py - h - 18], [px - w - 18, py - h - 18]);
  const best = spots.find(([x, y], i) => fits(x, y) && clear(x, y, folder && i < 2 ? past : undefined)) ?? spots.slice(folder ? 2 : 0).find(([x, y]) => fits(x, y));
  if (best) return { left: best[0], top: best[1] };
  const x = px + 18 + w > view.w - m ? px - w - 18 : px + 18;
  return { left: Math.max(m, x), top: Math.min(py + 18, Math.max(m, view.h - h - m)) };
}

/** At the Stars level the Moon rises from the bottom edge: at least this much of its disc shows (and at most half of it). */
export const MOON_SHOWS_PX = 140;
/** Its lit edge, its top arc and Today stay this far inside the sides and the top. */
const MOON_SIDE = 60;
/** Where the hub of this week's pages goes, as fractions of the view (the prototype's Stars frame). */
export const HUB_AT = { x: 0.4, y: 0.4 } as const;
/**
 * Where the camera centres to frame `hub` with the Moon as the prototype frames the Stars: the hub about 40 % across and
 * 40 % down, the Moon rising from the bottom edge (its centre at or below it, so MOON_SHOWS_PX up to half of it shows),
 * its top arc, its lit edge and Today inside. The Moon rises on the left; when the hub lies so far left of it that the
 * Moon would sit right of the middle, the frame is mirrored (`side: "right"`, the hub about 60 % across). The hub gives
 * way when they cannot all hold; `miss` is how far it moved from its place, in px, so the caller can pick the hub that
 * fits best.
 */
export function frameWithMoon(hub: { x: number; y: number }, s: number, view: { w: number; h: number }, waxing: boolean): { x: number; y: number; miss: number; side: "left" | "right" } {
  const left = frameAt(hub, s, view, waxing, HUB_AT.x);
  return left.mx <= view.w / 2 ? { ...left.at, side: "left" } : { ...frameAt(hub, s, view, waxing, 1 - HUB_AT.x).at, side: "right" };
}
function frameAt(hub: { x: number; y: number }, s: number, view: { w: number; h: number }, waxing: boolean, across: number): { at: { x: number; y: number; miss: number }; mx: number } {
  const { w: W, h: H } = view;
  const R = MOON_R * s;
  // The Moon's centre on screen were the hub exactly in its place.
  const [wx, wy] = [W * across + (0 - hub.x) * s, H * HUB_AT.y + (0 - hub.y) * s];
  // Down: centre at or below the bottom edge, enough of the disc showing; Today (about 50 px above the top arc) inside.
  const yLo = Math.max(H, R + 74);
  const yHi = Math.max(yLo, H + R - MOON_SHOWS_PX);
  const my = clamp(wy, yLo, yHi);
  // Across: the top arc inside, and the lit limb where it meets the view's lower part (40 px above the bottom).
  const limb = R * Math.sin(Math.acos(clamp((my - H + 40) / R, -1, 1)));
  const [xLo, xHi] = waxing ? [MOON_SIDE, W - MOON_SIDE - limb] : [MOON_SIDE + limb, W - MOON_SIDE];
  const mx = xLo <= xHi ? clamp(wx, xLo, xHi) : (xLo + xHi) / 2;
  return { at: { x: (W / 2 - mx) / s, y: (H / 2 - my) / s, miss: Math.hypot(mx - wx, my - wy) }, mx };
}

/** At the Stars level a hub's links count this much each in its frame's score; a mirrored frame (Moon on the right) costs this. */
export const HUB_LINK_WEIGHT = 5;
const RIGHT_COST = 12;
type Pt = { x: number; y: number };
/**
 * The Stars level from the middle: of this week's best-linked pages (those with three links or more when there are
 * any, at most five), the one whose `frameWithMoon` frame scores best. A frame counts the stars it shows outside the
 * Moon (this week's three times), its hub's links HUB_LINK_WEIGHT times each, less a point for each 10 px the hub gave
 * way and RIGHT_COST when mirrored. A frame with its hub off screen, or with no star on screen, is not a frame.
 */
export function starsFrame<S extends SkyStar>(ranked: readonly S[], s: number, view: { w: number; h: number }, waxing: boolean): { hub: S; x: number; y: number } | undefined {
  const week = ranked.filter((p) => p.days < 7 && p.degree > 0);
  const strong = week.filter((p) => p.degree >= 3);
  const { w: W, h: H } = view;
  let best: { hub: S; x: number; y: number; n: number } | undefined;
  for (const hub of (strong.length ? strong : week).slice(0, 5)) {
    const at = frameWithMoon(hub, s, view, waxing);
    const P = (p: Pt) => ({ x: (p.x - at.x) * s + W / 2, y: (p.y - at.y) * s + H / 2 });
    const h = P(hub);
    if (h.x < 24 || h.x > W - 24 || h.y < 24 || h.y > H - 24) continue;
    const m = P({ x: 0, y: 0 });
    let n = 0;
    let seen = 0;
    for (const st of ranked) {
      const p = P(st);
      if (p.x > 0 && p.x < W && p.y > 0 && p.y < H && Math.hypot(p.x - m.x, p.y - m.y) > MOON_R * s) (seen++, (n += st.days < 7 ? 3 : 1));
    }
    if (!seen) continue;
    n += hub.degree * HUB_LINK_WEIGHT - at.miss / 10 - (at.side === "right" ? RIGHT_COST : 0);
    if (!best || n > best.n) best = { hub, x: at.x, y: at.y, n };
  }
  return best && { hub: best.hub, x: best.x, y: best.y };
}

/**
 * The Scrolls level near `around` (a page, and the part of the sky to look in, a world box): the camera that shows the
 * most scrolls wholly on screen and clear of the Moon (this week's count one and a half), plus half a point for each
 * link between two of them, never with the Moon's centre on screen. It puts one of the pages in the box (this week's
 * when `onlyWeek` and the box has any; the most linked first, 24 at most) in the middle or 30 % of the view off it each
 * way, then moves to the middle of the scrolls it shows while that keeps them all and that page in view. Of equal
 * frames, the one nearest `around`. Undefined when there is none (the caller then centres on `around`).
 */
export function scrollsFrame<S extends SkyStar>(ranked: readonly S[], links: readonly (readonly [S, S])[], around: Pt, box: { x0: number; y0: number; x1: number; y1: number }, s: number, view: { w: number; h: number }, onlyWeek = true): { path: string; x: number; y: number } | undefined {
  const { w: W, h: H } = view;
  const inBox = ranked.filter((p) => p.x >= box.x0 && p.x <= box.x1 && p.y >= box.y0 && p.y <= box.y1);
  const week = inBox.filter((p) => p.days < 7);
  const cands = (week.length && onlyWeek ? week : inBox).slice(0, 24);
  if (!cands.length) return undefined;
  // The pages that could show from any of these: within half a view of the box.
  const [mx, my] = [W / s, H / s];
  // shortcut: the 1,500 most linked of them at most, so a click stays quick at 10,000 pages; enough to tell a busy desk.
  const pool = ranked.filter((p) => p.x >= box.x0 - mx && p.x <= box.x1 + mx && p.y >= box.y0 - my && p.y <= box.y1 + my).slice(0, 1500);
  const near = new Set(pool);
  const ties = new Map<S, S[]>();
  for (const [a, b] of links) if (near.has(a) && near.has(b)) (ties.get(a) ?? ties.set(a, []).get(a)!).push(b), (ties.get(b) ?? ties.set(b, []).get(b)!).push(a);
  // The pool by cells one view across: a view's scrolls are in the 3 × 3 cells round its middle.
  const cell = (x: number, y: number) => Math.floor(x / mx) * 65536 + Math.floor(y / my);
  const grid = new Map<number, S[]>();
  for (const p of pool) (grid.get(cell(p.x, p.y)) ?? grid.set(cell(p.x, p.y), []).get(cell(p.x, p.y))!).push(p);
  const R = MOON_R * s;
  const view0 = (c: Pt) => {
    const shown = new Set<S>();
    const [ox, oy] = [W / 2 - c.x * s, H / 2 - c.y * s];
    const [m0, m1] = [ox, oy]; // the Moon's centre on screen
    // The Moon's centre on screen: not a Scrolls frame.
    if (m0 >= 0 && m0 <= W && m1 >= 0 && m1 <= H) return { shown, n: -Infinity };
    for (let gx = -1; gx <= 1; gx++)
      for (let gy = -1; gy <= 1; gy++)
        for (const p of grid.get(cell(c.x + gx * mx, c.y + gy * my)) ?? []) {
          const [x, y] = [p.x * s + ox, p.y * s + oy];
          if (x < 0 || x > W || y < 0 || y > H) continue;
          const b = scrollBox(p.degree, x, y, s);
          if (b.x0 < 0 || b.y0 < 0 || b.x1 > W || b.y1 > H) continue;
          if (Math.hypot(clamp(m0, b.x0, b.x1) - m0, clamp(m1, b.y0, b.y1) - m1) < R) continue;
          shown.add(p);
        }
    let n = 0;
    for (const p of shown) {
      n += p.days < 7 ? 1.5 : 1;
      for (const q of ties.get(p) ?? []) if (shown.has(q)) n += 0.25; // each link is met from both ends
    }
    return { shown, n };
  };
  let best: { path: string; x: number; y: number; n: number; d: number } | undefined;
  const OFFSETS = [[0, 0], [-0.3, 0], [0.3, 0], [0, -0.3], [0, 0.3], [-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3]] as const;
  for (const c of cands)
    for (const [fx, fy] of OFFSETS) {
      const at0 = { x: c.x - (fx * W) / s, y: c.y - (fy * H) / s };
      const v = view0(at0);
      if (!v.shown.has(c)) continue;
      let at: Pt = at0;
      let n = v.n;
      // The middle of what it shows, if that keeps all of it (and this page) in view.
      if (v.shown.size > 1) {
        const xs = [...v.shown].map((p) => p.x);
        const ys = [...v.shown].map((p) => p.y);
        const mid = { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
        const w = view0(mid);
        if (w.n >= n && w.shown.has(c) && [...v.shown].every((p) => w.shown.has(p))) (at = mid), (n = w.n);
      }
      const d = Math.hypot(at.x - around.x, at.y - around.y);
      if (!best || n > best.n || (n === best.n && d < best.d)) best = { path: c.path, x: at.x, y: at.y, n, d };
    }
  return best && { path: best.path, x: best.x, y: best.y };
}

/** The start of today, local time; it changes just after each midnight, so "Today" and "Edited today" follow the clock. */
export function useToday(): number {
  const [day, setDay] = useState(() => new Date().setHours(0, 0, 0, 0));
  useEffect(() => {
    const next = new Date(day);
    next.setDate(next.getDate() + 1);
    // A second past midnight: a timer that fires a little early still lands on the new day.
    const id = setTimeout(() => setDay(new Date().setHours(0, 0, 0, 0)), Math.max(1000, next.getTime() - Date.now() + 1000));
    return () => clearTimeout(id);
  }, [day]);
  // Timers do not count time asleep: a laptop opened after midnight checks the day when the window comes back.
  useEffect(() => {
    const check = () => setDay(new Date().setHours(0, 0, 0, 0));
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, []);
  return day;
}

/** `opens`: the page the flight opens when it lands (its `done`), so a cancel can name it. */
type Fly = { from: SkyCamera; to: SkyCamera; t0: number; dur: number; dip: number; done?: (() => void) | undefined; opens?: string | undefined };
/** A page or memory in the DOM layer, at its place on screen. */
type Item = { kind: "star" | "memory"; path: string; x: number; y: number; box: { x0: number; y0: number; x1: number; y1: number }; label: string };

export function SkyView({
  label,
  pages,
  links,
  colors,
  shown = null,
  actions,
  memories,
  bar,
  viewSwitch,
  empty,
  now: nowProp,
  onDraw,
}: {
  label: string;
  /** Every page (the sky's layout never moves for a filter). */
  pages: readonly SkyPage[];
  links: readonly GraphLink[];
  colors: Readonly<Record<string, string>>;
  /** The pages that pass the Overview's filters; null for all. The others are not drawn and have no button. */
  shown?: ReadonlySet<string> | null;
  actions: Pick<BoardActions, "open">;
  memories?: MemoryLayerProps | undefined;
  /** The caller's part of the top bar (switcher, filters, Memories). */
  bar?: ReactNode;
  /** The Sky / Notes / List switch, at the end of the bar. */
  viewSwitch?: ReactNode;
  empty?: string | undefined;
  /** The time the sky is drawn for (tests). */
  now?: number;
  /** Called after each frame is drawn (tests count them). */
  onDraw?: () => void;
}) {
  const strings = useStrings();
  const t = strings.board;
  const ts = t.sky;
  const tm = t.memory;
  const help = useId();
  const listId = useId();

  // ---------------------------------------------------------------- data
  const today = useToday();
  const now = useMemo(() => nowProp ?? Date.now(), [pages, links, nowProp, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const layout = useMemo(() => skyLayout(pages, links, now), [pages, links, now]);
  const all = useMemo(() => new Map(layout.stars.map((s) => [s.path, s])), [layout]);
  const info = useMemo(() => new Map(pages.map((p) => [p.path, p])), [pages]);
  const cards = memories?.cards;
  const cardOf = useMemo(() => new Map((cards ?? []).map((c) => [c.path, c])), [cards]);
  const marks = useMemo((): SkyMark[] => {
    if (!memories) return [];
    const visible = (p: string) => all.has(p) && (!shown || shown.has(p));
    return memories.cards.map((c) => {
      const linked = memories.links.flatMap((l) => (l.from === c.path ? [l.to] : l.to === c.path ? [l.from] : [])).filter(visible);
      const dotted = memories.dotted.filter((d) => d.from === c.path && visible(d.to)).map((d) => d.to);
      const near = [...linked, ...dotted].map((p) => all.get(p)!).sort((a, b) => b.degree - a.degree || (a.path < b.path ? -1 : 1))[0];
      const at = markPlace(c.path, near);
      return { path: c.path, ...at, color: KIND_COLOR[c.kind], fresh: !!memories.fresh?.has(c.path), fading: !!memories.fading?.has(c.path), links: linked.map((p) => all.get(p)!), dotted: dotted.map((p) => all.get(p)!) };
    });
  }, [memories, all, shown]);
  const scene = useMemo(() => {
    const folderColors = new Map(layout.folders.map((f) => [f.name, f.name ? folderColor(`${f.name}/x`, colors) : null]));
    const withColor = pages.map((p) => ({ path: p.path, excerpt: p.excerpt, tags: p.tags, color: folderColor(p.path, colors) }));
    return skyScene(layout, withColor, links, shown ? (p) => shown.has(p) : null, folderColors, marks);
  }, [layout, pages, links, colors, shown, marks]);
  const ranked = useMemo(() => rankStars(scene.stars), [scene]);
  const words = useMemo((): SkyWords => ({ rings: ts.rings, today: ts.rings.today, phases: ts.phases, pages: ts.pages, top: ts.top, links: ts.links }), [ts]);

  // ---------------------------------------------------------------- the camera and frames
  const root = useRef<HTMLDivElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState(FALLBACK);
  const fit = fitScale(size.w, size.h);
  const frame: SkyFrame = { w: size.w, h: size.h, fit };
  const reduced = useRef(motionOff());
  const cam = useRef<SkyCamera>({ x: 0, y: 0, s: reduced.current ? fit : fit * 0.55 });
  const [view, setView] = useState<SkyCamera>(() => ({ ...cam.current }));
  const fly = useRef<Fly | null>(null);
  const zoom = useRef<{ s: number; sx: number; sy: number } | null>(null);
  const intro = useRef({ t0: -1, p: reduced.current ? 1 : 0 });
  /** The camera shows the whole sky and should keep doing so when the stage is resized. */
  const fitted = useRef(true);
  const dragging = useRef(false);
  const last = useRef(0);
  const pending = useRef(0);
  /** A frame was asked for by a change (input, data, theme): it paints at once, never skipped by the idle rate. */
  const kick = useRef(false);
  const lastPaint = useRef(-1e9);
  const busyAt = useRef(-1e9);
  /** A trackpad's two-finger pan moves the camera until this time (performance.now): it counts as moving till then. */
  const pan = useRef(0);
  /** The glide after a drag is let go, in world units per ms. */
  const glide = useRef<{ vx: number; vy: number } | null>(null);
  const motion = useRef(skyMotion());
  /** The sky's own clock (ms): it runs only while its loop may (skyAnimates), so a frame drawn for the camera alone moves nothing else. */
  const clock = useRef(0);
  const pointerAt = useRef<{ x: number; y: number } | null>(null);
  const onScreen = useRef(true);
  const focused = useRef(typeof document !== "undefined" && typeof document.hasFocus === "function" ? document.hasFocus() : true);
  const animates = () => skyAnimates({ reduced: reduced.current, onScreen: onScreen.current, shown: typeof document === "undefined" || document.visibilityState !== "hidden", focused: focused.current });
  const [theme, setTheme] = useState(() => readSkyTheme(null));
  /** The device pixel ratio the canvas is sized for; every frame paints with this same value. */
  const [dprRaw, setDprRaw] = useState(() => globalThis.devicePixelRatio || 1);
  const dpr = Math.min(2, dprRaw);
  const dprRef = useRef(dpr);
  /** The ring under the pointer as the last frame lit it: a pointer move asks a frame whenever that changes, to none as well. */
  const ringUnder = useRef(-1);
  /** The page names the last frame lettered (screen boxes), and the status pill's box the names keep clear of. */
  const labelBoxes = useRef<readonly (readonly number[])[]>([]);
  const pillBox = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  /** The preview card's box while it sits fixed in a corner: scrolls are not painted under it. */
  const coverBox = useRef<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  /** Counts the times the camera came to rest (a flight, a zoom, a glide or a drag ended). */
  const [settled, setSettled] = useState(0);
  const wasMoving = useRef(false);
  /** Where the Stars level framed its hub: Scrolls from there goes to that page. */
  const framed = useRef<{ path: string; x: number; y: number; s: number } | null>(null);
  /** The user zoomed (a key, the wheel, a level button): the next rest says if the buttons now stop short of the stars in view. */
  const zoomedBy = useRef(false);
  /** Set while the view unmounts: nothing may queue a frame or a status after that. */
  const torn = useRef(false);

  const [hover, setHover] = useState<SkyHit | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  /** The page or memory last focused, clicked or found: its card shows while nothing is hovered. */
  const [selected, setSelected] = useState<string | null>(null);
  /** The page or memory keyboard focus is on (its button, or inside its card): it wins over the pointer's hover. */
  const [focusPath, setFocusPath] = useState<string | null>(null);
  /** Escape closed the preview; the next focus move, hover or selection shows it again. Focus stays where it was. */
  const [dismissed, setDismissed] = useState(false);
  const cardRef = useRef<HTMLElement | null>(null);
  /** The pointer is on the card. Cleared when the card goes (Escape, a focus move): no pointerleave comes then. */
  const overCard = useRef(false);
  const setCard = useRef((el: HTMLElement | null) => void ((cardRef.current = el), el || (overCard.current = false))).current;
  /** The card's size as last laid out (its largest until then), so it is placed clear of the band. */
  const [cardSize, setCardSize] = useState(CARD_BOX);
  useLayoutEffect(() => {
    const el = cardRef.current;
    if (!el || !el.offsetWidth || !el.offsetHeight) return;
    setCardSize((c) => (c.w === el.offsetWidth && c.h === el.offsetHeight ? c : { w: el.offsetWidth, h: el.offsetHeight }));
  });
  /** Focus left the button and the card both: hover may lead the card again. */
  const onFocusOut = (e: { relatedTarget: EventTarget | null }) => {
    const to = e.relatedTarget instanceof Node ? e.relatedTarget : null;
    if (to && cardRef.current?.contains(to)) return;
    if (to instanceof HTMLElement && to.classList.contains("board-sky-star")) return; // the next button's focus sets it
    setFocusPath(null);
  };
  const [status, setStatus] = useState("");
  const statusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);

  const hoverPath = hover && hover.kind !== "folder" ? hover.path : null;
  const current = hoverPath ?? selected;
  const live = useRef({ scene, frame, theme, words, hover: hoverPath, current, hoverFolder: hover?.kind === "folder" ? hover.name : null, onDraw, now });
  live.current = { scene, frame, theme, words, hover: hoverPath, current, hoverFolder: hover?.kind === "folder" ? hover.name : null, onDraw, now };

  const ctx = useRef<CanvasRenderingContext2D | null | undefined>(undefined);
  const step = (time: number) => {
    pending.current = 0;
    const kicked = kick.current;
    kick.current = false;
    const anim = animates();
    const panning = time < pan.current;
    const camBusy = intro.current.p < 1 || !!fly.current || !!zoom.current || dragging.current || !!glide.current || panning;
    if (kicked || camBusy) busyAt.current = time;
    // The sky's own motion alone, still for a while: paint at about 30 fps and keep the loop going.
    if (!kicked && anim && !frameDue(time, lastPaint.current, busyAt.current)) return void schedule();
    lastPaint.current = time;
    const L = live.current;
    const c = cam.current;
    const sFit = L.frame.fit;
    const dt = Math.min(50, last.current ? time - last.current : 16);
    last.current = time;
    if (anim) clock.current += dt;
    let more = panning;
    if (intro.current.p < 1) {
      if (intro.current.t0 < 0) intro.current.t0 = time;
      intro.current.p = clamp((time - intro.current.t0) / INTRO_MS, 0, 1);
      if (!fly.current && !zoom.current && !dragging.current) c.s = Math.exp(lerp(Math.log(sFit * 0.55), Math.log(sFit), easeOut(clamp(intro.current.p * 1.6, 0, 1))));
      more = intro.current.p < 1;
    }
    const gl = glide.current;
    if (gl && !dragging.current) {
      c.x += gl.vx * dt;
      c.y += gl.vy * dt;
      const d = Math.exp(-dt / 260);
      gl.vx *= d;
      gl.vy *= d;
      if (Math.hypot(gl.vx, gl.vy) * c.s < 0.02) glide.current = null;
      else more = true;
    }
    const f = fly.current;
    if (f) {
      const k = clamp((time - f.t0) / f.dur, 0, 1);
      const e = easeInOut(k);
      c.x = lerp(f.from.x, f.to.x, e);
      c.y = lerp(f.from.y, f.to.y, e);
      c.s = Math.exp(lerp(Math.log(f.from.s), Math.log(f.to.s), e) - f.dip * Math.sin(Math.PI * e));
      if (k >= 1) {
        fly.current = null;
        f.done?.();
      } else more = true;
    } else if (zoom.current) {
      const z = zoom.current;
      const before = toWorld(c, L.frame, z.sx, z.sy);
      const [ls, lt] = [Math.log(c.s), Math.log(z.s)];
      const nl = reduced.current ? lt : lerp(ls, lt, 1 - Math.exp(-dt / 85));
      c.s = Math.exp(nl);
      const after = toWorld(c, L.frame, z.sx, z.sy);
      c.x += before.x - after.x;
      c.y += before.y - after.y;
      if (Math.abs(nl - lt) < 0.002) zoom.current = null;
      else more = true;
    }
    // The camera may have moved under a still pointer (a zoom key, the wheel, a flight landing): the ring under it is
    // what this frame lights, so a later move off it asks for the frame that puts it out.
    ringUnder.current = pointerAt.current ? ringAt(L.scene.layout, c, L.frame, pointerAt.current.x, pointerAt.current.y) : -1;
    if (ctx.current === undefined) ctx.current = canvas.current?.getContext("2d") ?? null;
    const g = ctx.current;
    if (g && canvas.current) {
      g.setTransform(dprRef.current, 0, 0, dprRef.current, 0, 0);
      const out = paintSky(g, L.scene, c, L.frame, L.theme, { hover: L.hover, current: L.current, hoverFolder: L.hoverFolder, intro: intro.current.p, now: L.now, time: clock.current, moving: !reduced.current, ambient: anim, pointer: pointerAt.current, motion: motion.current, avoid: pillBox.current, cover: coverBox.current }, L.words);
      labelBoxes.current = out.labels;
    }
    setView((v) => (v.x === c.x && v.y === c.y && v.s === c.s ? v : { ...c }));
    // The camera came to rest: what waits for that (the status pill's side, the button count) is decided now.
    const moving = more || dragging.current;
    if ((camBusy || wasMoving.current) && !moving) setSettled((n) => n + 1);
    wasMoving.current = moving;
    L.onDraw?.();
    if (more || anim) schedule();
    // The loop stops: the next frame (a refocus, a key) starts its clocks afresh rather than jumping up to 50 ms.
    else last.current = 0;
  };
  const stepRef = useRef(step);
  stepRef.current = step;
  /** At most one frame is pending. Without the sky's own motion, none is asked for while nothing moves. */
  const schedule = () => {
    if (!pending.current && !torn.current) pending.current = raf((time) => stepRef.current(time));
  };
  const requestDraw = () => {
    kick.current = true;
    schedule();
  };

  // Measure the stage, and size the canvas to it.
  useLayoutEffect(() => {
    const el = region.current;
    if (!el) return;
    const measure = () => {
      const r = el.getBoundingClientRect();
      const next = r.width && r.height ? { w: r.width, h: r.height } : FALLBACK;
      setSize((s) => (s.w === next.w && s.h === next.h ? s : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const c = canvas.current;
    dprRef.current = dpr;
    if (c) (c.width = Math.round(size.w * dpr)), (c.height = Math.round(size.h * dpr));
    if (fitted.current && !fly.current) cam.current.s = intro.current.p < 1 ? cam.current.s : fit;
  }, [size.w, size.h, dpr]); // eslint-disable-line react-hooks/exhaustive-deps
  // Moving the window to a display with another pixel ratio: resize the backing store and redraw at the new one.
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const mq = matchMedia(`(resolution: ${dprRaw}dppx)`);
    const onChange = () => setDprRaw(globalThis.devicePixelRatio || 1);
    mq.addEventListener?.("change", onChange);
    return () => mq.removeEventListener?.("change", onChange);
  }, [dprRaw]);

  // The theme's tokens, read again when the app's theme or the system's changes.
  useLayoutEffect(() => {
    const read = () => setTheme(readSkyTheme(root.current));
    read();
    const mo = typeof MutationObserver === "function" ? new MutationObserver(read) : null;
    mo?.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "class", "style"] });
    const dark = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;
    dark?.addEventListener?.("change", read);
    const motion = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    const onMotion = () => {
      reduced.current = motionOff();
      if (!reduced.current) return void (animates() && schedule());
      glide.current = null;
      // Mid-intro: the camera goes to where the intro ends, as when reduced motion is on from the start.
      if (intro.current.p < 1) Object.assign(cam.current, { x: 0, y: 0, s: live.current.frame.fit });
      intro.current.p = 1;
      const f = fly.current;
      if (f) (Object.assign(cam.current, f.to), (fly.current = null), f.done?.());
      requestDraw();
    };
    motion?.addEventListener?.("change", onMotion);
    return () => {
      mo?.disconnect();
      dark?.removeEventListener?.("change", read);
      motion?.removeEventListener?.("change", onMotion);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // The sky's own motion starts when it comes on screen, the window is shown or focused again, and stops (at the next
  // frame) when any of those ends. A font finishing loading redraws the lettering in it.
  useEffect(() => {
    const el = region.current;
    // A loop that starts again (or a tab shown again, whose frames stopped meanwhile) starts its clocks afresh.
    const wake = () => {
      if (!pending.current) last.current = 0;
      if (animates()) schedule();
    };
    const onVisible = () => ((last.current = 0), wake());
    const onFocus = () => ((focused.current = true), wake());
    const onBlur = () => void (focused.current = false);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    const io = typeof IntersectionObserver === "function" && el ? new IntersectionObserver((es) => ((onScreen.current = es.some((e) => e.isIntersecting)), wake())) : null;
    if (el) io?.observe(el);
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    fonts?.addEventListener?.("loadingdone", requestDraw);
    wake();
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      io?.disconnect();
      fonts?.removeEventListener?.("loadingdone", requestDraw);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // The canvas letters in the app's faces: ask for the weights it uses (and Thai when a title has it) so the first frames
  // do not settle on a fallback; loadingdone above redraws.
  useEffect(() => {
    const fonts = typeof document !== "undefined" ? document.fonts : undefined;
    if (!fonts?.load) return;
    for (const wgt of [500, 600, 700]) void fonts.load(`${wgt} 13px ${theme.font}`).catch(() => undefined);
    if (pages.some((p) => /[\u0E00-\u0E7F]/.test(p.title)) || /[\u0E00-\u0E7F]/.test(ts.rings.today)) void fonts.load(`600 13px ${theme.font}`, "ก").catch(() => undefined);
  }, [theme.font, pages, ts]);

  // Anything drawn changed: one frame.
  useEffect(requestDraw, [scene, size.w, size.h, dpr, theme, hoverPath, current, hover]); // eslint-disable-line react-hooks/exhaustive-deps

  const sMin = fit * 0.5;
  const userMoved = () => {
    fitted.current = false;
    intro.current.p = 1;
    glide.current = null;
  };
  /** Flies the camera; `opens` is the page to open on landing. A flight elsewhere replaces one that was to open a page: say so. */
  const flyTo = (x: number, y: number, s: number, opens?: string) => {
    userMoved();
    zoom.current = null;
    const c = cam.current;
    const to = clamp(s, sMin, MAX_ZOOM);
    const done = opens === undefined ? undefined : openIfThere(opens);
    if (!opens) dropOpen(fly.current?.opens);
    if (reduced.current || motionOff()) {
      Object.assign(c, { x, y, s: to });
      fly.current = null;
      wasMoving.current = true; // the frame below is where it comes to rest
      requestDraw();
      done?.();
      return;
    }
    const dist = Math.hypot(x - c.x, y - c.y);
    const dip = Math.max(0, Math.log((dist * Math.max(c.s, to)) / size.w)) * 0.5;
    fly.current = { from: { ...c }, to: { x, y, s: to }, t0: performance.now(), dur: clamp(700 + dist * c.s * 0.4, 800, 1600), dip, done, opens };
    requestDraw();
  };
  const fitAll = () => {
    zoomedBy.current = true;
    flyTo(0, 0, fit);
    fitted.current = true;
  };
  const zoomBy = (factor: number) => {
    zoomedBy.current = true;
    userMoved();
    stopFlight(fly);
    zoom.current = { s: clamp((zoom.current?.s ?? cam.current.s) * factor, sMin, MAX_ZOOM), sx: size.w / 2, sy: size.h / 2 };
    requestDraw();
  };
  const announce = (text: string) => {
    clearTimeout(statusTimer.current);
    setStatus("");
    if (!torn.current) statusTimer.current = setTimeout(() => setStatus(text), ANNOUNCE_MS);
  };
  const placeOf = (path: string): { x: number; y: number } | undefined => scene.byPath.get(path) ?? marks.find((m) => m.path === path);
  const titleOf = (path: string) => all.get(path)?.title ?? cardOf.get(path)?.title ?? path;
  /** Whether a page or memory is in the current data (read when a flight lands, not when it starts). */
  const exists = useRef<(path: string) => boolean>(() => true);
  exists.current = (path) => info.has(path) || cardOf.has(path);
  /** "Opening …" was announced for this page and it will not open now. */
  const dropOpen = (path: string | undefined) => void (path !== undefined && announce(ts.stopped(titleOf(path))));
  /** Escape during a flight that was to open a page: it stops there and the page does not open. */
  const cancelOpen = () => {
    const f = fly.current;
    if (!f?.opens) return false;
    fly.current = null;
    dropOpen(f.opens);
    return true;
  };
  /**
   * Every open, from any input (a click, Cmd/Ctrl, Enter, search, a flight landing, a held press), goes through here: a
   * page or memory no longer in the data (deleted or renamed meanwhile) does not open, and the status says so.
   */
  const openChecked = (path: string, newTab: boolean, title = titleOf(path)) => {
    if (!exists.current(path)) return announce(ts.gone(title));
    if (newTab) actions.open(path, { newTab: true });
    else actions.open(path);
  };
  /** Every new-tab open: the page the sky was flying to does not open too (the status says so). */
  const openNewTab = (path: string, held: Fly | null = null) => {
    if (!cancelOpen()) dropOpen(held?.opens);
    openChecked(path, true);
  };
  /** Opens `path` when the flight lands (or a held press ends), checked against the data as it is then. */
  const openIfThere = (path: string) => {
    const title = titleOf(path);
    return () => openChecked(path, false, title);
  };
  /** Flies to a page or memory, then opens it; reduced motion opens it at once. */
  const go = (path: string) => {
    const at = placeOf(path);
    motion.current.ripple = { path, at: clock.current };
    setSelected(path);
    setDismissed(false);
    announce(ts.opening(titleOf(path)));
    if (!at) return void ((fly.current = null), openChecked(path, false));
    flyTo(at.x, at.y, Math.max(cam.current.s, 1.3), path);
  };

  // ---------------------------------------------------------------- pointer
  const endPress = useRef<() => void>(undefined);
  // Teardown: block new frames and statuses first, then end a press, then drop what is pending.
  useEffect(() => {
    torn.current = false;
    return () => {
      torn.current = true;
      endPress.current?.();
      if (pending.current) unraf(pending.current);
      pending.current = 0;
      clearTimeout(statusTimer.current);
      clearTimeout(grace.current);
    };
  }, []);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = region.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    // The flight stops now, but its open waits for the press to end: a click on another star or a constellation wins.
    const held = fly.current;
    fly.current = null;
    zoom.current = null;
    const start = { ...cam.current };
    const at = local(e);
    const mods = { metaKey: e.metaKey, ctrlKey: e.ctrlKey };
    // What the press landed on: if the scene changes under it, the release opens nothing rather than a neighbour.
    const pressed = hitKey(pickAt(scene, cam.current, frame, at.x, at.y, current));
    dragging.current = true;
    glide.current = null;
    // The drag's speed, smoothed over its last moves, so letting go mid-drag glides on and slows to a stop.
    const vel = { x: 0, y: 0, t: performance.now(), cx: start.x, cy: start.y };
    const drag = { dx: 0, dy: 0 };
    endPress.current = track(
      e,
      (dx, dy) => {
        Object.assign(drag, { dx, dy });
        userMoved();
        Object.assign(cam.current, { x: start.x - dx / start.s, y: start.y - dy / start.s });
        const now = performance.now();
        const dtm = now - vel.t;
        if (dtm > 0) Object.assign(vel, { x: lerp(vel.x, (cam.current.x - vel.cx) / dtm, 0.5), y: lerp(vel.y, (cam.current.y - vel.cy) / dtm, 0.5), t: now, cx: cam.current.x, cy: cam.current.y });
        keepHover();
        setHover(null);
        requestDraw();
      },
      (moved, released) => {
        dragging.current = false;
        wasMoving.current = moved; // the next frame is where it comes to rest, even if none ran during the drag
        requestDraw();
        if (moved && released && !reduced.current && performance.now() - vel.t < 80 && Math.hypot(vel.x, vel.y) * cam.current.s > 0.05) (glide.current = { vx: vel.x, vy: vel.y }), requestDraw();
        // Picked at release, from the scene as it is then: a star deleted during the press is not there to open.
        if (!moved && released) return latest.current.clickAt(at.x, at.y, mods, held, pressed);
        // Esc, a blur or leaving the Board puts the sky back and cancels the open, like Escape anywhere else.
        if (!released) return void (Object.assign(cam.current, start), requestDraw(), dropOpen(held?.opens));
        // Where the drag let go is where the pointer is: once the camera rests, what is under it there takes the preview.
        pointRing({ x: at.x + drag.dx, y: at.y + drag.dy });
        held?.done?.();
      },
    );
  };
  const clickAt = (x: number, y: number, mods: { metaKey: boolean; ctrlKey: boolean }, held: Fly | null = null, pressed?: string) => {
    const hit = pickAt(scene, cam.current, frame, x, y, current);
    if (pressed !== undefined && hitKey(hit) !== pressed) return void held?.done?.();
    if (!hit) return void (setSelected(null), held?.done?.());
    // Another destination: the held open is dropped (go announces its own).
    if (hit.kind === "folder") {
      dropOpen(held?.opens);
      const f = layout.folders.find((o) => o.name === hit.name)!;
      const r = (SKY.R0 + SKY.ARCH) / 2;
      return flyTo(Math.cos(f.am) * r, Math.sin(f.am) * r, clamp(Math.min(size.w, size.h) / (2.3 * ((SKY.ARCH - SKY.R0) / 2)), fit * 1.8, 0.5));
    }
    if (clickOpens(mods)) return openNewTab(hit.path, held);
    go(hit.path);
  };
  const latest = useRef({ clickAt });
  latest.current.clickAt = clickAt;
  // The preview is hoverable (WCAG 1.4.13): leaving a star or memory, the pointer has a moment to reach the card, which
  // then stays put while the pointer is on it; once on neither, what is under the pointer then (empty sky, or the
  // constellation around the star) takes over.
  const grace = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** What hovering shows once the grace runs out. */
  const after = useRef<{ hit: SkyHit | null; at: { x: number; y: number } | null }>({ hit: null, at: null });
  const keepHover = () => {
    clearTimeout(grace.current);
    grace.current = undefined;
  };
  const showHover = (hit: SkyHit | null, at: { x: number; y: number } | null) => {
    keepHover();
    if (hit && hitKey(hit) !== hitKey(hoverNow.current)) setDismissed(false);
    setHover((h) => (hitKey(h) === hitKey(hit) ? h : hit));
    setPointer(hit ? at : null);
  };
  const leaveSoon = (hit: SkyHit | null = null, at: { x: number; y: number } | null = null) => {
    after.current = { hit, at };
    if (grace.current !== undefined || torn.current) return;
    grace.current = setTimeout(() => {
      grace.current = undefined;
      if (!overCard.current) showHover(after.current.hit, after.current.at);
    }, HOVER_GRACE_MS);
  };
  const hoverNow = useRef<SkyHit | null>(null);
  hoverNow.current = hover;
  const pointRing = (p: { x: number; y: number } | null) => {
    pointerAt.current = p;
    const ring = p ? ringAt(layout, cam.current, frame, p.x, p.y) : -1;
    if (ring !== ringUnder.current) (ringUnder.current = ring), requestDraw();
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (dragging.current) return;
    if (e.target instanceof Node && cardRef.current?.contains(e.target)) return;
    const p = local(e);
    // The ring under the pointer brightens: a frame only when that ring changes (the loop draws the rest).
    pointRing(p);
    const hit = pickAt(scene, cam.current, frame, p.x, p.y, current);
    // From a star or memory to anything else (empty sky, its constellation), or from a constellation to empty sky: the
    // card waits a moment where it is.
    if (hover && (hover.kind === "folder" ? !hit : !hit || hit.kind === "folder")) return leaveSoon(hit, p);
    showHover(hit, p);
  };
  const onPointerLeave = () => {
    if (dragging.current) return;
    pointRing(null);
    requestDraw();
    leaveSoon();
  };
  // The wheel needs a non-passive listener so it zooms the sky, not the window.
  useEffect(() => {
    const el = region.current;
    if (!el) return;
    let trackpadUntil = 0;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      userMoved();
      stopFlight(fly);
      zoomedBy.current = true;
      const time = performance.now();
      // A trackpad sends small, fractional or sideways steps; a mouse wheel sends whole steps of 40 px or more.
      if (e.deltaMode === 0 && (e.deltaX !== 0 || !Number.isInteger(e.deltaY) || Math.abs(e.deltaY) < 40)) trackpadUntil = time + 400;
      const c = cam.current;
      if (e.ctrlKey || e.metaKey || e.deltaMode !== 0 || time > trackpadUntil) {
        const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
        const r = el.getBoundingClientRect();
        const f = fitScale(r.width || FALLBACK.w, r.height || FALLBACK.h);
        zoom.current = { s: clamp((zoom.current?.s ?? c.s) * Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0022)), f * 0.5, MAX_ZOOM), sx: e.clientX - r.left, sy: e.clientY - r.top };
      } else {
        c.x += e.deltaX / c.s;
        c.y += e.deltaY / c.s;
        // Moving, like a drag: the preview goes, and what is under the pointer once the pan stops takes over.
        pan.current = time + 120;
        keepHover();
        setHover(null);
      }
      requestDraw();
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---------------------------------------------------------------- the DOM layer
  const ago = (ms: number) => {
    const a = editedAgo(ms, now);
    return ts.ago(a.unit, a.n);
  };
  // Built once per page and data change, not per frame: plural() formats numbers with toLocaleString, which is slow
  // enough at 400 buttons to show in a profile while the sky moves.
  const names = useMemo(() => new Map<string, string>(), [layout, info, now, ts]);
  const starName = (s: SkyStar) => {
    let name = names.get(s.path);
    if (name === undefined) {
      const p = info.get(s.path);
      name = ts.starLabel(s.title, p?.excerpt ?? "", p?.tags ?? [], s.degree, ago(p?.modifiedMs ?? now));
      names.set(s.path, name);
    }
    return name;
  };
  const cardLabel = (c: MemoryCard) => tm.cardLabel(tm.kind[c.kind], c.title, c.agent, c.ageDays, c.stale, c.past);
  const cardsOn = scrollsAlpha(view.s) > 0.5;
  const { items, inView } = useMemo(() => {
    const f = { w: size.w, h: size.h, fit };
    const boxOf = (degree: number, x: number, y: number) => {
      if (cardsOn) return scrollBox(degree, x, y, view.s);
      const r = Math.max(HIT / 2, starRadius(degree, view.s));
      return { x0: x - r, y0: y - r, x1: x + r, y1: y + r };
    };
    const keep = new Set([selected, hoverPath, focusPath].filter((p) => p !== null));
    // One cap across pages and memories: the kept ones (focused, selected, hovered) always, then the most linked pages,
    // then the memories in view, while there is room.
    const keptMarks: Item[] = [];
    const otherMarks: Item[] = [];
    let marksInView = 0;
    for (const m of marks) {
      const p = toScreen(view, f, m.x, m.y);
      const c = cardOf.get(m.path);
      if (!c) continue;
      const on = p.x >= 0 && p.x <= f.w && p.y >= 0 && p.y <= f.h;
      if (on) marksInView++;
      if (!on && !keep.has(m.path)) continue;
      (keep.has(m.path) ? keptMarks : otherMarks).push({ kind: "memory", path: m.path, x: p.x, y: p.y, box: { x0: p.x - HIT / 2, y0: p.y - HIT / 2, x1: p.x + HIT / 2, y1: p.y + HIT / 2 }, label: cardLabel(c) });
    }
    const { kept, inView: starsOn } = starsInView(ranked, view, f, keep, Math.max(0, SKY_BUTTONS - keptMarks.length));
    const out: Item[] = kept.map(({ star: s, x, y }) => ({ kind: "star", path: s.path, x, y, box: boxOf(s.degree, x, y), label: starName(s) }));
    out.push(...keptMarks, ...otherMarks.slice(0, Math.max(0, SKY_BUTTONS - out.length - keptMarks.length)));
    const inView = starsOn + marksInView;
    // Reading order: top to bottom, then left to right.
    out.sort((a, b) => a.y - b.y || a.x - b.x);
    return { items: out, inView };
  }, [ranked, marks, view, size.w, size.h, fit, selected, hoverPath, focusPath, cardsOn, cardOf, info, now, ts]); // eslint-disable-line react-hooks/exhaustive-deps
  // The line under the sky goes where fewest stars, scrolls or page names are under it (the middle unless a side is
  // clearer), chosen when the camera comes to rest so it does not jump about during a flight or a drag.
  const camMoving = () => !!(fly.current || zoom.current || glide.current || dragging.current || intro.current.p < 1 || performance.now() < pan.current);
  const [hintAt, setHintAt] = useState<"center" | "start" | "end">("center");
  const itemsNow = useRef(items);
  itemsNow.current = items;
  useEffect(() => {
    if (camMoving()) return;
    const [w, y0] = [Math.min(420, size.w / 3), size.h - 56];
    const slots = { center: (size.w - w) / 2, start: 24, end: size.w - 24 - w } as const;
    const boxes = [...itemsNow.current.map((it) => [it.box.x0, it.box.y0, it.box.x1, it.box.y1] as const), ...labelBoxes.current];
    const under = (x0: number) => boxes.filter((b) => b[3]! > y0 - 8 && b[2]! > x0 - 8 && b[0]! < x0 + w + 8).length;
    setHintAt((["center", "start", "end"] as const).reduce((best, k) => (under(slots[k]) < under(slots[best]) ? k : best), "center" as "center" | "start" | "end"));
  }, [settled, items, size.w, size.h]); // eslint-disable-line react-hooks/exhaustive-deps
  // Page names keep 8 px clear of the pill: its box, measured where it now is.
  const hintRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const pill = [...(hintRef.current?.children ?? [])].find((el) => !el.classList.contains("sr-only") && el.textContent);
    const r = pill?.getBoundingClientRect();
    const o = region.current?.getBoundingClientRect();
    const next = r && o && r.width ? { x0: r.left - o.left, y0: r.top - o.top, x1: r.right - o.left, y1: r.bottom - o.top } : null;
    const was = pillBox.current;
    if (next?.x0 === was?.x0 && next?.y0 === was?.y0 && next?.x1 === was?.x1 && next?.y1 === was?.y1) return;
    pillBox.current = next;
    requestDraw();
  });
  // The camera came to rest under a still pointer: what is under it now leads the preview (a constellation card from
  // the whole sky does not stay over the Stars).
  useEffect(() => {
    const p = pointerAt.current;
    // Escape closed the preview: it stays closed until the pointer really moves.
    if (!p || camMoving() || overCard.current || dismissed) return;
    const hit = pickAt(scene, cam.current, frame, p.x, p.y, current);
    if (hitKey(hit) !== hitKey(hoverNow.current)) showHover(hit, p);
  }, [settled]); // eslint-disable-line react-hooks/exhaustive-deps
  // When a zoom crosses the button cap, the status says how many of the stars in view have buttons; the region's
  // description carries the same count for whoever moves into it later (one live message, not two).
  const capped = inView > SKY_BUTTONS;
  const cappedSaid = useRef(capped);
  /** The cap message the status says, while it says it. */
  const cappedMsg = useRef("");
  useEffect(() => {
    if (camMoving()) return;
    if (zoomedBy.current && capped && !cappedSaid.current) announce((cappedMsg.current = ts.capped(SKY_BUTTONS, inView)));
    // Back under the cap: the count it gave is wrong now, so it goes.
    if (!capped && cappedMsg.current) {
      const said = cappedMsg.current;
      cappedMsg.current = "";
      setStatus((v) => (v === said ? "" : v));
    }
    zoomedBy.current = false;
    cappedSaid.current = capped;
  }, [settled, capped]); // eslint-disable-line react-hooks/exhaustive-deps
  const capId = useId();
  const tabStop = items.find((i) => i.path === selected)?.path ?? items[0]?.path;
  const layer = useRef<HTMLDivElement>(null);
  const focusItem = (path: string) => {
    for (const el of layer.current?.querySelectorAll<HTMLElement>("[data-path]") ?? []) if (el.dataset.path === path) return void el.focus();
  };
  /** The memory whose card's Link was pressed: a link made removes that button, and focus goes back to the mark. */
  const linkedFrom = useRef<string | null>(null);
  const dottedNow = memories?.dotted;
  useLayoutEffect(() => {
    const from = linkedFrom.current;
    if (!from || (document.activeElement && document.activeElement !== document.body)) return;
    linkedFrom.current = null;
    focusItem(from);
  }, [dottedNow]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Keyboard focus on a star pans just enough to show it, with a margin (WCAG 2.4.11). */
  const onItemFocus = (it: Item) => {
    setSelected(it.path);
    setDismissed(false);
    setFocusPath(it.path);
    const shift = (a: number, b: number, room: number) => (a < FOCUS_MARGIN ? a - FOCUS_MARGIN : b > room - FOCUS_MARGIN ? Math.min(b - room + FOCUS_MARGIN, a - FOCUS_MARGIN) : 0);
    const dx = shift(it.box.x0, it.box.x1, size.w);
    const dy = shift(it.box.y0, it.box.y1, size.h);
    if (!dx && !dy) return;
    userMoved();
    cam.current.x += dx / cam.current.s;
    cam.current.y += dy / cam.current.s;
    requestDraw();
  };
  const onItemKeyDown = (e: KeyboardEvent<HTMLButtonElement>, it: Item) => {
    if (e.key === "Enter" && !e.altKey && !e.shiftKey) {
      e.preventDefault();
      if (e.metaKey || e.ctrlKey) return openNewTab(it.path);
      return go(it.path);
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const dir = ARROWS[e.key];
    const next = dir ? nearestInDirection(it, items.filter((o) => o !== it), dir) : e.key === "Home" ? items[0] : e.key === "End" ? items.at(-1) : undefined;
    if (!dir && e.key !== "Home" && e.key !== "End") return;
    e.preventDefault();
    e.stopPropagation();
    if (next) focusItem(next.path);
  };

  // ---------------------------------------------------------------- keys on the sky
  const onRegionKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") zoomBy(1.5);
    else if (e.key === "-" || e.key === "_") zoomBy(1 / 1.5);
    else if (e.key === "0") fitAll();
    else if (e.key === "Escape" && cancelOpen()) return void e.preventDefault();
    else if (e.key === "Escape" && !dismissed && (selected !== null || hover !== null || focusPath !== null)) (setSelected(null), setDismissed(true));
    else return;
    e.preventDefault();
  };
  const onRootKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Escape with focus on the toolbar still closes a pointer preview (hover is kept, so it stays closed until the pointer moves to another star).
    if (e.key === "Escape" && !e.defaultPrevented && hover !== null && !dismissed) return void (e.preventDefault(), setDismissed(true));
    if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.target instanceof HTMLElement && e.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    e.preventDefault();
    search.current?.focus();
  };

  // ---------------------------------------------------------------- search
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const found = useMemo(() => skySearch(scene.stars, query), [scene, query]);
  const open = found.length > 0;
  const choose = (s: SkyStar) => {
    setQuery("");
    setActive(0);
    go(s.path);
  };
  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && open) setActive((a) => Math.min(found.length - 1, a + 1));
    else if (e.key === "ArrowUp" && open) setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Enter" && open) {
      const s = found[Math.min(active, found.length - 1)]!;
      if (e.metaKey || e.ctrlKey) (setQuery(""), openNewTab(s.path));
      else choose(s);
    } else if (e.key === "Escape" && query) setQuery("");
    else if (!(e.key === "Escape" && cancelOpen())) return; // Escape stops the flight search+Enter started
    e.preventDefault();
    e.stopPropagation();
  };
  const dot = (path: string): CSSProperties => ({ background: `var(--thoth-text-${folderColor(path, colors) ?? "gray"}, var(--thoth-ink-secondary))` });
  const folderName = (s: SkyStar) => s.folder || ts.top;

  // ---------------------------------------------------------------- the preview card
  const level = levelOf(view.s, fit);
  const shownFolder = !dismissed && hover?.kind === "folder" ? layout.folders.find((f) => f.name === hover.name) : undefined;
  const cardPath = dismissed ? null : (focusPath ?? hoverPath ?? (hover ? null : selected));
  /** The card follows the pointer only while keyboard focus is not on an item or in the card. */
  const following = hover !== null && focusPath === null;
  const cardStar = cardPath ? scene.byPath.get(cardPath) : undefined;
  // Another card (or none) is not the one the pointer was on.
  const cardFor = cardPath ?? (shownFolder ? `folder:${shownFolder.name}` : null);
  useEffect(() => void (overCard.current = false), [cardFor]);
  const cardMemory = cardPath ? cardOf.get(cardPath) : undefined;
  // Beside the pointer while hovering, else at the top right of the sky.
  const placeCard = (): CSSProperties => {
    if (!following || !pointer) return { right: 16, top: 16 };
    const centre = toScreen(view, frame, 0, 0);
    const band = view.s < fit * 3.6 ? { x: centre.x, y: centre.y, r0: SKY.BAND0 * view.s, r1: SKY.BAND1 * view.s, reach: (SKY.BAND1 + FOLDER_REACH) * view.s } : null;
    return cardPlace(pointer, size, cardSize, band, shownFolder?.am);
  };
  /** The pointer reached the card: it stays; it goes once the pointer has left it (and is on no star) for a moment. */
  const hoverable = {
    ref: setCard,
    "data-hover": following || undefined,
    onPointerEnter: () => ((overCard.current = true), keepHover()),
    onPointerLeave: () => ((overCard.current = false), leaveSoon()),
    onPointerMove: (e: ReactPointerEvent) => e.stopPropagation(),
    onPointerDown: (e: ReactPointerEvent) => e.stopPropagation(),
  };
  let card: ReactNode = null;
  if (cardStar) {
    const p = info.get(cardStar.path);
    const linked = scene.neighbours.get(cardStar.path) ?? [];
    card = (
      // The focused star's button already says all of this: the card is for the eyes.
      <aside className="board-sky-card" aria-hidden="true" style={placeCard()} {...hoverable}>
        <p className="board-sky-where"><span className="board-sky-dot" style={dot(cardStar.path)} />{folderName(cardStar)}</p>
        <h3>{cardStar.title}</h3>
        {p?.excerpt && <p className="board-sky-excerpt">{p.excerpt}</p>}
        {(p?.tags.length ?? 0) > 0 && <p className="board-sky-tags">{p!.tags.map((tag) => <span key={tag}>#{tag}</span>)}</p>}
        <p className="board-sky-meta"><span>{ts.links(cardStar.degree)}</span><span>{ts.edited(ago(p?.modifiedMs ?? now))}</span></p>
        {linked.length > 0 && (
          <div className="board-sky-with">
            <p>{ts.linkedWith}</p>
            {linked.slice(0, 3).map((n) => <p key={n.path} className="board-sky-linked">{n.title}</p>)}
            {linked.length > 3 && <p>{ts.andMore(linked.length - 3)}</p>}
          </div>
        )}
        <p className="board-sky-hint">{ts.cardHint}</p>
      </aside>
    );
  } else if (cardMemory && memories) {
    const mentions = memories.dotted.filter((d) => d.from === cardMemory.path);
    card = (
      <div
        {...hoverable}
        className="board-sky-card"
        role="group"
        data-fixed={!following || undefined}
        aria-label={cardLabel(cardMemory)}
        style={placeCard()}
        onBlur={onFocusOut}
        // Escape in the card goes back to its mark (the sky's Escape would close the card under the focus).
        onKeyDown={(e) => {
          if (e.key !== "Escape") return;
          e.preventDefault();
          e.stopPropagation();
          focusItem(cardMemory.path);
        }}
      >
        <p className="board-sky-where"><span className="board-sky-dot" style={{ background: `var(--thoth-text-${KIND_COLOR[cardMemory.kind]})` }} />{tm.kind[cardMemory.kind]}</p>
        <h3>{cardMemory.title}</h3>
        <p className="board-sky-meta"><span>{cardLabel(cardMemory).split(", ").slice(1).join(", ")}</span></p>
        {mentions.length > 0 && (
          <ul className="board-sky-mentions" aria-label={tm.mentionsOf(cardMemory.title)}>
            {mentions.map((d) => (
              <li key={d.to}>
                <button
                  type="button"
                  className="board-tool"
                  tabIndex={following ? -1 : undefined}
                  onClick={() => ((linkedFrom.current = cardMemory.path), memories.onLink(d))}
                  // Focus taken elsewhere on purpose: a later change to the mentions must not pull it back.
                  onBlur={(e) => void (e.relatedTarget && (linkedFrom.current = null))}
                >
                  {tm.linkMention(all.get(d.to)?.title ?? d.name)}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  } else if (shownFolder) {
    const top = scene.stars.filter((s) => s.folder === shownFolder.name).sort((a, b) => b.degree - a.degree).slice(0, 3);
    card = (
      <aside className="board-sky-card" aria-hidden="true" style={placeCard()} {...hoverable}>
        <p className="board-sky-where"><span className="board-sky-dot" style={{ background: `var(--thoth-text-${scene.folderColor.get(shownFolder.name) ?? "gray"}, var(--thoth-ink-secondary))` }} />{ts.pages(scene.counts.get(shownFolder.name) ?? 0)}</p>
        <h3>{shownFolder.name || ts.top}</h3>
        {top.length > 0 && (
          <div className="board-sky-with">
            <p>{ts.mostLinked}</p>
            {top.map((n) => <p key={n.path} className="board-sky-linked">{n.title}</p>)}
          </div>
        )}
        <p className="board-sky-hint">{ts.folderHint}</p>
      </aside>
    );
  }

  // The card fixed in its corner (not beside the pointer): no scroll is painted under it, so none pokes out at its edge.
  useLayoutEffect(() => {
    const r = card && !following ? cardRef.current?.getBoundingClientRect() : undefined;
    const o = region.current?.getBoundingClientRect();
    const next = r && o && r.width ? { x0: r.left - o.left, y0: r.top - o.top, x1: r.right - o.left, y1: r.bottom - o.top } : null;
    const was = coverBox.current;
    if (next?.x0 === was?.x0 && next?.y0 === was?.y0 && next?.x1 === was?.x1 && next?.y1 === was?.y1) return;
    coverBox.current = next;
    requestDraw();
  });
  const pointing = hover !== null;
  return (
    <div ref={root} className="board board-sky" onKeyDown={onRootKeyDown}>
      <div className="board-bar">
        {bar}
        <div className="board-sky-search">
          <input
            ref={search}
            className="input board-sky-q"
            role="combobox"
            aria-label={ts.search}
            aria-expanded={open}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={open ? `${listId}-${Math.min(active, found.length - 1)}` : undefined}
            placeholder={ts.searchPlaceholder}
            value={query}
            onChange={(e) => (setQuery(e.target.value), setActive(0))}
            onKeyDown={onSearchKeyDown}
          />
          <ul id={listId} role="listbox" aria-label={ts.results} className="board-sky-results" hidden={!open}>
            {found.map((s, i) => (
              <li
                key={s.path}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === Math.min(active, found.length - 1)}
                onPointerDown={(e) => {
                  e.preventDefault(); // the field keeps focus until the page opens
                  if (clickOpens(e)) return void (setQuery(""), openNewTab(s.path));
                  choose(s);
                }}
              >
                <span className="board-sky-dot" style={dot(s.path)} />
                <span className="board-sky-option">{s.title}</span>
                {/* The folder path, so pages with one title tell apart; cut at its start when long. */}
                <small><bdi>{s.path.includes("/") ? s.path.slice(0, s.path.lastIndexOf("/")) : ts.top}</bdi></small>
              </li>
            ))}
          </ul>
          {query.trim() !== "" && !open && <p className="board-sky-none">{ts.noMatch}</p>}
        </div>
        <div className="board-sky-levels" role="group" aria-label={ts.levels}>
          {LEVELS.map((l) => (
            <button
              key={l}
              type="button"
              className="btn btn-sm board-chip"
              aria-pressed={level === l}
              onClick={() => {
                zoomedBy.current = true;
                if (l === "sky") return fitAll();
                const c = cam.current;
                const to = levelScale(l, fit);
                const nearest = (at: { x: number; y: number }) => scene.stars.reduce<SkyStar | undefined>((a, s) => (!a || Math.hypot(s.x - at.x, s.y - at.y) < Math.hypot(a.x - at.x, a.y - at.y) ? s : a), undefined);
                const chosen = selected ? scene.byPath.get(selected) : undefined;
                // From the middle, the levels head for this week's pages, not into the Moon (nor into the empty gap at the
                // top, where the ring names go).
                const big = layout.folders.reduce<(typeof layout.folders)[number] | undefined>((a, f) => (!a || (scene.counts.get(f.name) ?? 0) > (scene.counts.get(a.name) ?? 0) ? f : a), undefined);
                const middle = !chosen && Math.hypot(c.x, c.y) <= SKY.R0 + 400 && big;
                // The Stars, from the middle: the Moon rising below one of this week's best-linked pages (starsFrame).
                if (l === "stars" && middle) {
                  const best = starsFrame(ranked, to, size, moonPhase(now).waxing);
                  if (best) {
                    flyTo(best.x, best.y, to);
                    return void (framed.current = { path: best.hub.path, x: best.x, y: best.y, s: to });
                  }
                }
                // The Stars framed a hub (and the camera is still there): the Scrolls go where the most scrolls fit in
                // what that frame showed. From the middle: near this week's page in the biggest constellation (else its
                // most recent one).
                const f = framed.current;
                const fromStars = !chosen && f && Math.hypot(c.x - f.x, c.y - f.y) < 1 && Math.abs(c.s - f.s) < 1e-3 ? scene.byPath.get(f.path) : undefined;
                let anchor: SkyStar | undefined;
                if (!chosen && !fromStars && middle && big) {
                  const at = { x: Math.cos(big.am) * radiusOf(4), y: Math.sin(big.am) * radiusOf(4) };
                  const own = scene.stars.filter((p) => p.folder === big.name);
                  const week = own.filter((p) => p.days < 7);
                  const soonest = Math.min(...own.map((p) => p.days));
                  const pool = week.length ? week : own.filter((p) => p.days === soonest);
                  anchor = pool.length ? pool.reduce((a, p) => (Math.hypot(p.x - at.x, p.y - at.y) < Math.hypot(a.x - at.x, a.y - at.y) ? p : a)) : nearest(at);
                }
                if (l === "scrolls" && (fromStars || anchor)) {
                  const around = (fromStars ?? anchor)!;
                  // The box to look in: what the Stars frame shows (from the middle, a Stars-sized view round the page).
                  const [cx, cy, hs] = fromStars ? [c.x, c.y, c.s] : [around.x, around.y, levelScale("stars", fit)];
                  const box = { x0: cx - size.w / 2 / hs, y0: cy - size.h / 2 / hs, x1: cx + size.w / 2 / hs, y1: cy + size.h / 2 / hs };
                  const best = scrollsFrame(ranked, [...scene.lines, ...scene.cross], around, box, to, size, !fromStars);
                  if (best) return flyTo(best.x, best.y, to);
                }
                const target = chosen ?? fromStars ?? anchor ?? nearest(c);
                flyTo(target?.x ?? c.x, target?.y ?? c.y, to);
              }}
            >
              {ts.level[l]}
            </button>
          ))}
        </div>
        <span className="board-grow" />
        {viewSwitch}
      </div>
      <div className="board-stage">
        <div
          ref={region}
          className="board-sky-stage"
          role="application"
          aria-label={label}
          aria-describedby={capped ? `${help} ${capId}` : help}
          tabIndex={items.length ? -1 : 0}
          data-pointing={pointing || undefined}
          onKeyDown={onRegionKeyDown}
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerLeave={onPointerLeave}
        >
          <p id={help} className="sr-only">{ts.instructions}</p>
          <canvas ref={canvas} className="board-sky-canvas" aria-hidden="true" />
          <div ref={layer} className="board-sky-layer">
            {items.map((it) => (
              <button
                key={it.path}
                type="button"
                className="board-sky-star"
                data-path={it.path}
                data-kind={it.kind}
                data-current={it.path === current || undefined}
                tabIndex={it.path === tabStop ? 0 : -1}
                aria-label={it.label}
                style={{ left: it.box.x0, top: it.box.y0, width: it.box.x1 - it.box.x0, height: it.box.y1 - it.box.y0 }}
                onFocus={() => onItemFocus(it)}
                onBlur={onFocusOut}
                onKeyDown={(e) => onItemKeyDown(e, it)}
                // A pointer never lands here (the stage takes it); this is a screen reader's or Space's press.
                onClick={(e) => (clickOpens(e) ? openNewTab(it.path) : go(it.path))}
              />
            ))}
          </div>
          {card}
        </div>
        {empty && <p className="board-empty">{empty}</p>}
        {/* A short line for the eyes; how many of the stars in view have buttons is for screen readers. */}
        <div ref={hintRef} className="board-hint" data-place={hintAt}>
          <span className="board-status" role="status">{status}</span>
          {!status && <span className="board-sky-legend">{ts.legend}</span>}
          {capped && <span id={capId} className="sr-only">{ts.capped(SKY_BUTTONS, inView)}</span>}
        </div>
      </div>
    </div>
  );
}
