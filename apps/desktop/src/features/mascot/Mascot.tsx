/**
 * The Thoth assistant on screen: the mascot floating in a corner of the window (bottom-right by default), and the
 * prompt bubble it opens. Desktop only, and only where the host can run agent CLIs.
 *
 * - It is one button. Its name says its state ("Thoth assistant, working") and a polite live region says when the
 *   state changes. Click (or Enter, Space, the shortcut) opens the bubble; when a run waits for review it opens the
 *   review instead.
 * - It can be dragged with the pointer, or moved with the arrow keys while it has focus (Shift for bigger steps). With
 *   "Snap to the edges" on, it settles on the nearest edge or corner when let go (pointer) or when the keys stop
 *   (keyboard, without animation). It never goes over the tab strip, comes back inside the window after a resize, and
 *   its place is remembered (as distances from its corner's edges, prefs.ts).
 * - A small button beside it (and a shortcut) shrinks it to the compact badge and back; Auto size does that by itself
 *   while you type in a page or when the window is narrow. Both versions are one drawing (MascotArt), so they show the
 *   same state and the switch is a morph.
 * - It faces the middle of the window: the beak points right on the left half, left on the right half.
 *
 * Since 0.15.0 (spec 5.11) Thoth lives in the sidebar footer's Assistant button (AssistantButton.tsx) and is out on
 * the page only after an Ask: the first pointer open of a session flies it out (at most --thoth-dur-flight), later
 * pointer opens fade it in, a key shows it at once. The Ask box never waits for any of that. Out and idle it blinks
 * every 4 to 8 s; with Doze when quiet on, 30 s without the person (the box closed, nothing working) closes its eyes,
 * and 1.4 s later it fades home. In the background it sleeps in place, as before. Reduced motion and Motion Off: no
 * flight, no blink, no fade.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type PointerEvent } from "react";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { tip } from "@thoth/app-ui/ui/Tooltip.tsx";
import { useShortcutHint } from "@thoth/app-ui/keyboard/hints.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { describeNotification, notificationTarget, type NotificationEntry } from "@thoth/app-ui/notifications/core.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import type { AgentsService } from "../agents/service.ts";
import type { AssistantController, OpenedBy } from "./controller.ts";
import { COMPACT_BOX, MascotArt, STAGE, headArt, type MascotState, type MascotVersion } from "./MascotArt.tsx";
import { Bubble, editorSelection } from "./Bubble.tsx";
import { useEditorTyping, useMascotState, useQuiet, useReducedMotion, useWindowActive, useWindowSize, waitingReviews } from "./hooks.ts";
import {
  DEFAULT_POSITION,
  DRAG_THRESHOLD,
  EDGE_MARGIN,
  KEY_STEP,
  KEY_STEP_LARGE,
  NARROW_WIDTH,
  TOP_INSET,
  boxSize,
  clampPoint,
  defaultInsets,
  facingFor,
  pointFor,
  positionFor,
  snapPoint,
  type Point,
} from "./placement.ts";
import "./mascot.css";
import "../notifications/notifications.css";

/** After the arrow keys stop for this long, a snapping mascot settles on its edge. */
export const KEY_SNAP_MS = 600;
/** How long the settle after a drop animates (the slow motion token). */
const SETTLE_MS = 300;
/** Doze when quiet (owner decision O3): this long without the person, Thoth closes its eyes… */
export const DOZE_AFTER_MS = 30_000;
/** …and this long after, it goes home to the footer. */
export const DOZE_HOME_MS = 1400;
/** A blink: the eyes stay closed this long, every 4 to 8 s while out and idle. */
export const BLINK_MS = 140;
const BLINK_EVERY_MS = [4000, 8000] as const;

/** A motion token in milliseconds (0 when it is not defined, as in tests, or under reduced motion). */
function tokenMs(name: string): number {
  const value = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  const n = Number.parseFloat(value);
  if (!Number.isFinite(n)) return 0;
  return value.endsWith("ms") ? n : n * 1000;
}
/** The footer button's head, when the sidebar is on screen: where the flight starts. */
const footerFace = () => document.querySelector<HTMLElement>(".sidebar:not([inert]) [data-assistant-button] .assistant-face");

/** The bottom of the tab strip, so the mascot stays below it. */
function topInset(): number {
  const strip = document.querySelector(".tabstrip");
  const bottom = strip?.getBoundingClientRect().bottom ?? 0;
  return Math.max(TOP_INSET, Math.round(bottom) + 8);
}
/** On a board the zoom controls sit in the bottom-right corner: stay above them (the Board's Poka Yoke, spec 6.2). */
function bottomInset(): number {
  const r = document.querySelector(".board-zoom-group")?.getBoundingClientRect();
  return r?.height ? Math.max(EDGE_MARGIN / 2, Math.round(window.innerHeight - r.top) + 8) : EDGE_MARGIN / 2;
}

interface Drag {
  pointer: number;
  startX: number;
  startY: number;
  origin: Point;
  moved: boolean;
}

function Layer({ agents, assistant }: { agents: AgentsService; assistant: AssistantController }) {
  const { tabs, openAgentReview, notifications, openNotification, options } = useSession();
  const t = useDesktopStrings().mascot;
  const notificationText = useStrings().notifications;
  const prefs = useSyncExternalStore(assistant.prefs.subscribe, assistant.prefs.get);
  const view = useSyncExternalStore(assistant.subscribe, assistant.get);
  const agentState = useSyncExternalStore(agents.subscribe, agents.getState);
  const state = useMascotState(agents, view.bubble);
  const reduced = useReducedMotion();
  const windowActive = useWindowActive();
  const layerRef = useRef<HTMLDivElement>(null);
  // Out on the page: after an Ask, and only with "Show the mascot" on.
  const visible = view.out && prefs.show;
  const win = useWindowSize();
  const typing = useEditorTyping(prefs.size === "auto");
  const button = useRef<HTMLButtonElement>(null);
  const [drag, setDrag] = useState<{ point: Point } | null>(null);
  const dragRef = useRef<Drag | null>(null);
  const suppressClick = useRef(false);
  const [settling, setSettling] = useState(false);
  const keyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [inset, setInset] = useState(TOP_INSET);
  const [lift, setLift] = useState(EDGE_MARGIN / 2);
  // shortcut: measured when the window or the tabs change, so a board's List view switched back to the canvas keeps the
  // last measure until then; observe the zoom bar if that proves to matter.
  useLayoutEffect(() => {
    setInset(topInset());
    setLift(bottomInset());
  }, [win.width, win.height, tabs.state]);

  const auto = win.width < NARROW_WIDTH || typing;
  const version: MascotVersion = prefs.size === "auto" ? (auto && !view.bubble ? "compact" : "full") : prefs.size;
  const motion = reduced ? "off" : prefs.motion;
  const box = boxSize(version, prefs.scale);
  const stage = Math.round(STAGE * (prefs.scale / 100));
  const insets = { ...defaultInsets(inset), bottom: lift };
  const position = prefs.position ?? DEFAULT_POSITION;
  const rest = pointFor(position, box, win, insets);
  const point = drag?.point ?? rest;
  const facing = facingFor(position);
  const review = state === "review";

  // The flight (the first pointer Ask of a session): a copy of Thoth's head travels on a small arc from the footer
  // button to where it sits on the page, while the Ask box is already open and focused. Later pointer Asks fade it in
  // (CSS, data-entrance); a key shows it at once.
  const [flying, setFlying] = useState(false);
  const wasVisible = useRef(false);
  useLayoutEffect(() => {
    const arrived = visible && !wasVisible.current;
    wasVisible.current = visible;
    if (!arrived || view.entrance !== "fly" || motion === "off") return;
    const from = footerFace()?.getBoundingClientRect();
    const ms = tokenMs("--thoth-dur-flight");
    if (!from || from.width === 0 || ms <= 0 || typeof document.body.animate !== "function") return;
    const head = Math.round((version === "compact" ? 48 : 34) * (prefs.scale / 100));
    const to = { left: point.left + box / 2 - head / 2, top: version === "compact" ? point.top + box - head : point.top + 2 };
    const flyer = document.createElement("img");
    flyer.className = "mascot-flyer";
    flyer.alt = "";
    flyer.src = headArt(state);
    flyer.style.width = flyer.style.height = `${from.width}px`;
    document.body.append(flyer);
    const k = head / from.width;
    const mid = { left: (from.left + to.left) / 2, top: Math.min(from.top, to.top) - 56 };
    const easing = getComputedStyle(document.documentElement).getPropertyValue("--thoth-ease-in-out").trim() || "ease-in-out";
    setFlying(true);
    const flight = flyer.animate(
      [
        { transform: `translate(${from.left}px, ${from.top}px) scale(1)` },
        { transform: `translate(${mid.left}px, ${mid.top}px) scale(${Math.max(1, k) * 1.06})`, offset: 0.5 },
        { transform: `translate(${to.left}px, ${to.top}px) scale(${k})` },
      ],
      { duration: ms, easing, fill: "forwards" },
    );
    const landed = () => {
      flyer.remove();
      setFlying(false);
    };
    flight.onfinish = landed;
    flight.oncancel = landed;
    return () => flight.cancel();
    // Once per arrival: the place and the state at take-off are enough.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  // Doze when quiet: 30 s without the person while Thoth is out, its box closed and nothing working. The eyes close in
  // place, then it fades home. Something waiting for review goes home at once (its face in the footer says it). Never
  // while it has focus, so a doze never moves focus.
  const dozeable = visible && !view.bubble && !drag && !flying && prefs.doze && windowActive && state !== "working";
  const quiet = useQuiet(DOZE_AFTER_MS, dozeable);
  const [nap, setNap] = useState<"awake" | "dozing" | "leaving">("awake");
  useEffect(() => {
    if (!quiet) {
      setNap((n) => (n === "dozing" ? "awake" : n));
      return;
    }
    if (layerRef.current?.contains(document.activeElement)) return;
    if (state === "review") return void setNap("leaving");
    setNap("dozing");
    const timer = setTimeout(() => setNap("leaving"), DOZE_HOME_MS);
    return () => clearTimeout(timer);
    // The doze starts when the quiet does; a state change during it does not restart it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quiet]);
  useEffect(() => {
    if (nap !== "leaving") return;
    if (view.bubble || !view.out) return void setNap("awake");
    const timer = setTimeout(() => {
      setNap("awake");
      assistant.goHome();
    }, motion === "off" ? 0 : tokenMs("--thoth-dur-home"));
    return () => clearTimeout(timer);
  }, [nap, view.bubble, view.out, motion, assistant]);
  const napping = nap !== "awake" && state !== "review";

  // A blink every 4 to 8 s while out and idle (never under reduced motion or Motion Off).
  const [blink, setBlink] = useState(false);
  const canBlink = visible && state === "idle" && motion !== "off" && !napping && !drag;
  useEffect(() => {
    if (!canBlink) return;
    let timer: ReturnType<typeof setTimeout>;
    const next = () => {
      timer = setTimeout(() => {
        setBlink(true);
        timer = setTimeout(() => {
          setBlink(false);
          next();
        }, BLINK_MS);
      }, BLINK_EVERY_MS[0] + Math.random() * (BLINK_EVERY_MS[1] - BLINK_EVERY_MS[0]));
    };
    next();
    return () => {
      clearTimeout(timer);
      setBlink(false);
    };
  }, [canBlink]);
  const shownState: MascotState = napping ? "idle" : state;

  // The state, said politely when it changes (not when the person opened the bubble: they know).
  const [announced, setAnnounced] = useState("");
  const lastState = useRef<MascotState>(state);
  useEffect(() => {
    if (lastState.current === state) return;
    lastState.current = state;
    if (state !== "listening") setAnnounced(t.announce[state]);
  }, [state, t]);
  const visibleRef = useRef(visible);
  visibleRef.current = visible;

  // A short message after a run ended by itself (ADR-0018). The state and its announcement say it to everyone; this
  // is the line to see and click. It takes no focus, waits while the pointer or focus is on it, then goes.
  const [message, setMessage] = useState<NotificationEntry | null>(null);
  const [held, setHeld] = useState(false);
  const seen = useRef(notifications.getState().latest?.seq ?? 0);
  useEffect(
    () =>
      notifications.subscribe(() => {
        const { latest, entries } = notifications.getState();
        if (!latest || latest.seq === seen.current) return;
        seen.current = latest.seq;
        const entry = entries.find((e) => e.id === latest.id);
        // Only beside Thoth on the page: at home, its face in the footer and the waiting card say it.
        if (entry && entry.event.kind.startsWith("agent") && !assistant.get().bubble && visibleRef.current) {
          setHeld(false);
          setMessage(entry);
        }
      }),
    [notifications, assistant],
  );
  useEffect(() => {
    if (!message || held) return;
    const timer = setTimeout(() => setMessage(null), options.messageMs);
    return () => clearTimeout(timer);
  }, [message, held, options.messageMs]);
  // The bubble says the same and more.
  useEffect(() => {
    if (view.bubble) setMessage(null);
  }, [view.bubble]);
  const openMessage = (entry: NotificationEntry) => {
    notifications.markRead(entry.id);
    setMessage(null);
    openNotification(notificationTarget(entry.event));
  };

  // The text selected in the editor when the mascot was pressed (a press can collapse it before the click).
  const pressedSelection = useRef<{ text: string | null; at: number } | null>(null);
  const [excerpt, setExcerpt] = useState<string | null>(null);
  const activate = useCallback((by: OpenedBy) => {
    const s = agents.getState();
    if (s.phase === "review" || s.phase === "applying") {
      assistant.closeBubble();
      openAgentReview();
      return;
    }
    const waiting = s.phase === "idle" ? waitingReviews(s) : [];
    if (waiting.length > 0) {
      assistant.closeBubble();
      void agents.reopenReview(waiting[0]!).then(() => {
        if (agents.getState().phase === "review") openAgentReview();
        else assistant.openBubble(by); // it could not be opened again: the bubble says so, next to the mascot that was clicked
      });
      return;
    }
    // A second ask closes it, as its close button does (which sends Thoth home when it does not doze).
    if (assistant.get().bubble) return assistant.closeBubble(!assistant.prefs.get().doze);
    const pressed = pressedSelection.current;
    setExcerpt(pressed && Date.now() - pressed.at < 2000 ? pressed.text : editorSelection());
    pressedSelection.current = null;
    assistant.openBubble(by);
  }, [agents, assistant, openAgentReview]);

  const shownRef = useRef(version);
  shownRef.current = version;
  useEffect(() => assistant.register({ activate, shown: () => shownRef.current }), [assistant, activate]);

  const save = (next: Point, snap: boolean) => {
    const placed = snap && prefs.snap ? snapPoint(next, box, win, insets) : clampPoint(next, box, win, insets);
    assistant.prefs.update({ position: positionFor(placed, box, win) });
    return placed;
  };

  const onPointerDown = (event: PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return;
    suppressClick.current = false;
    pressedSelection.current = { text: editorSelection(), at: Date.now() };
    dragRef.current = { pointer: event.pointerId, startX: event.clientX, startY: event.clientY, origin: rest, moved: false };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // a synthetic pointer (tests) cannot be captured; the drag still works
    }
  };
  const onPointerMove = (event: PointerEvent<HTMLButtonElement>) => {
    const d = dragRef.current;
    if (!d || d.pointer !== event.pointerId) return;
    const dx = event.clientX - d.startX;
    const dy = event.clientY - d.startY;
    if (!d.moved && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    if (!d.moved) assistant.closeBubble();
    d.moved = true;
    setSettling(false);
    setDrag({ point: clampPoint({ left: d.origin.left + dx, top: d.origin.top + dy }, box, win, insets) });
  };
  const endDrag = (event: PointerEvent<HTMLButtonElement>, cancelled: boolean) => {
    const d = dragRef.current;
    if (!d || d.pointer !== event.pointerId) return;
    dragRef.current = null;
    if (!d.moved) return;
    suppressClick.current = true;
    const dropped = cancelled ? d.origin : clampPoint({ left: d.origin.left + event.clientX - d.startX, top: d.origin.top + event.clientY - d.startY }, box, win, insets);
    save(dropped, !cancelled);
    setDrag(null);
    // The settle to the snapped edge animates from where it was let go (a transition on the layer's transform).
    setSettling(true);
    // One settle at a time: a second drop restarts it rather than being cut short by the first one's timer.
    clearTimeout(settleTimer.current);
    settleTimer.current = setTimeout(() => setSettling(false), SETTLE_MS);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    const delta = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key] as [number, number] | undefined;
    if (!delta || event.metaKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    const stepBy = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    // Keyboard moves never animate; snapping waits until the keys stop, so small steps along an edge still work.
    setSettling(false);
    const placed = save({ left: rest.left + delta[0] * stepBy, top: rest.top + delta[1] * stepBy }, false);
    clearTimeout(keyTimer.current);
    if (prefs.snap) keyTimer.current = setTimeout(() => save(placed, true), KEY_SNAP_MS);
  };
  useEffect(
    () => () => {
      clearTimeout(keyTimer.current);
      clearTimeout(settleTimer.current);
    },
    [],
  );

  const onClick = (event: { detail: number }) => {
    if (suppressClick.current) {
      suppressClick.current = false;
      return;
    }
    activate(event.detail === 0 ? "keyboard" : "pointer");
  };

  // The stage is the full drawing's box; in the compact version it hangs off the button so the badge sits in the
  // button's box, in the corner the mascot is docked in.
  const spare = stage - Math.round(COMPACT_BOX * (prefs.scale / 100));
  const stageLeft = version === "compact" && facing === "left" ? -spare : 0;
  const stageTop = version === "compact" && position.v === "bottom" ? -spare : 0;
  const askKeys = useShortcutHint("assistant.ask");
  const sizeKeys = useShortcutHint("assistant.size");
  const name = `${t.name}, ${t.states[state]}`;
  const sizeLabel = version === "full" ? t.shrink : t.expand;

  return (
    <>
      {visible && (
        <div
          ref={layerRef}
          className="mascot-layer"
          data-version={version}
          data-h={position.h}
          data-v={position.v}
          data-dragging={drag ? "" : undefined}
          data-settling={settling && motion !== "off" ? "" : undefined}
          data-motion={motion}
          data-entrance={view.entrance}
          data-flying={flying ? "" : undefined}
          data-dozing={napping ? "" : undefined}
          data-leaving={nap === "leaving" ? "" : undefined}
          data-testid="mascot"
          data-state={state}
          style={{ transform: `translate3d(${point.left}px, ${point.top}px, 0)`, width: box, height: box }}
        >
          <button
            ref={button}
            type="button"
            className="mascot"
            aria-label={name}
            aria-haspopup={review ? undefined : "dialog"}
            aria-expanded={review ? undefined : view.bubble}
            aria-controls={view.bubble ? "mascot-bubble" : undefined}
            {...(askKeys ? { "aria-keyshortcuts": askKeys.aria } : {})}
            {...tip(t.name, askKeys?.keys, review ? t.reviewHint : t.hint)}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(e) => endDrag(e, false)}
            onPointerCancel={(e) => endDrag(e, true)}
            onKeyDown={onKeyDown}
            onClick={onClick}
          >
            <span className="mascot-stage" style={{ width: stage, height: stage, left: stageLeft, top: stageTop }}>
              <MascotArt state={shownState} version={version} facing={facing} vertical={position.v} motion={motion} eyes={blink || napping ? "closed" : "open"} />
            </span>
          </button>
          <button
            type="button"
            className="icon-btn mascot-size"
            aria-label={sizeLabel}
            {...(sizeKeys ? { "aria-keyshortcuts": sizeKeys.aria } : {})}
            {...tip(sizeLabel, sizeKeys?.keys)}
            onClick={() => assistant.toggleSize()}
          >
            <Icon name={version === "full" ? "shrink" : "expand"} size={14} />
          </button>
        </div>
      )}
      {/* With the mascot switched off, the bell says these instead (VaultHost's announcedElsewhere). */}
      {prefs.show && (
        <span className="sr-only" aria-live="polite" data-testid="mascot-live">
          {announced}
        </span>
      )}
      {message && !view.bubble && visible && (
        <div
          className="mascot-message"
          data-testid="mascot-message"
          data-kind={message.event.kind}
          data-side={position.v === "bottom" ? "above" : "below"}
          data-motion={motion}
          style={{
            ...(position.v === "bottom" ? { bottom: Math.max(8, win.height - point.top + 8) } : { top: point.top + box + 8 }),
            ...(position.h === "right" ? { right: Math.max(8, win.width - (point.left + box)) } : { left: Math.max(8, point.left) }),
          }}
          onPointerEnter={() => setHeld(true)}
          onPointerLeave={() => setHeld(false)}
          onFocus={() => setHeld(true)}
          onBlur={() => setHeld(false)}
        >
          <button type="button" className="mascot-message-btn" onClick={() => openMessage(message)}>
            {describeNotification(message.event, notificationText).title}
          </button>
        </div>
      )}
      {view.bubble && (
        <Bubble
          agents={agents}
          state={agentState}
          // At home (the mascot switched off), the box sits in Thoth's corner without its tail.
          anchor={
            visible
              ? { left: point.left, top: point.top, size: box, h: position.h, v: position.v }
              : { left: position.h === "right" ? point.left + box : point.left, top: position.v === "bottom" ? point.top + box : point.top, size: 0, h: position.h, v: position.v, tail: false }
          }
          view={win}
          insets={insets}
          focusNonce={view.focusNonce}
          onClose={(explicit) => {
            // Its close button and Esc send Thoth home when it does not doze ("it stays out until you close it").
            const home = explicit && !prefs.doze;
            assistant.closeBubble(home);
            if (!explicit) return;
            if (visible && !home) button.current?.focus();
            else footerFace()?.closest<HTMLElement>("[data-assistant-button]")?.focus();
          }}
          mascot={button}
          excerpt={excerpt}
          motion={motion}
        />
      )}
    </>
  );
}

/** The mascot and its bubble, once `MascotLayer` (MascotLayer.tsx) has decided it is shown. */
export function MascotShown({ agents, assistant }: { agents: AgentsService; assistant: AssistantController }) {
  return <Layer agents={agents} assistant={assistant} />;
}
