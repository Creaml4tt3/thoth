/**
 * The Board (ADR-0056): pages as sticky notes, links as string between them, on a paper desk that pans and zooms.
 *
 * - Notes are real buttons on one plane `div` moved by `transform: translate() scale()`; strings are one SVG of quadratic
 *   paths under them. A note's `x`/`y` is its top-left corner in board units (JSON Canvas's convention); the Overview's
 *   centres are only shifted by half a note, which nothing on the board can see.
 * - Click selects (its strings turn Moon), double-click or Enter opens, Cmd/Ctrl+click opens a new tab, a click on a faded
 *   suggestion pins it. Drag a note to move it (it lifts, then wobbles once unless reduced motion is on); arrow keys move
 *   the selected one 8 px (Shift: 40). Without `actions.move` (the Overview) a move lasts for the session only.
 * - Drag the paper or scroll to pan; Ctrl/Cmd+scroll or pinch zooms around the pointer; + / - / 0 on the board.
 * - With `actions.drawLink`, dragging from a note's pin pulls a string to the pointer; dropped on another note, the top one
 *   the screen shows there (a card or toast over it blocks it), it links the two (the source page gets one link line) and
 *   snaps taut; on its own note nothing happens; anywhere else it says "Nothing to link here". "Link to…" in the note's
 *   menu does the same from the keyboard, in a picker beside the note. The outcome is announced.
 * - Below 40 % the notes are coloured squares in one SVG and no note is a button; above it only notes in view are.
 * - Every note and every List row has a "…" button that opens the same menu as a right-click or Shift+F10. It stays
 *   28 px on screen at any zoom and is gone below 50 %, where it would cover the note (the keys and right-click stay).
 * - The bar on top holds what the caller puts there (`bar`: the tab's switcher and filters) and the List view toggle;
 *   the status sits bottom left of the canvas and the zoom controls bottom right.
 *   The List view shows every note and its links as a plain list, so keyboard and screen-reader users always reach them.
 * - `extras` (Obsidian's text and link cards, groups, other files) are drawn plainly under the notes, read-only and out of
 *   the Tab order; the List view names them under "Also on this board".
 * - `memories` (the Overview's Memory layer, spec 2026-11-25 §3): memory cards are notes to everything above (select,
 *   open, move for the session, strings, squares), drawn smaller and centred in a note's place so strings meet them in
 *   the middle. Dotted strings are mentions; the card's menu and the List view offer Link for each. Agent badges filter;
 *   topic areas with enough memories glow with a "Turn into a page" button.
 */
import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type MouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { dirname } from "@thoth/domain";
import { ContextMenu, shellRoot, type MenuItem } from "../order/ContextMenu.tsx";
import { useStrings } from "../strings/index.ts";
import type { OpenOptions } from "../tabs/model.ts";
import { clickOpens } from "../tabs/open-keys.ts";
import { motionOff } from "../ui/presence.ts";
import { Icon } from "../ui/Icon.tsx";
import { placeBeside } from "../ui/place.ts";
import { tip } from "../ui/Tooltip.tsx";
import type { BoardExtra, BoardNote, BoardString } from "./model.ts";
import { agentMarks, OTHERS, type AgentBadge, type MemoryCard, type MentionString, type TopicArea } from "./memory-model.ts";

/** The Memory layer, as `memoryLayer` gives it plus what the Board does with it. */
export interface MemoryLayerProps {
  cards: MemoryCard[];
  /** Real strings between memories and pages. */
  links: BoardString[];
  dotted: MentionString[];
  badges: AgentBadge[];
  areas: TopicArea[];
  /** The badge filtered on, or null. */
  agent: string | null;
  onAgent(agent: string | null): void;
  onLink(mention: MentionString): void;
  onTurnIntoPage(area: string): void;
  /** Memories an agent saved while the Board was open: they fly in (the first 3) or are highlighted still. */
  fresh?: ReadonlySet<string>;
  /** Memories an agent forgot: drawn fading out for a moment, then gone. */
  fading?: ReadonlySet<string>;
}

/** A small tilt per note, from its path, so a board looks pinned by hand and stays the same on every visit. */
const tilt = (path: string) => `${((Array.from(path).reduce((a, c) => a + c.codePointAt(0)!, 0) % 7) - 3) * 0.2}deg`;

/** Paper by kind, from the notes' own colours. */
export const KIND_COLOR = { profile: "purple", preference: "blue", work: "orange", people: "green", reference: "gray", note: "yellow" } as const;

export interface BoardActions {
  open(path: string, options?: OpenOptions): void;
  /** Absent in the Overview: its positions are not saved. `join`: a held arrow key's repeat, part of the last move's undo step. */
  move?(path: string, x: number, y: number, join?: boolean): void;
  pin?(path: string): void;
  unpin?(path: string): void;
  /** Drawing string from one note to another adds a link line to the first page (absent: the pin only decorates). */
  drawLink?(from: string, to: string): Promise<"linked" | "changed" | "gone">;
  /** Shows the page in the sidebar tree. */
  reveal?(path: string): void;
  undo?(): void;
  redo?(): void;
}

/** What a board keeps across remounts (another tab, another board and back): its pan and zoom, selection and List view. */
export interface BoardKeep {
  view?: { x: number; y: number; z: number };
  /** The Sky's camera and selection (SkyView). */
  sky?: { x: number; y: number; s: number; selected: string | null };
  selected?: string | null;
  list?: boolean;
}

export const NOTE_W = 160;
export const NOTE_H = 120;
const MIN_ZOOM = 0.1;
const MAX_ZOOM = 2;
const STEP = 1.25;
const SQUARES_BELOW = 0.4;
/** Below this zoom a note has no "…" button: right-click and Shift+F10 still open its menu. */
const MORE_FROM = 0.5;
/** The "…" button's top-right corner sits this far inside the note's, in board units. */
const MORE_INSET = 6;
const DRAG_PX = 4;
const WOBBLE_MS = 300;
/** The status is emptied this long before an outcome is written, so the same words twice are announced twice. */
const ANNOUNCE_MS = 100;
const FIT_PAD = 48;
const FOCUS_MARGIN = 16;
/** A memory card (120×80) sits centred in a note's place, so strings meet it in the middle. */
const MEMORY_INSET_X = 20;
const MEMORY_INSET_Y = 20;
/** Room around a glowing topic area's cards. */
const AREA_PAD = 24;
/** Memory cards that fly in at once; more are highlighted still. */
const MAX_FLYING = 3;
/** jsdom and a region not laid out yet measure 0×0. */
const FALLBACK = { w: 1200, h: 800 };

type View = { x: number; y: number; z: number };
type Point = { x: number; y: number };

const clampZoom = (z: number) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, z));

/** Zoom to `z` keeping the board point under the screen point (px, py) where it is. */
function zoomAt(v: View, z: number, px: number, py: number): View {
  const nz = clampZoom(z);
  return { z: nz, x: px - ((px - v.x) * nz) / v.z, y: py - ((py - v.y) * nz) / v.z };
}

/** Every note in view, never above 100 %. */
function fit(points: readonly Point[], w: number, h: number): View {
  if (!points.length) return { x: 0, y: 0, z: 1 };
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [x0, y0] = [Math.min(...xs), Math.min(...ys)];
  const [bw, bh] = [Math.max(...xs) + NOTE_W - x0, Math.max(...ys) + NOTE_H - y0];
  const z = clampZoom(Math.min(1, (w - 2 * FIT_PAD) / bw, (h - 2 * FIT_PAD) / bh));
  return { z, x: (w - bw * z) / 2 - x0 * z, y: (h - bh * z) / 2 - y0 * z };
}

/** Fitted when every note is still readable; otherwise 100 % at the notes' top-left, so the first note in Tab order shows. */
function opening(points: readonly Point[], w: number, h: number): View {
  const fitted = fit(points, w, h);
  if (fitted.z >= SQUARES_BELOW) return fitted;
  // The first note in Tab order (top row first), not the corner of the notes' box: in a round layout that is empty.
  const first = points.reduce((a, b) => (b.y < a.y || (b.y === a.y && b.x < a.x) ? b : a));
  return { z: 1, x: FIT_PAD - first.x, y: FIT_PAD - first.y };
}

/** A string from centre to centre, sagging a little under its own weight. */
function stringPath(a: Point, b: Point): string {
  const [ax, ay, bx, by] = [a.x + NOTE_W / 2, a.y + NOTE_H / 2, b.x + NOTE_W / 2, b.y + NOTE_H / 2];
  const sag = Math.min(60, Math.hypot(bx - ax, by - ay) * 0.12);
  return `M${ax} ${ay}Q${(ax + bx) / 2} ${(ay + by) / 2 + sag} ${bx} ${by}`;
}

const isMenuKey = (e: KeyboardEvent) => e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey);

/** Every press in progress, so `cancelPresses` can end them. */
const presses = new Set<() => void>();
/** Ends every drag, pan and string pull in progress as cancelled: the caller is leaving (a space or screen switch). */
export function cancelPresses() {
  for (const cancel of [...presses]) cancel();
}

/**
 * Follows one press until it ends. `released` is true only for a real pointerup: pointercancel, a lost capture, Esc,
 * the window hidden or left, and the returned cancel (the board going away mid-drag) end it with `released` false.
 */
/** `onUp` gets the release event itself (a pointerup or pointercancel) when there is one, so the caller reads where it let go. */
export function track(start: ReactPointerEvent, onMove: (dx: number, dy: number) => void, onUp: (moved: boolean, released: boolean, up?: PointerEvent) => void): () => void {
  const el = start.currentTarget as Element;
  el.setPointerCapture?.(start.pointerId);
  let moved = false;
  let ended = false;
  const move = (e: PointerEvent) => {
    const [dx, dy] = [e.clientX - start.clientX, e.clientY - start.clientY];
    if (!moved && Math.hypot(dx, dy) < DRAG_PX) return;
    moved = true;
    onMove(dx, dy);
  };
  const end = (released: boolean, at?: PointerEvent) => {
    if (ended) return;
    ended = true;
    presses.delete(cancel);
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    el.removeEventListener("lostpointercapture", up);
    window.removeEventListener("keydown", esc, true);
    window.removeEventListener("blur", cancel);
    document.removeEventListener("visibilitychange", hidden);
    onUp(moved, released, at);
  };
  const up = (e: Event) => end(e.type === "pointerup", e.type === "lostpointercapture" ? undefined : (e as PointerEvent));
  const cancel = () => end(false);
  const hidden = () => document.hidden && cancel();
  const esc = (e: globalThis.KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation(); // Esc here ends the drag only; it does not also clear the selection
    cancel();
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
  el.addEventListener("lostpointercapture", up);
  window.addEventListener("keydown", esc, true);
  window.addEventListener("blur", cancel);
  document.addEventListener("visibilitychange", hidden);
  presses.add(cancel);
  return cancel;
}

export function BoardView({
  label,
  notes: pageNotes,
  strings: pageStrings,
  actions,
  extras = [],
  memories,
  bar,
  empty,
  keep,
  list: controlledList,
  listToggle: switchView,
}: {
  label: string;
  notes: BoardNote[];
  strings: BoardString[];
  actions: BoardActions;
  extras?: BoardExtra[];
  memories?: MemoryLayerProps | undefined;
  /** The caller's part of the top bar (the tab's switcher, filters and Add note), before the List view toggle. */
  bar?: ReactNode;
  /** Said on the board when it has no notes. */
  empty?: string | undefined;
  /** Read on mount and kept up to date: the caller holds it per board, so a remount shows the board as it was. */
  keep?: BoardKeep | undefined;
  /** Set by a caller that switches the List view itself (the Overview's Sky / Notes / List): it then shows `listToggle` instead of the toggle. */
  list?: boolean | undefined;
  listToggle?: ReactNode;
}) {
  const t = useStrings().board;
  const tm = t.memory;
  const cards = memories?.cards;
  // A memory card is a note to everything that moves, selects or strings notes; `memoryOf` says which notes are cards.
  const memoryOf = useMemo(() => new Map((cards ?? []).map((c) => [c.path, c])), [cards]);
  const notes = useMemo(
    () => (cards?.length ? [...pageNotes, ...cards.map((c): BoardNote => ({ path: c.path, title: c.title, excerpt: "", tags: [], color: null, x: c.x, y: c.y, state: "free", links: 0 }))] : pageNotes),
    [pageNotes, cards],
  );
  const memoryLinks = memories?.links;
  const strings = useMemo(() => (memoryLinks?.length ? [...pageStrings, ...memoryLinks] : pageStrings), [pageStrings, memoryLinks]);
  const [hoverAgent, setHoverAgent] = useState<string | null>(null);
  const badgeOf = (name: string | null) => (name === null ? undefined : memories?.badges.find((b) => b.name === name));
  const shownAgents = badgeOf(hoverAgent ?? memories?.agent ?? null)?.agents;
  const dimmed = (path: string) => shownAgents !== undefined && !shownAgents.includes(memoryOf.get(path)?.agent ?? "");
  // At most 3 cards fly in at once (the first in Tab order); the rest are highlighted still. Reduced motion: CSS stills them.
  const flying = useMemo(() => {
    const fresh = memories?.fresh;
    if (!fresh?.size) return new Set<string>();
    return new Set((cards ?? []).filter((c) => fresh.has(c.path)).sort((a, b) => a.y - b.y || a.x - b.x).slice(0, MAX_FLYING).map((c) => c.path));
  }, [memories?.fresh, cards]);
  const help = useId();
  const region = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState(FALLBACK);
  const [view, setView] = useState<View>(() => keep?.view ?? { x: 0, y: 0, z: 1 });
  const [selected, setSelected] = useState<string | null>(() => keep?.selected ?? null);
  const [ownList, setList] = useState(() => keep?.list ?? false);
  const list = controlledList ?? ownList;
  /** The open note menu, and the element it opened from; `more`: opened from the note's "…" button, which gets focus back. */
  const [menu, setMenu] = useState<{ path: string; at: Point; from: HTMLElement; more?: boolean } | null>(null);
  /** A press on a "…" whose menu was open: that press closed it, so its click must not open it again. */
  const moreWasOpen = useRef(false);
  const root = useRef<HTMLDivElement>(null);
  // Session positions: a move shows at once; it gives way when the note's own position changes (saved, undone, re-laid out).
  const [moved, setMoved] = useState<ReadonlyMap<string, Point & { from: Point }>>(new Map());
  const [drag, setDrag] = useState<{ path: string } & Point | null>(null);
  const [wobble, setWobble] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const dragged = useRef(false);
  /** The next focus on a note came from a pointer: no pan to show it (it is under the pointer, and a pan would jump the drag). */
  const pointerFocus = useRef(false);
  /** A keyboard move: keep focus on this note once it is drawn at its new place. */
  const refocus = useRef<string | null>(null);
  const fitted = useRef(keep?.view !== undefined);
  const listToggle = useRef<HTMLButtonElement>(null);
  const wobbleTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** A string being pulled from a pin, in board units. */
  const [draft, setDraft] = useState<{ from: Point; to: Point } | null>(null);
  const [snap, setSnap] = useState<{ from: string; to: string } | null>(null);
  const snapTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [status, setStatus] = useState("");
  const statusTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** "Link to…" is open for this note, anchored to what its menu opened from. */
  const [linkFrom, setLinkFrom] = useState<{ path: string; anchor: HTMLElement } | null>(null);
  // The view is kept only once fitted: a board left before its notes arrived still fits when it comes back.
  useEffect(() => {
    if (!keep) return;
    if (fitted.current) keep.view = view;
    keep.selected = selected;
    keep.list = ownList;
  });

  const at = (n: BoardNote): Point => {
    if (drag?.path === n.path) return drag;
    const m = moved.get(n.path);
    return m && m.from.x === n.x && m.from.y === n.y ? m : n;
  };
  const byPath = new Map(notes.map((n) => [n.path, n]));

  const measure = () => {
    const r = region.current?.getBoundingClientRect();
    return r && r.width && r.height ? { w: r.width, h: r.height } : FALLBACK;
  };
  // Measure the board while it is shown (the List view replaces it).
  useLayoutEffect(() => {
    const el = region.current;
    if (!el) return;
    setSize(measure());
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setSize(measure()));
    ro.observe(el);
    return () => ro.disconnect();
  }, [list]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fit once, when the board first shows notes (they may arrive after mount); later pan and zoom are the user's.
  useLayoutEffect(() => {
    if (fitted.current || !notes.length || !region.current) return;
    fitted.current = true;
    const { w, h } = measure();
    setView(opening(notes.map(at), w, h));
  }); // eslint-disable-line react-hooks/exhaustive-deps

  // A keyboard move redraws the note; if the browser dropped its focus on the way, give it back.
  useLayoutEffect(() => {
    const path = refocus.current;
    refocus.current = null;
    if (path && (document.activeElement as HTMLElement | null)?.dataset?.path !== path) focusNote(path);
  }, [moved]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => [wobbleTimer, snapTimer, statusTimer].forEach((timer) => clearTimeout(timer.current)), []);
  /** Ends the press in progress as cancelled: a board that goes away mid-drag (another tab, another board) moves nothing. */
  const endPress = useRef<() => void>(undefined);
  /** The note an arrow key is held on: its repeats join one undo step, which a keyup closes. */
  const held = useRef<string | null>(null);
  useEffect(() => () => endPress.current?.(), []);

  // A session move is dropped for good once the note's own position has changed (the board took the move): a later
  // return to the old place (undo, a failed save read again) must show there, not revive the old move.
  useEffect(() => {
    setMoved((m) => {
      // A note not shown now (an Overview filter hides it) keeps its move for when it comes back.
      const keep = [...m].filter(([path, v]) => {
        const n = notes.find((o) => o.path === path);
        return n === undefined || (n.x === v.from.x && n.y === v.from.y);
      });
      return keep.length === m.size ? m : new Map(keep);
    });
  }, [notes]);

  // Zooming out to squares removes the focused note button: keep focus on the board instead of losing it to the page.
  const squares = !list && view.z < SQUARES_BELOW;
  // Below 50 % the "…" buttons go: one that had focus gives it to its note.
  const small = !list && view.z < MORE_FROM;
  useEffect(() => {
    if (document.activeElement !== document.body || !(squares || small)) return;
    if (!squares && focused !== null) focusNote(focused);
    if (document.activeElement === document.body) region.current?.focus();
  }, [squares, small]); // eslint-disable-line react-hooks/exhaustive-deps
  // A note or memory that goes while focused (forgotten, deleted, filtered out) leaves focus on the board, not the page.
  useEffect(() => {
    if (document.activeElement === document.body && focused !== null && !notes.some((n) => n.path === focused)) {
      setFocused(null);
      region.current?.focus();
    }
  }, [notes, focused]);

  // Wheel needs a non-passive listener so Ctrl/Cmd+scroll zooms the board, not the window.
  useEffect(() => {
    const el = region.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const r = el.getBoundingClientRect();
        setView((v) => zoomAt(v, v.z * Math.exp(-e.deltaY * 0.01), e.clientX - r.left, e.clientY - r.top));
      } else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [list]);

  const zoomBy = (factor: number | null) => setView((v) => zoomAt(v, factor === null ? 1 : v.z * factor, size.w / 2, size.h / 2));
  const zoomFit = () => setView(fit(notes.map(at), size.w, size.h));

  const place = (path: string, p: Point, join = false) => {
    const n = byPath.get(path);
    if (!n) return;
    const x = Math.round(p.x);
    const y = Math.round(p.y);
    setMoved((m) => new Map(m).set(path, { x, y, from: { x: n.x, y: n.y } }));
    actions.move?.(path, x, y, join);
  };

  const focusNote = (path: string) => {
    for (const el of region.current?.querySelectorAll<HTMLElement>("[data-path]") ?? []) if (el.dataset.path === path) el.focus();
  };
  const focusMore = (path: string) => {
    for (const el of root.current?.querySelectorAll<HTMLElement>("[data-more]") ?? []) if (el.dataset.more === path) return void el.focus();
    focusNote(path); // zoomed below 50 % meanwhile: the note itself
  };
  /** Opens the note's menu under `el` (the note or its "…"), as the keys and right-click do. */
  const openMenu = (n: BoardNote, el: HTMLElement, more = false) => {
    const r = el.getBoundingClientRect();
    setSelected(n.path);
    setMenu({ path: n.path, at: more ? { x: r.left, y: r.bottom } : { x: r.left + 16, y: r.bottom }, from: el, ...(more ? { more } : {}) });
  };
  const onNoteContextMenu = (e: MouseEvent<HTMLElement>, n: BoardNote) => {
    e.preventDefault();
    setSelected(n.path);
    setMenu({ path: n.path, at: { x: e.clientX, y: e.clientY }, from: e.currentTarget });
  };
  /** The "…" of a note or List row: a press never reaches the paper (no pan, no drag) and never pans to show it. */
  const moreButton = (n: BoardNote, style?: CSSProperties) => (
    <button
      type="button"
      className="icon-btn board-more"
      data-more={n.path}
      aria-label={t.menu(n.title)}
      aria-haspopup="menu"
      aria-expanded={menu?.path === n.path}
      style={style}
      onPointerDown={(e) => {
        e.stopPropagation();
        pointerFocus.current = true;
        moreWasOpen.current = menu?.path === n.path;
      }}
      onClick={(e) => {
        pointerFocus.current = false;
        if (moreWasOpen.current) return void (moreWasOpen.current = false);
        openMenu(n, e.currentTarget, true);
      }}
      onKeyDown={(e) => {
        if (!isMenuKey(e)) return;
        e.preventDefault();
        e.stopPropagation();
        openMenu(n, e.currentTarget, true);
      }}
      onFocus={() => (list ? undefined : onNoteFocus(n))}
      onBlur={() => setFocused((f) => (f === n.path ? null : f))}
    >
      <Icon name="more" />
    </button>
  );

  const onBoardKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey || e.key.toLowerCase() !== "z") return;
    if (e.target instanceof HTMLElement && (e.target.isContentEditable || e.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"])'))) return;
    e.preventDefault();
    (e.shiftKey ? actions.redo : actions.undo)?.();
  };

  const onRegionKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.key === "Escape" && selected !== null) setSelected(null);
    else if (e.key === "+" || e.key === "=") zoomBy(STEP);
    else if (e.key === "-" || e.key === "_") zoomBy(1 / STEP);
    else if (e.key === "0") zoomBy(null);
    else return;
    e.preventDefault();
  };

  const onPaperDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const start = view;
    endPress.current = track(e, (dx, dy) => setView({ ...start, x: start.x + dx, y: start.y + dy }), (moved) => moved || setSelected(null));
  };

  const announce = (text: string) => {
    clearTimeout(statusTimer.current);
    setStatus("");
    statusTimer.current = setTimeout(() => setStatus(text), ANNOUNCE_MS);
  };

  /** Links `from` to `to`; a drawn string (`snap`) snaps taut once the link is written, unless reduced motion is on. */
  const link = (from: string, to: string, snap = false) => {
    void actions.drawLink?.(from, to).then(
      (outcome) => {
        announce({ linked: t.linked, changed: t.linkChanged, gone: t.linkGone }[outcome]);
        if (outcome !== "linked" || !snap || motionOff()) return;
        clearTimeout(snapTimer.current);
        setSnap({ from, to });
        snapTimer.current = setTimeout(() => setSnap(null), WOBBLE_MS);
      },
      (error: unknown) => {
        console.error(error);
        announce(t.linkFailed);
      },
    );
  };

  /**
   * Pulls a string from the note's pin. Dropped, it links to the note on top under the pointer as the screen shows it, so
   * a card or toast over a note blocks it; dropped on its own note it does nothing; anywhere else it says so.
   */
  const onPinDown = (e: ReactPointerEvent<HTMLButtonElement>, n: BoardNote) => {
    const p = at(n);
    const from = { x: p.x + NOTE_W / 2, y: p.y };
    const z = view.z;
    const [sx, sy] = [e.clientX, e.clientY];
    let to = from;
    let pointer = { x: sx, y: sy };
    endPress.current = track(
      e,
      (dx, dy) => {
        to = { x: from.x + dx / z, y: from.y + dy / z };
        pointer = { x: sx + dx, y: sy + dy };
        setDraft({ from, to });
      },
      (wasMoved, released) => {
        setDraft(null);
        if (!wasMoved) return;
        dragged.current = true;
        if (!released) return;
        // Only here, once per drop: never on each pointermove (a board of thousands of notes).
        const hit = document.elementFromPoint?.(pointer.x, pointer.y)?.closest<HTMLElement>(".board-note[data-path]");
        const target = hit && region.current?.contains(hit) ? byPath.get(hit.dataset.path!) : undefined;
        if (target?.path === n.path) return;
        if (target && target.state !== "missing") link(n.path, target.path, true);
        else announce(t.nothingToLink);
      },
    );
  };

  const onNoteDown = (e: ReactPointerEvent<HTMLButtonElement>, n: BoardNote) => {
    e.stopPropagation();
    dragged.current = false;
    pointerFocus.current = true;
    if (e.button !== 0) return;
    if (actions.drawLink && n.state !== "missing" && (e.target as Element).closest?.(".board-pin")) return onPinDown(e, n);
    const from = at(n);
    const z = view.z;
    let last = from;
    endPress.current = track(
      e,
      (dx, dy) => {
        last = { x: from.x + dx / z, y: from.y + dy / z };
        setDrag({ path: n.path, ...last });
      },
      (wasMoved, released) => {
        if (!wasMoved) return;
        dragged.current = true;
        setDrag(null);
        if (!released) return; // a cancelled drag puts the note back
        place(n.path, last);
        if (motionOff()) return;
        clearTimeout(wobbleTimer.current);
        setWobble(n.path);
        wobbleTimer.current = setTimeout(() => setWobble(null), WOBBLE_MS);
      },
    );
  };

  const onNoteClick = (e: MouseEvent, n: BoardNote) => {
    pointerFocus.current = false; // Safari does not focus a clicked button: never let the flag outlive the click
    if (dragged.current) return void (dragged.current = false);
    const newTab = clickOpens(e);
    if (newTab) return void (n.state !== "missing" && actions.open(n.path, newTab));
    if (n.state === "suggested" && actions.pin && e.detail <= 1) actions.pin(n.path); // the second click of a double-click opens
    setSelected(n.path);
  };

  /** Keyboard focus on a note pans just enough to show all of it, with a margin (WCAG 2.4.11). */
  const onNoteFocus = (n: BoardNote) => {
    setFocused(n.path);
    if (pointerFocus.current) return void (pointerFocus.current = false);
    const p = at(n);
    setView((v) => {
      const shift = (start: number, length: number, room: number) =>
        start < FOCUS_MARGIN ? FOCUS_MARGIN - start : start + length > room - FOCUS_MARGIN ? Math.max(FOCUS_MARGIN - start, room - FOCUS_MARGIN - start - length) : 0;
      const dx = shift(v.x + p.x * v.z, NOTE_W * v.z, size.w);
      const dy = shift(v.y + p.y * v.z, NOTE_H * v.z, size.h);
      return dx || dy ? { ...v, x: v.x + dx, y: v.y + dy } : v;
    });
  };

  const onNoteKeyDown = (e: KeyboardEvent<HTMLButtonElement>, n: BoardNote) => {
    if (isMenuKey(e)) {
      e.preventDefault();
      e.stopPropagation();
      openMenu(n, e.currentTarget);
      return;
    }
    if (e.key === "Enter" && !e.altKey && !e.shiftKey) {
      e.preventDefault(); // not a click: Enter opens, Space selects
      if (n.state !== "missing") actions.open(n.path, ...(e.metaKey || e.ctrlKey ? [{ newTab: true }] : []));
      return;
    }
    const arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (!arrow || selected !== n.path || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const step = e.shiftKey ? 40 : 8;
    const p = at(n);
    refocus.current = n.path;
    const join = e.repeat && held.current === n.path;
    held.current = n.path;
    place(n.path, { x: p.x + arrow[0]! * step, y: p.y + arrow[1]! * step }, join);
  };

  const menuItems = (n: BoardNote): MenuItem[] => {
    const gone = n.state === "missing";
    const items: MenuItem[] = [
      { id: "open", label: t.open, disabled: gone, onSelect: () => actions.open(n.path) },
      { id: "open-tab", label: t.openNewTab, disabled: gone, onSelect: () => actions.open(n.path, { newTab: true }) },
    ];
    if (actions.drawLink && !gone)
      items.push({ id: "link", label: t.linkTo, onSelect: () => menu && setLinkFrom({ path: n.path, anchor: menu.from }) });
    for (const d of memories && memoryOf.has(n.path) ? memories.dotted.filter((m) => m.from === n.path) : [])
      items.push({ id: `mention:${d.to}`, label: tm.linkMention(byPath.get(d.to)?.title ?? d.name), onSelect: () => memories!.onLink(d) });
    const { unpin, reveal } = actions;
    if (unpin && (n.state === "pinned" || gone))
      items.push({ id: "unpin", label: t.unpin, separator: true, onSelect: () => {
        unpin(n.path);
        announce(t.removed(n.title));
        // The note may be gone, even the last one: focus stays on the board, where Cmd/Ctrl+Z brings it back.
        (region.current ?? listToggle.current)?.focus();
      } });
    if (reveal && !gone) items.push({ id: "reveal", label: t.reveal, onSelect: () => reveal(n.path) });
    return items;
  };

  // Reading order: top to bottom, then left to right, by the stored positions only. A live drag or arrow move must not
  // reorder the DOM: React would move the focused button, and Chromium blurs a moved element.
  const ordered = [...notes].sort((a, b) => a.y - b.y || a.x - b.x);
  const kindWord = (c: MemoryCard) => tm.kind[c.kind];
  const marks = useMemo(() => agentMarks([...new Set([...(memories?.badges ?? []).flatMap((b) => [b.name, ...b.agents]), ...(cards ?? []).map((c) => c.agent)])]), [memories?.badges, cards]);
  const mark = (name: string) => (name === OTHERS ? [...tm.others][0]!.toLocaleUpperCase() : (marks.get(name) ?? [...name][0]!.toLocaleUpperCase()));
  const cardLabel = (c: MemoryCard) => tm.cardLabel(kindWord(c), c.title, c.agent, c.ageDays, c.stale, c.past);
  const agentButtons = memories && memories.badges.length > 0 && (
    <div className="board-agents" role="group" aria-label={tm.allAgents}>
      {memories.badges.map((b) => (
        <button
          key={b.name}
          type="button"
          className="board-agent"
          aria-pressed={memories.agent === b.name}
          aria-label={tm.showAgent(b.name === "Others" ? tm.others : b.name)}
          {...tip(tm.badge(b.name === "Others" ? tm.others : b.name, b.count))}
          onClick={() => memories.onAgent(memories.agent === b.name ? null : b.name)}
          onPointerEnter={() => setHoverAgent(b.name)}
          onPointerLeave={() => setHoverAgent(null)}
          onFocus={() => setHoverAgent(b.name)}
          onBlur={() => setHoverAgent(null)}
        >
          <span aria-hidden="true" data-text={mark(b.name)} />
          <span className="board-agent-count" aria-hidden="true" data-text={b.count} />
        </button>
      ))}
    </div>
  );
  const areaButton = (a: TopicArea) => (
    <button type="button" className="board-tool" aria-label={tm.turnIntoPageOf(a.area)} onClick={() => memories?.onTurnIntoPage(a.area)}>
      {tm.turnIntoPage}
    </button>
  );
  const neighbours = useMemo(() => {
    const map = new Map<string, string[]>();
    const add = (a: string, b: string) => (map.get(a) ?? map.set(a, []).get(a)!).push(b);
    for (const s of strings) (add(s.from, s.to), add(s.to, s.from));
    return map;
  }, [strings]);
  const linked = (path: string) => neighbours.get(path) ?? [];
  // One short line each: a text card's first line, a link's URL, a group's label, a file's name.
  const listedExtras = extras.flatMap((x) => {
    const text = Array.from(x.text.trim().split("\n")[0]!).slice(0, 140).join("");
    return text ? [{ id: x.id, text }] : [];
  });

  // The top bar: the caller's switcher and filters, the agent badges, then the List view toggle at the end.
  const toolbar = (
    <div className="board-bar">
      {bar}
      {!list && agentButtons}
      <span className="board-grow" />
      {controlledList === undefined ? (
        <button ref={listToggle} type="button" className="btn btn-sm board-chip" aria-pressed={list} onClick={() => setList(!list)}>
          {t.listView}
        </button>
      ) : (
        switchView
      )}
    </div>
  );
  // Bottom left of the canvas (above the List): what just happened, else how to use the board.
  const hint = (
    <div className="board-hint">
      <span className="board-status" role="status">{status}</span>
      {!status && <span aria-hidden="true">{t.hint(!!actions.drawLink)}</span>}
    </div>
  );
  const emptyNote = empty && <p className="board-empty">{empty}</p>;
  const menuNote = menu && byPath.get(menu.path);
  const linkNote = linkFrom !== null ? byPath.get(linkFrom.path) : undefined;
  /** Back to the note or "…" that "Link to…" opened from, or the note itself once that is gone (zoomed, List view). */
  const backFromLink = () => {
    if (!linkFrom) return;
    if (linkFrom.anchor.isConnected) linkFrom.anchor.focus();
    else focusNote(linkFrom.path);
  };
  const popups = (
    <>
      {menu && menuNote && (
        <ContextMenu
          label={t.menu(menuNote.title)}
          at={menu.at}
          items={menuItems(menuNote)}
          onClose={(restore) => {
            const { path, more } = menu;
            setMenu(null);
            if (restore) (more ? focusMore : focusNote)(path);
          }}
        />
      )}
      {linkNote && linkFrom && (
        <NotePicker
          title={t.linkToTitle(linkNote.title)}
          anchor={linkFrom.anchor}
          filterLabel={t.linkFilter}
          listLabel={t.linkFilter}
          none={t.linkNone}
          notes={notes.filter((o) => o.path !== linkNote.path && o.state !== "missing" && !memoryOf.has(o.path))}
          onChoose={(to) => {
            backFromLink();
            setLinkFrom(null);
            link(linkNote.path, to);
          }}
          onClose={(restore) => {
            if (restore) backFromLink();
            setLinkFrom(null);
          }}
        />
      )}
    </>
  );

  if (list) {
    return (
      <div ref={root} className="board" onKeyDown={onBoardKeyDown}>
        {toolbar}
        {hint}
        {emptyNote}
        <ul className="board-list" aria-label={label}>
          {ordered.filter((n) => !memoryOf.has(n.path)).map((n) => {
            const links = linked(n.path).map((p) => byPath.get(p)?.title ?? p);
            return (
              <li key={n.path}>
                <button
                  type="button"
                  className="board-list-open"
                  disabled={n.state === "missing"}
                  onClick={(e) => actions.open(n.path, ...(clickOpens(e) ? [{ newTab: true }] : []))}
                  onKeyDown={(e) => {
                    if (!isMenuKey(e)) return;
                    e.preventDefault();
                    openMenu(n, e.currentTarget);
                  }}
                  onContextMenu={(e) => onNoteContextMenu(e, n)}
                >
                  {n.title}
                </button>
                {moreButton(n)}
                {n.state === "missing" && <span className="board-list-state"> {t.missing}</span>}
                {n.state === "suggested" && <span className="board-list-state"> {t.suggested}</span>}
                {n.state === "suggested" && actions.pin && (
                  <button type="button" className="board-tool" onClick={() => actions.pin?.(n.path)}>
                    {t.pin}
                  </button>
                )}
                {links.length > 0 && (
                  <ul aria-label={t.linksOf(n.title)}>
                    {links.map((title, i) => <li key={i}>{title}</li>)}
                  </ul>
                )}
              </li>
            );
          })}
        </ul>
        {memories && memories.cards.length > 0 && (
          <div className="board-list-memories">
            <p id={`${help}-memories`} className="board-list-heading">{tm.group}</p>
            {agentButtons}
            {memories.areas.map((a) => (
              <p key={a.area} className="board-list-area">
                {tm.area(a.area, a.count)} {areaButton(a)}
              </p>
            ))}
            {(Object.keys(KIND_COLOR) as MemoryCard["kind"][]).map((kind) => {
              // The chosen agent only, never a hovered one: a hover would reflow the list under the pointer.
              const chosen = badgeOf(memories.agent)?.agents;
              const ofKind = memories.cards.filter((c) => c.kind === kind && (!chosen || chosen.includes(c.agent)));
              if (!ofKind.length) return null;
              return (
                <ul key={kind} className="board-list" aria-label={tm.groupOf(tm.kind[kind])}>
                  {ofKind.map((c) => {
                    const found = memories.dotted.filter((d) => d.from === c.path);
                    return (
                      <li key={c.path}>
                        <button type="button" className="board-list-open" onClick={(e) => actions.open(c.path, ...(clickOpens(e) ? [{ newTab: true }] : []))}>
                          {c.title}
                        </button>
                        <span className="board-list-state"> {cardLabel(c).slice(cardLabel(c).indexOf(", ") + 2)}</span>
                        {found.length > 0 && (
                          <ul aria-label={tm.mentionsOf(c.title)}>
                            {found.map((d) => (
                              <li key={d.to}>
                                {byPath.get(d.to)?.title ?? d.name}
                                <button type="button" className="board-tool" onClick={() => memories.onLink(d)}>
                                  {tm.linkMention(byPath.get(d.to)?.title ?? d.name)}
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              );
            })}
          </div>
        )}
        {listedExtras.length > 0 && (
          <div className="board-list-extras">
            <p id={`${help}-extras`} className="board-list-heading">{t.alsoOnBoard}</p>
            <ul aria-labelledby={`${help}-extras`}>
              {listedExtras.map((x) => <li key={x.id}>{x.text}</li>)}
            </ul>
          </div>
        )}
        {popups}
      </div>
    );
  }

  // Notes in view, with a margin of one note so a pan does not show them popping in.
  const [vx0, vy0] = [-view.x / view.z - NOTE_W, -view.y / view.z - NOTE_H];
  const [vx1, vy1] = [(size.w - view.x) / view.z + NOTE_W, (size.h - view.y) / view.z + NOTE_H];
  const inView = (p: Point, w = NOTE_W, h = NOTE_H) => p.x + w >= vx0 && p.x <= vx1 && p.y + h >= vy0 && p.y <= vy1;
  const paper = (n: BoardNote) => `var(--thoth-note-${n.color ?? "cream"}, var(--thoth-note-cream))`;
  const snapA = snap && byPath.get(snap.from);
  const snapB = snap && byPath.get(snap.to);
  // The "…" keeps its 28 px on screen: CSS scales it by 1 / zoom around its top-right corner, set here in board units.
  const moreAt = (p: Point): CSSProperties => ({ left: p.x + NOTE_W - MORE_INSET, top: p.y + MORE_INSET });

  return (
    <div ref={root} className="board" onKeyDown={onBoardKeyDown}>
      {toolbar}
      <div className="board-stage">
        <div
          ref={region}
          className="board-paper"
          role="application"
          aria-label={label}
          aria-describedby={help}
          tabIndex={0}
          style={{ backgroundPosition: `${view.x}px ${view.y}px`, backgroundSize: `${24 * view.z}px ${24 * view.z}px` }}
          onKeyDown={onRegionKeyDown}
          onKeyUp={(e) => void (e.key.startsWith("Arrow") && (held.current = null))}
          onPointerDown={onPaperDown}
        >
          <p id={help} className="sr-only">{t.instructions}</p>
          <div className="board-plane" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.z})`, "--board-zoom": view.z } as CSSProperties}>
            {!squares &&
              extras.map((x) =>
                inView(x, x.width, x.height) ? (
                  <div key={x.id} className="board-extra" data-kind={x.kind} style={{ left: x.x, top: x.y, width: x.width, height: x.height }}>
                    {x.text && <span className="board-extra-text">{x.text}</span>}
                  </div>
                ) : null,
              )}
            {!squares &&
              memories?.areas.map((a) => {
                const ps = a.paths.flatMap((path) => (byPath.has(path) ? [at(byPath.get(path)!)] : []));
                if (!ps.length) return null;
                const [x0, y0] = [Math.min(...ps.map((q) => q.x)), Math.min(...ps.map((q) => q.y))];
                const [x1, y1] = [Math.max(...ps.map((q) => q.x)) + NOTE_W, Math.max(...ps.map((q) => q.y)) + NOTE_H];
                return (
                  <div key={a.area} className="board-area" style={{ left: x0 - AREA_PAD, top: y0 - AREA_PAD, width: x1 - x0 + 2 * AREA_PAD, height: y1 - y0 + 2 * AREA_PAD }}>
                    {/* The paper captures the pointer to pan: a press on the chip's button must stay its own click. */}
                    <span className="board-area-chip" onPointerDown={(e) => e.stopPropagation()}>
                      {tm.area(a.area, a.count)} {areaButton(a)}
                    </span>
                  </div>
                );
              })}
            <svg className="board-strings" aria-hidden="true" width="1" height="1">
              {strings.map((s) => {
                const a = byPath.get(s.from);
                const b = byPath.get(s.to);
                if (!a || !b) return null;
                const active = selected !== null && (s.from === selected || s.to === selected);
                return <path key={`${s.from}\n${s.to}`} d={stringPath(at(a), at(b))} data-from={s.from} data-to={s.to} data-active={active || undefined} />;
              })}
              {memories?.dotted.map((d) => {
                const a = byPath.get(d.from);
                const b = byPath.get(d.to);
                if (!a || !b) return null;
                return <path key={`dotted\n${d.from}\n${d.to}`} className="board-string-dotted" d={stringPath(at(a), at(b))} data-from={d.from} data-to={d.to} data-dimmed={dimmed(d.from) || undefined} />;
              })}
              {snapA && snapB && <path className="board-string-snap" d={stringPath(at(snapA), at(snapB))} />}
              {draft && <path className="board-string-draft" d={`M${draft.from.x} ${draft.from.y}L${draft.to.x} ${draft.to.y}`} />}
            </svg>
            {squares ? (
              <svg className="board-squares" aria-hidden="true" width="1" height="1">
                {extras.map((x) => x.kind === "group" && <rect key={x.id} className="board-square-group" x={x.x} y={x.y} width={x.width} height={x.height} rx={8} />)}
                {notes.map((n) => {
                  const p = at(n);
                  const c = memoryOf.get(n.path);
                  if (c)
                    return <rect key={n.path} x={p.x + MEMORY_INSET_X} y={p.y + MEMORY_INSET_Y} width={NOTE_W - 2 * MEMORY_INSET_X} height={NOTE_H - 2 * MEMORY_INSET_Y} rx={4} style={{ fill: `var(--thoth-note-${KIND_COLOR[c.kind]})` }} data-kind={c.kind} data-dimmed={dimmed(n.path) || undefined} />;
                  return <rect key={n.path} x={p.x} y={p.y} width={NOTE_W} height={NOTE_H} rx={4} style={{ fill: paper(n) }} data-state={n.state} />;
                })}
              </svg>
            ) : (
              ordered.map((n) => {
                const p = at(n);
                if (!inView(p) && n.path !== selected && n.path !== focused) return null; // a focused or selected note stays when panned away
                const c = memoryOf.get(n.path);
                if (c)
                  return (
                    <button
                      key={n.path}
                      type="button"
                      className="board-note board-memory"
                      data-path={n.path}
                      data-kind={c.kind}
                      data-color={KIND_COLOR[c.kind]}
                      data-stale={c.stale || !!c.past || undefined}
                      data-dimmed={dimmed(n.path) || undefined}
                      data-fresh={memories?.fresh?.has(n.path) ? (flying.has(n.path) ? "fly" : "still") : undefined}
                      data-fading={memories?.fading?.has(n.path) || undefined}
                      data-lifted={drag?.path === n.path || undefined}
                      data-wobble={wobble === n.path || undefined}
                      aria-pressed={selected === n.path}
                      aria-label={cardLabel(c)}
                      style={{ left: p.x + MEMORY_INSET_X, top: p.y + MEMORY_INSET_Y }}
                      onPointerDown={(e) => onNoteDown(e, n)}
                      onClick={(e) => onNoteClick(e, n)}
                      onDoubleClick={() => actions.open(n.path)}
                      onKeyDown={(e) => onNoteKeyDown(e, n)}
                      onFocus={() => onNoteFocus(n)}
                      onBlur={() => setFocused((f) => (f === n.path ? null : f))}
                      onContextMenu={(e) => onNoteContextMenu(e, n)}
                    >
                      {/* The kind, the agent's initial and "check" (or "replaced", "ended") are drawn by CSS from data-text: they are in the label already,
                          and as text they would make the visible words differ from the label (WCAG 2.5.3, Label in Name). */}
                      <span className="board-memory-kind" aria-hidden="true" data-text={kindWord(c)} />
                      <span className="board-title">{c.title}</span>
                      <span className="board-memory-agent" aria-hidden="true" data-text={mark(c.agent)} />
                      {c.stated && <span className="board-memory-stated" aria-hidden="true" {...tip(tm.stated)} />}
                      {(c.past || c.stale) && <span className="board-memory-check" aria-hidden="true" data-text={c.past ? tm[c.past] : tm.check} />}
                    </button>
                  );
                return (
                  <Fragment key={n.path}>
                    <button
                      type="button"
                      className="board-note"
                      data-path={n.path}
                      data-state={n.state}
                      data-color={n.color ?? undefined}
                      data-lifted={drag?.path === n.path || undefined}
                      data-wobble={wobble === n.path || undefined}
                      aria-pressed={selected === n.path}
                      aria-label={t.noteLabel(n.title, n.excerpt, n.tags, n.links, n.state)}
                      style={{ left: p.x, top: p.y, "--tilt": tilt(n.path) } as CSSProperties}
                      onPointerDown={(e) => onNoteDown(e, n)}
                      onClick={(e) => onNoteClick(e, n)}
                      onDoubleClick={() => n.state !== "missing" && actions.open(n.path)}
                      onKeyDown={(e) => onNoteKeyDown(e, n)}
                      onFocus={() => onNoteFocus(n)}
                      onBlur={() => setFocused((f) => (f === n.path ? null : f))}
                      onContextMenu={(e) => onNoteContextMenu(e, n)}
                    >
                      <span className="board-pin" aria-hidden="true" data-draw={(actions.drawLink && n.state !== "missing") || undefined} />
                      {n.state === "suggested" && <span className="board-plus" aria-hidden="true">+</span>}
                      {/* The spaces keep words apart in the text the name is checked against (not drawn in a flex box). */}
                      <span className="board-title">{n.title}</span>{" "}
                      {n.state === "missing" ? <span className="board-excerpt">{t.missing}</span> : n.excerpt && <span className="board-excerpt">{n.excerpt}</span>}{" "}
                      {n.tags.length > 0 && (
                        <span className="board-tags">
                          {n.tags.slice(0, 3).map((tag) => <span key={tag} className="board-tag">#{tag} </span>)}
                        </span>
                      )}
                    </button>
                    {!small && moreButton(n, moreAt(p))}
                  </Fragment>
                );
              })
            )}
          </div>
        </div>
        {emptyNote}
        {hint}
        <div className="board-zoom-group" role="group" aria-label={t.zoom}>
          <button type="button" className="icon-btn" aria-label={t.zoomOut} {...tip(t.zoomOut, "−")} disabled={view.z <= MIN_ZOOM} onClick={() => zoomBy(1 / STEP)}>
            −
          </button>
          <span className="board-zoom">{t.zoomPercent(Math.round(view.z * 100))}</span>
          <button type="button" className="icon-btn" aria-label={t.zoomIn} {...tip(t.zoomIn, "+")} disabled={view.z >= MAX_ZOOM} onClick={() => zoomBy(STEP)}>
            +
          </button>
          <button type="button" className="icon-btn" aria-label={t.zoomFit} {...tip(t.zoomFit)} onClick={zoomFit}>
            <Icon name="expand" />
          </button>
        </div>
      </div>
      {popups}
    </div>
  );
}

/** Picks shown at once; typing narrows them. */
const PICKER_MAX = 50;

/**
 * A note picker ("Link to…", Add note) anchored beside what opened it (`placeBeside`), not a modal: it never traps Tab.
 * Arrows and Enter, or a click, choose. Esc and Tab close it and give focus back first (the caller's `onClose(true)`),
 * so Tab then moves on from there; a press outside closes it where the press lands.
 */
export function NotePicker({
  title,
  anchor,
  notes,
  filterLabel,
  listLabel,
  none,
  matchPath = false,
  onChoose,
  onClose,
}: {
  title: string;
  anchor: HTMLElement | null;
  notes: readonly { path: string; title: string }[];
  filterLabel: string;
  listLabel: string;
  none: string;
  /** Typing finds a note by its path (its folder) too, not only its title. */
  matchPath?: boolean;
  onChoose(path: string): void;
  onClose(restore: boolean): void;
}) {
  const id = useId();
  const box = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);
  const close = useRef(onClose);
  close.current = onClose;
  const sorted = useMemo(() => [...notes].sort((a, b) => a.title.localeCompare(b.title) || a.path.localeCompare(b.path)), [notes]);
  const q = query.trim().toLocaleLowerCase();
  const shown = (q ? sorted.filter((n) => n.title.toLocaleLowerCase().includes(q) || (matchPath && n.path.toLocaleLowerCase().includes(q))) : sorted).slice(0, PICKER_MAX);
  const current = Math.min(active, shown.length - 1);

  // Before paint: below the opener, else above or beside it, inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const view = { width: document.documentElement.clientWidth || window.innerWidth, height: document.documentElement.clientHeight || window.innerHeight };
    const r = anchor?.isConnected ? anchor.getBoundingClientRect() : { top: view.height / 3, bottom: view.height / 3, left: view.width / 2, right: view.width / 2, width: 0, height: 0 };
    const { top, left } = placeBeside(r, el.getBoundingClientRect(), view, ["bottom", "top", "right", "left"]);
    setPlace({ top: Math.round(top), left: Math.round(left) });
  }, [anchor]);
  useEffect(() => {
    field.current?.focus();
    const onDown = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) close.current(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    return () => document.removeEventListener("pointerdown", onDown, true);
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (e.key === "Tab") {
      e.stopPropagation(); // not prevented: focus is back on the opener, and Tab moves on from there
      return close.current(true);
    }
    if (e.key === "Escape") close.current(true);
    else if (step && shown.length) setActive((current + step + shown.length) % shown.length);
    else if (e.key === "Enter" && shown[current]) onChoose(shown[current].path);
    else return;
    e.preventDefault();
    e.stopPropagation();
  };
  return createPortal(
    <div ref={box} className="board-picker" role="dialog" aria-labelledby={`${id}-title`} style={place ?? { top: 0, left: 0 }} onKeyDown={onKeyDown}>
      <p id={`${id}-title`} className="board-picker-title">{title}</p>
      <input
        ref={field}
        className="input"
        role="combobox"
        aria-label={filterLabel}
        placeholder={filterLabel}
        aria-expanded="true"
        aria-controls={`${id}-list`}
        aria-activedescendant={shown.length ? `${id}-${current}` : undefined}
        value={query}
        onChange={(e) => (setQuery(e.target.value), setActive(0))}
      />
      <ul id={`${id}-list`} role="listbox" aria-label={listLabel} className="board-link-list">
        {shown.map((n, i) => (
          <li key={n.path} id={`${id}-${i}`} role="option" aria-selected={i === current} onClick={() => onChoose(n.path)}>
            <span className="board-link-title">{n.title}</span>
            {dirname(n.path) && <span className="board-link-folder">{dirname(n.path)}</span>}
          </li>
        ))}
      </ul>
      {!shown.length && <p className="board-link-none">{none}</p>}
    </div>,
    shellRoot(),
  );
}
