/**
 * What the rest of the window can ask of the Assistant: open or close its Ask box (the bubble), "ask" (the shortcut and
 * the palette: the bubble, or the review when one is waiting), send Thoth home, and shrink or expand it. The mascot
 * component registers how it does these; the shell, the palette and the sidebar's footer button only call them. Its
 * preferences live in a `MascotPrefsStore` next to it.
 *
 * Thoth lives in the sidebar footer's Assistant button (spec 5.11). Opening the Ask box brings it out onto the page
 * (unless "Show the mascot" is off: then the box opens on its own); it goes home when it dozes, or when it is closed
 * with Doze when quiet off. How it comes out depends on what opened it: the first pointer open of a session flies,
 * later pointer opens fade, the keyboard (and anything else) shows it at once.
 */
import type { MascotVersion } from "./MascotArt.tsx";
import { createMascotPrefsStore, type MascotPrefsStore } from "./prefs.ts";

/** What opened the Ask box: a click (it may animate) or a key (it never does). */
export type OpenedBy = "pointer" | "keyboard";
export type Entrance = "fly" | "fade" | "none";

export interface AssistantView {
  bubble: boolean;
  /** Bumped whenever focus should go to the bubble's task field (it was asked for again while open). */
  focusNonce: number;
  /** Thoth is out on the page, not at home in the footer button. */
  out: boolean;
  /** How it came out the last time. */
  entrance: Entrance;
}

export interface AssistantController {
  prefs: MascotPrefsStore;
  subscribe(listener: () => void): () => void;
  get(): AssistantView;
  /** Opens the Ask box; Thoth comes out with it. Nothing but a click or a shortcut should call this. */
  openBubble(by?: OpenedBy): void;
  /** Closes the Ask box. `home`: Thoth goes back to the footer as well. */
  closeBubble(home?: boolean): void;
  /** Thoth goes back to the footer (a doze), closing the Ask box if it is open. */
  goHome(): void;
  /** The shortcut, the palette's "Ask the Assistant" and the footer button: what a click on the mascot does. */
  ask(by?: OpenedBy): void;
  /** Shrinks the full version, or expands the compact one (and remembers that size). */
  toggleSize(): void;
  /** The mascot says what a click does and which version is on screen. */
  register(handlers: { activate(by: OpenedBy): void; shown(): MascotVersion }): () => void;
}

export function createAssistantController(prefs: MascotPrefsStore = createMascotPrefsStore()): AssistantController {
  let view: AssistantView = { bubble: false, focusNonce: 0, out: false, entrance: "none" };
  // The flight is for the first pointer open of a session only.
  let flown = false;
  let handlers: { activate(by: OpenedBy): void; shown(): MascotVersion } | null = null;
  const listeners = new Set<() => void>();
  const set = (next: AssistantView) => {
    view = next;
    for (const listener of [...listeners]) listener();
  };
  const controller: AssistantController = {
    prefs,
    subscribe(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    get: () => view,
    openBubble(by) {
      // With "Show the mascot" off the box opens without Thoth (it stays home), so it never animates either.
      const comes = prefs.get().show && !view.out;
      let entrance = view.entrance;
      if (comes) entrance = by === "pointer" ? (flown ? "fade" : "fly") : "none";
      if (comes && entrance === "fly") flown = true;
      set({ bubble: true, focusNonce: view.focusNonce + 1, out: view.out || prefs.get().show, entrance });
    },
    closeBubble(home = false) {
      if (view.bubble || (home && view.out)) set({ ...view, bubble: false, out: home ? false : view.out });
    },
    goHome() {
      if (view.bubble || view.out) set({ ...view, bubble: false, out: false });
    },
    ask(by = "keyboard") {
      if (handlers) handlers.activate(by);
      else controller.openBubble(by);
    },
    toggleSize() {
      const shown = handlers?.shown() ?? (prefs.get().size === "compact" ? "compact" : "full");
      prefs.update({ size: shown === "full" ? "compact" : "full" });
    },
    register(next) {
      handlers = next;
      return () => {
        if (handlers === next) handlers = null;
      };
    },
  };
  return controller;
}
