/**
 * Pages New page made in this window (ADR-0060 rule 4, owner's decision 5): the template row shows on them while they
 * are empty. The mark follows the tree's first rename and is dropped once the person types in the page. A template
 * picked with "New page from template…" waits here until that rename ends, so it is filled in under the final name.
 */
import { useSyncExternalStore } from "react";

export interface Fresh {
  /** Still in the tree's rename field. */
  renaming: boolean;
  /** The picker's id of a template to apply once the rename ends. */
  template?: string;
}

const fresh = new Map<string, Fresh>();
const listeners = new Set<() => void>();
const emit = () => {
  for (const listener of [...listeners]) listener();
};
const update = (path: string, next: Fresh | undefined) => {
  if (next) fresh.set(path, next);
  else fresh.delete(path);
  emit();
};

export const markFresh = (path: string, template?: string): void => update(path, { renaming: true, ...(template ? { template } : {}) });

/** The page was renamed: its mark goes with it. */
export function moveFresh(from: string, to: string): void {
  const mark = fresh.get(from);
  if (!mark || from === to) return;
  fresh.delete(from);
  update(to, mark);
}

export function renameEnded(path: string): void {
  const mark = fresh.get(path);
  if (mark?.renaming) update(path, { ...mark, renaming: false });
}

export const dropFresh = (path: string): void => void (fresh.has(path) && update(path, undefined));

/** The waiting template, once: the caller applies it. */
export function takeTemplate(path: string): string | undefined {
  const mark = fresh.get(path);
  if (!mark?.template || mark.renaming) return undefined;
  update(path, { renaming: false });
  return mark.template;
}

export const freshMark = (path: string): Fresh | undefined => fresh.get(path);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useFresh(path: string): Fresh | undefined {
  return useSyncExternalStore(subscribe, () => fresh.get(path), () => fresh.get(path));
}
