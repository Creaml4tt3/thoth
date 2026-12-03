/**
 * "Hide starter templates" (spec 2026-12-03 §3 rule 5, owner's decision 9): a preference of this computer for one
 * Private Space, kept in the webview's localStorage like the sidebar's layout; the key names the Space's folder. One
 * state per Space in this window: the picker and the row read the same one (`useStartersHidden`).
 */
import { useSyncExternalStore } from "react";
export const STARTERS_HIDDEN_PREFIX = "thoth.desktop.startersHidden.";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage can be disabled; the starters then show
  }
}

export const startersHidden = (root: string): boolean => storage()?.getItem(STARTERS_HIDDEN_PREFIX + root) === "1";

/** Set in this window (storage full or disabled keeps it here). */
const overrides = new Map<string, boolean>();
const listeners = new Set<() => void>();

export function setStartersHidden(root: string, hidden: boolean): void {
  try {
    const store = storage();
    if (!store) throw new Error("no storage");
    if (hidden) store.setItem(STARTERS_HIDDEN_PREFIX + root, "1");
    else store.removeItem(STARTERS_HIDDEN_PREFIX + root);
    overrides.delete(root);
  } catch {
    // full or disabled storage: the choice lasts until the window closes
    overrides.set(root, hidden);
  }
  for (const listener of [...listeners]) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether this Space's starters are hidden; re-renders everything that shows them when it changes. */
export function useStartersHidden(root: string): boolean {
  const get = () => overrides.get(root) ?? startersHidden(root);
  return useSyncExternalStore(subscribe, get, get);
}
