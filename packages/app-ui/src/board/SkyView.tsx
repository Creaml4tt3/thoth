/**
 * Thoth's Sky (ADR-0066): the Board Overview's default view. Every page is a star around the Moon, nearer the more
 * recently it was edited; each top-level folder is a constellation (sky-model.ts lays it out, sky-draw.ts paints it).
 *
 * - One `<canvas aria-hidden>` draws; over it, inside a `role="application"` region with instructions, every page and
 *   memory in view is a real button on its star (capped, most linked first), one Tab stop with arrow keys between them.
 *   Its name says what the star or scroll shows (title, first line, tags, links) and when it was edited (WCAG 2.5.3).
 *   The search combobox and the List view reach every page without panning or zooming.
 * - Drag pans, the wheel zooms (a trackpad's two-finger scroll pans, pinch or Ctrl/Cmd zooms), + / - / 0 on the sky.
 *   Look before you open: a click (or a screen reader's press, or Space) selects a page or memory and flies there; a
 *   second click on it, or a slow double-click (within 500 ms and 8 px, wherever the star moved), opens it. Enter opens
 *   the focused one at once; Cmd/Ctrl opens a new tab at once. Focus lights a star without selecting it. Reduced
 *   motion (or the app's setting): no intro and no flight.
 * - The sky moves on its own (meteors along real links, the far sky turning, the depth drifting with the pointer, light along the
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
import { KIND_COLOR, track, type BoardActions, type BoardKeep, type MemoryLayerProps } from "./BoardView.tsx";
import type { MemoryCard } from "./memory-model.ts";
import { folderColor, type GraphLink } from "./model.ts";
import { editedAgo, levelOf, levelScale, nearestInDirection, skyLayout, skySearch, SKY, type SkyDirection, type SkyLevel, type SkyStar } from "./sky-model.ts";
import { fitScale, FOLDER_REACH, paintSky, pickAt, placeMarks, rankStars, readSkyTheme, releaseSkySprites, ringAt, settleMotion, scrollBox, scrollsAlpha, skyMotion, skyScene, starRadius, starsInView, toScreen, toWorld, type SkyCamera, type SkyFrame, type SkyHit, type SkyMark, type SkyWords } from "./sky-draw.ts";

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
/** A drag, the wheel or + / - stops a flight where it is. */
const stopFlight = (fly: { current: Fly | null }) => void (fly.current = null);
/** A second click this soon and this near the one that selected opens what it selected (a slow double-click). */
const DOUBLE_MS = 500;
const DOUBLE_PX = 8;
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

type Pt = { x: number; y: number };
/** Spokes a hub's frame holds at most: the nearest of the pages it links to or from. */
export const GROUP_SPOKES = 12;
/** The Stars level fits the group's box in this share of the stage; either level keeps the hub this far (a share) inside its edges. */
const GROUP_FILL = 0.7;
const HUB_INSET = 0.15;
const newer = (a: SkyStar, b: SkyStar) => a.days < b.days || (a.days === b.days && a.path < b.path);

/**
 * The page the Stars and Scrolls levels frame when none is selected: of the pages edited in the last 30 days, the one
 * with the most links (the newer one on a tie); when none of them has a link, the most recently edited page. One pass.
 */
export function skyHub(stars: readonly SkyStar[], neighbours: ReadonlyMap<string, readonly SkyStar[]>): SkyStar | undefined {
  let hub: { s: SkyStar; n: number } | undefined;
  let recent: SkyStar | undefined;
  for (const s of stars) {
    if (!recent || newer(s, recent)) recent = s;
    const n = neighbours.get(s.path)?.length ?? 0;
    if (s.days < 30 && n > 0 && (!hub || n > hub.n || (n === hub.n && newer(s, hub.s)))) hub = { s, n };
  }
  return hub?.s ?? recent;
}

/** The hub and its spokes, the GROUP_SPOKES nearest in world space at most. */
export function hubGroup(hub: SkyStar, neighbours: ReadonlyMap<string, readonly SkyStar[]>): SkyStar[] {
  const d = (p: SkyStar) => Math.hypot(p.x - hub.x, p.y - hub.y);
  const spokes = [...(neighbours.get(hub.path) ?? [])].sort((a, b) => d(a) - d(b) || (a.path < b.path ? -1 : 1));
  return [hub, ...spokes.slice(0, GROUP_SPOKES)];
}

/**
 * Where a level frames a hub's group: centred on the group's box, at the Stars a scale that fits the box in GROUP_FILL
 * of the stage (within the Stars' range), at the Scrolls their scale. When the box does not fit, the centre moves toward
 * the hub only as far as keeps it HUB_INSET inside the stage, so Stars → Scrolls never moves away from the hub.
 */
export function groupFrame(hub: Pt, group: readonly Pt[], level: "stars" | "scrolls", fit: number, view: { w: number; h: number }): Pt & { s: number } {
  const { w: W, h: H } = view;
  let [x0, y0, x1, y1] = [hub.x, hub.y, hub.x, hub.y];
  for (const p of group) [x0, y0, x1, y1] = [Math.min(x0, p.x), Math.min(y0, p.y), Math.max(x1, p.x), Math.max(y1, p.y)];
  const box = Math.max(x1 - x0, y1 - y0) > 0 ? GROUP_FILL * Math.min(W / (x1 - x0), H / (y1 - y0)) : levelScale("stars", fit);
  // The Stars' range (levelOf): from fit × 2.2 up to just under the Scrolls'.
  // A little above fit × 2.2 (levelOf's edge), so an eased flight that lands a hair short still reads as the Stars.
  const s = level === "scrolls" ? levelScale("scrolls", fit) : clamp(box, fit * 2.25, 0.95);
  const [rx, ry] = [(W * (0.5 - HUB_INSET)) / s, (H * (0.5 - HUB_INSET)) / s];
  return { x: clamp((x0 + x1) / 2, hub.x - rx, hub.x + rx), y: clamp((y0 + y1) / 2, hub.y - ry, hub.y + ry), s };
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

type Fly = { from: SkyCamera; to: SkyCamera; t0: number; dur: number; dip: number };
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
  keep,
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
  /** Where the Sky was left (its camera and selection), shared with the board's other views across remounts. */
  keep?: BoardKeep | undefined;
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
    const about = memories.cards.map((c) => {
      const linked = memories.links.flatMap((l) => (l.from === c.path ? [l.to] : l.to === c.path ? [l.from] : [])).filter(visible);
      const dotted = memories.dotted.filter((d) => d.from === c.path && visible(d.to)).map((d) => d.to);
      const near = [...linked, ...dotted].map((p) => all.get(p)!).sort((a, b) => b.degree - a.degree || (a.path < b.path ? -1 : 1))[0];
      return { c, linked, dotted, near };
    });
    // Memories about the same page are spread evenly along the arc beside it, in path order.
    const crowd = new Map<string, string[]>();
    for (const m of about) if (m.near) (crowd.get(m.near.path) ?? crowd.set(m.near.path, []).get(m.near.path)!).push(m.c.path);
    for (const paths of crowd.values()) paths.sort();
    // Each nudged clear of the stars shown and of the marks placed before it, so a ring never sits on a star. Placed in
    // path order, so the same memories land in the same places whatever order the cards come in.
    const order = about.map((_, i) => i).sort((i, j) => (about[i]!.c.path < about[j]!.c.path ? -1 : 1));
    const placed = placeMarks(
      order.map((i) => {
        const { c, near } = about[i]!;
        const group = near ? crowd.get(near.path)! : null;
        return { path: c.path, near, ...(group ? { slot: { i: group.indexOf(c.path), n: group.length } } : {}) };
      }),
      [...all.values()].filter((p) => visible(p.path)),
    );
    const places: { x: number; y: number }[] = [];
    order.forEach((i, k) => (places[i] = placed[k]!));
    return about.map(({ c, linked, dotted, near }, i) => ({ path: c.path, ...places[i]!, near, color: KIND_COLOR[c.kind], fresh: !!memories.fresh?.has(c.path), fading: !!memories.fading?.has(c.path), stale: c.stale || !!c.past, links: linked.map((p) => all.get(p)!), dotted: dotted.map((p) => all.get(p)!) }));
  }, [memories, all, shown]);
  const scene = useMemo(() => {
    const folderColors = new Map(layout.folders.map((f) => [f.name, f.name ? folderColor(`${f.name}/x`, colors) : null]));
    const withColor = pages.map((p) => ({ path: p.path, excerpt: p.excerpt, tags: p.tags, color: folderColor(p.path, colors) }));
    return skyScene(layout, withColor, links, shown ? (p) => shown.has(p) : null, folderColors, marks);
  }, [layout, pages, links, colors, shown, marks]);
  const ranked = useMemo(() => rankStars(scene.stars), [scene]);
  const words = useMemo((): SkyWords => ({ rings: ts.rings, today: ts.rings.today, phases: ts.phases, moonDay: ts.moonDay, pages: ts.pages, top: ts.top, links: ts.links }), [ts]);

  // ---------------------------------------------------------------- the camera and frames
  const root = useRef<HTMLDivElement>(null);
  const region = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const [size, setSize] = useState(FALLBACK);
  const fit = fitScale(size.w, size.h);
  const frame: SkyFrame = { w: size.w, h: size.h, fit };
  const reduced = useRef(motionOff());
  // Coming back: the camera where it was left, with no intro and no fit to the whole sky.
  const [kept] = useState(() => keep?.sky);
  // The kept zoom as it was: this first size is a guess, so its fit is no floor for a zoom kept in a smaller window.
  const cam = useRef<SkyCamera>(kept ? { x: kept.x, y: kept.y, s: Math.min(kept.s, MAX_ZOOM) } : { x: 0, y: 0, s: reduced.current ? fit : fit * 0.55 });
  const [view, setView] = useState<SkyCamera>(() => ({ ...cam.current }));
  const fly = useRef<Fly | null>(null);
  const zoom = useRef<{ s: number; sx: number; sy: number } | null>(null);
  const intro = useRef({ t0: -1, p: kept || reduced.current ? 1 : 0 });
  /** The camera shows the whole sky and should keep doing so when the stage is resized. */
  const fitted = useRef(!kept);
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
  /** Counts the times the camera came to rest (a flight, a zoom, a glide or a drag ended). */
  const [settled, setSettled] = useState(0);
  const wasMoving = useRef(false);
  /** The user zoomed (a key, the wheel, a level button): the next rest says if the buttons now stop short of the stars in view. */
  const zoomedBy = useRef(false);
  /** Set while the view unmounts: nothing may queue a frame or a status after that. */
  const torn = useRef(false);

  const [hover, setHover] = useState<SkyHit | null>(null);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  /** The page or memory last focused, clicked or found: its card shows while nothing is hovered. */
  // A kept selection gone from the data is dropped; before the pages or memories load (a remount), it is kept.
  // A kept selection comes back as it was; once the data is there, one gone from it is dropped (see the effect below).
  const [selected, setSelected] = useState<string | null>(() => kept?.selected ?? null);
  const selectedNow = useRef(selected);
  selectedNow.current = selected;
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
  /** The text `announce` will put in the status when its timer fires, "" once it has. */
  const queued = useRef("");

  const hoverPath = hover && hover.kind !== "folder" ? hover.path : null;
  /** What the Sky lights in orange, its links drawn and on top: the hovered, else the focused, else the selected. */
  const current = hoverPath ?? focusPath ?? selected;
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
      if (k >= 1) fly.current = null;
      else more = true;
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
      const out = paintSky(g, L.scene, c, L.frame, L.theme, { hover: L.hover, current: L.current, hoverFolder: L.hoverFolder, intro: intro.current.p, now: L.now, time: clock.current, moving: !reduced.current, ambient: anim, pointer: pointerAt.current, motion: motion.current, avoid: pillBox.current }, L.words);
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
    const reduce = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    const onMotion = () => {
      reduced.current = motionOff();
      if (!reduced.current) return void (animates() && schedule());
      // Now, not at the next frame: turned off and on again before one, nothing would resume half drawn.
      settleMotion(motion.current);
      glide.current = null;
      // Mid-intro: the camera goes to where the intro ends, as when reduced motion is on from the start.
      if (intro.current.p < 1) Object.assign(cam.current, { x: 0, y: 0, s: live.current.frame.fit });
      intro.current.p = 1;
      const f = fly.current;
      if (f) (Object.assign(cam.current, f.to), (fly.current = null));
      requestDraw();
    };
    reduce?.addEventListener?.("change", onMotion);
    return () => {
      mo?.disconnect();
      dark?.removeEventListener?.("change", read);
      reduce?.removeEventListener?.("change", onMotion);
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
    // Its frames stop with no frame to say so: what was drawing on counts as drawn, so none resumes half drawn.
    const settle = () => settleMotion(motion.current);
    const onVisible = () => (document.hidden && settle(), (last.current = 0), wake());
    const onFocus = () => ((focused.current = true), wake());
    const onBlur = () => ((focused.current = false), settle());
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    const io = typeof IntersectionObserver === "function" && el ? new IntersectionObserver((es) => ((onScreen.current = es.some((e) => e.isIntersecting)) || settle(), wake())) : null;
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

  // Where the Sky is left: written each time the camera rests or the selection changes, once the intro has run.
  useEffect(() => {
    if (!keep || intro.current.p < 1) return;
    const c = cam.current;
    keep.sky = { x: c.x, y: c.y, s: c.s, selected };
  }, [keep, settled, selected]); // eslint-disable-line react-hooks/exhaustive-deps
  // Anything drawn changed: one frame.
  useEffect(requestDraw, [scene, size.w, size.h, dpr, theme, hoverPath, current, hover]); // eslint-disable-line react-hooks/exhaustive-deps

  const sMin = fit * 0.5;
  const userMoved = () => {
    fitted.current = false;
    intro.current.p = 1;
    glide.current = null;
  };
  /** Flies the camera there; reduced motion puts it there at once. */
  const flyTo = (x: number, y: number, s: number) => {
    userMoved();
    zoom.current = null;
    const c = cam.current;
    const to = clamp(s, sMin, MAX_ZOOM);
    if (reduced.current || motionOff()) {
      Object.assign(c, { x, y, s: to });
      fly.current = null;
      wasMoving.current = true; // the frame below is where it comes to rest
      requestDraw();
      return;
    }
    const dist = Math.hypot(x - c.x, y - c.y);
    const dip = Math.max(0, Math.log((dist * Math.max(c.s, to)) / size.w)) * 0.5;
    fly.current = { from: { ...c }, to: { x, y, s: to }, t0: performance.now(), dur: clamp(700 + dist * c.s * 0.4, 800, 1600), dip };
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
    queued.current = text;
    if (!torn.current) statusTimer.current = setTimeout(() => ((queued.current = ""), setStatus(text)), ANNOUNCE_MS);
  };
  const placeOf = (path: string): { x: number; y: number } | undefined => scene.byPath.get(path) ?? marks.find((m) => m.path === path);
  const titleOf = (path: string) => all.get(path)?.title ?? cardOf.get(path)?.title ?? path;
  /** Whether a page or memory is in the current data (read when it opens, not when it was selected). */
  const exists = useRef<(path: string) => boolean>(() => true);
  exists.current = (path) => info.has(path) || cardOf.has(path);
  /** Search chose the selected page: its card's Open takes focus once drawn, and Escape there goes back to the field. */
  const fromSearch = useRef(false);
  /** The selected page's title as it was selected, to name it once it is gone; null for a selection kept from before. */
  const selectedTitle = useRef<string | null>(null);
  // The selection gone from the data (deleted, renamed, or kept from before and not there once loaded): it clears. One
  // made here says so, and focus lost with its card goes back to the search field or the sky.
  useEffect(() => {
    if (selected === null || pages.length === 0 || exists.current(selected)) return;
    setSelected(null);
    lastSelect.current = null;
    if (selectedTitle.current !== null) announce(ts.gone(selectedTitle.current));
    selectedTitle.current = null;
    if (document.activeElement && document.activeElement !== document.body) return;
    if (fromSearch.current) search.current?.focus();
    else region.current?.focus();
    fromSearch.current = false;
  }, [selected, info, cardOf]); // eslint-disable-line react-hooks/exhaustive-deps
  const focusOpen = useRef(false);
  /** The click that last selected: a second one soon and near it opens what it selected. */
  const lastSelect = useRef<{ path: string; title: string; x: number; y: number; t: number } | null>(null);
  /**
   * Every open, from any input (a second click, a slow double-click, Cmd/Ctrl, Enter, the card), goes through here: a
   * page or memory no longer in the data (deleted or renamed meanwhile) does not open, and the status says so.
   */
  const openChecked = (path: string, newTab: boolean, title = titleOf(path)) => {
    lastSelect.current = null;
    if (!exists.current(path)) return announce(ts.gone(title));
    if (newTab) actions.open(path, { newTab: true });
    else actions.open(path);
  };
  const openNewTab = (path: string) => openChecked(path, true);
  /** Selects a page or memory and flies there; it does not open. */
  const select = (path: string) => {
    fromSearch.current = false;
    selectedTitle.current = titleOf(path);
    const at = placeOf(path);
    motion.current.ripple = { path, at: clock.current };
    setSelected(path);
    setDismissed(false);
    announce(ts.selected(titleOf(path)));
    if (at) flyTo(at.x, at.y, Math.max(cam.current.s, 1.3));
  };

  // ---------------------------------------------------------------- pointer
  const endPress = useRef<() => void>(undefined);
  // Teardown: block new frames and statuses first, then end a press, then drop what is pending.
  useEffect(() => {
    torn.current = false;
    return () => {
      torn.current = true;
      endPress.current?.();
      // Where the Sky is left, as it is now: a drag or a flight since the last rest counts.
      if (keep && intro.current.p >= 1) keep.sky = { x: cam.current.x, y: cam.current.y, s: cam.current.s, selected: selectedNow.current };
      if (pending.current) unraf(pending.current);
      pending.current = 0;
      clearTimeout(statusTimer.current);
      clearTimeout(grace.current);
      releaseSkySprites();
    };
  }, []);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = region.current?.getBoundingClientRect();
    return { x: e.clientX - (r?.left ?? 0), y: e.clientY - (r?.top ?? 0) };
  };
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    fly.current = null;
    zoom.current = null;
    const start = { ...cam.current };
    const at = local(e);
    const mods = { metaKey: e.metaKey, ctrlKey: e.ctrlKey };
    // What the press landed on: if the scene changes under it, the release opens nothing rather than a neighbour.
    const pressed = hitKey(pickAt(scene, cam.current, frame, at.x, at.y, current, motion.current.drift));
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
      (moved, released, up) => {
        dragging.current = false;
        wasMoving.current = moved; // the next frame is where it comes to rest, even if none ran during the drag
        if (moved) lastSelect.current = null; // a drag between two clicks makes them no double-click
        requestDraw();
        if (moved && released && !reduced.current && performance.now() - vel.t < 80 && Math.hypot(vel.x, vel.y) * cam.current.s > 0.05) (glide.current = { vx: vel.x, vy: vel.y }), requestDraw();
        // Picked at release, from the scene as it is then: a star deleted during the press is not there to open.
        if (!moved && released) return latest.current.clickAt(at.x, at.y, mods, pressed);
        // Esc, a blur or leaving the Board puts the sky back.
        if (!released) return void (Object.assign(cam.current, start), requestDraw());
        // Where the drag let go is where the pointer is: once the camera rests, what is under it there takes the preview.
        pointRing(up ? local(up) : { x: at.x + drag.dx, y: at.y + drag.dy });
      },
    );
  };
  const clickAt = (x: number, y: number, mods: { metaKey: boolean; ctrlKey: boolean }, pressed?: string) => {
    const hit = pickAt(scene, cam.current, frame, x, y, current, motion.current.drift);
    if (pressed !== undefined && hitKey(hit) !== pressed) return;
    // A slow double-click: the second click opens what the first selected, wherever its star has flown since.
    const last = lastSelect.current;
    const soon = last && performance.now() - last.t <= DOUBLE_MS && Math.hypot(x - last.x, y - last.y) <= DOUBLE_PX;
    if (soon && !clickOpens(mods)) return openChecked(last.path, false, last.title);
    if (!hit) return void ((lastSelect.current = null), setSelected(null));
    if (hit.kind === "folder") {
      lastSelect.current = null;
      const f = layout.folders.find((o) => o.name === hit.name)!;
      const r = (SKY.R0 + SKY.ARCH) / 2;
      return flyTo(Math.cos(f.am) * r, Math.sin(f.am) * r, clamp(Math.min(size.w, size.h) / (2.3 * ((SKY.ARCH - SKY.R0) / 2)), fit * 1.8, 0.5));
    }
    if (clickOpens(mods)) return openNewTab(hit.path);
    if (hit.path === selected) return openChecked(hit.path, false);
    select(hit.path);
    lastSelect.current = { path: hit.path, title: titleOf(hit.path), x, y, t: performance.now() };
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
    const hit = pickAt(scene, cam.current, frame, p.x, p.y, current, motion.current.drift);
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
  /** A preview is on its way: the pointer is on the sky while the camera moves (a pan cleared hover), so its rest shows one. */
  const previewDue = () => pointerAt.current !== null && camMoving();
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
    const hit = pickAt(scene, cam.current, frame, p.x, p.y, current, motion.current.drift);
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
    const msg = ts.capped(SKY_BUTTONS, inView);
    if (zoomedBy.current && capped && !cappedSaid.current) announce((cappedMsg.current = msg));
    // Still capped with another count while its message waits to be said: it says this one.
    else if (capped && cappedMsg.current && cappedMsg.current !== msg && queued.current === cappedMsg.current) announce((cappedMsg.current = msg));
    // Back under the cap: the count it gave is wrong now, so it goes, said or waiting.
    if (!capped && cappedMsg.current) {
      const said = cappedMsg.current;
      cappedMsg.current = "";
      if (queued.current === said) (clearTimeout(statusTimer.current), (queued.current = ""));
      setStatus((v) => (v === said ? "" : v));
    }
    zoomedBy.current = false;
    cappedSaid.current = capped;
  }, [settled, capped]); // eslint-disable-line react-hooks/exhaustive-deps
  const capId = useId();
  const tabStop = items.find((i) => i.path === (focusPath ?? selected))?.path ?? items[0]?.path;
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
    fromSearch.current = false;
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
      return openChecked(it.path, e.metaKey || e.ctrlKey);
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
    // Enter on the sky itself (after a click selected) opens the selection, as the status says; a button's Enter is its own.
    if (e.key === "Enter" && e.target === e.currentTarget && !e.defaultPrevented && !e.altKey && !e.shiftKey && selected !== null) return void (e.preventDefault(), openChecked(selected, e.metaKey || e.ctrlKey));
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "+" || e.key === "=") zoomBy(1.5);
    else if (e.key === "-" || e.key === "_") zoomBy(1 / 1.5);
    else if (e.key === "0") fitAll();
    // Escape clears the selection: its flight stops, and the click that made it can no longer open it.
    else if (e.key === "Escape" && !dismissed && (selected !== null || hover !== null || focusPath !== null || previewDue())) (keepHover(), setSelected(null), setDismissed(true), (lastSelect.current = null), stopFlight(fly));
    else return;
    e.preventDefault();
  };
  const onRootKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    // Escape with focus on the toolbar still closes a pointer preview (hover is kept, so it stays closed until the pointer moves to another star).
    if (e.key === "Escape" && !e.defaultPrevented && (hover !== null || previewDue()) && !dismissed) return void (e.preventDefault(), keepHover(), setDismissed(true));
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
    select(s.path);
    // The card holds the focus (it wins over hover, as a focused star does) and Escape there comes back here.
    setFocusPath(s.path);
    fromSearch.current = true;
    focusOpen.current = true;
  };
  const onSearchKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown" && open) setActive((a) => Math.min(found.length - 1, a + 1));
    else if (e.key === "ArrowUp" && open) setActive((a) => Math.max(0, a - 1));
    else if (e.key === "Enter" && open) {
      const s = found[Math.min(active, found.length - 1)]!;
      if (e.metaKey || e.ctrlKey) (setQuery(""), openNewTab(s.path));
      else choose(s);
    } else if (e.key === "Escape" && query) setQuery("");
    else return;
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
  // Hovering the selected star itself shows its fixed card, with Open, not a preview.
  const following = hover !== null && focusPath === null && hoverPath !== selected;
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
  /** The card's Open: the same checks as every other open. */
  const openButton = (path: string, tabIndex?: number) => (
    <button type="button" className="btn btn-ghost btn-sm board-sky-open" tabIndex={tabIndex} onClick={(e) => (clickOpens(e) ? openNewTab(path) : openChecked(path, false))}>
      {ts.open}
    </button>
  );
  /** Escape in a reachable card goes back where focus came from: the search field, else the item's button. */
  const cardEscape = (path: string) => (e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    if (fromSearch.current) search.current?.focus();
    else focusItem(path);
  };
  let card: ReactNode = null;
  if (cardStar) {
    const p = info.get(cardStar.path);
    const linked = scene.neighbours.get(cardStar.path) ?? [];
    // The selected page's card stays at the top right and can be reached; any other (a hover or focus preview) is for
    // the eyes only, since the star's button already says all of it.
    const reach = cardStar.path === selected && !following;
    const Box = reach ? "div" : "aside";
    const as = reach
      ? { role: "group", "aria-label": cardStar.title, "data-fixed": true, onBlur: onFocusOut, onKeyDown: cardEscape(cardStar.path) }
      : { "aria-hidden": true as const };
    card = (
      <Box className="board-sky-card" style={placeCard()} {...as} {...hoverable}>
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
        {reach && openButton(cardStar.path)}
      </Box>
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
        onKeyDown={cardEscape(cardMemory.path)}
      >
        <p className="board-sky-where"><span className="board-sky-dot" style={{ background: `var(--thoth-text-${KIND_COLOR[cardMemory.kind]})` }} />{tm.kind[cardMemory.kind]}</p>
        <h3>{cardMemory.title}</h3>
        <p className="board-sky-meta"><span>{cardLabel(cardMemory).split(", ").slice(1).join(", ")}</span></p>
        {openButton(cardMemory.path, following ? -1 : undefined)}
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

  useLayoutEffect(() => {
    if (!focusOpen.current) return;
    const btn = cardRef.current?.querySelector<HTMLElement>(".board-sky-open");
    if (btn) (focusOpen.current = false), btn.focus();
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
                const chosen = selected ? scene.byPath.get(selected) : undefined;
                // The selected page, else the hub (skyHub), with its spokes; from the middle, a selection, or the
                // hub's own Stars frame (so Stars → Scrolls keeps to it). Elsewhere the level zooms to the nearest page.
                const hub = chosen ?? skyHub(scene.stars, scene.neighbours);
                const group = hub ? hubGroup(hub, scene.neighbours) : [];
                const atStars = hub && groupFrame(hub, group, "stars", fit, size);
                const there = atStars && Math.hypot(c.x - atStars.x, c.y - atStars.y) < 1 && Math.abs(c.s - atStars.s) < 1e-3;
                if (hub && (chosen || there || Math.hypot(c.x, c.y) <= SKY.R0 + 400)) {
                  const at = groupFrame(hub, group, l, fit, size);
                  return flyTo(at.x, at.y, at.s);
                }
                const target = scene.stars.reduce<SkyStar | undefined>((a, s) => (!a || Math.hypot(s.x - c.x, s.y - c.y) < Math.hypot(a.x - c.x, a.y - c.y) ? s : a), undefined);
                flyTo(target?.x ?? c.x, target?.y ?? c.y, levelScale(l, fit));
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
                onClick={(e) => (clickOpens(e) ? openNewTab(it.path) : select(it.path))}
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
