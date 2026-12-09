/**
 * Guards against repeated input (spec part 5, the Poka Yoke rules): a slow second click on a confirm button that appeared
 * under the pointer, the second click of a double-click, and a second Enter on a button that focus just jumped to.
 * Each screen opts in; `Modal` wires the first and the last for a button marked `data-guard`.
 */

/** How long a new confirm button ignores the pointer, and how long a second Enter is ignored after a focus jump. */
export const GUARD_MS = 500;
/** How far the pointer must move to have left the spot where the opener was pressed (a drift under 4px is a click). */
const SLOP = 4;

/** Where the pointer was last pressed: on the opener, when a dialog has just opened. */
let lastPress: { x: number; y: number } | null = null;
if (typeof window !== "undefined") {
  window.addEventListener("pointerdown", (e) => (lastPress = { x: e.clientX, y: e.clientY }), { capture: true, passive: true });
}

/**
 * Starts the pointer guard of a button that just appeared: a pointer click counts only after `ms` and once the pointer
 * has left the spot where the opener was pressed. A keyboard click (`detail` 0) always counts at once.
 */
export function armAfter(ms = GUARD_MS): { accepts(event: { detail: number }): boolean; stop(): void } {
  const start = Date.now();
  const from = lastPress;
  let left = from === null;
  const onMove = (e: MouseEvent) => {
    if (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > SLOP) {
      left = true;
      stop();
    }
  };
  const stop = () => window.removeEventListener("pointermove", onMove, true);
  if (!left) window.addEventListener("pointermove", onMove, { capture: true, passive: true });
  return { accepts: (event) => event.detail === 0 || (left && Date.now() - start >= ms), stop };
}

/** For buttons that flip in place: runs `act` for a single click and ignores the second click of a double-click. */
export const once =
  <E extends { detail: number }>(act: (event: E) => void) =>
  (event: E) => {
    if (event.detail <= 1) act(event);
  };

/**
 * Moves focus to `el`. If it is a button, an Enter on it within `ms` is the second press of the key that caused the
 * jump, so it is ignored. Returns a function that removes the guard early.
 */
export function focusGuarded(el: HTMLElement, ms = GUARD_MS): () => void {
  const until = Date.now() + ms;
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Enter") return;
    if (Date.now() >= until) return stop();
    e.preventDefault();
    e.stopPropagation();
  };
  const stop = () => el.removeEventListener("keydown", onKey);
  if (el.matches("button, [role='button']")) el.addEventListener("keydown", onKey);
  el.focus();
  return stop;
}
