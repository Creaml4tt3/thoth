/**
 * The state machine behind one open page: load, edit, save, and the conflict
 * rules. It has no React or Tiptap in it; the editor is reached through an
 * `EditorBridge`, so the safety rules are testable on their own.
 *
 * Rules (ADR-001, spec section 3.1):
 * - Every write is compare-and-swap on the hash we last read or wrote.
 * - Nothing is written when the serialized Markdown equals what is on disk.
 * - A stale hash is never sent to `writePage`: before writing we compare the
 *   disk hash; a mismatch (or a `ConflictError` from a race) opens a conflict
 *   instead. While a conflict is open the editor is frozen and nothing saves.
 * - With no local edits, a changed file reloads silently.
 * - Operations run one at a time, so a save, a reload and a resolution never interleave.
 *
 * Where the page lives is behind a `PageStore`: a file in the Private Space
 * (`vaultPageStore`, in the desktop app) or a page on a workspace server
 * (`workspace/workspace-store.ts`). A server refuses stale writes itself
 * (`If-Match`, 412), so for a workspace page the pre-write comparison is
 * skipped. A remote change still surfaces at once (ADR-0041): with no local
 * edits the page reloads and `changed` says who changed it; with local edits
 * the conflict opens right away instead of waiting for the next save.
 *
 * This module has no filesystem in it, so the web client can share it.
 */
import { basename, dirname, stripExtension } from "@thoth/domain";
import type { Writer } from "@thoth/platform";
import { en } from "../strings/en.ts";

/** One stored version of a page. `hash` identifies it: a content hash for a file, a revision id on a server. */
export interface StoredPage {
  source: string;
  hash: string;
  /** False when the page may be shown but never written (not UTF-8, or a viewer's role). */
  editable: boolean;
  /** Who wrote this version, when the store knows (a workspace revision's `authorId`). */
  author?: string | null;
  /** When the page was made and last changed (ms), and by whom (an account ID), as far as the store knows. */
  dates?: PageDates;
}

export interface PageDates {
  created?: number | null;
  updated?: number | null;
  updatedBy?: string | null;
  /** The last edit was this person's own save, in this window. */
  updatedByMe?: boolean;
}

/** Where an open page is read from and written to. */
export interface PageStore {
  /** "file": a Private Space file. "workspace": a server page, which checks revisions itself. */
  readonly kind: "file" | "workspace";
  /** The current version, or null when the page does not exist. */
  read(): Promise<StoredPage | null>;
  /**
   * Compare-and-swap write on `expected` (null: the page must not exist). Returns the new hash; a stale write throws an
   * error `isConflict` accepts. `by`: who is writing, for a Private Space page's history (ADR-0059); a server ignores it.
   */
  write(source: string, expected: string | null, by?: Writer): Promise<string>;
  /** Keeps `source` as a separate conflict copy. `ref` opens it, `label` names it to the user. */
  writeCopy(source: string, now: Date): Promise<{ ref: string; label: string }>;
  isConflict(error: unknown): boolean;
}

export interface EditorBridge {
  /** Markdown for the editor's current document, frontmatter included; null when the editor is gone (never written). */
  markdown(): string | null;
  /** Replaces the document (and undo history), keeping the cursor where possible. */
  load(source: string): void;
  setEditable(editable: boolean): void;
}

export interface DiskVersion {
  source: string;
  hash: string;
}

export interface Conflict {
  /** What is on disk now; null when the file was deleted. */
  disk: DiskVersion | null;
  /** The editor's version, frozen when the conflict opened. */
  mine: string;
}

export type SaveStatus = "idle" | "dirty" | "saving" | "saved" | "error";
export type ConflictChoice = "mine" | "theirs" | "both";
export type SaveOutcome = "saved" | "unchanged" | "conflict" | "error" | "skipped";

export interface PageState {
  phase: "loading" | "ready" | "missing" | "error";
  /** False for non-UTF-8 files: shown read-only, never written. */
  editable: boolean;
  save: SaveStatus;
  conflict: Conflict | null;
  /** Failure of the last save or conflict resolution. */
  error: string | null;
  /** The copy that kept "my" version after Keep both. */
  conflictCopy: { ref: string; label: string } | null;
  /** A workspace page reloaded because someone changed it on the server (ADR-0041); `by` is the author's ID when known. */
  changed: { by: string | null } | null;
  /** When the page was made and last changed, for the line under its title. */
  dates: PageDates;
  /** A write from outside the editor (a restore, a task's tick) runs: every editor stays read-only until it ends. */
  writing: boolean;
}

/** Whether an editor of the page may be typed in now: what a joining pane or a new editor (a mode switch) gets. */
export const canType = (state: PageState): boolean => state.editable && state.conflict === null && !state.writing;

export interface RestoreOptions {
  /**
   * Write only while the page is exactly this text: in the editor, as last read, and (a file) on disk. Otherwise
   * "conflict" and nothing is written, typing included (ADR-0060 rule 5: a template or its Undo never replaces newer edits).
   */
  expected?: string;
}

/** What `PageSession.restore` did: `replaced` is the text the page had right before it (pending edits saved first). */
export type RestoreOutcome = { replaced: string } | "conflict" | "error";

export interface PageSessionDeps {
  store: PageStore;
  editor: EditorBridge;
  /** Idle time before autosave; 0 disables it. */
  autosaveMs: number;
  now: () => Date;
  /** Called after Thoth itself wrote the page (or a copy), so views can re-query. */
  onWritten(): void;
  /** Shown when the page changed again while the conflict dialog was open. English by default. */
  changedAgain?: { disk: string; server: string };
}

export interface PageSession {
  getState(): PageState;
  subscribe(listener: () => void): () => void;
  open(): Promise<void>;
  /** The editor changed: schedule an autosave. */
  noteEdited(): void;
  save(snapshot?: string): Promise<SaveOutcome>;
  /** Compares the file on disk with what this page last saw; reloads or opens a conflict as needed. */
  checkDisk(): Promise<void>;
  resolveConflict(choice: ConflictChoice): Promise<void>;
  /** Hides the "updated by" notice. */
  dismissChange(): void;
  /** Saves pending edits before leaving the page. False means "stay": a conflict or an error needs the user. */
  flush(): Promise<boolean>;
  /** The text the page last read or wrote (in a conflict: the editor's frozen version); null before it loaded. */
  known(): string | null;
  /**
   * Writes an earlier version back (ADR-0059): pending edits are saved first, then `source` is written on the hash this
   * page knows, by `by`, and loaded into the editor. "conflict": the page changed meanwhile; nothing was written and
   * the page compares itself with the store again.
   */
  restore(source: string, by: Writer, options?: RestoreOptions): Promise<RestoreOutcome>;
  /**
   * Runs `write`, an edit made straight to the file (a tick from the Tasks view), behind any save already running, then
   * loads the new version into the editors. "unsaved": a conflict or edits not yet saved here; `write` never ran.
   */
  editOnDisk<T>(write: () => Promise<T>): Promise<T | "unsaved">;
  dispose(): void;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/** `YYYY-MM-DD HHmm` in local time. */
export function conflictStamp(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}${pad(date.getMinutes())}`;
}

/** `<dir>/<name> (conflict YYYY-MM-DD HHmm).md`, with " 2", " 3"... added when that name is taken. */
export function conflictCopyPath(path: string, date: Date, attempt = 1): string {
  const dir = dirname(path);
  const name = stripExtension(basename(path));
  const suffix = attempt > 1 ? ` ${attempt}` : "";
  const file = `${name} (conflict ${conflictStamp(date)})${suffix}.md`;
  return dir ? `${dir}/${file}` : file;
}

const message = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function createPageSession(deps: PageSessionDeps): PageSession {
  const { store, editor } = deps;
  const serverChecked = store.kind === "workspace";
  let state: PageState = { phase: "loading", editable: true, save: "idle", conflict: null, error: null, conflictCopy: null, changed: null, dates: {}, writing: false };
  const listeners = new Set<() => void>();
  /** The last content this page read from or wrote to disk. */
  let base: DiskVersion | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let chain: Promise<unknown> = Promise.resolve();
  let disposed = false;

  const set = (patch: Partial<PageState>): void => {
    if (disposed) return;
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = chain.then(task, task);
    chain = run.catch(() => undefined);
    return run;
  };

  const clearTimer = (): void => {
    if (timer) clearTimeout(timer);
    timer = undefined;
  };

  const schedule = (): void => {
    clearTimer();
    if (deps.autosaveMs > 0 && !disposed) timer = setTimeout(() => void save(), deps.autosaveMs);
  };

  const readDisk = (): Promise<StoredPage | null> => store.read();

  const adopt = (disk: DiskVersion & { editable: boolean; dates?: PageDates }): void => {
    base = { source: disk.source, hash: disk.hash };
    editor.load(disk.source);
    editor.setEditable(disk.editable);
    set({ editable: disk.editable, save: "idle", conflict: null, error: null, ...(disk.dates ? { dates: disk.dates } : {}) });
  };

  const enterConflict = async (mine: string, disk: (DiskVersion & { editable: boolean }) | null): Promise<void> => {
    if (disk && disk.source === mine) {
      // Both sides ended up identical (e.g. the same edit made elsewhere): nothing to decide.
      base = { source: disk.source, hash: disk.hash };
      set({ save: "idle", conflict: null });
      return;
    }
    clearTimer();
    editor.setEditable(false);
    set({ save: "idle", error: null, conflict: { mine, disk: disk ? { source: disk.source, hash: disk.hash } : null } });
  };

  const hasLocalEdits = (): boolean => {
    const current = editor.markdown();
    return base !== null && current !== null && current !== base.source;
  };

  const open = (): Promise<void> =>
    enqueue(async () => {
      try {
        const read = await store.read();
        if (!read) {
          set({ phase: "missing" });
          return;
        }
        base = { source: read.source, hash: read.hash };
        editor.load(read.source);
        editor.setEditable(read.editable);
        set({ phase: "ready", editable: read.editable, save: "idle", conflict: null, error: null, dates: read.dates ?? {} });
      } catch (error) {
        set({ phase: "error", error: message(error) });
      }
    });

  /** `snapshot` pins what to save (taken synchronously by `flush`, before the editor can change or go away). */
  const save = (snapshot?: string): Promise<SaveOutcome> =>
    enqueue(async (): Promise<SaveOutcome> => {
      clearTimer();
      if (disposed || !base || state.phase !== "ready" || !state.editable) return "skipped";
      if (state.conflict) return "conflict";
      const mine = snapshot ?? editor.markdown();
      if (mine === null) return "skipped";
      if (mine === base.source) {
        // Never write unchanged content (also covers edit-then-undo).
        if (state.save === "dirty") set({ save: "idle" });
        return "unchanged";
      }
      set({ save: "saving", error: null });
      try {
        if (!serverChecked) {
          // Compare before writing so a stale hash is never even offered to `writePage`.
          const disk = await readDisk();
          if (!disk || disk.hash !== base.hash) {
            await enterConflict(mine, disk);
            return state.conflict ? "conflict" : "unchanged";
          }
        }
        const hash = await store.write(mine, base.hash);
        base = { source: mine, hash };
        // Written just now, by this person: "Edited" follows without reading the page again.
        set({ dates: { ...state.dates, updated: deps.now().getTime(), updatedBy: null, updatedByMe: true } });
        deps.onWritten();
        const after = editor.markdown();
        if (after !== null && after !== mine && snapshot === undefined) {
          set({ save: "dirty" });
          schedule();
        } else {
          set({ save: "saved" });
        }
        return "saved";
      } catch (error) {
        if (store.isConflict(error)) {
          // Lost a race with another writer (or, on a server, a 412); nothing was written.
          await enterConflict(mine, await readDisk());
          return state.conflict ? "conflict" : "unchanged";
        }
        set({ save: "error", error: message(error) });
        return "error";
      }
    });

  const checkDisk = (): Promise<void> =>
    enqueue(async () => {
      if (disposed || state.phase !== "ready" || !base) return;
      let disk;
      try {
        disk = await readDisk();
      } catch {
        return; // a transient read failure is not a change
      }
      if (state.conflict) {
        // Keep the dialog truthful if the file moved again while it is open.
        if ((disk?.hash ?? null) !== (state.conflict.disk?.hash ?? null))
          set({ conflict: { mine: state.conflict.mine, disk: disk ? { source: disk.source, hash: disk.hash } : null } });
        return;
      }
      if (disk && disk.hash === base.hash) return;
      const mine = editor.markdown();
      if (mine === null) return;
      if (mine === base.source) {
        // No local edits: follow the disk silently.
        clearTimer();
        if (!disk) set({ phase: "missing", save: "idle" });
        else {
          adopt(disk);
          // ADR-0041: never a silent reload of a shared page; say who changed it.
          if (serverChecked) set({ changed: { by: disk.author ?? null } });
        }
        return;
      }
      // Local edits under a remote change: the conflict opens now, before more is typed on a stale version (ADR-0041).
      await enterConflict(mine, disk);
    });

  const resolveConflict = (choice: ConflictChoice): Promise<void> =>
    enqueue(async () => {
      const conflict = state.conflict;
      if (!conflict || disposed) return;
      try {
        if (choice === "mine") {
          // Overwrite deliberately, but still compare-and-swap against the disk version the user saw.
          const hash = await store.write(conflict.mine, conflict.disk?.hash ?? null);
          base = { source: conflict.mine, hash };
          editor.setEditable(true);
          set({ conflict: null, save: "saved", error: null, editable: true });
          deps.onWritten();
          return;
        }
        let copy: PageState["conflictCopy"] = null;
        if (choice === "both") {
          copy = await store.writeCopy(conflict.mine, deps.now());
          deps.onWritten();
        }
        if (conflict.disk) {
          adopt({ ...conflict.disk, editable: true });
        } else {
          set({ phase: "missing", conflict: null, save: "idle" });
        }
        set({ conflictCopy: copy });
      } catch (error) {
        if (store.isConflict(error)) {
          // The page changed again while the dialog was open: show the new version and let the user choose again.
          const disk = await readDisk().catch(() => null);
          const text = deps.changedAgain ?? en.editor.changedAgain;
          const again = serverChecked ? text.server : text.disk;
          set({ conflict: { mine: conflict.mine, disk: disk ? { source: disk.source, hash: disk.hash } : null }, error: again });
          return;
        }
        set({ error: message(error) });
      }
    });

  const restore = async (source: string, by: Writer, options: RestoreOptions = {}): Promise<RestoreOutcome> => {
    const { expected } = options;
    const changed = () => expected !== undefined && (editor.markdown() !== expected || base?.source !== expected);
    // Checked before pending edits are saved too: typing since is kept as typing, never written as part of this.
    if (changed()) return "conflict";
    // Pending edits first, so they are saved (and kept in history) before the old text replaces them.
    if (!(await flush())) return state.conflict ? "conflict" : "error";
    const outcome = await enqueue(async (): Promise<RestoreOutcome> => {
      if (disposed || !base || state.phase !== "ready" || !state.editable || state.conflict) return "error";
      // Read-only (in every pane: the bridge reaches them all) from the last check until the new text is loaded, so
      // nothing typed meanwhile is replaced by `editor.load`. Opened again however this ends.
      set({ writing: true });
      editor.setEditable(false);
      try {
        // Typing that came after the flush is not part of what the page is about to replace.
        if (changed() || editor.markdown() !== base.source) return "conflict";
        // The text on the page right before the restore, the just-saved edits included: what an Undo puts back.
        const replaced = base.source;
        if (source === replaced) return { replaced };
        if (!serverChecked) {
          const disk = await readDisk();
          if (!disk || disk.hash !== base.hash) return "conflict";
        }
        const hash = await store.write(source, base.hash, by);
        const typed = editor.markdown();
        base = { source, hash };
        // Typing that still reached an editor while it wrote is kept as a conflict, never loaded over.
        if (typed !== null && typed !== replaced) {
          set({ writing: false });
          await enterConflict(typed, { source, hash, editable: true });
          deps.onWritten();
          return { replaced };
        }
        editor.load(source);
        set({ save: "saved", error: null, dates: { ...state.dates, updated: deps.now().getTime(), updatedBy: null, updatedByMe: true } });
        deps.onWritten();
        return { replaced };
      } catch (error) {
        if (store.isConflict(error)) return "conflict";
        set({ error: message(error) });
        return "error";
      } finally {
        set({ writing: false });
        if (!disposed && !state.conflict) editor.setEditable(state.editable);
      }
    });
    if (outcome === "conflict") await checkDisk();
    return outcome;
  };

  const editOnDisk = <T>(write: () => Promise<T>): Promise<T | "unsaved"> =>
    enqueue(async (): Promise<T | "unsaved"> => {
      // Not shown (missing, failed, gone): nothing here to keep in step, the write checks the file itself.
      if (disposed || !base || state.phase !== "ready") return write();
      if (state.conflict || state.save === "dirty" || hasLocalEdits()) return "unsaved";
      // Read-only in every pane, joining ones and new editors too (`canType`), until the new text is loaded.
      set({ writing: true });
      editor.setEditable(false);
      try {
        const result = await write();
        const disk = await readDisk().catch(() => null);
        set({ writing: false });
        const typed = editor.markdown();
        if (!disk) set({ phase: "missing", save: "idle" });
        // Typing that still reached an editor meanwhile is kept as a conflict, never loaded over.
        else if (typed !== null && typed !== base.source) await enterConflict(typed, disk);
        else if (disk.hash !== base.hash) adopt(disk);
        return result;
      } finally {
        set({ writing: false });
        if (!disposed && !state.conflict) editor.setEditable(state.editable);
      }
    });

  async function flush(): Promise<boolean> {
    // A save being written changes what the text is compared with: the page is read once that is over, never before.
    while (state.save === "saving" && !disposed) await chain;
    if (state.conflict) return false;
    if (state.phase !== "ready" || !state.editable) return true;
    const snapshot = editor.markdown();
    if (snapshot === null || (state.save !== "dirty" && !hasLocalEdits())) return true;
    const outcome = await save(snapshot);
    return outcome === "saved" || outcome === "unchanged" || outcome === "skipped";
  }

  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    open,
    noteEdited() {
      if (disposed || state.phase !== "ready" || !state.editable || state.conflict) return;
      if (state.save !== "dirty") set({ save: state.save === "saving" ? "saving" : "dirty" });
      if (state.changed) set({ changed: null }); // typing on: the notice has been seen
      schedule();
    },
    save,
    checkDisk,
    resolveConflict,
    dismissChange: () => set({ changed: null }),
    flush,
    known: () => state.conflict?.mine ?? base?.source ?? null,
    restore,
    editOnDisk,
    dispose() {
      disposed = true;
      clearTimer();
      listeners.clear();
    },
  };
}
