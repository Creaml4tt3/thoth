import { startBackupTimer } from "../features/backup/service.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Vault } from "@thoth/local-store";
import type { Platform, VaultConnection } from "@thoth/platform";
import { ConnectApps } from "../features/onboarding/ConnectApps.tsx";
import { Intro } from "../features/onboarding/Intro.tsx";
import { createImportService } from "../features/import/service.ts";
import { createTransferService } from "../features/transfer/service.ts";
import { createAgentsService } from "../features/agents/service.ts";
import { createAssistantController } from "../features/mascot/controller.ts";
import { Shell } from "../features/shell/Shell.tsx";
import { requestFirstRunTour } from "../features/tour/store.ts";
import { SessionContext, type AppOptions, type CloseFlush, type Session } from "./context.ts";
import { createReconciler } from "./reconciler.ts";
import { ServerDirectory } from "@thoth/app-ui/workspace/directory.ts";
import { requestExport } from "../features/export/request.ts";
import { freshMark } from "../features/templates/fresh.ts";
import { PageHostContext, type PageHost } from "@thoth/app-ui/editor/host.ts";
import { caretsFollow } from "@thoth/app-ui/editor/PageFrame.tsx";
import { pageKey } from "@thoth/app-ui/editor/session-pool.ts";
import { createLinkPreviewService } from "@thoth/app-ui/editor/link-previews.ts";
import { useTabs } from "@thoth/app-ui/tabs/useTabs.ts";
import { pageOcr } from "../features/modules/page-ocr.ts";
import { activeTabOf, emptyLayout, open as openIn, openOrFocus as openOrFocusIn, remapPaths as remapIn, serializeLayout, type Layout } from "@thoth/app-ui/tabs/layout.ts";
import { loadSpace, loadTabs, parseDesktopLayout, sameSpace, saveSpace, saveTabs, settleTabs, spaceOf, type Space } from "./tabs-store.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { createNotificationCenter, type NotificationTarget } from "@thoth/app-ui/notifications/core.ts";
import { createNotificationPrefsStore } from "../features/notifications/prefs.ts";
import { importEvent, transferEvent, watchAgentRuns } from "../features/notifications/sources.ts";
import { createUpdateService } from "../features/updates/service.ts";
import { waitingReviews } from "../features/mascot/hooks.ts";
import { createWindowPresence } from "../platform/notifier.ts";
import { MAIN_WINDOW, newWindowId } from "./windows.ts";
import { initialTabs, serializeTabs, type TabTarget } from "@thoth/app-ui/tabs/model.ts";
import { ConnectedAppsHost } from "../features/connected-apps/ConnectedAppsHost.tsx";
import { MemoriesView } from "../features/connected-apps/MemoriesView.tsx";
import { forgetWindow, rememberWindow, windowsOn } from "./windows-store.ts";
import { requestShowSidebar } from "@thoth/app-ui/ui/sidebar-hidden.ts";
import { createRecentStore } from "@thoth/app-ui/home/recent.ts";
import { showWorkspace } from "../features/shell/SpaceSwitcher.tsx";
import type { WorkspaceChoice } from "../features/onboarding/WhereNext.tsx";
import type { TabsController } from "@thoth/app-ui/tabs/useTabs.ts";

/** The recent pages of a Private Space (ADR-0029): this prefix and its folder. */
export const RECENT_KEY_PREFIX = "thoth.desktop.recent.";

interface Props {
  platform: Platform;
  connection: VaultConnection;
  vault: Vault;
  options: AppOptions;
  intro: boolean;
  /** Show "Connect your AI apps" once, after the welcome step (0.21.0). */
  connectApps?: boolean;
  switchVault(next?: string): void;
  /** Which window this is (ADR-0019): "main", or the id of a window the app opened. */
  windowId?: string;
  /** The tabs this window was opened with (stored form), instead of its saved ones; once. */
  startTabs?: string | null;
  /** A page the system asked this window to open (Open With, ADR-0057): opened as a tab once; null for none. */
  startPage?: string | null;
  /** The page read in the Getting ready view (0.19.0): opened, and current, over this window's restored tabs or `startPage`. */
  readPage?: string | null;
  /** A workspace chosen on Where to next?: shown in the sidebar once the servers are listed; once. */
  startWorkspace?: WorkspaceChoice | null;
  onStarted?(): void;
  /** Set to this window's `flushAll` while it is shown: the app calls it before the window closes (its close button). */
  flushOnClose?: { current: () => Promise<CloseFlush> };
}

/** Owns the live Session of one open Private Space: revision counter, watcher, import service. */
export function VaultHost({ platform, connection, vault, options, intro, connectApps = false, switchVault, windowId = MAIN_WINDOW, startTabs = null, startPage = null, readPage = null, startWorkspace = null, onStarted, flushOnClose }: Props) {
  // The revision and what it changed, in one state: bumps React renders together add their paths up (null wins).
  const [{ revision, changedPaths }, setRevision] = useState<{ revision: number; changedPaths: readonly string[] | null }>({ revision: 0, changedPaths: null });
  const [reveal, setReveal] = useState<Session["reveal"]>(null);
  const [watchError, setWatchError] = useState<string | null>(null);
  const [showIntro, setShowIntro] = useState(intro);
  const [showConnect, setShowConnect] = useState(connectApps && platform.connectedApps !== undefined);
  /** The Welcome page just written: the one "Connect your AI apps" asks about. */
  const [welcomePage, setWelcomePage] = useState<string | null>(null);
  /** The Memories view (ADR-0052), from the bell or Settings → Connected apps. */
  const [memoriesOpen, setMemoriesOpen] = useState(false);

  const root = connection.root;
  /** Each open page's flush, with what to call the page if it fails. */
  const flushers = useRef(new Map<() => Promise<boolean>, { name: string | undefined; left: string | undefined }>());
  const registerFlush = useCallback((flush: () => Promise<boolean>, name?: string, left?: string) => {
    flushers.current.set(flush, { name, left });
    return () => void flushers.current.delete(flush);
  }, []);
  /** A failed flush (for example the vault closed underneath it) counts as "not saved": stay where you are. */
  const flushNamed = useCallback(async (closing: boolean): Promise<CloseFlush> => {
    const all = [...flushers.current].filter(([, { left }]) => closing || left === undefined);
    const saved = await Promise.all(all.map(([flush]) => flush().catch(() => false)));
    return { saved: saved.every(Boolean), pages: all.flatMap(([, { name }], i) => (saved[i] || name === undefined ? [] : [name])) };
  }, []);
  const waited = useRef(new WeakSet<() => Promise<boolean>>());
  const flushAll = useCallback(async (moving?: string) => {
    const last = moving === undefined ? [] : [...flushers.current].filter(([, { left }]) => left !== undefined);
    const { saved } = await flushNamed(false);
    const key = pageKey({ kind: "file" }, root, moving ?? "");
    const own = ([, { left }]: (typeof last)[number]) => left === key || left!.startsWith(`${key}/`);
    /** How they ended is not asked: nobody can act on it here. */
    const ended = (some: typeof last) => Promise.allSettled(some.map(([flush]) => flush()));
    // The last save of a page already left goes to its old path: nothing moves before it.
    await ended(last.filter(own));
    // Another page's text may hold a link that the move writes anew: its save goes first, but gets its second only once.
    const others = last.filter((l) => !own(l) && !waited.current.has(l[0]));
    if (others.length > 0) await Promise.race([ended(others), new Promise((r) => setTimeout(r, 1000))]);
    for (const [flush] of others) waited.current.add(flush);
    return saved;
  }, [flushNamed, root]);
  /** Screens that ask before they are left (an import that runs): each says whether the window may move on. */
  const leaveGuards = useRef(new Set<() => Promise<boolean>>());
  const registerLeave = useCallback((ask: () => Promise<boolean>) => {
    leaveGuards.current.add(ask);
    return () => void leaveGuards.current.delete(ask);
  }, []);
  const mayLeave = useCallback(async () => {
    for (const ask of [...leaveGuards.current]) if (!(await ask().catch(() => false))) return false;
    return true;
  }, []);
  /** Before what is on screen changes (a tab, the Private Space, the window closing): ask, then write the edits. */
  const flushToLeave = useCallback(async () => (await mayLeave()) && (await flushAll()), [mayLeave, flushAll]);
  const flushToClose = useCallback(async (): Promise<CloseFlush> => ((await mayLeave()) ? flushNamed(true) : { saved: false, pages: [] }), [mayLeave, flushNamed]);

  /** The revision views last rendered: bumps after it and before the next render are one batch. */
  const rendered = useRef(0);
  rendered.current = revision;
  /** A new revision; `paths` when only those changed. Bumps in one batch add their paths up (null, "anything", wins). */
  const bump = useCallback((paths: readonly string[] | null = null) => {
    setRevision((r) => {
      const batched = r.revision !== rendered.current;
      const merged = paths && (!batched ? paths : r.changedPaths ? [...new Set([...r.changedPaths, ...paths])] : null);
      return { revision: r.revision + 1, changedPaths: merged };
    });
  }, []);
  useEffect(() => {
    if (!flushOnClose) return;
    flushOnClose.current = flushToClose;
    return () => {
      if (flushOnClose.current === flushToClose) flushOnClose.current = async () => ({ saved: true, pages: [] });
    };
  }, [flushOnClose, flushToClose]);

  // The space this window starts on (O5): the Private Space for a page the system handed over (ADR-0057), else the
  // space of the current tab it was opened with, else the space it showed last (a window the app opened, ADR-0019).
  const [start] = useState(() => {
    if (startPage) {
      const layout = parseDesktopLayout(serializeTabs(initialTabs([{ kind: "page", path: startPage }]))) ?? emptyLayout();
      // The page read in the Getting ready view comes after it, current (or is it).
      return { space: null, layout: readPage ? openOrFocusIn(layout, { kind: "page", path: readPage }) : layout };
    }
    const given = startTabs !== null ? parseDesktopLayout(startTabs) : null;
    const space = (given ? spaceOf(activeTabOf(given).target) : undefined) ?? loadSpace(root, windowId);
    const layout = given ? settleTabs(root, windowId, space, given) : loadTabs(root, windowId, space);
    if (!readPage) return { space, layout };
    // The page is in the Private Space: start there, with its tabs; a workspace's tabs are kept for when it is shown.
    if (space !== null) saveTabs(root, layout, windowId, space);
    return { space: null, layout: openOrFocusIn(space === null ? layout : loadTabs(root, windowId, null), { kind: "page", path: readPage }) };
  });
  const [space, setSpace] = useState<Space>(start.space);
  const spaceRef = useRef(space);
  spaceRef.current = space;
  // The main window always opens on its Private Space; a window the app opened comes back on the space it showed.
  useEffect(() => {
    if (windowId !== MAIN_WINDOW) saveSpace(root, space, windowId);
  }, [root, space, windowId]);

  // Tabs: restored per space and window, saved on every change. Leaving the page on screen writes its edits first.
  const pageTabs = useTabs({ initial: () => start.layout, flush: flushToLeave, save: (layout) => saveTabs(root, layout, windowId, space) });
  const replaceTabs = useRef(pageTabs.replace);
  replaceTabs.current = pageTabs.replace;
  /**
   * Another space (O5): the edits on screen are written, then its tree and its own tabs replace this space's in the same
   * render, so the old page never shows beside the new tree. `then` changes the tabs it comes back to (a page to open).
   * The old space's tabs were saved as they changed; the pages leaving the screen unmount, which ends a drag on them.
   */
  const switchSpace = useCallback(
    (next: Space, then: (layout: Layout) => Layout = (layout) => layout) =>
      flushToLeave().then((ok) => {
        if (!ok) return false;
        if (sameSpace(next, spaceRef.current)) {
          replaceTabs.current(then);
          return true;
        }
        const layout = then(loadTabs(root, windowId, next));
        spaceRef.current = next;
        setSpace(next);
        replaceTabs.current(layout);
        return true;
      }),
    [flushToLeave, root, windowId],
  );
  // Recent pages (ADR-0029), shown in a new tab: per Private Space, in localStorage, shared by its windows. A page that
  // moves keeps its entry the way it keeps its tabs, so every rename and move that remaps the tabs remaps it too.
  const recent = useMemo(() => createRecentStore(() => globalThis.localStorage ?? null, `${RECENT_KEY_PREFIX}${connection.root}`), [connection.root]);
  const tabs = useMemo<TabsController>(() => {
    /** The space `target` belongs to when it is not this one; undefined when this space shows it. */
    const elsewhere = (target: TabTarget): Space | undefined => {
      const own = spaceOf(target);
      return own !== undefined && !sameSpace(own, space) ? own : undefined;
    };
    return {
      ...pageTabs,
      // A tab of another space opens there (O5): that space comes on screen, on the tab showing it or a new one.
      open: (target, options) => {
        const to = elsewhere(target);
        if (to === undefined) return pageTabs.open(target, options);
        void switchSpace(to, (l) => (options?.newTab ? openIn(l, target, options) : openOrFocusIn(l, target)));
      },
      openOrFocus: (target) => {
        const to = elsewhere(target);
        if (to === undefined) return pageTabs.openOrFocus(target);
        void switchSpace(to, (l) => openOrFocusIn(l, target));
      },
      remapPaths: (from, to) => {
        // At once: until its editor is gone, a page is still open at the old path (`whileMoving`).
        flushSync(() => pageTabs.remapPaths(from, to));
        // A page getting its first name: its caret goes to the line under the title (`renameEnded`), wherever it was.
        caretsFollow(root, from, to, !freshMark(to)?.renaming);
        recent.remap(from, to);
        // Away in a workspace, the Private Space's saved tabs follow the page too.
        if (space !== null) saveTabs(root, remapIn(loadTabs(root, windowId), from, to), windowId);
      },
    };
  }, [pageTabs, recent, space, switchSpace, root, windowId]);
  const started = useRef(onStarted);
  useEffect(() => started.current?.(), []);

  // Markdown files the system asked to open (Open With, ADR-0057) that the shell sends to the window that has this
  // Private Space open.
  useEffect(() => {
    const listen = platform.windows?.onOpenPage;
    if (!listen) return;
    let stop: (() => void) | undefined;
    let live = true;
    void listen((request) => {
      // Only the window the shell chose, and only for its own Private Space; a page already open comes to the front.
      if (request.window === windowId && request.root === connection.root) tabs.openOrFocus({ kind: "page", path: request.page });
    }).then((remove) => (live ? (stop = remove) : remove()));
    return () => {
      live = false;
      stop?.();
    };
  }, [platform.windows, connection.root, tabs, windowId]);

  // Windows (ADR-0019). A window the app opened is remembered on this Private Space until it is closed; one closed
  // elsewhere is forgotten here. The main window, alone on the Private Space, brings back the windows that were open.
  // Recovery is for what a crash left: with another window on this folder, its operations are in flight, not left
  // (ADR-0019). Once the other windows have closed, this one is alone and runs what it skipped, for what they left.
  const [alone, setAlone] = useState(connection.shared !== true);
  const aloneRef = useRef(alone);
  const windows = platform.windows;
  useEffect(() => {
    if (!windows) return;
    if (windowId !== MAIN_WINDOW) rememberWindow(windowId, connection.root);
    let live = true;
    let stop: (() => void) | undefined;
    // One check at a time, each after the one before: two windows closing together are both seen.
    let checks = Promise.resolve();
    const checkAlone = async () => {
      if (aloneRef.current || !live || !connection.isShared || (await connection.isShared())) return;
      // The journal first (an interrupted delete puts its page back), then agent runs and transfers (effects below).
      await vault.recover().catch(() => undefined);
      if (!live) return;
      bump();
      aloneRef.current = true;
      setAlone(true);
    };
    void windows
      .onClosed((id) => {
        forgetWindow(id);
        checks = checks.then(checkAlone).catch(() => undefined);
      })
      .then((remove) => {
        if (live) stop = remove;
        else remove();
      })
      .catch(() => undefined);
    if (windowId === MAIN_WINDOW && connection.shared !== true) {
      for (const id of windowsOn(connection.root)) {
        // An id already open (the main window came back to this Private Space) is refused by the shell: nothing to do.
        void windows.open({ id, root: connection.root, tabs: serializeLayout(loadTabs(connection.root, id, loadSpace(connection.root, id))) }).catch(() => undefined);
      }
    }
    return () => {
      live = false;
      stop?.();
    };
  }, [windows, windowId, connection, vault, bump]);

  useEffect(() => {
    let cancelled = false;
    let stop: (() => Promise<void>) | undefined;
    const reconciler = createReconciler(vault, {
      debounceMs: options.reconcileDebounceMs,
      // The echo of this window's own write: the index and the views already have it.
      onReconciled: (report) => report.echo || bump([...report.added, ...report.updated, ...report.removed]),
      onError: (error) => setWatchError(error instanceof Error ? error.message : String(error)),
    });
    connection
      .watch((event) => reconciler.trigger({ rescan: event.rescan, paths: event.paths }))
      .then((stopper) => {
        if (cancelled) void stopper().catch(() => undefined);
        else stop = stopper;
      })
      .catch((error: unknown) => setWatchError(error instanceof Error ? error.message : String(error)));
    return () => {
      cancelled = true;
      reconciler.dispose();
      if (stop) void stop().catch(() => undefined);
    };
  }, [connection, vault, options.reconcileDebounceMs, bump]);

  // Notifications (ADR-0018): one list per window, in memory; system notifications only in the background, as the
  // user's settings allow. Agent runs are said aloud by the mascot when it is shown, so the list does not repeat them.
  const strings = useStrings();
  const stringsRef = useRef(strings);
  stringsRef.current = strings;
  const notificationPrefs = useMemo(() => createNotificationPrefsStore(), []);
  const presence = useMemo(() => createWindowPresence(), []);
  useEffect(() => () => presence.dispose(), [presence]);
  const mascotShown = useRef<() => boolean>(() => false);
  const notifications = useMemo(
    () =>
      createNotificationCenter({
        strings: () => stringsRef.current.notifications,
        notifier: options.notifier,
        settings: notificationPrefs.get,
        background: presence.background,
        announcedElsewhere: (event) => event.kind.startsWith("agent") && mascotShown.current(),
        now: () => options.now().getTime(),
      }),
    [options.notifier, options.now, notificationPrefs, presence],
  );

  // The update notice (ADR-0022): the host asks; the popup is this window's, and the list under the bell gets an entry
  // for a version it has not told of (when the person has that on).
  const updates = useMemo(
    () =>
      platform.updates
        ? createUpdateService(platform.updates, platform.links, {
            delayMs: options.updateDelayMs,
            intervalMs: options.updateIntervalMs,
            onOffer: (offer) => {
              if (notificationPrefs.get().kinds.update) notifications.push({ kind: "update", version: offer.version });
            },
            // "Restart now" into an update (ADR-0034) writes this window's edits first, as leaving a Private Space does.
            flush: flushToLeave,
            root: connection.root,
          })
        : null,
    [platform, options.updateDelayMs, options.updateIntervalMs, notificationPrefs, notifications, flushToLeave, connection.root],
  );
  useEffect(() => updates?.start(), [updates]);

  // Backups (ADR-0059): the host backs up once a day while a window of this Private Space is open.
  useEffect(() => {
    const backups = connection.backups;
    if (!backups) return;
    return startBackupTimer(backups, {
      delayMs: options.backupDelayMs,
      intervalMs: options.backupIntervalMs,
      now: () => options.now().getTime(),
      onStale: (days) => notifications.push({ kind: "backupStale", space: connection.label, days }),
      storage: globalThis.localStorage,
      storageKey: `thoth.backupStale.${connection.root}`,
    });
  }, [connection, options, notifications]);

  // Workspace servers: one directory per open window, polling only expanded workspaces.
  const servers = useMemo(() => new ServerDirectory(platform.servers, { pollMs: options.pollMs }), [platform, options.pollMs]);
  // Link previews (ADR-0020): the host fetches them; a platform without `links` shows plain links.
  const linkPreviews = useMemo(() => (platform.links ? createLinkPreviewService(platform.links) : undefined), [platform]);
  // A ref: a new tabs controller must not rebuild every open editor's context.
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;
  const pageHost = useMemo<PageHost>(
    () => ({
      client: "desktop",
      autosaveMs: options.autosaveMs,
      now: options.now,
      registerFlush,
      ...(linkPreviews ? { links: linkPreviews } : {}),
      // Images (ADR-0028): the host's picker; the page gets the name and the bytes, never the path.
      ...(platform.pickImage ? { pickImage: () => platform.pickImage!() } : {}),
      // Reading an image's text (ADR-0055): the host's OCR module; "not installed" opens Settings → Modules.
      ...(platform.modules ? { ocr: { ...pageOcr(platform.modules), openModules: () => tabsRef.current.open({ kind: "settings", section: "modules" }) } } : {}),
      // Download as Markdown: the host's "Save as"; the page never learns where it went.
      ...(platform.saveFile ? { saveFile: (name: string, text: string) => platform.saveFile!(name, new TextEncoder().encode(text)) } : {}),
      // Export as PDF / Share as image: the shell listens (it shows a refusal where it shows other errors).
      exportPage: requestExport,
      flushAll,
    }),
    [options.autosaveMs, options.now, registerFlush, linkPreviews, platform, flushAll],
  );
  // Transfers: recovery of operations a crash interrupted runs once the server list is known (ADR-0006 §7).
  const transfers = useMemo(
    () =>
      createTransferService(vault, servers, {
        now: options.now,
        onChanged: () => bump(),
        onSettled: (record, interrupted) => {
          const event = transferEvent(record, interrupted);
          if (event) notifications.push(event);
        },
      }),
    [vault, servers, options.now, bump, notifications],
  );
  const [serversReady, setServersReady] = useState(false);
  useEffect(() => {
    let live = true;
    void servers.start().then(() => {
      if (live) setServersReady(true);
    });
    return () => {
      live = false;
      setServersReady(false);
      servers.dispose();
    };
  }, [servers]);
  useEffect(() => {
    if (alone && serversReady) void transfers.recover();
  }, [transfers, alone, serversReady]);
  // onStarted clears the prop at once: the workspace chosen on Where to next? is kept from the first render.
  const [workspaceAtStart] = useState(startWorkspace);
  useEffect(() => {
    if (!serversReady || !workspaceAtStart) return;
    const { server, workspace } = workspaceAtStart;
    void switchSpace({ server, workspace }).then((ok) => ok && showWorkspace(connection.root, servers, server, workspace));
  }, [serversReady, workspaceAtStart, connection.root, servers, switchSpace]);

  // Agent runs: only where the host can run CLIs. Working directories an earlier session left are deleted and its
  // unfinished runs marked interrupted (ADR-0007, cleanup on next start).
  const agents = useMemo(() => (platform.agents ? createAgentsService(vault, platform.agents, { onApplied: bump, servers, alone: () => aloneRef.current }) : null), [platform, vault, bump, servers]);
  useEffect(() => () => void agents?.dispose(), [agents]);
  // A window that is not alone does not recover (the runs may be another window's) but still lists them.
  useEffect(() => {
    if (alone) void agents?.recover();
    else void agents?.refresh();
  }, [agents, alone]);
  // The mascot: its preferences are the user's (not this Private Space's), read once per window.
  const assistant = useMemo(() => (agents ? createAssistantController() : null), [agents]);
  mascotShown.current = () => assistant?.prefs.get().show ?? false;
  useEffect(() => (agents ? watchAgentRuns(agents, notifications) : undefined), [agents, notifications]);

  const importService = useMemo(
    () =>
      createImportService(
        vault,
        (kind, location, signal) => options.openImportSource(platform, kind, location, signal),
        {
          shared: () => connection.isShared?.() ?? Promise.resolve(false),
          onFinished: ({ jobId, destinationRoot, report }) => {
            const event = importEvent(jobId, destinationRoot, report);
            if (event) notifications.push(event);
          },
        },
      ),
    [vault, platform, options, notifications, connection],
  );

  const openFolder = useCallback(
    (folder: string, { openFirstPage = true, keepCurrent = false, focus = false }: { openFirstPage?: boolean; keepCurrent?: boolean; focus?: boolean } = {}) => {
      // The folder is shown in the sidebar, so a hidden sidebar comes back first.
      requestShowSidebar();
      if (!openFirstPage) return setReveal((r) => ({ path: folder, nonce: (r?.nonce ?? 0) + 1, ...(focus ? { focus } : {}) }));
      void flushAll().then(async (ok) => {
        if (!ok) return;
        setReveal((r) => ({ path: folder, nonce: (r?.nonce ?? 0) + 1 }));
        const prefix = folder === "" ? "" : `${folder}/`;
        const first = (await vault.listPages()).find((p) => p.path.startsWith(prefix));
        if (!first) return;
        const target = { kind: "page" as const, path: first.path };
        if (keepCurrent) tabs.openOrFocus(target);
        else tabs.open(target);
      });
    },
    [flushAll, vault, tabs],
  );

  /** A run from a notification: its session tab (review, result or answer), or its outcome in the bubble. */
  const openRun = useCallback(
    (runId: string) => {
      if (!agents || !assistant) return;
      const s = agents.getState();
      // One tab per conversation (ADR-0007, "Conversations"): a turn opens its conversation's tab.
      const session = { kind: "agent-run" as const, run: agents.conversationOf(runId) };
      if (s.record?.id === runId) {
        if (s.phase === "review" || s.phase === "applying" || (s.phase === "finished" && s.results !== null)) return tabs.open(session);
        if (s.phase !== "idle") return assistant.openBubble();
      }
      if ((s.phase === "idle" || s.phase === "finished") && waitingReviews(s).includes(runId)) {
        void agents.reopenReview(runId).then(() => (agents.getState().phase === "review" ? tabs.open(session) : assistant.openBubble()));
        return;
      }
      tabs.open(session);
    },
    [agents, assistant, tabs],
  );
  const openNotification = useCallback(
    (target: NotificationTarget) => {
      switch (target.kind) {
        // A page goes to its tab, or opens in a new one: the page on screen stays where it is.
        case "page":
          return tabs.openOrFocus({ kind: "page", path: target.path });
        case "workspacePage":
          return tabs.openOrFocus({ kind: "workspace", server: target.server, workspace: target.workspace, page: target.page });
        case "folder":
          return openFolder(target.path, { keepCurrent: true });
        case "agentRun":
          return openRun(target.runId);
        case "update":
          return updates?.show();
        case "memories":
          return setMemoriesOpen(true);
        case "backup":
          return tabs.open({ kind: "settings", section: "backup" });
      }
    },
    [tabs, openFolder, openRun, updates],
  );

  const session = useMemo<Session>(
    () => ({
      platform,
      connection,
      vault,
      options,
      importService,
      revision,
      refresh: async (changed) => {
        const report = await vault.reconcile(changed ? { changed } : {});
        bump(changed ? [...new Set([...changed, ...report.added, ...report.updated, ...report.removed])] : null);
      },
      changedPaths,
      openPage: (path, options) => {
        if (!options?.newWindow || !windows) return tabs.open({ kind: "page", path }, options);
        // A page link opened with Shift (0.2.7): a window of its own, as a browser does.
        const id = newWindowId();
        void windows
          .open({ id, root: connection.root, tabs: serializeTabs(initialTabs([{ kind: "page", path }])) })
          .then(() => rememberWindow(id, connection.root))
          .catch(() => tabs.open({ kind: "page", path }, { newTab: true }));
      },
      openSettings: (section) => tabs.open(section ? { kind: "settings", section } : { kind: "settings" }),
      tabs,
      space,
      switchSpace: (next) => switchSpace(next),
      servers,
      transfers,
      agents,
      assistant,
      askAssistant: (selection) => {
        if (!agents || !assistant) return;
        const phase = agents.getState().phase;
        if (selection && selection.length > 0 && (phase === "idle" || phase === "finished")) agents.setDraft({ selection: [...selection].sort(), wholeSpace: false });
        assistant.openBubble();
      },
      openAgentReview: () => {
        const run = agents?.getState().record?.id;
        if (run) tabs.open({ kind: "agent-run", run: agents!.conversationOf(run) });
      },
      openAgentRun: (run) => tabs.open({ kind: "agent-run", run: agents?.conversationOf(run) ?? run }),
      alone,
      openWorkspacePage: (ref, options) => tabs.open({ kind: "workspace", ...ref }, options),
      openFolder,
      notifications,
      notificationPrefs,
      openNotification,
      openMemories: () => setMemoriesOpen(true),
      updates,
      reveal,
      registerFlush,
      flushAll,
      flushToLeave,
      registerLeave,
      recent,
      switchVault: (next?: string) =>
        flushToLeave().then((ok) => {
          if (!ok) return false;
          // A window the app opened leaves this Private Space: it is not brought back on it.
          if (windowId !== MAIN_WINDOW) forgetWindow(windowId);
          switchVault(next);
          return true;
        }),
      watchError,
      windowId,
    }),
    [platform, connection, vault, options, importService, revision, changedPaths, reveal, registerFlush, flushAll, registerLeave, flushToLeave, recent, switchVault, watchError, bump, servers, transfers, agents, assistant, tabs, space, switchSpace, openFolder, notifications, notificationPrefs, openNotification, updates, windowId, alone, windows],
  );

  return (
    <SessionContext.Provider value={session}>
      <PageHostContext.Provider value={pageHost}>
        {showIntro ? (
          <Intro
            onContinue={(welcome) => {
              if (welcome) {
                // The Welcome pages were just written (ADR-0032): open the first, then the tour, unless it was seen.
                bump();
                setWelcomePage(welcome);
                tabs.open({ kind: "page", path: welcome });
                requestFirstRunTour();
              }
              setShowIntro(false);
            }}
          />
        ) : showConnect && platform.connectedApps ? (
          <ConnectApps connectedApps={platform.connectedApps} welcome={welcomePage} onDone={() => setShowConnect(false)} />
        ) : (
          <Shell />
        )}
        {/* Connected apps (ADR-0021): this window answers apps' requests for its Private Space, and asks Allow or Deny. */}
        {platform.connectedApps && <ConnectedAppsHost connectedApps={platform.connectedApps} />}
        {platform.connectedApps && memoriesOpen && <MemoriesView connectedApps={platform.connectedApps} onClose={() => setMemoriesOpen(false)} />}
      </PageHostContext.Provider>
    </SessionContext.Provider>
  );
}
