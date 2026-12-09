/**
 * What waits for the person's answer (spec 5.8): an agent's changes, a connected app's proposed changes, an app asking
 * permission. Each source offers its items here (`useWaitingSource`); the card in the panel's bottom slot
 * (WaitingCard.tsx) shows them, oldest first. An item stays until its source drops it, after the answer. A source
 * that leaves takes its items with it.
 */
import { useEffect, useSyncExternalStore } from "react";
import { lineDiff } from "@thoth/app-ui/editor/ConflictDialog.tsx";

/** Who asks: a connected app (its tile and the "App" badge) or Thoth's own assistant (Thoth's face). */
export type WaitingWho = { app: string } | { thoth: true };

/** Lines a page change adds and removes (the review's line diff). */
export function countLines(before: string | null | undefined, after: string | null | undefined): Required<Pick<WaitingFile, "added" | "removed">> {
  const rows = lineDiff(before ?? "", after ?? "");
  return { added: rows.filter((r) => r.kind === "add").length, removed: rows.filter((r) => r.kind === "del").length };
}

export interface WaitingFile {
  path: string;
  /** Lines added and removed; absent for a file that is not a page. */
  added?: number;
  removed?: number;
}

interface Base {
  id: string;
  who: WaitingWho;
  title: string;
  /** A short line under the title (the agent or app). */
  meta?: string;
}

export interface ChangesItem extends Base {
  kind: "changes";
  files: WaitingFile[];
  /** The space the pages are in: `key` compares with the space on screen, `name` is said on the card. */
  space: { key: string; name: string };
  review(): void;
  /** Absent: nothing can be applied without a look (each change conflicted), so only Review and Decline show. */
  applyAll?: (() => Promise<void> | void) | undefined;
  decline(): Promise<void> | void;
}

export interface PermissionItem extends Base {
  kind: "permission";
  body: string[];
  allow(): Promise<void> | void;
  deny(): Promise<void> | void;
}

export type WaitingItem = ChangesItem | PermissionItem;

const sources = new Map<string, readonly WaitingItem[]>();
/** When each item was first offered: the card's order, kept while it waits. */
const since = new Map<string, number>();
let order = 0;
let snapshot: readonly WaitingItem[] = [];
const listeners = new Set<() => void>();

function publish(): void {
  const all = [...sources.values()].flat();
  const ids = new Set(all.map((i) => i.id));
  for (const id of since.keys()) if (!ids.has(id)) since.delete(id);
  for (const item of all) if (!since.has(item.id)) since.set(item.id, ++order);
  snapshot = all.sort((a, b) => since.get(a.id)! - since.get(b.id)!);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Offers `items` under `key` while the caller is mounted; pass a memoised list (each new list is published). */
export function useWaitingSource(key: string, items: readonly WaitingItem[]): void {
  useEffect(() => {
    sources.set(key, items);
    publish();
  }, [key, items]);
  useEffect(
    () => () => {
      sources.delete(key);
      publish();
    },
    [key],
  );
}

/** Everything waiting, oldest first. */
export function useWaiting(): readonly WaitingItem[] {
  return useSyncExternalStore(subscribe, () => snapshot);
}
