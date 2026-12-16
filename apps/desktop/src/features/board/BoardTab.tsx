/**
 * A Board tab (ADR-0056): the Overview of every page (`path` undefined) or one `.canvas` board, with a small header
 * (board switcher, New board, Add note on a board, date, tag and folder filters on the Overview) in the view's top bar.
 *
 * - The Overview has three views (ADR-0066), chosen per Space for the session: Sky (the default, SkyView: each page a
 *   star around the Moon, nearer the more recently edited), Notes (the desk BoardView) and List (BoardView's List
 *   view). The filters apply to all three. The desk is laid out only once Notes or List shows: the Sky places its
 *   memories from its own layout. Each view has its own bar, so the switch's button gets focus again after a switch.
 * - Data: `vault.graph()` and the folder colours, read again whenever the index revision changes; a board's file too,
 *   while no save is pending (another app may have changed it). A board that is gone or cannot be read says so and is
 *   never written.
 * - Saving: moves, pins and removals show at once and are queued; 500 ms after the last one they are written in one
 *   `boardStore.save` (which merges once on a conflict). A failed save says so and reads the file again. The queue is
 *   registered with the session's `flushAll`, so switching or closing tabs, windows or the Private Space writes it first.
 * - Memories (spec 2026-11-25 §3, Overview only): the memory folder's pages are memory cards, not notes, behind a
 *   Memories toggle (on by default, kept for the session per Space). They never take part in the page layout (its key
 *   leaves them out): each is placed once near the pages it links or mentions (`placeNear`), and keeps that place for
 *   the session. Mentions are matched by `mentionRunner` (a worker above 300 pages).
 * - Live: what an agent saves or forgets while the Overview is open comes through `memoryEventQueue` once the index has
 *   it. A new memory flies in, and the status says so with Undo while that save is still the newest change to it (the
 *   host trashes it only while it is unchanged). A forgotten one fades out, and focus moves on if it was there.
 * - Link (a dotted string's button): the mention in the memory becomes a link, through the same code as Connections'
 *   Link, in one read and one compare-and-swap write: a memory changed since writes nothing and says so. "Turn into a
 *   page": `<Area>.md` at the top (`<Area> 2.md` when taken, a safe name for any topic), with a title, an empty "In my
 *   words" and a "From memories" list linking each memory by its path; opened in a new tab. Memories are not changed.
 * - Undo/redo covers moves, pins, removals and drawn links for the tab's life: the history lives outside the component
 *   (only the current tab is mounted), per tab and board. After a drawn link is written or undone the session is
 *   refreshed, so an open editor of the source page is not left stale.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { basename, dirname, stripExtension } from "@thoth/domain";
import { ageDays, canUndoMemory, ConflictError, endedAt, inMemoryFolder, isStale, loadMemories, loadMemoriesAt, MEMORY_FOLDER, NotFoundError, readOrder, replacers, safePageName, undoMemory, type Memory } from "@thoth/local-store";
import { LinkResolver } from "@thoth/content";
import { linkMention } from "@thoth/app-ui/connections/mentions.ts";
import { requestCaretUnder } from "@thoth/app-ui/editor/caret-request.ts";
import { linkText } from "../editor/PrivateConnections.tsx";
import { BoardView, cancelPresses, NotePicker, NOTE_H, NOTE_W, type BoardActions } from "@thoth/app-ui/board/BoardView.tsx";
import { SkyView, useToday } from "@thoth/app-ui/board/SkyView.tsx";
import { skyFilter, type SkyDate } from "@thoth/app-ui/board/sky-model.ts";
import { applyChanges, CanvasError, newNodeId, pinnedPaths, type BoardChange, type CanvasFile, type CanvasNode } from "@thoth/app-ui/board/canvas.ts";
import { createHistory, type HistoryEntry } from "@thoth/app-ui/board/history.ts";
import { layoutOverviewAsync, placeNear } from "@thoth/app-ui/board/layout.ts";
import { agentOf, areaOf, memoryLayer, mentionCandidates, type MemoryInput, type MentionString } from "@thoth/app-ui/board/memory-model.ts";
import { mentionRunner } from "@thoth/app-ui/board/mention-runner.ts";
import { memoryEventQueue, type MemoryEvent } from "@thoth/app-ui/board/memory-events.ts";
import { boardExtras, boardNotes, overviewNotes, type Graph } from "@thoth/app-ui/board/model.ts";
import { shellRoot } from "@thoth/app-ui/order/ContextMenu.tsx";
import { focusTreeItem } from "@thoth/app-ui/order/tree-keys.ts";
import { allTabs } from "@thoth/app-ui/tabs/layout.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { Select } from "@thoth/app-ui/ui/Select.tsx";
import { useSession } from "../../app/context.ts";
import { RenameError, renameProblemText } from "../shell/rename.ts";
import { targetFolder } from "../shell/target-folder.ts";
import { boardKeep, boardStore, type Board } from "./board-store.ts";
import { drawLink } from "./draw-link.ts";

const SAVE_MS = 500;
/** How long a memory an agent just saved stays highlighted. */
const FRESH_MS = 4000;
type Point = { x: number; y: number };

/**
 * Overview positions (top-left corners) for the session, per Private Space: laid out again only when the set of pages
 * changes, and then pages that had a place keep it.
 */
const overviewCache = new Map<string, { key: string; positions: Map<string, Point> }>();
/** Memory cards' places for the session, per Private Space: placed once, never moved by a new page or memory. */
const memoryPlaces = new Map<string, Map<string, Point>>();
/** The Memories toggle, per Private Space for the session (on by default). */
const memoriesShown = new Map<string, boolean>();
type OverviewView = "sky" | "notes" | "list";
/** The Overview's view, per Private Space for the session (the Sky by default). */
const overviewView = new Map<string, OverviewView>();
const DATES: SkyDate[] = ["any", "today", "week", "month", "year", "older"];

const stem = (path: string) => stripExtension(basename(path));

/**
 * What outlives a mount of a board tab (only the current tab is mounted): its undo history, the chain of its saves (a
 * remount reads the file after the last save), and the mounted instance's handlers the history entries call.
 */
interface Slot {
  history: ReturnType<typeof createHistory>;
  saving: Promise<unknown>;
  change(ch: BoardChange): void;
  say(text: string): void;
}
const slots = new Map<string, Slot>();
/** The undo step a held arrow key is growing: the note and where its repeats got to. */
interface HeldMove { id: string; to: { x: number; y: number }; entry: HistoryEntry }
const slotKey = (root: string, tab: string, path: string | undefined) => `${root}\n${tab}\n${path ?? ""}`;

type Loaded = { kind: "loading" } | { kind: "ready"; canvas: CanvasFile } | { kind: "gone" } | { kind: "invalid" };

export function BoardTab({ tabId, path }: { tabId: string; path?: string | undefined }) {
  const { platform, vault, connection, revision, changedPaths, refresh, flushAll, registerFlush, openPage, openFolder, tabs } = useSession();
  const strings = useStrings();
  const t = strings.board;
  const tm = t.memory;
  const store = useMemo(() => boardStore(vault), [vault]);
  const [graph, setGraph] = useState<Graph | null>(null);
  const [colors, setColors] = useState<Record<string, string>>({});
  const [boards, setBoards] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [dialog, setDialog] = useState<"new" | "add" | null>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  /** A press on Add note while its picker was open: that press closed it, so its click must not open it again. */
  const addWasOpen = useRef(false);
  const keep = useMemo(() => boardKeep(connection.root, path), [connection.root, path]);

  // The memory folder: known once the host says (below). Here so a revision that only changed memories is cheap.
  const memoryFolderRef = useRef<string | null>(null);
  const graphRef = useRef<Graph | null>(null);
  graphRef.current = graph;
  /** Memory paths changed since the graph was last read or patched; null when a full read is owed. */
  const graphOwed = useRef<Set<string> | null>(null);
  useEffect(() => {
    let live = true;
    // Only memory files changed (an agent saved one): patch them into the graph instead of reading all of it again
    // (5,000 pages took seconds). Pages, tags, folders and boards are as they were. One save comes as several quick
    // revisions, each cancelling the last: what a cancelled one owed is patched with the next.
    const owed = owing(graphOwed, changedPaths, graphRef.current ? memoryFolderRef.current : null);
    const old = graphRef.current;
    if (owed && old) {
      void patchMemories(vault, old, [...owed]).then(
        (g) => {
          if (!live) return;
          graphOwed.current = new Set();
          setGraph(g);
        },
        () => undefined,
      );
      return () => void (live = false);
    }
    void Promise.all([vault.graph(), readOrder(vault), store.list()]).then(
      ([g, order, list]) => {
        if (!live) return;
        graphOwed.current = new Set();
        setGraph(g);
        setColors(order.colors ?? {});
        setBoards(list);
      },
      () => undefined, // the vault may have closed while this was in flight
    );
    return () => {
      live = false;
    };
  }, [vault, store, revision]);

  // ---------------------------------------------------------------- the Overview's memories
  /** The memory folder (the host's choice for this Space), or null until known. */
  const [memoryFolder, setMemoryFolder] = useState<string | null>(() => {
    const known = platform?.connectedApps ? null : MEMORY_FOLDER;
    memoryFolderRef.current = known;
    return known;
  });
  useEffect(() => {
    let live = true;
    void platform?.connectedApps?.settings().then(
      (s) => live && setMemoryFolder((memoryFolderRef.current = s.memoryFolders?.[connection.root] ?? MEMORY_FOLDER)),
      () => live && setMemoryFolder((memoryFolderRef.current = MEMORY_FOLDER)),
    );
    return () => void (live = false);
  }, [platform, connection.root]);
  const [memories, setMemories] = useState<Memory[]>([]);
  /** The memories last read in full or patched, which a memory-only revision updates in place. */
  const memoriesRead = useRef<Memory[] | null>(null);
  /** As `graphOwed`, for the memories. */
  const memoriesOwed = useRef<Set<string> | null>(null);
  // Read once the pages are laid out: the pages draw first, and the memories' reads never hold up the graph's.
  const [laidOut, setLaidOut] = useState(false);
  useEffect(() => {
    if (path !== undefined || memoryFolder === null || !laidOut) return;
    let live = true;
    // Only some memories changed: read just those (listing every page of a big Space takes seconds).
    const only = owing(memoriesOwed, changedPaths, memoriesRead.current ? memoryFolder : null);
    const read = only
      ? loadMemoriesAt(vault, [...only], memoryFolder).then((found) => {
          const next = new Map(memoriesRead.current!.map((m) => [m.path, m]));
          for (const { path: p, memory } of found) memory ? next.set(p, memory) : next.delete(p);
          return [...next.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
        })
      : loadMemories(vault, memoryFolder).then(({ about, memories }) => (about?.text ? [about, ...memories] : memories)); // About me is a card once it has text
    void read.then(
      (list) => {
        if (!live) return;
        memoriesOwed.current = new Set();
        memoriesRead.current = list;
        setMemories(list);
      },
      () => undefined,
    );
    return () => void (live = false);
  }, [vault, memoryFolder, path, revision, laidOut]); // eslint-disable-line react-hooks/exhaustive-deps
  const [showMemories, setShowMemories] = useState(() => memoriesShown.get(connection.root) ?? true);
  const toggleMemories = () => {
    memoriesShown.set(connection.root, !showMemories);
    setShowMemories(!showMemories);
  };
  const [view, setView] = useState<OverviewView>(() => overviewView.get(connection.root) ?? "sky");
  const tabRoot = useRef<HTMLDivElement>(null);
  /** The switch was pressed: its bar is the view's, so the new view's pressed button takes the focus back. */
  const viewChosen = useRef(false);
  const chooseView = (v: OverviewView) => {
    overviewView.set(connection.root, v);
    viewChosen.current = v !== view;
    setView(v);
  };
  useEffect(() => {
    if (!viewChosen.current) return;
    viewChosen.current = false;
    tabRoot.current?.querySelector<HTMLElement>('.board-views [aria-pressed="true"]')?.focus();
  }, [view]);
  const [agent, setAgent] = useState<string | null>(null);

  // ---------------------------------------------------------------- live: memories agents save while it is open
  const [fresh, setFresh] = useState<ReadonlySet<string>>(new Set());
  const [fading, setFading] = useState<ReadonlySet<string>>(new Set());
  const [liveNote, setLiveNote] = useState<{ text: string; undo?: MemoryEvent } | null>(null);
  const indexedHash = useRef(new Map<string, string>());
  const memoryQueue = useRef<ReturnType<typeof memoryEventQueue> | null>(null);
  const applyLive = useRef<(batch: MemoryEvent[]) => void>(() => undefined);
  const freshTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(freshTimer.current), []);
  /** Saves shown in a row (one status for several, "Agents saved 5 memories"). */
  const savedRun = useRef({ n: 0, at: 0 });
  applyLive.current = (batch) => {
    const created = batch.filter((e) => e.action === "created");
    const forgot = batch.filter((e) => e.action === "forgot");
    // Fresh cards add up while saves keep coming; the highlight goes FRESH_MS after the last one.
    if (created.length) {
      setFresh((f) => new Set([...f, ...created.map((e) => e.path)]));
      clearTimeout(freshTimer.current);
      freshTimer.current = setTimeout(() => setFresh(new Set()), FRESH_MS);
    }
    if (forgot.length) {
      setFading(new Set(forgot.map((e) => e.path)));
      // Focus never stays on a card that is going: the next memory in the List view's order, else the board.
      const active = document.activeElement as HTMLElement | null;
      if (active?.dataset.path && forgot.some((e) => e.path === active.dataset.path)) {
        const rows = [...document.querySelectorAll<HTMLElement>(".board-memory[data-path]")].filter((el) => !forgot.some((e) => e.path === el.dataset.path));
        (rows[0] ?? document.querySelector<HTMLElement>(".board-paper"))?.focus();
      }
    }
    const last = batch[batch.length - 1]!;
    savedRun.current = created.length && savedRun.current.at > Date.now() - FRESH_MS ? { n: savedRun.current.n + created.length, at: Date.now() } : { n: created.length, at: Date.now() };
    const many = Math.max(batch.length, savedRun.current.n);
    const said = many > 1 ? tm.savedMany(many) : last.action === "created" ? tm.saved(last.app, last.title) : last.action === "updated" ? tm.updated(last.app, last.title) : tm.forgot(last.app, last.title);
    setLiveNote({ text: said, ...(many === 1 && last.action === "created" ? { undo: last } : {}) });
    void refresh(batch.map((e) => e.path)).catch(() => undefined);
  };
  const connectedApps = platform?.connectedApps;
  useEffect(() => {
    const apps = connectedApps;
    if (path !== undefined || !apps) return;
    const q = memoryEventQueue({ root: connection.root, hashOf: (p) => indexedHash.current.get(p) ?? null, apply: (b) => applyLive.current(b) });
    memoryQueue.current = q;
    let stop: (() => void) | undefined;
    let mounted = true;
    void apps.onMemories((e) => q.push(e)).then((remove) => (mounted ? (stop = remove) : remove()));
    return () => {
      mounted = false;
      stop?.();
      q.dispose();
      memoryQueue.current = null;
    };
  }, [connectedApps, connection.root, path]);
  // The queue waits for the index: tell it each time the memories are read again.
  useEffect(() => {
    indexedHash.current = new Map(memories.map((m) => [m.path, m.hash]));
    memoryQueue.current?.indexed();
    // A faded card is gone once the index no longer has it.
    setFading((f) => (f.size && [...f].some((p) => !indexedHash.current.has(p)) ? new Set([...f].filter((p) => indexedHash.current.has(p))) : f));
  }, [memories]);
  // Undo only while that save is still the newest change to the file, and the host moves it only while it is unchanged.
  const [canUndo, setCanUndo] = useState(false);
  useEffect(() => {
    const e = liveNote?.undo;
    setCanUndo(false);
    if (!e || !connectedApps) return;
    let current = true;
    void connectedApps.memoryHistory().then(
      async (history) => {
        const newest = history.find((c) => c.root === connection.root && c.path === e.path);
        if (current && newest?.action === "created" && (await canUndoMemory(vault, newest))) setCanUndo(true);
      },
      () => undefined,
    );
    return () => void (current = false);
  }, [liveNote, connectedApps, connection.root, vault]);
  /** A dotted string's Link: one read and one compare-and-swap write, no retry (a memory changed since is left alone). */
  const linkFromMemory = async (d: MentionString) => {
    try {
      if (!(await flushAll())) return setLiveNote({ text: t.linkChanged });
      const [scan, pages, folders] = await Promise.all([vault.scanFiles(), vault.listPages(), vault.listFolders()]);
      const resolver = new LinkResolver(scan.files, pages.map((p) => ({ path: p.path, aliases: p.aliases })), folders);
      const outcome = await linkMention(
        {
          read: () => vault.readPage(d.from).then((r) => (r.editable ? { source: r.source, hash: r.hash } : null), (e) => (e instanceof NotFoundError ? null : Promise.reject(e))),
          write: (source, expected) => vault.writePage(d.from, source, { expectedHash: expected }),
          isConflict: (e) => e instanceof ConflictError,
        },
        d.name,
        d.mention,
        (found) => linkText(resolver, d.from, d.to, found),
        1,
      );
      if (outcome === "linked") await refresh([d.from]);
      setLiveNote({ text: { linked: t.linked, changed: t.linkChanged, gone: tm.mentionGone }[outcome] });
    } catch {
      setLiveNote({ text: t.linkFailed });
    }
  };
  /** "Turn into a page": the area's own page, for the user's words, with the memories it came from. */
  const turnIntoPage = async (area: string) => {
    const paths = layer?.areas.find((a) => a.area === area)?.paths ?? [];
    const titles = new Map(memories.map((m) => [m.path, m.title]));
    const from = paths.map((p) => `- [[${p.replace(/\.md$/i, "")}|${(titles.get(p) ?? p).replace(/[[\]|]/g, " ")}]]`).join("\n");
    try {
      const made = await vault.createUniquePage("", safePageName(area, tm.group), () => `# ${area}\n\n## ${tm.inMyWords}\n\n\n\n## ${tm.fromMemories}\n\n${from}\n`);
      await refresh([made]);
      requestCaretUnder(made, tm.inMyWords);
      tabs.open({ kind: "page", path: made }, { newTab: true });
      setLiveNote({ text: tm.turnedIntoPage(stem(made)) });
    } catch (error) {
      setLiveNote({ text: tm.turnFailed(error instanceof Error ? error.message : String(error)) });
    }
  };
  const undoLive = async () => {
    const e = liveNote?.undo;
    const apps = connectedApps;
    if (!e || !apps) return;
    setCanUndo(false);
    try {
      const newest = (await apps.memoryHistory()).find((c) => c.root === connection.root && c.path === e.path);
      if (!newest || newest.action !== "created") throw new Error(tm.undoFailed(""));
      const trash = connection.trash?.bind(connection);
      await undoMemory(vault, trash, await apps.memoryChange(newest.id), memoryFolder ?? MEMORY_FOLDER);
      await refresh([e.path]);
      setLiveNote({ text: tm.undone(e.title) });
    } catch (error) {
      setLiveNote({ text: tm.undoFailed(error instanceof Error ? error.message : String(error)) });
    }
  };

  // ---------------------------------------------------------------- a board: its file, the save queue, history
  const [loaded, setLoaded] = useState<Loaded>({ kind: "loading" });
  const base = useRef<Board | null>(null);
  const queue = useRef<BoardChange[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const inflight = useRef(0);
  const [slot] = useState<Slot>(() => {
    // A board tab's history ends when its tab closes, or shows another board: there is no close hook for a tab that is
    // not mounted, so slots of tabs gone from this window are dropped whenever a board tab mounts.
    const open = new Set(allTabs(tabs.layout).flatMap((tab) => (tab.target.kind === "board" ? [slotKey(connection.root, tab.id, tab.target.path)] : [])));
    // Slots of another (closed) Private Space go too: a drawn link's undo there would hold a closed vault.
    for (const key of slots.keys()) if (!open.has(key)) slots.delete(key);
    const key = slotKey(connection.root, tabId, path);
    const found = slots.get(key);
    if (found) return found;
    const made: Slot = { history: createHistory(), saving: Promise.resolve(), change: () => undefined, say: () => undefined };
    slots.set(key, made);
    return made;
  });
  const history = slot.history;
  const heldMove = useRef<HeldMove | null>(null);
  const live = useRef(true);
  useEffect(() => () => void (live.current = false), []);
  /** The index changed while Thoth had something of its own to write: read the file once that is written. */
  const stale = useRef(false);

  const show = (canvas: CanvasFile) => live.current && setLoaded({ kind: "ready", canvas });
  const reread = () => {
    if (path === undefined) return;
    stale.current = false;
    // After any save still running, so it reads what that save wrote.
    void slot.saving.then(() => store.read(path)).then(
      (board) => {
        base.current = board;
        show(applyChanges(board.canvas, queue.current));
      },
      (error: unknown) => {
        base.current = null;
        if (!live.current) return;
        if (error instanceof NotFoundError) setLoaded({ kind: "gone" });
        else if (error instanceof CanvasError) setLoaded({ kind: "invalid" });
        else setMessage(error instanceof Error ? error.message : String(error));
      },
    );
  };
  useEffect(reread, [path, store]); // eslint-disable-line react-hooks/exhaustive-deps
  const busy = () => timer.current !== undefined || inflight.current > 0 || queue.current.length > 0;
  // Another app may have changed the file: read it again, or once Thoth's own changes are written.
  const seen = useRef(revision);
  useEffect(() => {
    if (seen.current === revision) return;
    seen.current = revision;
    if (busy()) stale.current = true;
    else reread();
  }, [revision]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Writes what is queued, after any save still running (each save starts from the base the one before left; a failed
   * one puts its changes back in the queue, so they are written here too). Resolves true once it is written (or nothing
   * was queued), false when the save failed.
   */
  const flush = async (): Promise<boolean> => {
    clearTimeout(timer.current);
    timer.current = undefined;
    // Wait for the save running now, and any started meanwhile, before taking the queue.
    let running = slot.saving;
    let last = await running;
    while (slot.saving !== running) last = await (running = slot.saving);
    if (path === undefined || queue.current.length === 0) return last !== false;
    const changes = queue.current.splice(0);
    inflight.current++;
    const done = (async () => {
      try {
        if (!base.current) throw new Error(t.saveFailed);
        base.current = await store.save(path, base.current, changes);
        // What another app wrote meanwhile shows now, under what is still queued.
        show(applyChanges(base.current.canvas, queue.current));
        if (live.current) setMessage("");
        return true;
      } catch (error) {
        // Not lost: a board that is still a canvas keeps the changes queued, ahead of newer ones, for the next flush.
        if (!(error instanceof CanvasError) && !(error instanceof NotFoundError)) queue.current.unshift(...changes);
        if (live.current) setMessage(t.saveFailed);
        return false;
      } finally {
        inflight.current--;
      }
    })();
    slot.saving = done;
    void done.then((ok) => {
      if (!ok || (stale.current && !busy())) reread();
    });
    return done;
  };
  // Switching or closing tabs, windows or the Private Space writes what is queued first (flushAll); so does unmounting.
  const flushRef = useRef(flush);
  flushRef.current = flush;
  // Leaving (a space or screen switch flushes first) also cancels a drag in progress: it must not land later.
  useEffect(() => registerFlush(() => (cancelPresses(), flushRef.current()), path === undefined ? undefined : stem(path)), [registerFlush, path]);
  useEffect(() => () => void flushRef.current(), []);

  const canvasNow = (): CanvasFile | null => (loaded.kind === "ready" ? loaded.canvas : null);
  const latest = useRef<CanvasFile | null>(null);
  latest.current = canvasNow();
  /** Shows a change at once and queues it; the save waits for 500 ms of quiet. */
  const change = (ch: BoardChange) => {
    const now = latest.current;
    if (!now) return;
    setMessage("");
    queue.current.push(ch);
    latest.current = applyChanges(now, [ch]);
    show(latest.current);
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_MS);
  };
  const nodeOf = (file: string): CanvasNode | undefined => latest.current?.nodes.find((n) => n.type === "file" && n.file === file);

  // History entries call the mounted instance through the slot, never a closure of an unmounted one.
  slot.change = change;
  slot.say = setMessage;
  const pinNode = (node: CanvasNode) => {
    change({ kind: "pin", node });
    history.push({ undo: () => slot.change({ kind: "unpin", id: node.id }), redo: () => slot.change({ kind: "pin", node }) });
  };

  // ---------------------------------------------------------------- the Overview's layout
  const [positions, setPositions] = useState<Map<string, Point> | null>(null);
  // The Sky draws from its own layout: the memories need not wait for the desk's.
  useEffect(() => void ((positions || (view === "sky" && graph)) && setLaidOut(true)), [positions, view, graph]);
  // The pages without the memory folder's: a memory saved or forgotten never lays the Overview out again.
  const pages = useMemo(() => (graph && memoryFolder !== null ? graph.pages.filter((p) => !inMemoryFolder(p.path, memoryFolder)) : null), [graph, memoryFolder]);
  const pagesKey = useMemo(() => (pages ? pages.map((p) => p.path).join("\n") : null), [pages]);
  useEffect(() => {
    if (path !== undefined || !graph || !pages || pagesKey === null) return;
    if (view === "sky") return; // the Sky draws from its own layout, memories too
    const cached = overviewCache.get(connection.root);
    if (cached?.key === pagesKey) return setPositions(cached.positions);
    let current = true;
    void layoutOverviewAsync(pages, graph.links).then((centres) => {
      // The one place centres become top-left corners.
      const next = new Map<string, Point>();
      for (const [p, c] of centres) next.set(p, cached?.positions.get(p) ?? { x: c.x - NOTE_W / 2, y: c.y - NOTE_H / 2 });
      overviewCache.set(connection.root, { key: pagesKey, positions: next });
      if (current) setPositions(next);
    });
    return () => {
      current = false;
    };
  }, [path, pagesKey, connection.root, view === "sky"]); // eslint-disable-line react-hooks/exhaustive-deps

  const [tag, setTag] = useState("");
  const [date, setDate] = useState<SkyDate>("any");
  const today = useToday();
  const dateOk = useMemo(() => skyFilter({ date, tag: "", folder: "" }, Date.now()), [date, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const [folder, setFolder] = useState("");
  const tags = useMemo(() => [...new Set(graph?.pages.flatMap((p) => p.tags) ?? [])].sort((a, b) => a.localeCompare(b)), [graph]);
  // Every folder that holds a page, at any depth (choosing one shows the pages below it too).
  const folders = useMemo(() => {
    const all = new Set<string>();
    for (const p of graph?.pages ?? []) for (let dir = dirname(p.path); dir; dir = dirname(dir)) all.add(dir);
    return [...all].sort((a, b) => a.localeCompare(b));
  }, [graph]);

  // The date filter needs the page's time: memories (no `modifiedMs` here) pass it.
  const filtered = (p: { path: string; tags: readonly string[]; modifiedMs?: number }) =>
    (tag === "" || p.tags.includes(tag)) && (folder === "" || p.path === folder || p.path.startsWith(`${folder}/`)) && (p.modifiedMs === undefined || dateOk({ ...p, modifiedMs: p.modifiedMs }));
  const shown = useMemo(() => {
    if (!graph) return null;
    if (path === undefined) {
      if (!positions || !pages) return null;
      return overviewNotes({ pages: pages.filter(filtered), links: graph.links }, colors, positions);
    }
    return loaded.kind === "ready" ? boardNotes(graph, loaded.canvas, colors) : null;
  }, [graph, pages, path, positions, tag, folder, dateOk, colors, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  // The Sky lays out every page and hides what the filters leave out, so a filter never moves a star.
  const skyShown = useMemo(() => (pages && (tag || folder || date !== "any") ? new Set(pages.filter(filtered).map((p) => p.path)) : null), [pages, tag, folder, dateOk]); // eslint-disable-line react-hooks/exhaustive-deps

  // Memories as the model wants them, and the pages they mention (matched off the UI thread in a big Space).
  const inputs = useMemo((): MemoryInput[] => {
    const now = new Date();
    const replaced = replacers(memories);
    return memories.map((m) => ({
      path: m.path,
      title: m.title,
      kind: m.kind,
      agent: agentOf(m),
      stated: m.certainty === "stated",
      stale: isStale(m, now),
      past: replaced.has(m) ? "replaced" : endedAt(m, now) ? "ended" : undefined,
      ageDays: ageDays(m, now),
      area: areaOf(m.topic),
      text: m.text,
      hash: m.hash,
    }));
  }, [memories]);
  const runner = useMemo(() => (path === undefined && pages ? mentionRunner(pages.length) : null), [path, pages && pages.length > 300]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => runner?.close(), [runner]);
  const [mentions, setMentions] = useState<ReadonlyMap<string, readonly MentionString[]>>(new Map());
  useEffect(() => {
    if (!runner || !graph || !pages || !inputs.length) return setMentions(new Map());
    let live = true;
    void runner.run({ titles: mentionCandidates({ pages, links: graph.links }), memories: inputs.map(({ path: p, hash, text }) => ({ path: p, hash, text })) }).then((byPath) => {
      // The matcher keeps each memory's list while its text is the same: unchanged lists mean no redraw.
      if (live && byPath) setMentions((old) => (old.size === byPath.size && [...byPath].every(([k, v]) => old.get(k) === v) ? old : byPath));
    });
    return () => void (live = false);
  }, [runner, graph, pages, inputs]);

  const layer = useMemo(() => {
    if (path !== undefined || !graph || !inputs.length) return null;
    const all = memoryLayer(graph, inputs, mentions);
    // The Sky places the marks itself; the desk's places wait for its layout (Notes or List).
    if (!positions) return view === "sky" ? all : null;
    // Each memory gets a place once: near the pages it links or mentions, else by a memory of its topic area.
    let places = memoryPlaces.get(connection.root);
    if (!places) memoryPlaces.set(connection.root, (places = new Map()));
    const missing = all.cards.filter((c) => !places.has(c.path));
    if (missing.length) {
      const place = placeNear(new Map([...positions, ...places]));
      const near = new Map<string, string[]>();
      const add = (a: string, b: string) => (near.get(a) ?? near.set(a, []).get(a)!).push(b);
      for (const l of all.links) (add(l.from, l.to), add(l.to, l.from));
      for (const d of all.dotted) add(d.from, d.to);
      const byArea = new Map<string, string>();
      for (const c of all.cards) if (c.area && places.has(c.path) && !byArea.has(c.area)) byArea.set(c.area, c.path);
      for (const c of missing) {
        places.set(c.path, place(near.get(c.path) ?? [], c.area ? byArea.get(c.area) : undefined));
        if (c.area && !byArea.has(c.area)) byArea.set(c.area, c.path);
      }
    }
    return { ...all, cards: all.cards.map((c) => ({ ...c, ...places.get(c.path)! })) };
  }, [path, graph, positions, inputs, mentions, connection.root, view === "sky"]); // eslint-disable-line react-hooks/exhaustive-deps
  // Tag and folder filters apply to memories too; the agent filter dims the rest (BoardView).
  const memoryProps = useMemo(() => {
    if (!layer || !showMemories) return undefined;
    const byPath = new Map(memories.map((m) => [m.path, m]));
    const cards = layer.cards.filter((c) => filtered({ path: c.path, tags: byPath.get(c.path)?.tags ?? [] }));
    const kept = new Set(cards.map((c) => c.path));
    return {
      cards,
      links: layer.links.filter((l) => kept.has(l.from) || kept.has(l.to)),
      dotted: layer.dotted.filter((d) => kept.has(d.from)),
      badges: layer.badges,
      areas: layer.areas.map((a) => ({ ...a, paths: a.paths.filter((p) => kept.has(p)) })).filter((a) => a.paths.length > 0),
      agent,
      onAgent: setAgent,
      fresh,
      fading,
      onLink: (d: MentionString) => void linkFromMemory(d),
      onTurnIntoPage: (area: string) => void turnIntoPage(area),
    };
  }, [layer, showMemories, memories, tag, folder, agent, fresh, fading]); // eslint-disable-line react-hooks/exhaustive-deps
  const extras = useMemo(() => (path !== undefined && loaded.kind === "ready" ? boardExtras(loaded.canvas) : []), [path, loaded]);

  // ---------------------------------------------------------------- actions
  const actions: BoardActions = {
    open: (page, options) => openPage(page, options),
    reveal: (page) => {
      openFolder(dirname(page), { openFirstPage: false });
      // shortcut: the row appears once the sidebar re-renders; one late try, retry if this proves flaky.
      setTimeout(() => focusTreeItem(page), 50);
    },
    drawLink: async (from, to) => {
      const r = await drawLink(vault, flushAll, from, to);
      if (r.outcome === "linked" && r.undo) {
        await refresh([from]);
        let undo = r.undo;
        history.push({
          undo: async () => {
            if ((await undo()) === "changed") return void slot.say(t.undoLinkEdited);
            await refresh([from]);
          },
          redo: async () => {
            const again = await drawLink(vault, flushAll, from, to);
            // Nothing written (already linked): the next Undo must not remove a line this redo did not write.
            undo = again.undo ?? (async () => "changed" as const);
            if (again.outcome === "linked") await refresh([from]);
          },
        });
      }
      return r.outcome;
    },
    undo: () => void history.undo().catch((e: unknown) => setMessage(e instanceof Error ? e.message : String(e))),
    redo: () => void history.redo().catch((e: unknown) => setMessage(e instanceof Error ? e.message : String(e))),
  };
  if (path !== undefined && loaded.kind === "ready") {
    actions.move = (page, x, y, join) => {
      const node = nodeOf(page);
      if (!node) return;
      const from = { x: node.x, y: node.y };
      change({ kind: "move", id: node.id, x, y });
      // A held arrow key: its repeats move the open step's end, while that step is still the newest.
      const open = heldMove.current;
      if (join && open?.id === node.id && history.top() === open.entry) return void (open.to = { x, y });
      const step: HeldMove = { id: node.id, to: { x, y }, entry: { undo: () => slot.change({ kind: "move", id: node.id, ...from }), redo: () => slot.change({ kind: "move", id: node.id, ...step.to }) } };
      history.push(step.entry);
      heldMove.current = step;
    };
    actions.pin = (page) => {
      const at = shown?.notes.find((n) => n.path === page) ?? { x: 0, y: 0 };
      pinNode({ id: newNodeId(), type: "file", file: page, x: at.x, y: at.y, width: NOTE_W, height: NOTE_H });
    };
    actions.unpin = (page) => {
      const node = nodeOf(page);
      if (!node) return;
      change({ kind: "unpin", id: node.id });
      history.push({ undo: () => slot.change({ kind: "pin", node }), redo: () => slot.change({ kind: "unpin", id: node.id }) });
    };
  }

  /** Add note: to the right of everything on the board (simple, and never on top of a note). */
  const addNote = (page: string) => {
    setDialog(null);
    addButton.current?.focus();
    // A filter that would hide the new note turns off, and says so. Only the Overview filters today: a guard for later.
    const tags = graph?.pages.find((p) => p.path === page)?.tags ?? [];
    if (!filtered({ path: page, tags })) {
      setTag("");
      setFolder("");
      setMessage(t.filterOff);
    }
    const nodes = latest.current?.nodes ?? [];
    const x = nodes.length ? Math.max(...nodes.map((n) => n.x + n.width)) + 40 : 0;
    const y = nodes.length ? Math.min(...nodes.map((n) => n.y)) : 0;
    pinNode({ id: newNodeId(), type: "file", file: page, x, y, width: NOTE_W, height: NOTE_H });
  };

  const createBoard = async (name: string): Promise<string | null> => {
    try {
      const made = await store.create(targetFolder(), name);
      await refresh([made]);
      setDialog(null);
      tabs.open({ kind: "board", path: made });
      return null;
    } catch (error) {
      return error instanceof RenameError ? renameProblemText(error.problem, strings.tree) : error instanceof Error ? error.message : String(error);
    }
  };

  // ---------------------------------------------------------------- render
  const listed = [...new Set([...boards, ...(path !== undefined ? [path] : [])])].sort((a, b) => stem(a).localeCompare(stem(b)) || a.localeCompare(b));
  const pinned = loaded.kind === "ready" ? new Set(pinnedPaths(loaded.canvas)) : new Set<string>();
  const label = path === undefined ? t.overview : stem(path);

  // The bar's own part (BoardView puts it first in its top bar): the switcher as the title, then New board, Add note,
  // the Overview's filter chips and what the tab has to say.
  const bar = (
    <>
      <Select
        aria-label={t.switcher}
        className="board-switcher"
        value={path ?? ""}
        onChange={(v) => tabs.open(v === "" ? { kind: "board" } : { kind: "board", path: v }, { replace: true })}
        // Two boards with one name: their folders tell them apart.
        options={[{ value: "", label: t.overview }, ...listed.map((b) => ({ value: b, label: stem(b), ...(listed.some((o) => o !== b && stem(o) === stem(b)) ? { description: dirname(b) || "/" } : {}) }))]}
      />
      <Button small variant="quiet" onClick={() => setDialog("new")}>
        {t.newBoard}
      </Button>
      {path !== undefined && loaded.kind === "ready" && (
        <Button
          ref={addButton}
          small
          variant="quiet"
          aria-expanded={dialog === "add"}
          onPointerDown={() => void (addWasOpen.current = dialog === "add")}
          onClick={() => {
            if (addWasOpen.current) return void (addWasOpen.current = false);
            setDialog("add");
          }}
        >
          {t.addNote}
        </Button>
      )}
      {path === undefined && (
        <>
          <Select aria-label={t.filterTag} className={`board-chip${tag ? " is-on" : ""}`} filter={{ placeholder: t.searchTags, empty: t.noMatch }} value={tag} onChange={setTag} options={[{ value: "", label: t.allTags }, ...tags.map((x) => ({ value: x, label: `#${x}` }))]} />
          <Select aria-label={t.filterFolder} className={`board-chip${folder ? " is-on" : ""}`} filter={{ placeholder: t.searchFolders, empty: t.noMatch }} value={folder} onChange={setFolder} options={[{ value: "", label: t.allFolders }, ...folders.map((x) => ({ value: x, label: x }))]} />
          <Select<SkyDate> aria-label={t.sky.filterDate} className={`board-chip${date !== "any" ? " is-on" : ""}`} value={date} onChange={setDate} options={DATES.map((d) => ({ value: d, label: t.sky.date[d] }))} />
          {memories.length > 0 && (
            <Button small className="board-chip board-memories-toggle" aria-pressed={showMemories} onClick={toggleMemories}>
              {showMemories && <Icon name="done" size={14} />}
              {t.memory.group}
            </Button>
          )}
        </>
      )}
      <span className="board-message" role="status">
        {message || liveNote?.text}
      </span>
      {!message && canUndo && liveNote?.undo && (
        <Button small onClick={() => void undoLive()}>
          {tm.undo}
        </Button>
      )}
    </>
  );

  // The Overview's view switch, where BoardView's List toggle is on a board.
  const viewSwitch = path === undefined && (
    <div className="board-views" role="group" aria-label={t.sky.views}>
      {(["sky", "notes", "list"] as const).map((v) => (
        <button key={v} type="button" className="btn btn-sm board-chip" aria-pressed={view === v} onClick={() => chooseView(v)}>
          {t.sky[v]}
        </button>
      ))}
    </div>
  );

  return (
    <div ref={tabRoot} className="board-tab">
      {loaded.kind === "gone" && path !== undefined ? (
        <>
          <div className="board-bar">{bar}</div>
          <p className="board-empty">{t.gone}</p>
        </>
      ) : loaded.kind === "invalid" && path !== undefined ? (
        <>
          <div className="board-bar">{bar}</div>
          <p className="board-empty">{t.invalid}</p>
        </>
      ) : path === undefined && view === "sky" ? (
        <SkyView
          label={label}
          pages={pages ?? []}
          links={graph?.links ?? []}
          colors={colors}
          shown={skyShown}
          actions={actions}
          memories={memoryProps}
          keep={keep}
          bar={bar}
          viewSwitch={viewSwitch}
          empty={pages && pages.length === 0 ? t.emptyOverview : skyShown && skyShown.size === 0 ? t.sky.emptyFiltered : undefined}
        />
      ) : (
        <BoardView
          label={label}
          notes={shown?.notes ?? []}
          strings={shown?.strings ?? []}
          extras={extras}
          actions={actions}
          memories={memoryProps}
          bar={bar}
          empty={shown && shown.notes.length === 0 ? (path === undefined ? t.emptyOverview : t.empty) : undefined}
          keep={keep}
          {...(path === undefined ? { list: view === "list", listToggle: viewSwitch } : {})}
        />
      )}
      {dialog === "new" && <NewBoardDialog onCreate={createBoard} onClose={() => setDialog(null)} />}
      {dialog === "add" && graph && (
        <NotePicker
          title={t.addNote}
          anchor={addButton.current}
          filterLabel={t.addNoteFilter}
          listLabel={t.addNoteList}
          none={t.addNoteNone}
          matchPath
          notes={graph.pages.filter((p) => !pinned.has(p.path))}
          onChoose={addNote}
          onClose={(restore) => {
            if (restore) addButton.current?.focus();
            setDialog(null);
          }}
        />
      )}
    </div>
  );
}

/**
 * What a view that patches memories owes after a revision that changed `changed`: the memory paths not yet applied, or
 * null when it must read everything (something else changed, or `folder` is null: nothing to patch yet). Kept in `owed`.
 */
function owing(owed: { current: Set<string> | null }, changed: readonly string[] | null | undefined, folder: string | null): Set<string> | null {
  if (!folder || !changed?.length || !changed.every((p) => inMemoryFolder(p, folder))) return (owed.current = null);
  if (!owed.current) return null; // a full read is still owed
  for (const p of changed) owed.current.add(p);
  return owed.current;
}

/**
 * `graph` with the pages at `paths` (all in the memory folder) read again from the index: each one's entry, and the
 * links from it; a page gone is dropped with every link to or from it. Pages keep their order (the layout's key).
 * shortcut: a page whose link to a new memory only now resolves keeps no string until the next full read (any change
 * to a page); upgrade if memories linked from pages become common.
 */
async function patchMemories(vault: Pick<import("@thoth/local-store").Vault, "pageByPath" | "outgoingLinks">, graph: Graph, paths: readonly string[]): Promise<Graph> {
  const changed = new Set(paths);
  const pages = new Map(graph.pages.map((p) => [p.path, p]));
  for (const path of changed) {
    const page = await vault.pageByPath(path);
    // A memory is never drawn as a note, so it needs no excerpt.
    if (page) pages.set(path, { id: page.id, path, title: page.title, tags: page.tags, excerpt: "", modifiedMs: page.mtimeMs });
    else pages.delete(path);
  }
  const links = graph.links.filter((l) => !changed.has(l.from) && pages.has(l.to));
  for (const path of changed) {
    if (!pages.has(path)) continue;
    for (const l of await vault.outgoingLinks(path).catch(() => []))
      if (l.resolution === "resolved" && l.targetPath && l.targetPath !== path && pages.has(l.targetPath)) links.push({ from: path, to: l.targetPath });
  }
  const seen = new Set<string>();
  return { pages: [...pages.values()], links: links.filter((l) => !seen.has(`${l.from}\n${l.to}`) && (seen.add(`${l.from}\n${l.to}`), true)) };
}

/** New board: a name, created in the sidebar's selected folder. */
function NewBoardDialog({ onCreate, onClose }: { onCreate(name: string): Promise<string | null>; onClose(): void }) {
  const t = useStrings().board;
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();
  const submit = async () => {
    if (value.trim() === "") return;
    setBusy(true);
    const failure = await onCreate(value);
    setBusy(false);
    setError(failure);
  };
  return createPortal(
    <Modal title={t.newBoard} onClose={onClose}>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <label className="field">
          <span>{t.newBoardName}</span>
          <input data-autofocus className="input" value={value} placeholder={t.newBoardPlaceholder} readOnly={busy} aria-busy={busy || undefined} aria-invalid={error ? true : undefined} aria-describedby={error ? errorId : undefined} onChange={(e) => setValue(e.target.value)} />
        </label>
        {error && (
          <p id={errorId} role="alert" className="alert alert-danger">
            {error}
          </p>
        )}
        <div className="move-actions">
          <Button variant="quiet" onClick={onClose}>
            {t.cancel}
          </Button>
          <Button variant="primary" type="submit" disabled={busy || value.trim() === ""}>
            {t.create}
          </Button>
        </div>
      </form>
    </Modal>,
    shellRoot(),
  );
}
