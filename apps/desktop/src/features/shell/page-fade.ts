/**
 * Page switches (spec 3.5 and 4, rule 1): the new page body fades in over --thoth-dur-page (100ms) when the switch came
 * from the pointer, and not at all when it came from a key, from the program (a tab that closed itself) or under reduced
 * motion. Opacity only; nothing waits for it and it never moves focus.
 */
import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { motionOff } from "@thoth/app-ui/ui/presence.ts";
import type { Layout } from "@thoth/app-ui/tabs/layout.ts";
import type { Tab } from "@thoth/app-ui/tabs/model.ts";

/** A press longer ago than this did not ask for the switch (a page that opened later, after a load). */
const POINTER_WINDOW_MS = 1000;

/** The last input: a pointer press or a key, and when (performance.now()). */
export interface LastInput {
  kind: "pointer" | "key" | null;
  at: number;
}

/** True when the switch seen at `now` came from the pointer. */
export function fromPointer(input: LastInput, now: number): boolean {
  return input.kind === "pointer" && now - input.at <= POINTER_WINDOW_MS;
}

/** What a pane shows, for telling a page switch from a re-render: the tab and its page, not a Settings section. */
export function shownKey(tab: Tab | undefined): string {
  if (!tab) return "";
  const t = tab.target;
  const what = t.kind === "page" ? t.path : t.kind === "workspace" ? `${t.server}\n${t.workspace}\n${t.page}` : t.kind === "agent-run" ? t.run : t.kind === "board" ? (t.path ?? "") : "";
  return `${tab.id}\n${t.kind}\n${what}`;
}

/** Fades `el` in over the page duration token, unless motion is off. */
export function fadeIn(el: Element | null | undefined): Animation | null {
  if (!el || motionOff() || typeof el.animate !== "function") return null;
  const style = getComputedStyle(el);
  // "100ms", or ".1s" once the CSS is minified.
  const value = style.getPropertyValue("--thoth-dur-page").trim();
  const ms = Number.parseFloat(value) * (/[^m]s$/.test(value) ? 1000 : 1);
  if (!(ms > 0)) return null;
  return el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: ms, easing: style.getPropertyValue("--thoth-ease-out").trim() || "ease-out", id: "thoth-page-fade" });
}

/** Fades the body of each pane whose page changed, when the change came from a pointer press. */
export function usePageFade(layout: Layout, root: RefObject<HTMLElement | null>): void {
  const input = useRef<LastInput>({ kind: null, at: 0 });
  useEffect(() => {
    const pointer = () => void (input.current = { kind: "pointer", at: performance.now() });
    const key = () => void (input.current = { kind: "key", at: performance.now() });
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", key, true);
    return () => {
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", key, true);
    };
  }, []);
  const keys = layout.panes.map((pane) => shownKey(pane.tabs.find((tab) => tab.id === pane.active) ?? pane.tabs[0]));
  const joined = keys.join("\u0000");
  const before = useRef(keys);
  useLayoutEffect(() => {
    const old = before.current;
    before.current = keys;
    if (!fromPointer(input.current, performance.now())) return;
    keys.forEach((key, index) => {
      if (old[index] !== undefined && old[index] !== key) fadeIn(root.current?.querySelector(`[data-pane="${index}"] .tab-panel > *`));
    });
    // `joined` is `keys`, as a value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [joined, root]);
}
