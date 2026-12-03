import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import type { PageSummary } from "@thoth/domain";
import { emptyOrder, readOrder, type OrderRecord } from "@thoth/local-store";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { NotificationBell } from "@thoth/app-ui/notifications/NotificationBell.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { IconButton } from "@thoth/app-ui/ui/IconButton.tsx";
import { useAcrossDropZone, useDropReady } from "@thoth/app-ui/order/dnd.ts";
import { requestNewFolder, requestNewPage } from "@thoth/app-ui/order/new-folder-request.ts";
import { onSpaceDrop, useSpaceHoverAt } from "@thoth/app-ui/order/space-drag.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { useSession } from "../../app/context.ts";
import { privateAcross } from "./space-drop.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { ancestorFolders, buildTree } from "./tree.ts";
import { setTargetFolder } from "./target-folder.ts";
import { boardStore } from "../board/board-store.ts";
import { PrivateTree, type Selection } from "./PrivateTree.tsx";
import { useServerSections } from "../servers/ServersSidebar.tsx";
import { SidebarSections, type SidebarSection } from "./SidebarSections.tsx";
import { SpaceSwitcher } from "./SpaceSwitcher.tsx";
import { FAVORITES_SECTION, PRIVATE_SECTION } from "./sections.ts";
import { FavoritesList } from "@thoth/app-ui/favorites/FavoritesList.tsx";
import type { FavoritesController } from "../favorites/useFavoritesController.ts";
import { useAgentsSection } from "../agents/AgentsSidebar.tsx";
import { useProposalsEntry } from "../connected-apps/useProposalsEntry.tsx";
import { useTeamMemoryEntry } from "../connected-apps/TeamMemory.tsx";
import { pendingCleanups } from "../transfer/service.ts";
import type { WorkspacePageRef } from "@thoth/app-ui/workspace/directory.ts";
import type { TransferTarget } from "../transfer/TransferDialog.tsx";
import type { SidebarHidden } from "@thoth/app-ui/ui/sidebar-hidden.ts";

interface Props {
  /** Whether the whole sidebar is hidden, and its Hide button (`sidebar-hidden.ts`). */
  hidden: SidebarHidden;
  /** The Favorites (ADR-0027): their section is first by default, and hidden while there are none. */
  favorites?: FavoritesController;
  pages: PageSummary[];
  current: string | null;
  /** The open workspace page, if any. */
  currentRemote?: WorkspacePageRef | null;
  /** The run of the current tab, if it is an assistant session. */
  currentRun?: string | null;
  onSearch(): void;
  /** Creates a page in the Private Space, in the target folder (the last one clicked, 0.2.6), else at the top level. */
  onNewPage(): void;
  /** Creates a folder the same way. */
  onNewFolder(): void;
  /** Page from PDF… (ADR-0055); absent without the OCR module. */
  onPageFromPdf?: (() => void) | undefined;
  /** Opens the copy/move dialog for the selected pages. */
  onTransfer(target: TransferTarget): void;
  /** Whether the notification list under the bell is open (the palette opens it too). */
  notificationsOpen: boolean;
  onNotificationsOpen(open: boolean): void;
  /** Back to the Private Space picker (ADR-0029, amendment of 2026-10-28): "All Private Spaces" in the switcher. */
  onHome(): void;
  /** Opens another Private Space in this window, from the switcher (0.2.6). */
  onSwitch(root: string): void;
  /** Opens the Timeline (ADR-0051), and whether the current tab shows it. */
  onTimeline(): void;
  timelineOpen: boolean;
  /** Opens the Board's Overview (ADR-0056), and whether the current tab shows a board. */
  onBoard(): void;
  boardOpen: boolean;
}

/** Moves whose originals were kept: the result stays visible until dismissed (ADR-0006: never reported as finished). */
function PendingTransfers() {
  const { transfers, openPage } = useSession();
  const t = useDesktopStrings().transfer;
  const state = useSyncExternalStore(transfers.subscribe, transfers.getState);
  const pending = pendingCleanups(state);
  if (pending.length === 0) return null;
  return (
    <section className="xfer-pending" aria-label={t.pendingList}>
      <b>{t.pendingList}</b>
      <ul>
        {pending.map((r) => {
          const kept = r.items.filter((i) => i.state === "cleanup_pending");
          const first = kept[0];
          return (
            <li key={r.id}>
              {r.direction === "to_workspace" && first ? (
                <button type="button" className="sec-link" onClick={() => openPage(first.sourcePath)}>
                  {t.pendingItem(kept.length, r.workspace.name)}
                </button>
              ) : (
                <span>{t.pendingItem(kept.length, r.workspace.name)}</span>
              )}
              <button type="button" className="sec-link" onClick={() => void transfers.dismiss(r.id)}>
                {t.dismiss}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The sidebar: the brand row and search at the top and the actions at the bottom, which stay put, and between them the
 * sections in the order the person chose (SidebarSections.tsx): the Private Space's page tree with its Local badge, and
 * one section per workspace server.
 */
export function Sidebar({ hidden, favorites, pages, current, currentRemote = null, currentRun = null, onSearch, onNewPage, onNewFolder, onPageFromPdf, onTransfer, notificationsOpen, onNotificationsOpen, onHome, onSwitch, onTimeline, timelineOpen, onBoard, boardOpen }: Props) {
  const { connection, reveal, openSettings, vault, agents, askAssistant, notifications, openNotification, servers } = useSession();
  const t = useDesktopStrings().shell;
  const ttree = useStrings().tree;
  const tt = useDesktopStrings().transfer;
  const ta = useDesktopStrings().agents;
  const importFrom = useDesktopStrings().settings.importFrom;
  const pdfLabel = useDesktopStrings().pdfToPage.command;
  const proposals = useProposalsEntry();
  const teamMemories = useTeamMemoryEntry();
  const hideLabel = useStrings().sidebar.hide;
  const timelineLabel = useStrings().timeline.title;
  const boardLabel = useStrings().board.title;
  // The order people gave (`.thoth/order.json`) and the folders that hold no page; A–Z when there is none.
  const [order, setOrder] = useState<OrderRecord>(() => emptyOrder());
  const [emptyFolders, setEmptyFolders] = useState<string[]>([]);
  const [boards, setBoards] = useState<string[]>([]);
  useEffect(() => {
    let live = true;
    void Promise.all([readOrder(vault), vault.listFolders().catch(() => [] as string[]), boardStore(vault).list().catch(() => [] as string[])]).then(([record, folders, canvases]) => {
      if (!live) return;
      setOrder(record);
      setEmptyFolders(folders);
      setBoards(canvases);
    });
    return () => {
      live = false;
    };
  }, [vault, pages]);
  const tree = useMemo(() => buildTree(pages, { folders: emptyFolders, order, boards }), [pages, emptyFolders, order, boards]);
  const [open, setOpen] = useState<Set<string>>(() => new Set());
  /** The folder New page and New folder go into: the last folder clicked, or the folder of the last page clicked (0.2.6). */
  const [target, setTarget] = useState("");
  useEffect(() => setTargetFolder(target), [target]);
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set());

  // Keep the open page visible, and honour "reveal this folder" requests (e.g. after an import).
  useEffect(() => {
    if (!current) return;
    setOpen((prev) => {
      const next = new Set(prev);
      for (const folder of ancestorFolders(current)) next.add(folder);
      return next.size === prev.size ? prev : next;
    });
  }, [current]);
  useEffect(() => {
    if (!reveal) return;
    setOpen((prev) => new Set([...prev, ...ancestorFolders(`${reveal.path}/x`)]));
  }, [reveal]);
  // Pages that disappear (moved, deleted) leave the selection.
  useEffect(() => {
    setPicked((prev) => {
      const known = new Set(pages.map((p) => p.path));
      const next = new Set([...prev].filter((p) => known.has(p)));
      return next.size === prev.size ? prev : next;
    });
  }, [pages]);

  /** Opens (true), closes (false) or flips a folder. */
  const setFolder = useCallback(
    (path: string, force?: boolean) =>
      setOpen((prev) => {
        const next = new Set(prev);
        if (force === true || (force === undefined && !next.has(path))) next.add(path);
        else next.delete(path);
        return next.size === prev.size && [...next].every((p) => prev.has(p)) ? prev : next;
      }),
    [],
  );
  /** A folder moved: it and the folders in it stay open under their new paths. */
  const remapFolders = useCallback(
    (from: string, to: string) =>
      setOpen((prev) => new Set([...prev].map((p) => (p === from || p.startsWith(`${from}/`) ? to + p.slice(from.length) : p))),
      ),
    [],
  );
  const selection: Selection = {
    active: selecting,
    paths: picked,
    toggle: (path) =>
      setPicked((prev) => {
        const next = new Set(prev);
        if (!next.delete(path)) next.add(path);
        return next;
      }),
  };
  const startSelecting = () => {
    setPicked(new Set(current ? [current] : []));
    setSelecting(true);
  };
  const askAgent = () => {
    const paths = [...picked].sort();
    setSelecting(false);
    setPicked(new Set());
    askAssistant(paths);
  };
  const transfer = (mode: "copy" | "move") => {
    const paths = [...picked].sort();
    setSelecting(false);
    setPicked(new Set());
    onTransfer({ direction: "to_workspace", paths, mode });
  };
  // Pages dragged out of the Private Space end the selection, as the Copy and Move buttons do.
  useEffect(
    () =>
      onSpaceDrop((drop) => {
        if (drop.drag.from.kind !== "private") return;
        setSelecting(false);
        setPicked(new Set());
      }),
    [],
  );

  // The header is where a workspace page goes to the Private Space's top level (ADR-0006, amendment of 2026-10-26).
  const rootDrop = useAcrossDropZone((drag, move) => privateAcross(servers, drag, "", null, move, ttree.across));
  const rootLit = useSpaceHoverAt((to) => to.kind === "private" && to.folder === "");
  const rootReady = useDropReady((drag) => privateAcross(servers, drag, "", null, true, ttree.across));

  const privateSection: SidebarSection = {
    id: PRIVATE_SECTION,
    name: connection.label,
    label: t.privateSection(connection.label),
    title: connection.root,
    // A right click on the header (0.2.6): a page or folder at the top level.
    items: [
      { id: "new-page", label: ttree.newPage, onSelect: () => requestNewPage({ parent: "" }) },
      { id: "new-page-template", label: ttree.newPageFromTemplate, onSelect: () => requestNewPage({ parent: "", template: true }) },
      { id: "new-folder", label: ttree.newFolder, onSelect: () => requestNewFolder({ parent: "" }) },
      ...(onPageFromPdf ? [{ id: "page-from-pdf", label: pdfLabel, onSelect: onPageFromPdf }] : []),
    ],
    drop: rootDrop,
    dropLit: rootLit,
    dropReady: rootReady,
    actions: (
      <>
        {pages.length > 0 && (
          <IconButton icon={selecting ? "done" : "select"} label={selecting ? tt.selectDone : tt.select} aria-pressed={selecting} onClick={() => (selecting ? setSelecting(false) : startSelecting())} />
        )}
        <span className="badge badge-private">{t.local}</span>
      </>
    ),
    children: (
      <>
        {selecting && (
          <div className="select-bar" role="region" aria-label={tt.select}>
            <span aria-live="polite">{tt.selected(picked.size)}</span>
            <div className="set-actions">
              <Button variant="primary" small disabled={picked.size === 0} onClick={() => transfer("copy")}>
                {tt.copyTo}
              </Button>
              <Button variant="ghost" small disabled={picked.size === 0} onClick={() => transfer("move")}>
                {tt.moveTo}
              </Button>
              {agents && (
                <Button variant="ghost" small disabled={picked.size === 0} onClick={askAgent}>
                  {ta.askAgent}
                </Button>
              )}
            </div>
          </div>
        )}
        <PrivateTree
          tree={tree}
          current={current}
          open={open}
          setFolder={setFolder}
          remapFolders={(from, to) => {
            remapFolders(from, to);
            setTarget((t) => (t === from || t.startsWith(`${from}/`) ? to + t.slice(from.length) : t));
          }}
          selection={selection}
          onOrder={setOrder}
          onTransfer={onTransfer}
          colors={order.colors ?? {}}
          target={target}
          setTarget={setTarget}
        />
      </>
    ),
  };
  const tf = useStrings().favorites;
  const favoritesSection: SidebarSection | null =
    favorites && favorites.items.length > 0
      ? {
          id: FAVORITES_SECTION,
          name: tf.section,
          label: tf.section,
          children: <FavoritesList items={favorites.items} onOpen={favorites.open} onMove={favorites.move} onRemove={favorites.remove} scroller={() => document.querySelector<HTMLElement>(".sidebar .tree-wrap")} />,
        }
      : null;
  const serverSections = useServerSections(currentRemote, onTransfer);
  const agentsSection = useAgentsSection(currentRun);

  return (
    <aside ref={hidden.sidebarRef} className="sidebar" aria-label={t.sidebar} inert={hidden.hidden} aria-hidden={hidden.hidden || undefined}>
      <div className="ws">
        <SpaceSwitcher onHome={onHome} onSwitch={onSwitch} />
        <IconButton ref={hidden.hideRef} icon="sidebar" label={hideLabel} shortcut="sidebar.toggle" onClick={() => hidden.setHidden(true)} />
      </div>
      {/* No aria-label: the name is the visible text, so speech users can say what they see (WCAG 2.5.3). */}
      <button type="button" className="search-trigger" onClick={onSearch} aria-keyshortcuts="Control+K Meta+K">
        <span>{t.search}</span>
        <kbd>⌘K</kbd>
      </button>
      <button type="button" className="sidebar-link" aria-current={timelineOpen ? "page" : undefined} onClick={onTimeline}>
        <Icon name="calendar" />
        {timelineLabel}
      </button>
      <button type="button" className="sidebar-link" aria-current={boardOpen ? "page" : undefined} onClick={onBoard}>
        <Icon name="board" />
        {boardLabel}
      </button>
      <nav aria-label={t.pages} className="tree-wrap">
        <SidebarSections root={connection.root} sections={[...(favoritesSection ? [favoritesSection] : []), privateSection, ...serverSections, ...(agentsSection ? [agentsSection] : [])]} />
      </nav>
      <PendingTransfers />
      <div className="side-actions">
        <IconButton icon="page-plus" label={t.newPage} shortcut="page.new" onClick={onNewPage} />
        <IconButton icon="folder-plus" label={t.newFolder} shortcut="folder.new" onClick={onNewFolder} />
        <IconButton icon="import" label={importFrom} onClick={() => openSettings("import")} />
        <span className="side-end">
          <NotificationBell center={notifications} open={notificationsOpen} onOpenChange={onNotificationsOpen} onOpenTarget={openNotification} pinned={[proposals.pinned, teamMemories.pinned]} />
          {proposals.dialog}
          {teamMemories.dialog}
          <IconButton icon="gear" label={t.settings} shortcut="settings.open" onClick={() => openSettings()} />
        </span>
      </div>
    </aside>
  );
}
