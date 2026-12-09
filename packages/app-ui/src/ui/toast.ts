/**
 * Toasts: short messages on raised paper at the bottom of the page panel (spec 5.12), in its bottom slot
 * (`[data-panel-stack]`, 10 px above a card when one shows), or at the bottom of the window where there is no panel.
 * Plain DOM, so editor plugins can use them as well as React. A toast with an `id` already on screen is updated where
 * it is (its width eases to the new text) instead of stacking another. Quick ones (info, success) leave after a few
 * seconds (more with a button), paused while the pointer or focus is on them or the window is hidden, and then go on
 * with the time they had left; errors and loading stay until closed or replaced. The region is a polite live region,
 * so screen readers hear each message once. A toast never takes focus.
 *
 * Undo (DECISIONS.md, Settings): mark an Undo button `undo: true`. An info toast never offers one. A newer choice about
 * the same thing passes the same `id`: its toast replaces the older one, whose Undo can no longer run.
 */

export type ToastKind = "info" | "success" | "error" | "loading";

export interface ToastButton {
  label: string;
  onClick(): void;
  /** This button takes back what was just done. Info toasts refuse it. */
  undo?: boolean;
}

export interface ToastOptions {
  kind?: ToastKind;
  /** Buttons after the message; the toast closes after one is clicked unless it was updated meanwhile. */
  actions?: ToastButton[];
  /** The same id updates the toast on screen instead of adding one; pass the same id for every choice about one thing. */
  id?: string;
  /** Milliseconds before it leaves; 0 keeps it. Default: errors and loading stay; others 4000, or 8000 with a button. */
  duration?: number;
  /** The close button's name (localized by the caller). */
  closeLabel?: string;
  /**
   * Called once when this message's buttons can no longer run: it left (its time, its close button, Esc, too many) or
   * a newer message took its id. A choice held back for its Undo (a Decline) is sent then.
   */
  onRetire?: () => void;
}

export interface ToastHandle {
  dismiss(): void;
}

const MAX = 3;
// The glyph inside the soft Moon circle (the circle is CSS).
const ICONS: Record<ToastKind, string[]> = {
  success: ["M5 12.5l4.5 4.5L19 7.5"],
  error: ["M12 5v8.5", "M12 18.8v.2"],
  info: ["M12 10.5v8.5", "M12 5.2v.2"],
  // Three dots: still going. Nothing spins (the app loops no animation).
  loading: ["M5.5 12h.1M12 12h.1M18.5 12h.1"],
};

interface Live {
  el: HTMLElement;
  timer: ReturnType<typeof setTimeout> | undefined;
  duration: number;
  /** Milliseconds still to wait, and when the running timer started (to count what is left on a pause). */
  left: number;
  since: number;
  hovered: boolean;
  focused: boolean;
  version: number;
  retire: (() => void) | undefined;
}

let viewport: HTMLElement | null = null;
const shown = new Map<string, Live>();
let nextId = 0;
let watching = false;

function region(): HTMLElement {
  const host = document.querySelector<HTMLElement>("[data-panel-stack]") ?? document.body;
  if (viewport?.isConnected) {
    // The panel's bottom slot came after the first toast: move there, unless focus is on a toast (moving would drop it).
    if (viewport.parentElement !== host && !viewport.contains(document.activeElement)) host.append(viewport);
    return viewport;
  }
  // A region taken out of the page (a test, a reload, the panel of the space this window left) takes its toasts and
  // their Undo with it.
  const gone = [...shown.values()];
  shown.clear();
  for (const live of gone) {
    clearTimeout(live.timer);
    retire(live);
  }
  if (!watching) {
    watching = true;
    document.addEventListener("visibilitychange", () => {
      for (const [id, live] of shown) {
        if (document.hidden) pause(live);
        else run(id, live);
      }
    });
  }
  viewport = document.createElement("section");
  viewport.className = "toast-viewport";
  viewport.setAttribute("aria-live", "polite");
  viewport.setAttribute("aria-relevant", "additions text");
  host.append(viewport);
  return viewport;
}

/** Vite's development build and tests; production drops what development throws for. */
const development = (): boolean => import.meta.env.DEV;

const reducedMotion = (): boolean => typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;

function icon(kind: ToastKind): Element {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  for (const d of ICONS[kind]) {
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", d);
    svg.append(path);
  }
  return svg;
}

/** Its buttons can no longer run: tell the caller, once. */
function retire(live: Live): void {
  const done = live.retire;
  live.retire = undefined;
  done?.();
}

function leave(id: string): void {
  const live = shown.get(id);
  if (!live) return;
  clearTimeout(live.timer);
  shown.delete(id);
  retire(live);
  const el = live.el;
  if (reducedMotion() || typeof el.animate !== "function") return el.remove();
  el.classList.add("is-leaving");
  el.addEventListener("animationend", () => el.remove(), { once: true });
  setTimeout(() => el.remove(), 400); // shortcut: a fallback when no animationend comes (an animation the page never ran)
}

/** Stops the clock and keeps the time left. */
function pause(live: Live): void {
  if (live.timer === undefined) return;
  clearTimeout(live.timer);
  live.timer = undefined;
  live.left = Math.max(0, live.left - (Date.now() - live.since));
}

/** Starts the clock with the time left, unless the window is hidden or the pointer or focus is on the toast. */
function run(id: string, live: Live): void {
  if (live.timer !== undefined || live.duration <= 0 || live.hovered || live.focused || document.hidden) return;
  live.since = Date.now();
  live.timer = setTimeout(() => leave(id), live.left);
}

/** A new message: the full time again. */
function arm(id: string, live: Live): void {
  clearTimeout(live.timer);
  live.timer = undefined;
  live.left = live.duration;
  run(id, live);
}

/** Shows `message`, or updates the toast with the same `id`. */
export function toast(message: string, options: ToastOptions = {}): ToastHandle {
  const kind = options.kind ?? "info";
  let actions = options.actions ?? [];
  // An info toast says something happened that needs no taking back (DECISIONS.md, Settings): never an Undo on it.
  if (kind === "info" && actions.some((a) => a.undo)) {
    if (development()) throw new Error(`An info toast cannot offer Undo ("${message}"): use kind "success", or leave Undo out.`);
    actions = actions.filter((a) => !a.undo);
  }
  const id = options.id ?? `toast-${++nextId}`;
  // Errors and loading stay; the rest leave on their own, later when there is a button to reach.
  const duration = options.duration ?? (kind === "error" || kind === "loading" ? 0 : actions.length > 0 ? 8000 : 4000);
  const root = region();
  let live = shown.get(id);
  const before = live?.el.getBoundingClientRect().width ?? 0;
  if (!live) {
    const el = document.createElement("div");
    el.className = "toast";
    const hold = (key: "hovered" | "focused", on: boolean) => {
      const now = shown.get(id);
      if (!now) return;
      now[key] = on;
      if (on) pause(now);
      else run(id, now);
    };
    el.addEventListener("mouseenter", () => hold("hovered", true));
    el.addEventListener("mouseleave", () => hold("hovered", false));
    el.addEventListener("focusin", () => hold("focused", true));
    el.addEventListener("focusout", (event) => {
      if (!el.contains(event.relatedTarget as Node | null)) hold("focused", false);
    });
    el.addEventListener("keydown", (event) => {
      if (event.key === "Escape") leave(id);
    });
    live = { el, timer: undefined, duration, left: duration, since: 0, hovered: false, focused: false, version: 0, retire: undefined };
    shown.set(id, live);
    root.append(el);
    // Oldest out first when too many are up.
    while (shown.size > MAX) leave(shown.keys().next().value!);
  }
  const current = live;
  // The message it replaces had its last chance.
  retire(current);
  current.retire = options.onRetire;
  const version = ++current.version;
  current.duration = duration;
  current.el.dataset["kind"] = kind;
  const badge = document.createElement("span");
  badge.className = "toast-icon";
  badge.append(icon(kind));
  const text = document.createElement("span");
  text.className = "toast-text";
  text.textContent = message;
  const buttons = actions.map((a) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "btn btn-ghost toast-action";
    b.textContent = a.label;
    b.addEventListener("click", () => {
      // A button of a message that was replaced or is leaving does nothing: a newer choice retired its Undo.
      if (shown.get(id)?.version !== version) return;
      a.onClick();
      // An action that put up a new message (Try the other model) keeps the toast; anything else closes it.
      if (shown.get(id)?.version === version) leave(id);
    });
    return b;
  });
  const close = document.createElement("button");
  close.type = "button";
  close.className = "icon-btn toast-close";
  close.setAttribute("aria-label", options.closeLabel ?? "Close");
  close.textContent = "×";
  close.addEventListener("click", () => leave(id));
  current.el.replaceChildren(badge, text, ...buttons, close);
  // A focused button just went with the old message (no focusout comes for a removed node), so ask again.
  current.focused = current.el.contains(document.activeElement);
  // Ding's morph: the toast eases from its old width to the new one.
  const after = current.el.getBoundingClientRect().width;
  if (before > 0 && after > 0 && before !== after && !reducedMotion() && typeof current.el.animate === "function") {
    const style = getComputedStyle(document.documentElement);
    const duration = Number.parseFloat(style.getPropertyValue("--thoth-dur-base")) || 0;
    if (duration > 0) current.el.animate([{ width: `${before}px` }, { width: `${after}px` }], { duration, easing: style.getPropertyValue("--thoth-ease-emphasized").trim() || "ease-out" });
  }
  arm(id, current);
  return { dismiss: () => shown.get(id)?.version === version && leave(id) };
}

/** Closes every toast (tests, and a window that is closing). */
export function dismissAllToasts(): void {
  for (const id of [...shown.keys()]) leave(id);
}
