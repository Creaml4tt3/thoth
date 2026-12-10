/**
 * Page history (ADR-0059), shared by Private Space and workspace pages: the entries a History dialog lists, where they
 * come from (`HistorySource`), how they group by day, and the line comparison of one version with the page now.
 */
import { diffLines } from "diff";
import type { Writer } from "@thoth/platform";
import type { Strings } from "../strings/en.ts";

export interface HistoryEntry {
  id: string;
  /** When this version was last saved (ms). */
  at: number;
  /** Who wrote it, in words. */
  label: string;
  size: number;
  hash: string;
  /** The page as it is now (the newest entry). */
  current: boolean;
}

export interface HistoryPage {
  /** Newest first. */
  entries: HistoryEntry[];
  /** Pass to `list` for older entries; null when there are none. */
  next: string | null;
  /** The page is too large to keep versions of. */
  tooLarge?: boolean;
  /** The server keeps versions this many days. */
  retentionDays?: number;
}

/**
 * `replaced`: restored; the text the page had right before, pending edits included (what Undo puts back). `refused`:
 * this version cannot replace the page, and why (a workspace page that was a folder then).
 */
export type RestoreResult = { replaced: string } | "conflict" | "error" | { refused: string };

export interface HistorySource {
  list(cursor?: string): Promise<HistoryPage>;
  read(id: string): Promise<string>;
  /**
   * Writes `text` as the page through its page session: compare-and-swap on what the session knows (spec §1.8). `undo`:
   * this takes back a restore, so the edits since are kept as "You, before Undo" where the history can say so.
   */
  restore(entry: HistoryEntry, text: string, options?: { undo?: boolean }): Promise<RestoreResult>;
}

/** Who wrote a version, in words (spec §1.3). `when` formats a restored version's time. */
export function writerLabel(by: Writer, t: Strings["history"]["by"], when: (at: number) => string): string {
  switch (by.kind) {
    case "you":
      return t.you;
    case "app":
      return by.via === "proposal" ? t.proposal(by.app) : by.via === "assistant" ? t.assistant(by.app) : t.app(by.app);
    case "import":
      return t.import;
    case "transfer":
      return t.transfer;
    case "restore":
      return t.restore(when(by.at));
    case "outside":
      return by.closed ? t.closed : t.outside;
    case "first":
      return t.first;
    case "beforeUndo":
      return t.beforeUndo;
  }
}

/** Days of the user's calendar, newest first: "today", "yesterday", else the local date as `YYYY-MM-DD`. */
export function groupByDay(entries: readonly HistoryEntry[], now: Date): { day: string; entries: HistoryEntry[] }[] {
  const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const today = key(now);
  const yesterday = key(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1));
  const groups: { day: string; entries: HistoryEntry[] }[] = [];
  for (const entry of entries) {
    const k = key(new Date(entry.at));
    const day = k === today ? "today" : k === yesterday ? "yesterday" : k;
    const last = groups[groups.length - 1];
    if (last?.day === day) last.entries.push(entry);
    else groups.push({ day, entries: [entry] });
  }
  return groups;
}

export type DiffLine = { kind: "same" | "add" | "del"; text: string };
export type DiffRow = DiffLine | { kind: "fold"; lines: string[] };

/** Unchanged lines kept around a change; a longer run of unchanged lines folds. */
const CONTEXT = 2;
const FOLD_OVER = 6;

/** Line diff from `before` to `after`, as the conflict dialog and the agent review show it. */
export function lineDiff(before: string, after: string): DiffLine[] {
  return diffRows(before, after) ?? [];
}

/** `lineDiff`, or null when the diff gave up after `timeout` ms (jsdiff 9 returns undefined then). */
function diffRows(before: string, after: string, timeout?: number): DiffLine[] | null {
  const parts = timeout === undefined ? diffLines(before, after) : diffLines(before, after, { timeout });
  if (!parts) return null;
  const lines: DiffLine[] = [];
  for (const part of parts) {
    const kind = part.added ? "add" : part.removed ? "del" : "same";
    const chunk = part.value.endsWith("\n") ? part.value.slice(0, -1) : part.value;
    for (const text of chunk.split("\n")) lines.push({ kind, text });
  }
  return lines;
}

/**
 * `before` (an earlier version) against `after` (the page now): the rows with long unchanged runs folded, and how many
 * lines were added and removed. "too-different" when the diff takes longer than `timeout` ms.
 */
export function compare(before: string, after: string, timeout = 1000): { rows: DiffRow[]; added: number; removed: number } | "too-different" {
  const lines = diffRows(before, after, timeout);
  if (!lines) return "too-different";
  const rows: DiffRow[] = [];
  let run: string[] = [];
  const flush = (atEnd: boolean) => {
    const atStart = rows.length === 0;
    const head = atStart ? 0 : CONTEXT;
    const tail = atEnd ? 0 : CONTEXT;
    if (run.length > FOLD_OVER && run.length > head + tail) {
      for (const text of run.slice(0, head)) rows.push({ kind: "same", text });
      rows.push({ kind: "fold", lines: run.slice(head, run.length - tail) });
      for (const text of run.slice(run.length - tail)) rows.push({ kind: "same", text });
    } else for (const text of run) rows.push({ kind: "same", text });
    run = [];
  };
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === "same") {
      run.push(line.text);
      continue;
    }
    flush(false);
    rows.push(line);
    if (line.kind === "add") added++;
    else removed++;
  }
  flush(true);
  return { rows, added, removed };
}

/** For each entry whose text an older loaded entry has too (a restore, or an undone change), that older entry. */
export function sameTextAs(entries: readonly HistoryEntry[]): Map<string, HistoryEntry> {
  const same = new Map<string, HistoryEntry>();
  for (const [i, entry] of entries.entries()) {
    const older = entries.slice(i + 1).find((e) => e.hash === entry.hash);
    if (older) same.set(entry.id, older);
  }
  return same;
}
