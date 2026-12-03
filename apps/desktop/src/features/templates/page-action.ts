/**
 * "Start this page from a template…" for the command palette (ADR-0060 rule 6): the active page registers it while it
 * is an empty Private Space page; with none, the palette does not offer it.
 */
import { useSyncExternalStore } from "react";

let current: (() => void) | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};

/** Returns the function that withdraws it (later registrations are left alone). */
export function registerApplyTemplate(run: () => void): () => void {
  current = run;
  emit();
  return () => {
    if (current !== run) return;
    current = null;
    emit();
  };
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const get = () => current;

export function useApplyTemplate(): (() => void) | null {
  return useSyncExternalStore(subscribe, get, get);
}
