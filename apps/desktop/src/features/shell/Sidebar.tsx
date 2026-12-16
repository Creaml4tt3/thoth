import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { loadSidebarLayout, saveSectionCollapsed } from "../../app/sidebar-store.ts";
import type { PageSummary } from "@thoth/domain";
import { emptyOrder, readOrder, type OrderRecord } from "@thoth/local-store";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { NotificationBell } from "@thoth/app-ui/notifications/NotificationBell.tsx";
import type { NotificationEntry } from "@thoth/app-ui/notifications/core.ts";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { IconButton } from "@thoth/app-ui/ui/IconButton.tsx";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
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
import { AssistantButton } from "../mascot/AssistantButton.tsx";
import { useProposalsEntry } from "../connected-apps/useProposalsEntry.tsx";
import { useTeamMemoryEntry } from "../connected-apps/TeamMemory.tsx";
import { pendingCleanups } from "../transfer/service.ts";
import { showWaiting, useWaiting } from "./waiting.ts";
import type { WorkspacePageRef } from "@thoth/app-ui/workspace/directory.ts";
import type { TransferTarget } from "../transfer/TransferDialog.tsx";
import type { SidebarHidden } from "@thoth/app-ui/ui/sidebar-hidden.ts";
import type { Space } from "../../app/tabs-store.ts";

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
  /**
   * Creates a page in the Private Space, in the target folder (the last one clicked, 0.2.6), else at the top level: the
   * one New page button, beside "Pages". New folder is in the header's and the tree's menus, ⌘K and Cmd/Ctrl+Shift+N;
   * Import is in ⌘K and Settings (spec 5.2: removing a button never removes a way to do a thing).
   */
  onNewPage(): void;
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
  /** Shows this Private Space (null) or a workspace, from the switcher (O5). */
  onSpace(space: Space): void;
  /** Shows Home (the new-tab view) in the current tab, and whether the current tab shows it (spec 5.2). */
  onHomeView(): void;
  homeOpen: boolean;
  /** Opens the Timeline (ADR-0051), and whether the current tab shows it. */
  onTimeline(): void;
  timelineOpen: boolean;
  /** Opens the Board's Overview (ADR-0056), and whether the current tab shows a board. */
  onBoard(): void;
  boardOpen: boolean;
  /** Opens Tasks (0.18.0), and whether the current tab shows it. */
  onTasks(): void;
  tasksOpen: boolean;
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

interface View {
  id: string;
  label: string;
  icon: ReactNode;
  current: boolean;
  open(): void;
}

/**
 * Home, Timeline, Board and Tasks as one switch (spec 5.2): toggle buttons with `aria-pressed`, and the current one a raised
 * pill. The pill slides only after a pointer click on the switch; a key, ⌘K or a shortcut moves it at once (motion rule 1).
 */
function ViewSwitch({ label, views }: { label: string; views: readonly View[] }) {
  const at = views.findIndex((v) => v.current);
  const [slideTo, setSlideTo] = useState<string | null>(null);
  const shown = views[at];
  return (
    <div className="views" role="group" aria-label={label} style={{ "--view": Math.max(at, 0) } as CSSProperties} data-current={shown?.id} data-slide={(shown && slideTo === shown.id) || undefined}>
      <span className="views-pill" aria-hidden="true" />
      {views.map((v) => (
        <button
          key={v.id}
          type="button"
          aria-pressed={v.current}
          data-view={v.id}
          onClick={(event) => {
            setSlideTo(event.detail > 0 ? v.id : null);
            v.open();
          }}
        >
          {v.icon}
          <span>{v.label}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The sidebar (spec 5.2): the space button, search and the Home / Timeline / Board switch at the top and the bell and
 * gear at the bottom, which stay put, and between them the sections in the order the person chose (SidebarSections.tsx):
 * the Private Space's page tree under "Pages" with its Local badge and New page button, and one section per server.
 * With a workspace on screen (O5) the tree is that workspace's alone.
 */
export function Sidebar({ hidden, favorites, pages, current, currentRemote = null, currentRun = null, onSearch, onNewPage, onPageFromPdf, onTransfer, notificationsOpen, onNotificationsOpen, onHome, onSwitch, onSpace, onHomeView, homeOpen, onTimeline, timelineOpen, onBoard, boardOpen, onTasks, tasksOpen }: Props) {
  const { connection, reveal, openSettings, vault, agents, askAssistant, notifications, openNotification, servers, space } = useSession();
  const t = useDesktopStrings().shell;
  const ttree = useStrings().tree;
  const tt = useDesktopStrings().transfer;
  const ta = useDesktopStrings().agents;
  const pdfLabel = useDesktopStrings().pdfToPage.command;
  const proposalsReview = useProposalsEntry();
  const teamMemories = useTeamMemoryEntry();
  const tw = useDesktopStrings().waiting;
  // The bell lists what waits on the card first, one entry each, and counts it once (spec 5.9): an agent's review is
  // its waiting item, not a second unread notification. An entry brings that item up on the card.
  const waiting = useWaiting();
  const waitingEntries = useMemo(
    () =>
      waiting.map((item) => ({
        count: 1,
        title: item.title,
        body: item.kind === "permission" ? (item.body[0] ?? "") : [item.meta, tw.inSpace(item.space.name)].filter(Boolean).join(" · "),
        onOpen: () => showWaiting(item.id),
        // Its "ready for review" is this item; a stop at a limit stays listed (read) for what it adds.
        ...(item.runId ? { covers: (entry: NotificationEntry) => entry.event.kind === "agentReview" && entry.event.runId === item.runId } : {}),
      })),
    [waiting, tw],
  );
  const hideLabel = useStrings().sidebar.hide;
  const homeLabel = useStrings().home.title;
  const timelineLabel = useStrings().timeline.title;
  const boardLabel = useStrings().board.title;
  const tasksLabel = useStrings().tasks.title;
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
  // A request made before this sidebar was drawn is not one to take focus for again.
  const seenReveal = useRef(reveal?.nonce);
  useEffect(() => {
    if (!reveal) return;
    setOpen((prev) => new Set([...prev, ...ancestorFolders(`${reveal.path}/x`)]));
    if (!reveal.focus || reveal.nonce === seenReveal.current) return;
    seenReveal.current = reveal.nonce;
    // A favorite folder: its section unfolds, and its row is scrolled to and focused once drawn.
    const { collapsed } = loadSidebarLayout(connection.root);
    if (collapsed.includes(PRIVATE_SECTION)) saveSectionCollapsed(connection.root, collapsed.filter((c) => c !== PRIVATE_SECTION));
    const timer = setTimeout(() => {
      const row = [...document.querySelectorAll<HTMLElement>(".private-tree [data-tree-id]")].find((e) => e.dataset["treeId"] === reveal.path);
      row?.scrollIntoView?.({ block: "nearest" });
      row?.focus();
    }, 30);
    return () => clearTimeout(timer);
  }, [reveal, connection.root]);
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
    // The space's name is on the space button above; its section is the "Pages" label (spec 5.2).
    name: t.pages,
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
        <IconButton icon="plus" label={t.newPage} shortcut="page.new" className="tree-new" onClick={onNewPage} />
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
  const serverSections = useServerSections(currentRemote, onTransfer, space);
  const agentsSection = useAgentsSection(currentRun);

  return (
    <aside ref={hidden.sidebarRef} className="sidebar" aria-label={t.sidebar} inert={hidden.hidden} aria-hidden={hidden.hidden || undefined}>
      <div className="ws">
        <SpaceSwitcher onHome={onHome} onSwitch={onSwitch} onSpace={onSpace} sidebar={hidden} />
        <IconButton ref={hidden.hideRef} icon="sidebar" label={hideLabel} shortcut="sidebar.toggle" onClick={() => hidden.setHidden(true)} />
      </div>
      {/* No aria-label: the name is the visible text, so speech users can say what they see (WCAG 2.5.3). */}
      <button type="button" className="search-trigger" onClick={onSearch} aria-keyshortcuts="Control+K Meta+K">
        <Icon name="search" />
        <span>{t.search}</span>
        <kbd>⌘K</kbd>
      </button>
      <ViewSwitch
        label={t.views}
        views={[
          { id: "home", label: homeLabel, icon: <Mark size={15} />, current: homeOpen, open: onHomeView },
          { id: "timeline", label: timelineLabel, icon: <Icon name="calendar" />, current: timelineOpen, open: onTimeline },
          { id: "board", label: boardLabel, icon: <Icon name="board" />, current: boardOpen, open: onBoard },
          { id: "tasks", label: tasksLabel, icon: <Icon name="check-circle" />, current: tasksOpen, open: onTasks },
        ]}
      />
      <nav aria-label={t.pages} className="tree-wrap">
        {/* A workspace on screen (O5) has the tree to itself: its section replaces the Private Space's and the others. */}
        <SidebarSections root={connection.root} sections={[...(favoritesSection ? [favoritesSection] : []), ...(space === null ? [privateSection, ...serverSections, ...(agentsSection ? [agentsSection] : [])] : serverSections)]} />
      </nav>
      <PendingTransfers />
      <div className="side-actions">
        <NotificationBell center={notifications} open={notificationsOpen} onOpenChange={onNotificationsOpen} onOpenTarget={openNotification} pinned={[...waitingEntries, teamMemories.pinned]} />
        {proposalsReview}
        {teamMemories.dialog}
        <IconButton icon="gear" label={t.settings} shortcut="settings.open" onClick={() => openSettings()} />
        {/* The Assistant's button (spec 5.11): empty only where agents cannot run. */}
        <span className="side-assistant" data-assistant-slot="">
          <AssistantButton />
        </span>
      </div>
    </aside>
  );
}
