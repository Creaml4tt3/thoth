/**
 * What waits for the person's answer (spec 5.8): an agent's changes, a connected app's proposed changes, an app asking
 * permission. Each source offers its items here (`useWaitingSource`); the card in the panel's bottom slot
 * (WaitingCard.tsx) shows them, oldest first. An item stays until its source drops it, after the answer. A source
 * that leaves takes its items with it.
 *
 * Every answer says so on a toast with Undo (spec 5.8), under one id per item (`waiting:<id>`), so a newer choice about
 * it retires the older Undo. A Decline is held back while its Undo can run: the card leaves at once, the decline is sent
 * when the toast goes, and Undo brings the card back. A window that closes meanwhile sent nothing: the card waits again.
 */
import { useEffect, useSyncExternalStore } from "react";
import { lineDiff } from "@thoth/app-ui/editor/ConflictDialog.tsx";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import type { Vault } from "@thoth/local-store";
import type { DesktopStrings } from "../../strings/index.ts";
import { undoEdits, type AppliedEdit } from "../connected-apps/undo.ts";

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
  /** Thoth's own run this is: its notification is this item while it waits, so the bell lists and counts it once. */
  runId?: string;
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
/**
 * Declined items kept off the card: null while Undo can bring them back; once sent, the item as it was then, until its
 * source offers something else under that id (it dropped it, or the same app proposed again).
 */
const held = new Map<string, WaitingItem | null>();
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
  for (const [id, sent] of held) if (sent && !all.includes(sent)) held.delete(id);
  snapshot = all.filter((i) => !held.has(i.id)).sort((a, b) => since.get(a.id)! - since.get(b.id)!);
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

const showing = new Set<(id: string | undefined) => void>();

/**
 * Brings the card up, unfolded, at `id` (else the one it shows), with focus on its safe button: the bell's waiting
 * entries and ⌘K's "Show what is waiting for you" (spec 5.9, 5.10), where the person asked for it.
 */
export function showWaiting(id?: string): void {
  for (const show of showing) show(id);
}

/** The card listens here (WaitingCard.tsx). */
export function onShowWaiting(show: (id: string | undefined) => void): () => void {
  showing.add(show);
  return () => void showing.delete(show);
}

export interface UndoLabels {
  undo: string;
  failed(message: string): string;
}

/** What to say after an Undo ran; `error` keeps the toast until closed. */
export type Said = { message: string; error?: boolean };

const failure = (labels: UndoLabels, error: unknown) => labels.failed(error instanceof Error ? error.message : String(error));

/** The toast after an answer, with Undo when `undo` is given; what Undo says replaces it. */
export function answered(id: string, message: string, labels: UndoLabels, undo?: () => Promise<Said>): void {
  const tid = `waiting:${id}`;
  const actions = undo
    ? [
        {
          label: labels.undo,
          undo: true,
          onClick: () =>
            void undo().then(
              (said) => toast(said.message, { kind: said.error ? "error" : "success", id: tid }),
              (error: unknown) => toast(failure(labels, error), { kind: "error", id: tid }),
            ),
        },
      ]
    : [];
  toast(message, { kind: "success", id: tid, actions });
}

/** Decline with Undo: the card leaves now; `send` runs once the toast can no longer take it back. */
export function declineLater(id: string, message: string, labels: UndoLabels, send: () => Promise<void>): void {
  const tid = `waiting:${id}`;
  held.set(id, null);
  publish();
  let undone = false;
  toast(message, {
    kind: "success",
    id: tid,
    actions: [
      {
        label: labels.undo,
        undo: true,
        onClick: () => {
          undone = true;
          held.delete(id);
          publish();
        },
      },
    ],
    onRetire: () => {
      if (undone) return;
      held.set(id, [...sources.values()].flat().find((i) => i.id === id) ?? null);
      if (held.get(id) === null) held.delete(id);
      void send().catch((error: unknown) => {
        // Not declined after all: it waits on the card again, with why.
        held.delete(id);
        publish();
        toast(failure(labels, error), { kind: "error", id: tid });
      });
    },
  });
}

/**
 * Undo for applied changes. What the editor holds is saved first, so Undo reads the person's latest typing and never
 * writes under an unsaved edit; then the changes are taken back by text (undo.ts) and the views are told.
 */
export function undoChanges(
  session: { vault: Vault; flushAll(): Promise<boolean>; refresh(changed?: readonly string[]): Promise<void> },
  edits: readonly AppliedEdit[],
  t: DesktopStrings["waiting"],
  notPages = 0,
): () => Promise<Said> {
  return async () => {
    if (!(await session.flushAll())) return { message: t.unsaved, error: true };
    const outcome = await undoEdits(session.vault, edits);
    if (outcome.undone.length > 0) await session.refresh(outcome.undone).catch(() => undefined);
    const said = [
      outcome.undone.length > 0 || outcome.refused.length === 0 ? t.undone : null,
      outcome.kept > 0 ? t.kept(outcome.kept) : null,
      outcome.refused.length > 0 ? t.refused(outcome.refused.length) : null,
      notPages > 0 ? t.notPages(notPages) : null,
    ];
    return { message: said.filter(Boolean).join(" "), error: outcome.refused.length > 0 };
  };
}
