/**
 * Pages New page made in this window (ADR-0060 rule 4, owner's decision 5): the template row shows on them while they
 * are empty. The mark follows the tree's first rename and is dropped once the person types in the page. A template
 * picked with "New page from template…" waits here until that rename ends, so it is filled in under the final name.
 */
import { useSyncExternalStore } from "react";
import { basename, stripExtension } from "@thoth/domain";
import { retitle } from "../shell/rename.ts";

export interface Fresh {
  /** Still in the tree's rename field. */
  renaming: boolean;
  /** The rename ended with focus free: the caret goes into the page, once. */
  write?: true;
  /** Its waiting template is being filled in. */
  applying?: true;
  /** The picker's id of a template to apply once the rename ends. */
  template?: string;
  /**
   * The text the page was made with, as the tree's rename leaves it (its heading follows the new name): the only text
   * the waiting template may replace. Anything else on the page was written by someone else.
   */
  blank?: string;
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

export const markFresh = (path: string, template?: string, blank?: string): void =>
  update(path, { renaming: true, ...(template ? { template } : {}), ...(blank !== undefined ? { blank } : {}) });

/** The page was renamed: its mark goes with it, but not a template still being filled in: that is for the old path. */
export function moveFresh(from: string, to: string): void {
  const old = fresh.get(from);
  if (!old || from === to) return;
  const { applying: _, ...mark } = old;
  fresh.delete(from);
  const stem = (p: string) => stripExtension(basename(p));
  update(to, mark.blank === undefined ? mark : { ...mark, blank: retitle(to, mark.blank, stem(from), stem(to)) });
}

/** Focus is nowhere, in a rename field that is saving, or on the page's "Start writing…": the page may take it. */
export function focusIsFree(): boolean {
  const active = document.activeElement;
  return active === null || active === document.body || active.matches(".tree-rename:disabled, .template-write button");
}

/** The page's rename in the tree ended. True when the caret goes into the page: it is a page just made, and focus is `free`. */
export function renameEnded(path: string, free: boolean): boolean {
  const mark = fresh.get(path);
  if (!mark?.renaming) return mark?.write === true;
  update(path, { ...mark, renaming: false, ...(free ? { write: true as const } : {}) });
  // The page's editor may still be loading: focus that goes anywhere meanwhile (another row's name) keeps the caret.
  if (free) document.addEventListener("focusin", () => wrote(path), { once: true });
  return free;
}

/** The caret has gone into the page, or focus went elsewhere first. */
export function wrote(path: string): void {
  const mark = fresh.get(path);
  if (!mark?.write) return;
  const { write: _, ...rest } = mark;
  update(path, rest);
}

export const dropFresh = (path: string): void => void (fresh.has(path) && update(path, undefined));

/** Focus has gone nowhere since the page's rename ended: the caret is still the page's to take. */
export const awaitsCaret = (path: string): boolean => fresh.get(path)?.write === true;

/** The waiting template, once, and the only text it may replace: the caller applies it, then calls `templateDone`. */
export function takeTemplate(path: string): { id: string; blank: string | undefined } | undefined {
  const mark = fresh.get(path);
  if (!mark?.template || mark.renaming) return undefined;
  update(path, { renaming: false, applying: true, ...(mark.write ? { write: true as const } : {}) });
  return { id: mark.template, blank: mark.blank };
}

export const templateDone = (path: string): void => void (fresh.get(path)?.applying && update(path, { renaming: false }));

export const freshMark = (path: string): Fresh | undefined => fresh.get(path);

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

export function useFresh(path: string): Fresh | undefined {
  return useSyncExternalStore(subscribe, () => fresh.get(path), () => fresh.get(path));
}
