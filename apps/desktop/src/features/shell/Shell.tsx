import { lazy, Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { basename, stripExtension, type PageSummary } from "@thoth/domain";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { PageView } from "../editor/PageView.tsx";
import { SettingsView } from "../settings/SettingsView.tsx";
import { SearchPalette } from "./SearchPalette.tsx";
import { Sidebar } from "./Sidebar.tsx";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { SidebarResizer, useSidebarWidth } from "@thoth/app-ui/ui/SidebarResizer.tsx";
import { TooltipLayer } from "@thoth/app-ui/ui/Tooltip.tsx";
import { SpaceDragBadge } from "@thoth/app-ui/order/SpaceDragBadge.tsx";
import { onSpaceDrop } from "@thoth/app-ui/order/space-drag.ts";
import { transferTargetFor } from "./space-drop.ts";
import { HintContext } from "@thoth/app-ui/keyboard/hints.ts";
import { WorkspacePageView } from "../servers/WorkspacePageView.tsx";
import type { TransferTarget } from "../transfer/TransferDialog.tsx";
import { taskTitle } from "../agents/parts.tsx";
import { MascotLayer } from "../mascot/MascotLayer.tsx";
import { UpdateNotice } from "../updates/UpdateNotice.tsx";
import { Tour } from "../tour/Tour.tsx";
import { requestTour } from "../tour/store.ts";
import type { Tab, TabTarget, TabsState } from "@thoth/app-ui/tabs/model.ts";
import { TabBar, type TabItem } from "@thoth/app-ui/tabs/TabBar.tsx";
import { tabMoves } from "@thoth/app-ui/tabs/useTabs.ts";
import { serializeTabs } from "@thoth/app-ui/tabs/model.ts";
import { allTabs, emptyLayout } from "@thoth/app-ui/tabs/layout.ts";
import { Panes, focusPaneTab } from "@thoth/app-ui/tabs/Panes.tsx";
import { MAIN_WINDOW, newWindowId } from "../../app/windows.ts";
import { rememberWindow } from "../../app/windows-store.ts";
import { saveTabs, type Space } from "../../app/tabs-store.ts";
import { showWorkspace } from "./SpaceSwitcher.tsx";
import { remoteGone, remoteTitle } from "@thoth/app-ui/tabs/remote.ts";
import { useShortcuts } from "@thoth/app-ui/keyboard/useShortcuts.ts";
import { currentPlatform } from "@thoth/app-ui/keyboard/shortcuts.ts";
import { buildCommands, type Command, type CommandActions } from "@thoth/app-ui/keyboard/commands.ts";
import { hasOtherWritableWorkspace } from "@thoth/app-ui/transfer/targets.ts";
import { useEditorActions } from "@thoth/app-ui/keyboard/editor-actions.ts";
import { workspaceCanDownload } from "@thoth/app-ui/download/DownloadButton.tsx";
import { createExportService, type ExportTarget } from "../export/export-service.ts";
import { onExportRequest, requestExport } from "../export/request.ts";
import { createPrintPage } from "../export/print.ts";
import { loadExportOpener } from "../../platform/load-tauri.ts";
import { vaultPageMedia } from "../editor/vault-media.ts";
import { workspacePageMedia } from "@thoth/app-ui/workspace/workspace-media.ts";
import { requestHistory } from "@thoth/app-ui/history/request.ts";
import { DeletedPages } from "../history/DeletedPages.tsx";
import { ShortcutsDialog } from "@thoth/app-ui/keyboard/ShortcutsDialog.tsx";
import { DesktopFeedbackDialog } from "../feedback/Feedback.tsx";
import { PdfToPage } from "../modules/PdfToPage.tsx";
import { requestMoveTo } from "@thoth/app-ui/order/move-to.ts";
import { requestDuplicate } from "@thoth/app-ui/order/duplicate.ts";
import { requestShare } from "@thoth/app-ui/workspace/share-request.ts";
import { requestMembers } from "@thoth/app-ui/workspace/members-request.ts";
import { requestWorkspaceAdmin } from "@thoth/app-ui/workspace/workspace-admin-request.ts";
import { requestNewFolder, requestNewPage } from "@thoth/app-ui/order/new-folder-request.ts";
import { useApplyTemplate } from "../templates/page-action.ts";
import { requestReorder } from "@thoth/app-ui/order/reorder-request.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { useTheme } from "@thoth/app-ui/ui/theme.ts";
import { roleCan } from "@thoth/workspace-protocol";
import { desktopTheme } from "../settings/theme.ts";
import { loadSidebarLayout, loadSidebarWidth, saveSidebarHidden, saveSidebarWidth } from "../../app/sidebar-store.ts";
import { useSidebarHidden } from "@thoth/app-ui/ui/sidebar-hidden.ts";
import { RenamePage, type RenameTarget } from "./RenamePage.tsx";
import { FavoritesContext, type FavoriteRef } from "@thoth/app-ui/favorites/context.ts";
import { isPinned } from "@thoth/app-ui/tabs/model.ts";
import type { MenuItem } from "@thoth/app-ui/order/ContextMenu.tsx";
import { useFavoritesController } from "../favorites/useFavoritesController.ts";
import { workspaceRefOf } from "@thoth/app-ui/favorites/useWorkspaceFavorites.ts";
import { HomeView, type HomeRow } from "@thoth/app-ui/home/HomeView.tsx";
import { HomeConnect } from "../connected-apps/HomeConnect.tsx";
import { NewPageIn, type HomeToday } from "../templates/NewPageIn.tsx";
import { TimelineView, type TimelineSource } from "@thoth/app-ui/timeline/TimelineView.tsx";
import { privateTimelineItems } from "@thoth/app-ui/timeline/timeline.ts";
import { workspaceTimelineSources } from "@thoth/app-ui/timeline/sources.ts";
import { BLANK, TASKS, TIMELINE } from "@thoth/app-ui/tabs/model.ts";
import { collisionKey } from "@thoth/domain";
import { msUntilMidnight, openOrStartToday } from "./today.ts";
import { DEFAULT_DAILY, dailyPath, readDailySettings, readObsidianDailySettings, type DailySettings } from "@thoth/local-store";
import { ObsidianDailyQuestion } from "../settings/DailySettings.tsx";
import { useRecentPages } from "@thoth/app-ui/home/useRecent.ts";
import { RECENT_SHOWN } from "@thoth/app-ui/home/recent.ts";
import { folderOf, workspaceRow } from "@thoth/app-ui/home/rows.ts";
import { BoardTab } from "../board/BoardTab.tsx";
import { TasksView } from "../tasks/TasksView.tsx";
import { openBoardFromPage } from "../board/from-page.ts";
import { hasOverlayTitleBar } from "../../platform/window-glass.ts";
import { SkyLine } from "./SkyLine.tsx";
import { WaitingCard } from "./WaitingCard.tsx";
import { showWaiting, useWaiting } from "./waiting.ts";
import { usePageFade } from "./page-fade.ts";

const noSubscribe = () => () => undefined;

type Dialog = { kind: "search" } | { kind: "shortcuts" } | { kind: "feedback" } | { kind: "pdf" } | { kind: "deleted-pages" } | { kind: "rename"; target: RenameTarget } | { kind: "transfer"; target: TransferTarget } | { kind: "share-image"; target: ExportTarget } | null;

/** What startup recovery did, said once (ADR-0006 §7: an interrupted transfer is never silent). */
function RecoveryNotice() {
  const { transfers } = useSession();
  const t = useDesktopStrings().transfer;
  const { recovery } = useSyncExternalStore(transfers.subscribe, transfers.getState);
  const [hidden, setHidden] = useState(false);
  if (!recovery || hidden) return null;
  const lines = [
    recovery.completed.length > 0 ? t.recoveredCompleted(recovery.completed.length) : null,
    recovery.rolledBack.length > 0 ? t.recoveredRolledBack(recovery.rolledBack.length) : null,
    recovery.waiting.length > 0 ? t.recoveredWaiting(recovery.waiting.length) : null,
  ].filter((l): l is string => l !== null);
  if (lines.length === 0) return null;
  return (
    <div role="status" className="alert alert-warning banner">
      <b>{t.recoveredTitle}.</b> {lines.join(" ")}{" "}
      <Button variant="quiet" small onClick={() => setHidden(true)}>
        {t.dismiss}
      </Button>
    </div>
  );
}

/** The network drive notice of a Private Space was dismissed: this prefix and its folder, in localStorage. */
export const NETWORK_NOTICE_KEY_PREFIX = "thoth.desktop.networkNotice.";

// Loaded when first shown, not at startup: most sessions never open them.
const AgentSessionView = lazy(() => import("../agents/AgentSessionView.tsx").then((m) => ({ default: m.AgentSessionView })));
const TransferDialog = lazy(() => import("../transfer/TransferDialog.tsx").then((m) => ({ default: m.TransferDialog })));
// html-to-image and the inlined fonts load only when a page is shared as pictures.
const ShareImageDialog = lazy(() => import("../export/ShareImageDialog.tsx").then((m) => ({ default: m.ShareImageDialog })));

/**
 * The Paper shell, in the frame (ADR-0063, spec 5.1): the sidebar on the window ground on the left; on the right the page
 * as one floating panel, its 44px top bar of tabs over the page or settings of the current tab, and a bottom slot kept
 * for the card and toast stack. On macOS the window buttons sit on the sidebar ground over the sky line, and only empty
 * ground and bar space move the window (`data-tauri-drag-region`, never on a tab or a button).
 */
export function Shell() {
  const { platform: host, vault, connection, revision, refresh, watchError, openPage, openSettings, openWorkspacePage, flushAll, flushToLeave, tabs, servers, assistant, agents, windowId, switchVault, recent: recentStore, space, switchSpace } = useSession();
  const t = useDesktopStrings().shell;
  const sessionTitle = useDesktopStrings().agents.session.tab;
  const desktopStrings = useDesktopStrings();
  const pdfStrings = useDesktopStrings().pdfToPage;
  // Session tabs are named by their run's task.
  const runs = useSyncExternalStore(agents?.subscribe ?? noSubscribe, () => agents?.getState() ?? null);
  const strings = useStrings();
  const tt = strings.tabs;
  const [problem, setProblem] = useState<string | null>(null);
  // A Private Space on a network drive (ADR-0046): said once per Private Space, until dismissed.
  const networkKey = `${NETWORK_NOTICE_KEY_PREFIX}${connection.root}`;
  const [networkNotice, setNetworkNotice] = useState(() => connection.network === true && globalThis.localStorage?.getItem(networkKey) !== "dismissed");
  const dismissNetworkNotice = () => {
    try {
      globalThis.localStorage?.setItem(networkKey, "dismissed");
    } catch {
      // Not remembered (storage full or off): it is said again next time.
    }
    setNetworkNotice(false);
  };
  const dismissText = useDesktopStrings().transfer.dismiss;
  const editor = useEditorActions();
  const { theme: themeNow, setTheme, cycle } = useTheme(desktopTheme);
  const [pages, setPages] = useState<PageSummary[] | null>(null);
  // Declared before the commands and shortcuts, which offer Today only while the Daily note switch is on.
  const [daily, setDaily] = useState<DailySettings>(DEFAULT_DAILY);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const waiting = useWaiting();
  const directory = useSyncExternalStore(servers.subscribe, servers.getState);
  const target = tabs.active.target;
  const path = target.kind === "page" ? target.path : null;
  const remote = target.kind === "workspace" ? { server: target.server, workspace: target.workspace, page: target.page } : null;
  /** What a tab shows, as a favorite (ADR-0027): a page of the Private Space or of a workspace; nothing else is starred. */
  const favoriteOf = (tab: TabTarget): FavoriteRef | null =>
    tab.kind === "page" ? { kind: "private", path: tab.path } : tab.kind === "workspace" ? { kind: "workspace", server: tab.server, workspace: tab.workspace, page: tab.page } : null;
  const favoriteHere = favoriteOf(target);
  /** The page frame key of a tab's page, for its History (ADR-0059). */
  const historyKeyOf = (tab: TabTarget): string | null => (tab.kind === "page" ? (connection.history ? tab.path : null) : tab.kind === "workspace" ? tab.page : null);
  const historyHere = historyKeyOf(target);
  // The open page, for "Export as PDF…" / "Share as image…" (a workspace page only where its workspace lets pages out).
  const exportHere: ExportTarget | null = path !== null ? { kind: "private", path } : remote && workspaceCanDownload(directory, remote) ? { kind: "workspace", ...remote } : null;
  // "Start this page from a template…": offered by the active page while it is empty (ADR-0060 rule 6).
  const applyTemplate = useApplyTemplate();

  useEffect(() => {
    let live = true;
    vault
      .listPages()
      .then((list) => live && setPages(list))
      .catch(() => undefined); // the vault may have closed while this was in flight
    return () => {
      live = false;
    };
  }, [vault, revision]);

  const favorites = useFavoritesController({ pages, current: favoriteHere });
  // Home is the Private Space picker (ADR-0029, amendment of 2026-10-28): edits are written first; one that cannot be
  // keeps this Private Space open.
  const leave = () => void switchVault().then((ok) => ok || setProblem(t.leaveFailed));
  /** Another Private Space from the switcher (0.2.6): edits written first, as for `leave`. */
  const switchTo = (root: string) => void switchVault(root).then((ok) => ok || setProblem(t.leaveFailed));
  /** This Private Space or a workspace from the switcher (O5): its tree and its own tabs; a workspace's row takes focus. */
  const toSpace = (next: Space) =>
    void switchSpace(next).then((ok) => {
      if (!ok) return setProblem(t.spaceFailed);
      if (next) showWorkspace(connection.root, servers, next.server, next.workspace);
    });
  // A new tab shows the recent pages and favorites (ADR-0029); the page of the current tab is recorded as it opens.
  const recent = useRecentPages(recentStore, tabs.active);
  /** Said in the tab bar (Cmd/Ctrl+W on a pinned tab); a new `seq` says it again. */
  const [tabNotice, setTabNotice] = useState<{ text: string; seq: number } | null>(null);
  const everyTab = allTabs(tabs.layout);
  const togglePin = (id: string = tabs.active.id) => {
    const tab = everyTab.find((x) => x.id === id);
    if (!tab || tab.target.kind === "blank") return;
    tabs.setPinned(!tab.pinned, id);
  };
  const toggleFavorite = () => {
    if (favoriteHere && favorites.api.can(favoriteHere)) favorites.api.toggle(favoriteHere);
  };

  /** Timeline (ADR-0051): one tab, like Settings. */
  const openTimeline = () => tabs.open(TIMELINE);
  /** The Board's Overview (ADR-0056): one tab, like Timeline. */
  const openBoard = () => tabs.open({ kind: "board" });
  /** Tasks (0.18.0): one tab, like Timeline. */
  const openTasks = () => tabs.open(TASKS);
  const toggleSearch = () => setDialog((d) => (d?.kind === "search" ? null : { kind: "search" }));
  const toggleShortcuts = () => setDialog((d) => (d?.kind === "shortcuts" ? null : { kind: "shortcuts" }));
  const platform = useMemo(() => currentPlatform(), []);
  const hints = useMemo(() => ({ client: "desktop" as const, platform }), [platform]);
  // The sidebar's width: dragged by its edge, remembered per Private Space.
  const shell = useRef<HTMLDivElement>(null);
  const sidebar = useSidebarWidth({ initial: () => loadSidebarWidth(connection.root), save: (width) => saveSidebarWidth(connection.root, width) });
  // The whole sidebar hidden or shown, remembered per Private Space too.
  const side = useSidebarHidden({ initial: () => loadSidebarLayout(connection.root).hidden, save: (hidden) => saveSidebarHidden(connection.root, hidden) });
  // The window's title bar is drawn over the page (macOS): the empty ground and bar space move the window.
  const [overlay] = useState(() => hasOverlayTitleBar());
  const dragRegion = overlay ? { "data-tauri-drag-region": "" } : {};
  // A page switch made with the pointer fades the new page in; one made with a key does not.
  usePageFade(tabs.layout, shell);

  const label = (tab: TabTarget): TabItem["label"] => {
    switch (tab.kind) {
      case "page":
        return pages?.find((p) => p.path === tab.path)?.title ?? stripExtension(basename(tab.path));
      case "workspace":
        return remoteTitle(directory, tab) ?? tt.untitled;
      case "settings":
        return tt.settings;
      case "agent-run": {
        // A tab is a conversation: named by its first question.
        const record = runs ? agents?.conversation(tab.run)[0] : undefined;
        return record ? taskTitle(record.task.prompt) || sessionTitle : sessionTitle;
      }
      case "timeline":
        return strings.timeline.title;
      case "tasks":
        return strings.tasks.title;
      case "board":
        return tab.path === undefined ? strings.board.overview : stripExtension(basename(tab.path));
      case "home": // never shown: the desktop drops a saved Home tab
      case "blank":
        return tt.blank;
    }
  };
  // The workspace page in the current tab, if any: what the workspace commands act on.
  const here = target.kind === "workspace" ? target : null;
  const hereWorkspace = here ? directory.servers.find((s) => s.info.id === here.server)?.workspaces?.find((w) => w.id === here.workspace) : undefined;
  const canWriteHere = hereWorkspace !== undefined && roleCan(hereWorkspace.role, "write");
  // ADR-0025: New workspace goes to the open page's server, else to the first signed-in server that offers it.
  const workspaceServer = [here?.server, ...directory.servers.map((s) => s.info.id)].find((id) => id !== undefined && servers.canManageWorkspaces(id) && servers.server(id)?.workspaces != null);

  /** A command runs once the palette (or whatever dialog it came from) has closed and given focus back. */
  const afterClose = useRef<(() => void) | null>(null);
  useEffect(() => {
    if (dialog !== null || !afterClose.current) return;
    const run = afterClose.current;
    afterClose.current = null;
    run();
  }, [dialog]);
  const runCommand = (command: Command) => {
    afterClose.current = command.run;
    setDialog(null);
  };

  /** A page "Untitled" in a workspace, opened in this tab: the palette's "New page in <workspace>", and Home's Blank card there. */
  const newWorkspacePageIn = async (server: string, workspace: string) => {
    const page = await servers.createPage(server, workspace, strings.workspace.newPageTitle);
    servers.expand(server, workspace);
    openWorkspacePage({ server, workspace, page: page.id });
  };
  // One service for every export entry point; it asks the server about the workspace's rule on every use.
  const exportService = useMemo(
    () =>
      createExportService({
        vault: async (p) => (await vault.readPage(p)).source,
        directory: servers,
        media: (target) => (target.kind === "private" ? vaultPageMedia(vault, target.path) : workspacePageMedia(servers.client(target.server), target.workspace, { canWrite: false })),
        restricted: strings.export.restricted,
      }),
    [vault, servers, strings.export.restricted],
  );
  useEffect(
    () =>
      onExportRequest((kind, exportTarget) => {
        // The PDF goes to a hidden window that prints it (print.ts); the pictures are made in a dialog, which shows a refusal itself.
        if (kind === "image") return setDialog({ kind: "share-image", target: exportTarget });
        const job = loadExportOpener().then((api) => createPrintPage({ service: exportService, api, strings: strings.export })(exportTarget));
        void job.catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));
      }),
    [exportService, strings.export],
  );
  const attempt = (job: () => Promise<void>) => void job().catch((error: unknown) => setProblem(error instanceof Error ? error.message : String(error)));

  // More windows on this Private Space (ADR-0019, the desktop shell only).
  const windows = host.windows;
  const moveToWindow = (id: string, at: { x: number; y: number } | null) => {
    if (!windows) return;
    void tabs.detach(id, async (moved) => {
      const next = newWindowId();
      try {
        await windows.open({ id: next, root: connection.root, tabs: serializeTabs(moved), ...(at ? { at } : {}) });
      } catch (error) {
        setProblem(t.windowFailed(error instanceof Error ? error.message : String(error)));
        return false;
      }
      rememberWindow(next, connection.root);
      return true;
    });
  };
  /** Cmd/Ctrl+W: the current tab, and after the last one the window itself when another window stays open. */
  const closeTab = () => {
    // A pinned tab stays (ADR-0027): nothing closes, and the bar says how to close it. Less surprising than moving on
    // to another tab, which would look as if the pinned one had closed.
    if (isPinned(tabs.state, tabs.active.id)) return setTabNotice((n) => ({ text: tt.pinnedNoClose, seq: (n?.seq ?? 0) + 1 }));
    // The last tab of one of two panes closes that pane (ADR-0030); the window's last tab, the window.
    if (!windows || everyTab.length > 1) return tabs.close();
    void flushToLeave().then(async (ok) => {
      if (!ok) return;
      // The main window always comes back on restart: closed this way, it comes back empty.
      if (windowId === MAIN_WINDOW) saveTabs(connection.root, emptyLayout(), MAIN_WINDOW, space);
      if (!(await windows.closeThis().catch(() => false))) tabs.close();
    });
  };
  const split = tabs.layout.panes.length > 1;
  /** Alt/Option+Shift+\ (ADR-0030): the other pane, with focus on its current tab. */
  const focusOtherPane = () => {
    if (!split) return;
    const next = (tabs.layout.active + 1) % tabs.layout.panes.length;
    tabs.focusOther();
    focusPaneTab(next);
  };
  /** F6: the sidebar's tree, then each pane's current tab, then the sidebar again. With the sidebar hidden, the panes only. */
  const nextRegion = () => {
    const sidebarRow = side.hidden ? null : document.querySelector<HTMLElement>('.sidebar [role="treeitem"][tabindex="0"]');
    const inSidebar = document.activeElement?.closest(".sidebar") != null;
    const pane = document.activeElement?.closest<HTMLElement>("[data-pane]");
    const from = inSidebar ? -1 : pane ? Number(pane.dataset["pane"]) : tabs.layout.active;
    const next = from + 1;
    if (next < tabs.layout.panes.length) {
      tabs.focusPane(next);
      focusPaneTab(next);
    } else if (sidebarRow) sidebarRow.focus();
    else {
      tabs.focusPane(0);
      focusPaneTab(0);
    }
  };
  const makeActions = (): CommandActions => ({
    newPage: () => requestNewPage(),
    newPageFromTemplate: () => requestNewPage({ template: true }),
    ...(applyTemplate && target.kind === "page" ? { applyTemplate } : {}),
    // The Private Space, like New page; with a workspace page open, "New folder in <workspace>" is offered as well.
    newFolder: { run: () => requestNewFolder() },
    ...(here && canWriteHere && hereWorkspace
      ? {
          newWorkspacePage: {
            workspace: hereWorkspace.name,
            run: () => attempt(() => newWorkspacePageIn(here.server, here.workspace)),
          },
          newWorkspaceFolder: {
            workspace: hereWorkspace.name,
            run: () =>
              attempt(async () => {
                const folder = await servers.createFolder(here.server, here.workspace, strings.tree.newFolderTitle);
                servers.expand(here.server, here.workspace);
                // Named at once, like a new folder in a file manager.
                setDialog({ kind: "rename", target: { kind: "workspace", server: here.server, workspace: here.workspace, page: folder.id, title: folder.revision.title } });
              }),
          },
        }
      : {}),
    ...(path ? { rename: () => setDialog({ kind: "rename", target: { kind: "private", path } }), moveTo: () => requestMoveTo({ kind: "private", path }), duplicate: () => requestDuplicate({ kind: "private", path }), reorder: (delta: -1 | 1) => requestReorder({ kind: "private", path }, delta) } : {}),
    ...(here && canWriteHere
      ? {
          rename: () => setDialog({ kind: "rename", target: { kind: "workspace", server: here.server, workspace: here.workspace, page: here.page, title: remoteTitle(directory, here) ?? "" } }),
          moveTo: () => requestMoveTo({ kind: "workspace", server: here.server, workspace: here.workspace, page: here.page }),
          duplicate: () => requestDuplicate({ kind: "workspace", server: here.server, workspace: here.workspace, page: here.page }),
          reorder: (delta: -1 | 1) => requestReorder({ kind: "workspace", server: here.server, workspace: here.workspace, page: here.page }, delta),
          ...(servers.canShare(here.server) ? { sharePage: () => requestShare({ server: here.server, workspace: here.workspace, page: here.page }) } : {}),
        }
      : {}),
    // ADR-0006, amendment of 2026-10-27: the open workspace page (and its sub-pages) to another workspace.
    ...(here && hereWorkspace && hasOtherWritableWorkspace(directory, here)
      ? {
          copyToWorkspace: () => transfer({ direction: "between_workspaces", server: here.server, workspace: here.workspace, pageId: here.page, title: remoteTitle(directory, here) ?? "", mode: "copy" }),
          ...(canWriteHere ? { moveToWorkspace: () => transfer({ direction: "between_workspaces", server: here.server, workspace: here.workspace, pageId: here.page, title: remoteTitle(directory, here) ?? "", mode: "move" }) } : {}),
        }
      : {}),
    ...(here && hereWorkspace && servers.canManageMembers(here.server) ? { members: { workspace: hereWorkspace.name, run: () => requestMembers({ server: here.server, workspace: here.workspace }) } } : {}),
    ...(workspaceServer
      ? { newWorkspace: () => requestWorkspaceAdmin({ kind: "new", server: workspaceServer }), deletedWorkspaces: () => requestWorkspaceAdmin({ kind: "deleted", server: workspaceServer }) }
      : {}),
    ...(here && hereWorkspace?.role === "owner" && servers.canManageWorkspaces(here.server)
      ? {
          renameWorkspace: { workspace: hereWorkspace.name, run: () => requestWorkspaceAdmin({ kind: "rename", server: here.server, workspace: here.workspace }) },
          deleteWorkspace: { workspace: hereWorkspace.name, run: () => requestWorkspaceAdmin({ kind: "delete", server: here.server, workspace: here.workspace }) },
        }
      : {}),
    ...(favoriteHere && favorites.api.can(favoriteHere) ? { favorite: { on: favorites.api.has(favoriteHere), run: toggleFavorite } } : {}),
    ...(historyHere ? { history: () => requestHistory(historyHere) } : {}),
    ...(exportHere ? { exportPage: (kind: "pdf" | "image") => requestExport(kind, exportHere) } : {}),
    ...(connection.history ? { deletedPages: { label: desktopStrings.pageHistory.deleted.command, run: () => setDialog({ kind: "deleted-pages" }) } } : {}),
    theme: { current: themeNow, set: setTheme },
    openSettings: () => openSettings(),
    importPages: () => openSettings("import"),
    ...(host.modules ? { pageFromPdf: { label: pdfStrings.command, run: () => setDialog({ kind: "pdf" }) } } : {}),
    ...(assistant
      ? { askAssistant: () => assistant.ask(), toggleAssistantSize: () => assistant.toggleSize(), openAssistantSettings: () => openSettings("agents") }
      : {}),
    tabs: {
      newTab: tabs.newTab,
      closeTab,
      next: () => tabs.step(1),
      previous: () => tabs.step(-1),
      list: everyTab.map((tab) => ({ id: tab.id, label: label(tab.target) })),
      active: tabs.active.id,
      goTo: tabs.activate,
      ...tabMoves(tabs.state.tabs.findIndex((tab) => tab.id === tabs.active.id), tabs.state.tabs.length, tabs.moveBy),
      ...(windows && everyTab.length > 1 ? { moveToWindow: () => moveToWindow(tabs.active.id, null) } : {}),
      ...(split ? { moveToOtherPane: () => tabs.split(), focusOtherPane } : { split: () => tabs.split() }),
      ...(tabs.active.target.kind !== "blank" ? { pin: { pinned: tabs.active.pinned === true, run: () => togglePin() } } : {}),
      ...(tabs.state.tabs.some((tab) => tab.id !== tabs.active.id && !tab.pinned) ? { closeOthers: () => tabs.closeOthers() } : {}),
    },
    ...(editor ? { toggleMode: editor.toggleMode } : {}),
    showShortcuts: () => setDialog({ kind: "shortcuts" }),
    sendFeedback: () => setDialog({ kind: "feedback" }),
    openNotifications: () => setNotificationsOpen(true),
    // The same list the card and the bell show, so the three never disagree (spec 5.10).
    showWaiting: { count: waiting.length, run: () => showWaiting() },
    leaveSpace: leave,
    // The Daily note switch off (O3) hides the app's own ways in; agents still add to today's page.
    ...(daily.on ? { openToday: () => openToday() } : {}),
    openTimeline: () => openTimeline(),
    openTasks,
    openBoard,
    ...(path ? { boardFromPage: () => attempt(() => openBoardFromPage({ vault, refresh, tabs }, path)) } : {}),
    showTour: requestTour,
    sidebar: { hidden: side.hidden, toggle: side.toggle },
    ...(editor?.canFormat() ? { format: (command) => void editor.format(command) } : {}),
  });

  useShortcuts("desktop", {
    "home.open": leave,
    ...(daily.on ? { "today.open": () => openToday() } : {}),
    "sidebar.toggle": side.toggle,
    "palette.open": toggleSearch,
    "shortcuts.open": toggleShortcuts,
    "theme.cycle": cycle,
    "settings.open": () => openSettings(),
    "page.new": () => requestNewPage(),
    "page.newFromTemplate": () => requestNewPage({ template: true }),
    "folder.new": () => requestNewFolder(),
    "tab.new": () => tabs.newTab(),
    "tab.close": closeTab,
    "tab.next": () => tabs.step(1),
    "tab.previous": () => tabs.step(-1),
    "tab.jump": (digit) => digit !== undefined && tabs.jump(digit),
    "tab.pin": () => togglePin(),
    "tab.split": () => tabs.split(),
    "pane.focusOther": focusOtherPane,
    "region.next": nextRegion,
    "page.favorite": toggleFavorite,
    "page.history": () => historyHere && requestHistory(historyHere),
    ...(assistant ? { "assistant.ask": () => assistant.ask(), "assistant.size": () => assistant.toggleSize() } : {}),
  });

  // The first page when nothing is open at start. Once: closing every tab leaves a new tab. Never over what the user
  // opened while the page list was still loading (Settings, say).
  const startedEmpty = useRef(tabs.layout.panes.length === 1 && tabs.state.tabs.length === 1 && tabs.active.target.kind === "blank");
  const stillBlank = tabs.state.tabs.length === 1 && tabs.active.target.kind === "blank";
  useEffect(() => {
    if (startedEmpty.current && !stillBlank) startedEmpty.current = false;
    if (!startedEmpty.current || !pages || pages.length === 0) return;
    startedEmpty.current = false;
    openPage(pages[0]!.path);
  }, [pages, openPage, stillBlank]);

  // Background tabs whose page is gone (moved out, deleted, renamed) close; the current tab says "not found" itself.
  const { prune } = tabs;
  useEffect(() => {
    if (!pages) return;
    const known = new Set(pages.map((p) => p.path));
    prune((tab) => (tab.kind === "page" ? !known.has(tab.path) : tab.kind === "workspace" ? remoteGone(directory, tab) : false));
  }, [pages, directory, prune]);
  // Recent pages that are gone drop out by the same rules, each kind on its own list's change: a page list from before a
  // rename must not drop the entry the rename just moved. The current tab's page stays, as its tab does.
  const shownPath = useRef<string | null>(null);
  shownPath.current = path;
  useEffect(() => {
    if (!pages) return;
    const known = new Set(pages.map((p) => p.path));
    recentStore.prune((ref) => ref.kind === "private" && ref.path !== shownPath.current && !known.has(ref.path));
  }, [pages, recentStore]);
  useEffect(() => recentStore.prune((ref) => ref.kind === "workspace" && remoteGone(directory, ref)), [directory, recentStore]);

  const shownRecent = recent.slice(0, RECENT_SHOWN);
  const pending = strings.tabs.loading;
  const homeRecent: HomeRow[] = shownRecent.map(({ ref, at }) => {
    const how = (o: { newTab: boolean }) => (o.newTab ? { newTab: true } : undefined);
    if (ref.kind === "private") {
      const folder = folderOf(ref.path);
      return { id: `p:${ref.path}`, title: pages?.find((p) => p.path === ref.path)?.title ?? stripExtension(basename(ref.path)), space: t.local, local: true, ...(folder ? { folder } : {}), at, open: (o) => openPage(ref.path, how(o)) };
    }
    const target = { server: ref.server, workspace: ref.workspace, page: ref.page };
    return { id: `w:${ref.server}\n${ref.workspace}\n${ref.page}`, ...workspaceRow(directory, target, { untitled: tt.untitled, pending }), at, open: (o) => openWorkspacePage(target, how(o)) };
  });
  // Home lists pages; a starred folder is for the sidebar.
  const homeFavorites: HomeRow[] = favorites.items.filter((item) => !item.folder).map((item) => {
    const ref = workspaceRefOf(item.key);
    const folder = ref ? workspaceRow(directory, ref, { untitled: tt.untitled, pending }).folder : item.detail ? folderOf(item.detail) : undefined;
    return { id: item.key, title: item.title, space: item.hint ?? "", ...(ref ? {} : { local: true }), ...(folder ? { folder } : {}), ...(item.unavailable ? { unavailable: true } : {}), open: (o) => favorites.open(item.key, o) };
  });

  // Today (ADR-0050): the local date, renewed at local midnight; the page is made on the first click of the day.
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date()), msUntilMidnight(now) + 50);
    return () => clearTimeout(timer);
  }, [now]);
  const [todayError, setTodayError] = useState<string | null>(null);
  // The daily notes setting (ADR-0051), read again whenever the vault changes (Settings → Today saves, then refreshes).
  useEffect(() => {
    let live = true;
    // Read again on every vault change, but a setting equal to the one shown keeps its object: no re-render of the
    // whole shell after each write elsewhere.
    void readDailySettings(vault).then(({ settings }) => {
      if (live) setDaily((shown) => (JSON.stringify(shown) === JSON.stringify(settings) ? shown : settings));
    });
    return () => {
      live = false;
    };
  }, [vault, revision]);
  // Obsidian's daily notes folder, asked about once per folder (ADR-0051 rule 11): only while there is no daily.json.
  const [obsidianDaily, setObsidianDaily] = useState<DailySettings | null>(null);
  useEffect(() => {
    let live = true;
    void readDailySettings(vault).then(async ({ exists }) => {
      const found = exists ? undefined : await readObsidianDailySettings(vault);
      if (live && found) setObsidianDaily(found);
    });
    return () => {
      live = false;
    };
  }, [vault]);
  const todayKey = collisionKey(dailyPath(daily, now));
  /** Today's page, made on first use (Home's card, Alt+Shift+T, the palette). */
  const openToday = (o: { newTab: boolean } = { newTab: false }) =>
    void openOrStartToday(vault, new Date()).then(
      async ({ path: today, created }) => {
        setTodayError(null);
        if (created) await refresh().catch(() => undefined);
        openPage(today, o.newTab ? { newTab: true } : undefined);
      },
      (error: unknown) => {
        const reason = error instanceof Error ? error.message : String(error);
        setTodayError(reason);
        // Not from Home: the card that would show it is not on screen.
        if (tabs.active.target.kind !== "blank" && tabs.active.target.kind !== "home") setProblem(strings.home.todayFailed(reason));
      },
    );
  const homeToday: HomeToday = {
    date: new Intl.DateTimeFormat(strings.lang, { dateStyle: "full" }).format(now),
    exists: pages?.some((p) => collisionKey(p.path) === todayKey) ?? false,
    error: todayError,
    open: openToday,
  };

  // Timeline (ADR-0051): the Private Space from its index, then each workspace from its tree.
  // A daily note is dated by its name under this Private Space's daily setting (ADR-0051 rule 15).
  const privateItems = useMemo(() => (pages ? privateTimelineItems(pages, daily) : null), [pages, daily]);
  const timelineSources: TimelineSource[] = [
    {
      id: "private",
      label: strings.timeline.privateSpace,
      items: privateItems,
      tags: true,
      open: (item, o) => openPage(item.id, o.newTab ? { newTab: true } : undefined),
    },
    ...workspaceTimelineSources(directory, {
      untitled: tt.untitled,
      expand: (server, workspace) => servers.expand(server, workspace),
      open: (ref, o) => openWorkspacePage(ref, o.newTab ? { newTab: true } : undefined),
    }),
  ];

  // A workspace whose server is gone from this window (removed, signed out) leaves the screen: back to the Private Space
  // (O5). Its saved tabs stay for when it comes back. A workspace the person lost access to stays, its page saying so.
  useEffect(() => {
    if (!space || !directory.loaded) return;
    const entry = directory.servers.find((s) => s.info.id === space.server);
    if (!entry || entry.info.auth === "signed-out") void switchSpace(null);
  }, [space, directory, switchSpace]);

  // Titles of background workspace tabs and recent workspace pages come from their trees, so those trees load; the
  // workspace on screen shows its tree.
  const wanted = [
    ...(space ? [`${space.server}\n${space.workspace}`] : []),
    ...everyTab.flatMap((tab) => (tab.target.kind === "workspace" ? [`${tab.target.server}\n${tab.target.workspace}`] : [])),
    ...shownRecent.flatMap(({ ref }) => (ref.kind === "workspace" ? [`${ref.server}\n${ref.workspace}`] : [])),
  ];
  const wantedKey = [...new Set(wanted)].join("\u0000");
  useEffect(() => {
    for (const key of wantedKey ? wantedKey.split("\u0000") : []) {
      const [server, workspace] = key.split("\n") as [string, string];
      const entry = directory.servers.find((s) => s.info.id === server);
      if (entry && entry.info.auth !== "signed-out" && entry.workspaces) servers.expand(server, workspace);
    }
    // `directory` changes with every poll; only the set of workspaces and the servers' state matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKey, servers, directory.servers]);

  const itemsOf = (state: TabsState): TabItem[] => state.tabs.map((tab) => ({ id: tab.id, label: label(tab.target), ...(tab.target.kind === "page" ? { title: tab.target.path } : {}), ...(tab.pinned ? { pinned: true } : {}) }));
  /** The tab's menu also stars its page (ADR-0027) and opens its History (ADR-0059). */
  const tabMenuExtras = (id: string): MenuItem[] => {
    const tab = everyTab.find((x) => x.id === id);
    const ref = tab ? favoriteOf(tab.target) : null;
    const historyKey = tab ? historyKeyOf(tab.target) : null;
    return [
      ...(ref && favorites.api.can(ref) ? [{ id: "favorite", label: favorites.api.has(ref) ? strings.favorites.remove : strings.favorites.add, onSelect: () => favorites.api.toggle(ref) }] : []),
      ...(historyKey
        ? [
            {
              id: "history",
              label: strings.history.menu,
              onSelect: () => {
                tabs.activate(id);
                requestHistory(historyKey);
              },
            },
          ]
        : []),
    ];
  };

  /** What a tab shows. Keyed by the tab, so the same page in two panes is two editors (sharing one session, ADR-0030). */
  const paneContent = ({ id, target: shown }: Tab) =>
    shown.kind === "settings" ? (
      <SettingsView section={shown.section ?? "top"} request={shown} />
    ) : shown.kind === "agent-run" ? (
      <Suspense key={`${id}\n${shown.run}`} fallback={null}>
        <AgentSessionView run={shown.run} />
      </Suspense>
    ) : shown.kind === "workspace" ? (
      <WorkspacePageView key={`${id}\n${shown.server}\n${shown.workspace}\n${shown.page}`} target={shown} onTransfer={transfer} />
    ) : shown.kind === "page" ? (
      <PageView key={`${id}\n${shown.path}`} path={shown.path} />
    ) : shown.kind === "timeline" ? (
      <TimelineView sources={timelineSources} />
    ) : shown.kind === "tasks" ? (
      <TasksView />
    ) : shown.kind === "board" ? (
      <BoardTab key={`${id}\n${shown.path ?? ""}`} tabId={id} path={shown.path} />
    ) : (
      <HomeView
        recent={homeRecent}
        favorites={homeFavorites}
        start={
          <>
            <NewPageIn {...(daily.on ? { today: homeToday } : {})} newWorkspacePage={newWorkspacePageIn} />
            {host.connectedApps && <HomeConnect connectedApps={host.connectedApps} />}
          </>
        }
        onTimeline={openTimeline}
        now={now}
      />
    );

  // Unsaved edits are written first, so the transfer sends (and hashes) what is on screen.
  const transfer = (target: TransferTarget) => void flushAll().then((ok) => ok && setDialog({ kind: "transfer", target }));
  // A drop across spaces opens the same dialog, prefilled (ADR-0006, amendment of 2026-10-26).
  const transferRef = useRef(transfer);
  transferRef.current = transfer;
  useEffect(
    () =>
      onSpaceDrop((drop) => {
        const next = transferTargetFor(drop);
        if (next) transferRef.current(next);
      }),
    [],
  );

  return (
    <HintContext value={hints}>
    <FavoritesContext value={favorites.api}>
    <div className="shell" ref={shell} style={sidebar.style} data-frame="" data-sidebar-hidden={side.hidden ? "" : undefined} data-sidebar-moving={side.moving ? "" : undefined} {...dragRegion}>
      <div className="frame-top" aria-hidden="true" {...dragRegion}>
        <SkyLine />
      </div>
      <Sidebar hidden={side} favorites={favorites} pages={pages ?? []} current={path} currentRemote={remote} currentRun={target.kind === "agent-run" ? target.run : null} onSearch={() => setDialog({ kind: "search" })} onNewPage={() => requestNewPage()} onPageFromPdf={host.modules ? () => setDialog({ kind: "pdf" }) : undefined} onTransfer={transfer} notificationsOpen={notificationsOpen} onNotificationsOpen={setNotificationsOpen} onHome={leave} onSwitch={switchTo} onSpace={toSpace} onHomeView={() => tabs.open(BLANK)} homeOpen={target.kind === "blank"} onTimeline={openTimeline} timelineOpen={target.kind === "timeline"} onBoard={openBoard} boardOpen={target.kind === "board"} onTasks={openTasks} tasksOpen={target.kind === "tasks"} />
      <main className="main">
        <Panes
          tabs={tabs}
          bar={(pane) => (
            <TabBar
              tabs={itemsOf(pane.state)}
              active={pane.state.active}
              label={pane.label}
              windowTabs={pane.windowTabs}
              paneDrop={pane.paneDrop}
              onActivate={tabs.activate}
              onClose={tabs.close}
              onNew={() => {
                tabs.focusPane(pane.index);
                tabs.newTab();
              }}
              onMove={tabs.move}
              onPin={(id, pinned) => tabs.setPinned(pinned, id)}
              onCloseOthers={(id) => tabs.closeOthers(id)}
              menuExtras={(id) => [...pane.menuItems(id), ...tabMenuExtras(id)]}
              notice={pane.index === tabs.layout.active ? tabNotice : null}
              {...(pane.index === 0 && side.hidden ? { onShowSidebar: () => side.setHidden(false), showSidebarRef: side.showRef } : {})}
              {...(windows ? { onDetach: moveToWindow } : {})}
              dragRegion={overlay}
            />
          )}
          notices={
            <>
              {watchError && (
                <p role="alert" className="alert alert-warning banner">
                  {t.watchError(watchError)}
                </p>
              )}
              {networkNotice && (
                <p role="status" className="alert banner">
                  {t.networkNotice}{" "}
                  <Button variant="quiet" small onClick={dismissNetworkNotice}>
                    {dismissText}
                  </Button>
                </p>
              )}
              {favorites.error && (
                <p role="alert" className="alert alert-danger banner">
                  {favorites.error}{" "}
                  <Button variant="quiet" small onClick={favorites.dismissError}>
                    {dismissText}
                  </Button>
                </p>
              )}
              {problem && (
                <p role="alert" className="alert alert-danger banner">
                  {problem}{" "}
                  <Button variant="quiet" small onClick={() => setProblem(null)}>
                    {dismissText}
                  </Button>
                </p>
              )}
              <RecoveryNotice />
            </>
          }
          content={(tab) => paneContent(tab)}
        />
        {/* The bottom of the panel: the waiting card, and the toasts above it (spec 5.8, 5.12). */}
        <div className="panel-stack" data-panel-stack="">
          <WaitingCard here={target.kind === "workspace" ? `${target.server}\n${target.workspace}` : connection.root} />
        </div>
      </main>
      {!side.hidden && <SidebarResizer sidebar={sidebar} shell={shell} />}
      <MascotLayer />
      <UpdateNotice />
      <Tour />
      <TooltipLayer />
      <SpaceDragBadge />
      <div className="sr-only" aria-live="polite" aria-atomic="true" data-favorites-note="">
        {favorites.said}
      </div>
      {dialog?.kind === "search" && <SearchPalette commands={buildCommands(makeActions(), strings, "desktop", platform)} onRun={runCommand} onClose={() => setDialog(null)} />}
      {dialog?.kind === "shortcuts" && <ShortcutsDialog client="desktop" platform={platform} onClose={() => setDialog(null)} />}
      {dialog?.kind === "feedback" && <DesktopFeedbackDialog onClose={() => setDialog(null)} />}
      {dialog?.kind === "pdf" && host.modules && <PdfToPage modules={host.modules} onClose={() => setDialog(null)} />}
      {dialog?.kind === "deleted-pages" && connection.history && (
        <DeletedPages history={connection.history} vault={vault} onOpen={openPage} onWritten={(written) => void refresh([written]).catch(() => undefined)} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === "rename" && <RenamePage target={dialog.target} onClose={() => setDialog(null)} />}
      {dialog?.kind === "transfer" && (
        <Suspense fallback={null}>
          <TransferDialog target={dialog.target} onClose={() => setDialog(null)} />
        </Suspense>
      )}
      {dialog?.kind === "share-image" && (
        <Suspense fallback={null}>
          <ShareImageDialog
            target={dialog.target}
            service={exportService}
            saveFiles={host.saveFiles}
            onPdf={() => {
              const pdf = dialog.target;
              setDialog(null);
              requestExport("pdf", pdf);
            }}
            onClose={() => setDialog(null)}
          />
        </Suspense>
      )}
      {obsidianDaily && (
        <ObsidianDailyQuestion
          found={obsidianDaily}
          onDone={(next) => {
            setObsidianDaily(null);
            void refresh().catch(() => undefined);
            if (next === "settings") openSettings("today");
          }}
        />
      )}
    </div>
    </FavoritesContext>
    </HintContext>
  );
}
