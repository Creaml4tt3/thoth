import { useEffect, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from "react";
import { createPortal } from "react-dom";
import { requestShowSidebar } from "@thoth/app-ui/ui/sidebar-hidden.ts";
import { loadSidebarLayout, saveSectionCollapsed } from "../../app/sidebar-store.ts";
import { requestExport } from "../export/request.ts";
import { PRIVATE_SECTION } from "./sections.ts";
import { basename, dirname, extname, stripExtension } from "@thoth/domain";
import { roleCan } from "@thoth/workspace-protocol";
import { forgetFolderFavorites, type OrderRecord } from "@thoth/local-store";
import { ContextMenu, type MenuItem } from "@thoth/app-ui/order/ContextMenu.tsx";
import { useTreeDnd, type DropZone } from "@thoth/app-ui/order/dnd.ts";
import type { SpaceDrag } from "@thoth/app-ui/order/space-drag.ts";
import { BoardIcon, Disclosure, FolderColorName, FolderIcon, PageIcon } from "@thoth/app-ui/order/icons.tsx";
import { MoveToDialog, type Destination } from "@thoth/app-ui/order/MoveToDialog.tsx";
import { clearMoveTo, usePendingMoveTo, type MoveToRequest } from "@thoth/app-ui/order/move-to.ts";
import { clearNewFolder, usePendingNewFolder } from "@thoth/app-ui/order/new-folder-request.ts";
import { ColorDialog } from "@thoth/app-ui/order/ColorDialog.tsx";
import { isTextColor, type TextColor } from "@thoth/editor";
import { formatChordShort, currentPlatform } from "@thoth/app-ui/keyboard/shortcuts.ts";
import { RenameInput, RenameRejected } from "@thoth/app-ui/order/RenameInput.tsx";
import { clearReorder, usePendingReorder, type ReorderRequest } from "@thoth/app-ui/order/reorder-request.ts";
import { TreeGroup } from "@thoth/app-ui/order/TreeGroup.tsx";
import { rowIndent, TreeList } from "@thoth/app-ui/order/TreeList.tsx";
import { focusTreeItem, focusTreeItemSoon, treeKeyDown } from "@thoth/app-ui/order/tree-keys.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { tipIfClipped } from "@thoth/app-ui/ui/Tooltip.tsx";
import { pageInfoText } from "@thoth/app-ui/editor/PageFrame.tsx";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { DeleteDialog } from "@thoth/app-ui/order/DeleteDialog.tsx";
import { DuplicateDialog } from "@thoth/app-ui/order/DuplicateDialog.tsx";
import { clearDuplicate, usePendingDuplicate } from "@thoth/app-ui/order/duplicate.ts";
import { DownloadStatus, useDownload } from "@thoth/app-ui/download/DownloadButton.tsx";
import { allTabs } from "@thoth/app-ui/tabs/layout.ts";
import { clickOpens, isMiddleClick, isOpenInNewTabKey } from "@thoth/app-ui/tabs/open-keys.ts";
import { useSession } from "../../app/context.ts";
import { useFavorites } from "@thoth/app-ui/favorites/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { colorFolder, moveIntoFolder, reorderInFolder } from "./arrange.ts";
import { duplicatePrivate } from "./duplicate.ts";
import { inTime, whileMoving, writeThenMove } from "./page-lock.ts";
import { RenameError, renamePrivate, renameProblemText, type Moving } from "./rename.ts";
import { childrenAt, listFolders, nodeName, type TreeNode } from "./tree.ts";
import { PRIVATE_SPACE, privateAcross } from "./space-drop.ts";
import type { TransferTarget } from "../transfer/TransferDialog.tsx";
import { currentOs } from "../settings/path.ts";
import { openBoardFromPage } from "../board/from-page.ts";
import { requestHistory } from "@thoth/app-ui/history/request.ts";
import { focusIsFree, markFresh, moveFresh, renameEnded } from "../templates/fresh.ts";
import { DesktopTemplatePicker } from "../templates/TemplateRow.tsx";

/** Every page below a folder, at any depth (boards are not pages: they never go to a workspace). */
const pagesIn = (node: TreeNode): string[] => (node.kind === "page" ? (node.board ? [] : [node.path]) : node.children.flatMap(pagesIn));

export interface Selection {
  active: boolean;
  paths: ReadonlySet<string>;
  toggle(path: string): void;
}

/** The drop target for the top level, shown as a strip under the tree while something is dragged. */
const TOP = "\u0000top";
const END = 1_000_000;
/** The longest name the rename field takes, in characters (`entryNameProblem` also limits it in bytes). */
const NAME_MAX = 200;
const isPrivate = (request: MoveToRequest): request is Extract<MoveToRequest, { kind: "private" }> => request.kind === "private";
const isPrivateReorder = (request: ReorderRequest): request is Extract<ReorderRequest, { kind: "private" }> => request.kind === "private";

interface Props {
  tree: TreeNode[];
  current: string | null;
  open: ReadonlySet<string>;
  /** Opens (true), closes (false) or flips a folder. */
  setFolder(path: string, open?: boolean): void;
  /** Folders whose path changed (a folder was moved): their open state follows. */
  remapFolders(from: string, to: string): void;
  selection: Selection;
  /** The order record changed (reorder, move or a folder's color). */
  onOrder(order: OrderRecord): void;
  /** Folder vault path → label color, from the order record (0.2.6). */
  colors?: Readonly<Record<string, string>>;
  /** The folder New page and New folder go into (the last one clicked; "" is the top level), and setting it. */
  target?: string;
  setTarget?(folder: string): void;
  /** Opens the copy/move dialog (it writes pending edits first); the menu offers it while a workspace can be written to. */
  onTransfer?(target: TransferTarget): void;
}

/** The Private Space tree: folders and pages, in the order people gave them; drag and drop, keys and "Move to…". */
export function PrivateTree({ tree, current, open, setFolder, remapFolders, selection, onOrder, onTransfer, colors = {}, target: targetFolder = "", setTarget }: Props) {
  const { vault, connection, openPage, flushAll, refresh, tabs, servers, openSettings } = useSession();
  const directory = useSyncExternalStore(servers.subscribe, servers.getState);
  const canSend = directory.servers.some((s) => s.info.auth !== "signed-out" && (s.workspaces?.some((w) => roleCan(w.role, "write")) ?? false));
  const t = useDesktopStrings().shell;
  const strings = useStrings();
  const tt = strings.tree;
  const ts = useDesktopStrings().transfer;
  const importFrom = useDesktopStrings().settings.importFrom;
  const revealName = useDesktopStrings().settings.reveal[currentOs()];
  const trashName = t.trashName[currentOs()];
  const favorites = useFavorites();
  const tf = useStrings().favorites;
  const tb = useStrings().board;
  const shownBoard = tabs.active.target.kind === "board" ? tabs.active.target.path : undefined;
  /** `path` is null for the menu of the empty area (the top level). */
  const [menu, setMenu] = useState<{ path: string | null; at: { x: number; y: number } } | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const field = useRef(renaming);
  field.current = renaming;
  /** Where an entry being renamed is after a successful rename, by its old path: focus goes there. */
  const renamedTo = useRef(new Map<string, string>());
  const [moving, setMoving] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [coloring, setColoring] = useState<string | null>(null);
  /** Duplicate (ADR-0047): a folder with pages asks first (`ask`); "Duplicate to…" picks the folder (`to`). */
  const [duplicating, setDuplicating] = useState<{ path: string; structure: boolean; to: boolean } | null>(null);
  const newTabKeys = formatChordShort({ key: "Enter", mod: true }, currentPlatform());
  const duplicateKeys = formatChordShort({ key: "d", mod: true, shift: true }, currentPlatform());
  const colorOf = (path: string): TextColor | null => {
    const color = colors[path];
    return isTextColor(color) ? color : null;
  };
  const { download, said: downloadSaid } = useDownload();
  const td = useStrings().download;
  const [said, setSaid] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Changes run one after another, each on the tree as the one before left it (a key held down repeats quickly).
  const latest = useRef(tree);
  latest.current = tree;
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = <T,>(job: () => Promise<T>): Promise<T> => {
    const run = chain.current.then(() => new Promise<void>((resolve) => setTimeout(resolve, 0))).then(job);
    chain.current = run.catch(() => undefined);
    return run;
  };

  const find = (path: string): TreeNode | undefined => {
    const walk = (list: readonly TreeNode[]): TreeNode | undefined => {
      for (const node of list) {
        if (node.path === path) return node;
        if (node.kind === "folder" && path.startsWith(`${node.path}/`)) {
          const found = walk(node.children);
          if (found) return found;
        }
      }
      return undefined;
    };
    return walk(latest.current);
  };
  const label = (path: string) => {
    const node = find(path);
    return node ? (node.kind === "folder" ? node.name : node.title) : basename(path);
  };

  /**
   * Puts `from` into `folder` at `index` (among that folder's other items): a reorder when it is already there,
   * else a file move. Returns the reason it failed, or null.
   */
  const arrangeNow = async (from: string, folder: string, index: number, lock = () => {}): Promise<string | null> => {
    setError(null);
    try {
      if (!find(from)) return "";
      if (!(await inTime(flushAll()))) return "";
      const name = basename(from);
      const siblings = childrenAt(latest.current, folder).map(nodeName).filter((n) => n !== name);
      const title = label(from);
      if (dirname(from) === folder) {
        const slot = Math.max(0, Math.min(index, siblings.length));
        onOrder(await reorderInFolder(vault, folder, name, siblings, slot));
        setSaid(tt.movedTo(title, slot + 1, siblings.length + 1));
        focusTreeItemSoon(from);
        return null;
      }
      const { to, order } = await moveIntoFolder(vault, from, folder, siblings, index, (move) => writeThenMove(() => flushAll(from), lock, () => new Error(t.unsavedChanges), move));
      onOrder(order);
      if (find(from)?.kind === "folder") remapFolders(from, to);
      // Every tab on the page (or on a page in the folder) follows it, the way a rename does; a background tab would otherwise close as "gone".
      tabs.remapPaths(from, to);
      await refresh();
      setFolder(folder, true);
      setSaid(folder === "" ? tt.movedToTop(title) : tt.movedInto(title, label(folder)));
      focusTreeItemSoon(to);
      return null;
    } catch (failure) {
      const message = tt.moveFailed(failure instanceof Error ? failure.message : String(failure));
      setError(message);
      return message;
    }
  };
  const arrange = (from: string, folder: string, index: number) =>
    dirname(from) === folder ? enqueue(() => arrangeNow(from, folder, index)) : whileMoving(from, (lock) => enqueue(() => arrangeNow(from, folder, index, lock)));

  const isBoard = (node: TreeNode) => node.kind === "page" && node.board === true;
  /** A page opens in the editor; a board (`.canvas`) as a Board tab. */
  const openNode = (path: string, options?: { newTab?: boolean }) =>
    extname(path) === ".canvas" && find(path)?.kind === "page" ? tabs.open({ kind: "board", path }, options) : openPage(path, options);
  /** "Board from this page" (ADR-0056): the page and its neighbours on a new board next to it, opened. */
  const boardFromPage = (path: string) =>
    enqueue(async () => {
      setError(null);
      try {
        await openBoardFromPage({ vault, refresh, tabs }, path);
      } catch (failure) {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
    });

  const stemOf = (node: TreeNode) => (node.kind === "folder" ? node.name : stripExtension(basename(node.path)));

  /**
   * Gives focus to a row once it is on screen (a renamed row has a new id, and the tree catches up a moment later).
   * `field` is the rename field that is going away: focus moves only while it is still in that field (or nowhere), so
   * a click or key press that went elsewhere in the meantime is left alone.
   */
  const restoreFocus = (id: string, field: Element | null) => {
    let tries = 0;
    const attempt = () => {
      const active = document.activeElement;
      if (active && active !== document.body && active !== field) return;
      if (!focusTreeItem(id) && ++tries < 40) setTimeout(attempt, 30);
    };
    setTimeout(attempt, 0);
  };

  /**
   * Renames a page (its file name) or a folder, from the inline field. The field stays open with the reason when the
   * name is refused. Unsaved edits are written first, the open tabs follow, and the order entry keeps its place.
   */
  const commitRename = async (node: TreeNode, next: string): Promise<void> => {
    setError(null);
    // Not in the queue: a slow write holds up nothing else in the tree.
    if (!(await flushAll())) throw new RenameRejected(t.unsavedChanges);
    await whileMoving(node.path, (lock) => renameNow(node, next, lock));
  };
  const renameNow = async (node: TreeNode, next: string, lock: () => void): Promise<void> => {
    let renamed;
    try {
      const moving: Moving = (move) => writeThenMove(() => flushAll(node.path), lock, () => new RenameRejected(t.unsavedChanges), move);
      renamed = await enqueue(() => renamePrivate(vault, node.path, next, { retitle: true, moving }));
    } catch (failure) {
      if (failure instanceof RenameRejected) throw failure;
      if (failure instanceof RenameError) throw new RenameRejected(renameProblemText(failure.problem, tt));
      throw new RenameRejected(tt.renameFailed(failure instanceof Error ? failure.message : String(failure)));
    }
    onOrder(renamed.order);
    if (renamed.kind === "folder") remapFolders(renamed.from, renamed.to);
    else moveFresh(renamed.from, renamed.to);
    tabs.remapPaths(renamed.from, renamed.to);
    renamedTo.current.set(node.path, renamed.to);
    // A new page is ready now: its caret doesn't wait for the tree, which takes a while in a big space.
    if (field.current === node.path) renameEnded(renamed.to, focusIsFree());
    await refresh();
    setSaid(tt.renamed(next));
    if (renamed.titleSkipped) setError(t.titleNotUpdated(next));
  };
  const endRename = (node: TreeNode) => {
    const path = renamedTo.current.get(node.path) ?? node.path;
    renamedTo.current.delete(node.path);
    // Another row went into rename while this one was saving: the field, and the focus in it, are that row's.
    if (field.current !== node.path) return void renameEnded(path, false);
    const active = document.activeElement;
    const input = active instanceof HTMLInputElement && active.classList.contains("tree-rename") ? active : null;
    setRenaming(null);
    // A page just made is there to be written in: focus goes to the page, not back to its row.
    if (!renameEnded(path, input !== null || focusIsFree())) restoreFocus(path, input);
  };

  /** Creates an empty folder in `parent` ("" is the top level), shows it and puts it into rename. */
  const newFolder = (parent: string) =>
    enqueue(async () => {
      setError(null);
      try {
        const path = await vault.createUniqueFolder(parent, t.untitledFolder);
        if (parent !== "") setFolder(parent, true);
        setRenaming(path);
        setSaid(t.folderCreated(basename(path)));
        await refresh();
      } catch (failure) {
        setError(tt.newFolderFailed(failure instanceof Error ? failure.message : String(failure)));
      }
    });

  /** A page made from a template chosen elsewhere: its rename field is in this tree, so the sidebar shows and unfolds it. */
  const revealTree = () => {
    requestShowSidebar();
    const { collapsed } = loadSidebarLayout(connection.root);
    if (collapsed.includes(PRIVATE_SECTION)) saveSectionCollapsed(connection.root, collapsed.filter((c) => c !== PRIVATE_SECTION));
  };

  /** "New page from template…": the folder the page goes into while the picker is open. */
  const [picking, setPicking] = useState<string | null>(null);

  /**
   * Creates a page "Untitled" (or "Untitled 2"…) in `parent` ("" is the top level), opens it and puts its name into
   * rename in the tree, like a new folder (0.2.6). `template`: the picker's choice, filled in once the rename ends, so
   * links and `{{title}}` follow the final name (ADR-0060 rule 6); the page itself is made exactly as a blank one.
   */
  const newPage = (parent: string, template?: string) =>
    enqueue(async () => {
      setError(null);
      try {
        let blank: string | undefined;
        const path = await vault.createUniquePage(parent, t.untitledPage, (name) => `# ${name}\n`, (made) => void (blank = made.source));
        // Just made: it offers templates while it is empty (ADR-0060 rule 4).
        markFresh(path, template, blank);
        if (parent !== "") setFolder(parent, true);
        await refresh();
        openPage(path);
        setRenaming(path);
        setSaid(t.pageCreated(stripExtension(basename(path))));
      } catch (failure) {
        setError(tt.newPageFailed(failure instanceof Error ? failure.message : String(failure)));
      }
    });

  /**
   * Where a "New page" or "New folder" without a place goes: the folder of the row that has focus (a folder, or a
   * page's folder), else the target folder (the last one clicked, 0.2.6) while it is still there, else the top level.
   */
  const contextFolder = (): string => {
    const id = document.activeElement?.closest<HTMLElement>(".private-tree [data-tree-id]")?.dataset["treeId"];
    const node = id !== undefined ? find(id) : undefined;
    if (node) return node.kind === "folder" ? node.path : dirname(node.path);
    return targetFolder !== "" && find(targetFolder)?.kind === "folder" ? targetFolder : "";
  };

  // "New folder" or "New page" asked for from code (the shortcut, the command palette, the sidebar buttons).
  const folderRequest = usePendingNewFolder();
  useEffect(() => {
    if (!folderRequest) return;
    clearNewFolder();
    const parent = folderRequest.parent ?? contextFolder();
    if (folderRequest.kind === "page" && folderRequest.use) {
      revealTree();
      void newPage(parent, folderRequest.use);
    } else if (folderRequest.kind === "page" && folderRequest.template) setPicking(parent);
    else void (folderRequest.kind === "page" ? newPage(parent) : newFolder(parent));
    // `newFolder` and `newPage` read the current tree; the request is what triggers this.
  }, [folderRequest]);

  /** Sets or clears a folder's label color, kept in `.thoth/order.json` (0.2.6). */
  const colorEntry = (path: string, color: TextColor | null): Promise<string | null> =>
    enqueue(async () => {
      try {
        onOrder(await colorFolder(vault, path, color));
        return null;
      } catch (failure) {
        return tt.colorFailed(failure instanceof Error ? failure.message : String(failure));
      }
    });

  const reorder = (node: TreeNode, delta: -1 | 1) =>
    void enqueue(async () => {
      const folder = dirname(node.path);
      const list = childrenAt(latest.current, folder);
      const i = list.findIndex((n) => n.path === node.path);
      const j = i + delta;
      if (i < 0 || j < 0 || j >= list.length) return null;
      return arrangeNow(node.path, folder, j);
    });

  const target = (over: string, zone: DropZone): string => (zone === "inside" ? over : dirname(over));
  const dnd = useTreeDnd({
    enabled: !selection.active,
    canContain: (id) => id !== TOP && find(id)?.kind === "folder",
    onlyInside: (id) => id === TOP,
    hint: (over, zone) => (over === TOP ? tt.across.moveInto(tt.moveDialog.topLevel) : zone === "inside" ? tt.across.moveInto(label(over)) : tt.across.moveHere),
    firstChild: (id) => {
      const node = id === TOP ? undefined : find(id);
      return node?.kind === "folder" && open.has(node.path) ? (node.children[0]?.path ?? null) : null;
    },
    canOrder: true,
    canDrop: (drag, over, zone) => {
      if (over === drag) return false;
      if (over === TOP) return dirname(drag) !== "";
      const folder = target(over, zone);
      return folder !== drag && !folder.startsWith(`${drag}/`) && find(over) !== undefined;
    },
    onDrop: (drag, over, zone) => {
      if (over === TOP) return void arrange(drag, "", END);
      if (zone === "inside") return void arrange(drag, over, END);
      const folder = dirname(over);
      const rest = childrenAt(latest.current, folder).filter((n) => n.path !== drag);
      const index = rest.findIndex((n) => n.path === over) + (zone === "after" ? 1 : 0);
      // Dropped where it already is: nothing to write.
      if (dirname(drag) === folder && childrenAt(latest.current, folder).findIndex((n) => n.path === drag) === index) return;
      void arrange(drag, folder, index);
    },
    onHoverOpen: (id) => id !== TOP && setFolder(id, true),
    // Dropped on a pane, a page opens there (0.12.4); a board as a Board tab.
    opens: (path) => (find(path)?.kind !== "page" ? null : extname(path) === ".canvas" ? { kind: "board", path } : { kind: "page", path }),
    // Across spaces (ADR-0006, amendment of 2026-10-26): a page (or the selection it is in) or a folder's pages go
    // to a workspace; a workspace page lands in the folder under the pointer, or the folder of the page under it.
    carry: (path): SpaceDrag | null => {
      const node = find(path);
      if (!node || (node.kind === "page" && node.board)) return null;
      if (node.kind === "page") {
        const ids = selection.active && selection.paths.has(path) ? [...selection.paths].sort() : [path];
        return { from: PRIVATE_SPACE, row: path, ids, title: node.title };
      }
      const ids = pagesIn(node);
      return ids.length === 0 ? null : { from: PRIVATE_SPACE, row: path, ids, title: node.name, base: dirname(path) };
    },
    across: (drag, id, move) => {
      const node = id === TOP ? undefined : find(id);
      const folder = node === undefined ? "" : node.kind === "folder" ? node.path : dirname(node.path);
      return privateAcross(servers, drag, folder, folder === "" ? null : folder, move, tt.across);
    },
  });

  // "Move to…" asked for from code (the command palette).
  const request = usePendingMoveTo(isPrivate);
  useEffect(() => {
    if (!request) return;
    clearMoveTo();
    if (find(request.path)) setMoving(request.path);
    // `find` reads the current tree; the request is what triggers this.
  }, [request]);

  // "Move page up / down" asked for from code (the command palette): the same change as Alt+Shift+Up and Down.
  const reorderRequest = usePendingReorder(isPrivateReorder);
  useEffect(() => {
    if (!reorderRequest) return;
    clearReorder();
    const node = find(reorderRequest.path);
    if (node) reorder(node, reorderRequest.delta);
    // `find` and `reorder` read the current tree; the request is what triggers this.
  }, [reorderRequest]);

  const menuItems = (node: TreeNode): MenuItem[] => {
    const list = childrenAt(tree, dirname(node.path));
    const i = list.findIndex((n) => n.path === node.path);
    const ref = { kind: "private" as const, path: node.path, ...(node.kind === "folder" ? { folder: true as const } : {}) };
    // A board (ADR-0056) opens, is renamed, moved, shown or deleted like any file; nothing that reads a page.
    const page = node.kind === "page" && !node.board;
    return [
      ...(node.kind === "page" ? [{ id: "open-tab", label: tt.openNewTab, hint: newTabKeys, onSelect: () => openNode(node.path, { newTab: true }) }] : []),
      ...((page || node.kind === "folder") && favorites ? [{ id: "favorite", label: favorites.has(ref) ? tf.remove : tf.add, onSelect: () => favorites.toggle(ref) }] : []),
      ...(page ? [{ id: "board-from-page", label: tb.fromPage, onSelect: () => void boardFromPage(node.path) }] : []),
      { id: "rename", label: tt.rename, hint: "F2", onSelect: () => setRenaming(node.path) },
      // Opens the page, whose frame then shows its History (ADR-0059).
      ...(page && connection.history
        ? [
            {
              id: "history",
              label: strings.history.menu,
              onSelect: () => {
                openPage(node.path);
                requestHistory(node.path);
              },
            },
          ]
        : []),
      ...(node.kind === "folder"
        ? [
            { id: "new-page", label: tt.newPageInside, onSelect: () => void newPage(node.path) },
            { id: "new-page-template", label: tt.newPageFromTemplate, onSelect: () => setPicking(node.path) },
            { id: "new-folder", label: tt.newFolderInside, onSelect: () => void newFolder(node.path) },
            { id: "color", label: tt.color, onSelect: () => setColoring(node.path) },
          ]
        : []),
      { id: "up", label: tt.moveUp, hint: "⌥⇧↑", disabled: i <= 0, onSelect: () => reorder(node, -1) },
      { id: "down", label: tt.moveDown, hint: "⌥⇧↓", disabled: i < 0 || i >= list.length - 1, onSelect: () => reorder(node, 1) },
      { id: "move", label: tt.moveTo, onSelect: () => setMoving(node.path) },
      ...(isBoard(node)
        ? []
        : [
            { id: "duplicate", label: tt.duplicate, hint: duplicateKeys, onSelect: () => startDuplicate(node, false) },
            { id: "duplicate-structure", label: tt.duplicateStructure, onSelect: () => startDuplicate(node, true) },
            { id: "duplicate-to", label: tt.duplicateTo, onSelect: () => setDuplicating({ path: node.path, structure: false, to: true }) },
          ]),
      ...(onTransfer && canSend ? sendItems(node, onTransfer) : []),
      // The host checks the path itself (inside the folder, no symlink, not .thoth/) and shows it selected.
      ...(connection.reveal ? [{ id: "reveal", label: revealName, onSelect: () => void revealEntry(node.path) }] : []),
      ...(download && page ? [{ id: "download", label: td.menu, onSelect: () => void download(stripExtension(basename(node.path)), async () => (await vault.readPage(node.path)).source) }] : []),
      ...(page
        ? [
            { id: "export-pdf", label: strings.export.pdf, onSelect: () => requestExport("pdf", { kind: "private", path: node.path }) },
            { id: "export-image", label: strings.export.image, onSelect: () => requestExport("image", { kind: "private", path: node.path }) },
          ]
        : []),
      ...(connection.trash ? [{ id: "delete", label: tt.delete, danger: true, onSelect: () => setDeleting(node.path) }] : []),
    ];
  };

  /**
   * Moves a page or folder to the system Trash (the host checks the path as for "Show in"). Edits are written first;
   * the tabs on it close, and the tree, Recent and Favorites drop it once the page list is read again.
   */
  const deleteEntry = (path: string): Promise<string | null> =>
    enqueue(async () => {
      setError(null);
      if (!(await flushAll())) return t.unsavedChanges;
      const name = label(path);
      const folder = find(path)?.kind === "folder";
      try {
        await connection.trash!(path);
      } catch (failure) {
        return tt.deleteFailed(failure instanceof Error ? failure.message : String(failure));
      }
      for (const tab of allTabs(tabs.layout)) {
        const on = tab.target.kind === "page" || tab.target.kind === "board" ? tab.target.path : undefined;
        if (on !== undefined && (on === path || on.startsWith(`${path}/`))) tabs.close(tab.id);
      }
      // A folder in the Trash takes its star with it, and those of the folders inside it.
      if (folder) await forgetFolderFavorites(vault, [path]).catch(() => undefined);
      // A folder in the Trash takes its colors with it; the next folder of that name starts plain.
      if (Object.keys(colors).some((k) => k === path || k.startsWith(`${path}/`))) await colorFolder(vault, path, null).then(onOrder, () => undefined);
      if (targetFolder === path || targetFolder.startsWith(`${path}/`)) setTarget?.(dirname(path));
      await refresh();
      setSaid(tt.deleted(name));
      return null;
    });

  /**
   * Copies a page, or a folder and everything in it, into `into` (ADR-0047): right after the original when that is its
   * folder, else at the end. Edits are written first, so the copy has the current text. The copy is opened (a page)
   * and its name goes into rename. Returns the reason it failed (nothing is left behind then), or null.
   */
  const duplicateEntry = (path: string, into: string, structureOnly: boolean): Promise<string | null> =>
    enqueue(async () => {
      setError(null);
      const node = find(path);
      if (!node) return "";
      if (!(await flushAll())) return t.unsavedChanges;
      const title = label(path);
      const siblings = childrenAt(latest.current, into).map(nodeName);
      const index = into === dirname(path) ? siblings.indexOf(basename(path)) + 1 : END;
      try {
        const made = await duplicatePrivate(vault, { source: path, kind: node.kind, into, structureOnly, label: tt.copyName, place: { siblings, index } });
        onOrder(made.order);
        await refresh();
        if (into !== "") setFolder(into, true);
        if (node.kind === "page") openPage(made.path);
        setRenaming(made.path);
        setSaid(tt.duplicated(title));
        return null;
      } catch (failure) {
        return tt.duplicateFailed(failure instanceof Error ? failure.message : String(failure));
      }
    });

  /** Duplicate or Duplicate structure only, in place: a folder with pages in it asks first. */
  const startDuplicate = (node: TreeNode, structure: boolean) => {
    if (isBoard(node)) return;
    if (node.kind === "folder" && pagesIn(node).length > 0) return setDuplicating({ path: node.path, structure, to: false });
    void duplicateEntry(node.path, dirname(node.path), structure).then((failure) => {
      if (failure) setError(failure);
    });
  };

  // "Duplicate" asked for from code (the command palette).
  const duplicateRequest = usePendingDuplicate(isPrivate);
  useEffect(() => {
    if (!duplicateRequest) return;
    clearDuplicate();
    const node = find(duplicateRequest.path);
    if (node) startDuplicate(node, false);
    // `find` reads the current tree; the request is what triggers this.
  }, [duplicateRequest]);

  const revealEntry = async (path: string) => {
    setError(null);
    try {
      await connection.reveal?.(path);
    } catch (failure) {
      setError(t.revealFailed(failure instanceof Error ? failure.message : String(failure)));
    }
  };

  /** Copy or move a page, or a folder's pages (the folder travels too), to a workspace: the dialog picks which one. */
  const sendItems = (node: TreeNode, send: (target: TransferTarget) => void): MenuItem[] => {
    const paths = pagesIn(node);
    if (paths.length === 0) return [];
    const base = node.kind === "folder" ? { base: dirname(node.path) } : {};
    return [
      { id: "copy-to-workspace", label: ts.copyTo, onSelect: () => send({ direction: "to_workspace", paths, mode: "copy", ...base }) },
      { id: "move-to-workspace", label: ts.moveTo, onSelect: () => send({ direction: "to_workspace", paths, mode: "move", ...base }) },
    ];
  };

  const destinations = (path: string): Destination[] => [
    { id: "", label: tt.moveDialog.topLevel, depth: 0, folder: false },
    ...listFolders(tree)
      .filter((f) => f.path !== path && !f.path.startsWith(`${path}/`))
      .map((f) => ({ id: f.path, label: f.name, depth: f.depth + 1, folder: true })),
  ];

  const row = (node: TreeNode, depth: number, index: number, size: number) => {
    const indent = rowIndent(depth);
    const common = { "data-tree-id": node.path, "aria-level": depth + 1, "aria-posinset": index, "aria-setsize": size } as const;
    const keys = (event: KeyboardEvent<HTMLElement>) =>
      treeKeyDown(event, {
        expandable: node.kind === "folder",
        expanded: open.has(node.path),
        expand: () => setFolder(node.path, true),
        collapse: () => setFolder(node.path, false),
        ...(selection.active ? {} : { rename: () => setRenaming(node.path) }),
        reorder: (delta) => reorder(node, delta),
        ...(selection.active ? {} : { duplicate: () => startDuplicate(node, false) }),
        menu: () => {
          const r = event.currentTarget.getBoundingClientRect();
          setMenu({ path: node.path, at: { x: r.left + 16, y: r.bottom } });
        },
      });
    const onContextMenu = (event: MouseEvent<HTMLElement>) => {
      event.preventDefault();
      setMenu({ path: node.path, at: { x: event.clientX, y: event.clientY } });
    };

    if (renaming === node.path && !selection.active) {
      const field = (
        <RenameInput value={stemOf(node)} label={tt.renameLabel(stemOf(node))} maxLength={NAME_MAX} emptyMessage={tt.renameDialog.empty} onCommit={(next) => commitRename(node, next)} onDone={() => endRename(node)} />
      );
      if (node.kind === "page") {
        return (
          <li role="none" key={`page:${node.path}`}>
            <div role="treeitem" aria-selected={node.path === (node.board ? shownBoard : current)} className="tree-item tree-renaming" data-kind="page" style={indent} {...common}>
              <Disclosure open={false} hidden />
              {node.board ? <BoardIcon /> : <PageIcon />}
              {field}
            </div>
          </li>
        );
      }
      const open_ = open.has(node.path);
      return (
        <li role="none" key={`folder:${node.path}`}>
          <div role="treeitem" aria-expanded={open_} className="tree-item tree-folder tree-renaming" data-kind="folder" style={indent} {...common}>
            <Disclosure open={open_} />
            <FolderIcon open={open_} color={colorOf(node.path)} />
            {field}
          </div>
          {open_ && (
            <ul role="group">
              {node.children.map((child, i) => row(child, depth + 1, i + 1, node.children.length))}
            </ul>
          )}
        </li>
      );
    }

    if (node.kind === "page") {
      const checked = selection.paths.has(node.path);
      // A board row is current while its board is the current tab.
      const isCurrent = node.path === (node.board ? shownBoard : current);
      if (selection.active && node.board) return null; // only pages go to a workspace
      if (selection.active) {
        // While selecting, the row is a checkbox: Space toggles it, the tree keeps its keyboard order.
        return (
          <li role="none" key={`page:${node.path}`}>
            <label className="tree-item" style={indent} title={node.path} {...tipIfClipped(node.title)} data-dragging={dnd.dragging === node.path || undefined} {...dnd.rowProps(node.path)}>
              <input type="checkbox" className="tree-select" checked={checked} onChange={() => selection.toggle(node.path)} aria-label={ts.selectPage(node.title)} />
              <span className="tree-label">{node.title}</span>
            </label>
          </li>
        );
      }
      return (
        <li role="none" key={`page:${node.path}`}>
          <button
            type="button"
            role="treeitem"
            aria-selected={isCurrent}
            aria-current={isCurrent ? "page" : undefined}
            {...common}
            className={isCurrent ? "tree-item raised-chip" : "tree-item"}
            data-kind="page"
            data-dragging={dnd.dragging === node.path || undefined}
            style={indent}
            onClick={(event) => {
              setTarget?.(dirname(node.path));
              openNode(node.path, clickOpens(event));
            }}
            onAuxClick={(event) => {
              if (!isMiddleClick(event)) return;
              event.preventDefault();
              openNode(node.path, { newTab: true });
            }}
            onKeyDown={(event) => {
              if (event.target === event.currentTarget && isOpenInNewTabKey(event)) {
                event.preventDefault();
                openNode(node.path, { newTab: true });
                return;
              }
              keys(event);
            }}
            onContextMenu={onContextMenu}
            // Where it is, and when it was last edited (a second line in the system tooltip).
            title={[node.path, node.board ? null : pageInfoText({ updated: node.mtimeMs ?? null }, strings.editor.pageInfo, strings.lang)].filter(Boolean).join("\n")}
            {...tipIfClipped(node.title)}
            {...dnd.rowProps(node.path)}
          >
            <Disclosure open={false} hidden />
            {node.board ? <BoardIcon /> : <PageIcon />}
            <span className="tree-label">{node.title}</span>
          </button>
        </li>
      );
    }
    const expanded = open.has(node.path);
    return (
      <li role="none" key={`folder:${node.path}`}>
        <button
          type="button"
          role="treeitem"
          aria-expanded={expanded}
          {...common}
          className="tree-item tree-folder"
          data-kind="folder"
          data-dragging={dnd.dragging === node.path || undefined}
          style={indent}
          title={`${tt.folder} · ${tt.itemCount(node.children.length)}`}
          {...tipIfClipped(node.name)}
          data-target={targetFolder === node.path || undefined}
          onClick={() => {
            setFolder(node.path);
            setTarget?.(node.path);
          }}
          onKeyDown={keys}
          onContextMenu={onContextMenu}
          {...dnd.rowProps(node.path)}
        >
          <Disclosure open={expanded} />
          <FolderIcon open={expanded} color={colorOf(node.path)} />
          <span className="tree-label">{node.name}</span>
          <FolderColorName color={colorOf(node.path)} />
        </button>
        <TreeGroup open={expanded} count={node.children.length}>
          {() => node.children.map((child, i) => row(child, depth + 1, i + 1, node.children.length))}
        </TreeGroup>
      </li>
    );
  };

  const { draggable: _draggable, onDragStart: _onDragStart, ...topDrop } = dnd.rowProps(TOP);
  const movingNode = moving ? find(moving) : undefined;
  const deletingNode = deleting ? find(deleting) : undefined;
  const duplicatingNode = duplicating ? find(duplicating.path) : undefined;
  const menuNode = menu?.path != null ? find(menu.path) : undefined;

  return (
    <div
      className="private-tree"
      onClick={(event) => {
        // A click beside the rows: New page and New folder go to the top level again.
        if (!(event.target as Element).closest("[data-tree-id], button, input, label")) setTarget?.("");
      }}
      onContextMenu={(event) => {
        // A row has already opened its own menu; this is the empty area around the rows.
        if (event.defaultPrevented) return;
        event.preventDefault();
        setMenu({ path: null, at: { x: event.clientX, y: event.clientY } });
      }}
    >
      {tree.length === 0 ? (
        <div className="muted tree-empty">
          <p>{t.noPages}</p>
          <Button variant="ghost" small onClick={() => openSettings("import")}>
            {importFrom}
          </Button>
        </div>
      ) : (
        <TreeList label={t.pagesInSpace} multiselectable={selection.active}>
          {tree.map((node, i) => row(node, 0, i + 1, tree.length))}
          {dnd.dragging !== null && dirname(dnd.dragging) !== "" && (
            <li role="none" className="tree-root-drop" {...topDrop}>
              {tt.moveDialog.topLevel}
            </li>
          )}
        </TreeList>
      )}
      <DownloadStatus said={downloadSaid} />
      <div className="sr-only" aria-live="polite" aria-atomic="true" data-tree-said>
        {said}
      </div>
      {error && (
        <p role="alert" className="tree-note tree-error">
          {error}
        </p>
      )}
      {/* Outside the sidebar: it may be hidden (inert) or this section folded, and the picker must still be usable. */}
      {picking !== null &&
        createPortal(
          <DesktopTemplatePicker
            onPick={(id) => {
              setPicking(null);
              revealTree();
              void newPage(picking, id);
            }}
            onClose={() => setPicking(null)}
          />,
          document.body,
        )}
      {menu && menu.path === null && (
        <ContextMenu
          label={t.pagesInSpace}
          at={menu.at}
          items={[
            { id: "new-page", label: tt.newPage, onSelect: () => void newPage("") },
            { id: "new-page-template", label: tt.newPageFromTemplate, onSelect: () => setPicking("") },
            { id: "new-folder", label: t.newFolder, onSelect: () => void newFolder("") },
          ]}
          onClose={() => setMenu(null)}
        />
      )}
      {menu && menuNode && (
        <ContextMenu
          label={tt.menuLabel(label(menuNode.path))}
          at={menu.at}
          items={menuItems(menuNode)}
          onClose={(restoreFocus) => {
            setMenu(null);
            if (restoreFocus) focusTreeItemSoon(menuNode.path);
          }}
        />
      )}
      {deletingNode && (
        <DeleteDialog
          name={label(deletingNode.path)}
          body={deletingNode.kind === "folder" ? tt.deleteDialog.privateFolder(pagesIn(deletingNode).length, trashName) : deletingNode.board ? tb.deleteBoard(trashName) : tt.deleteDialog.privatePage(trashName)}
          onDelete={() => deleteEntry(deletingNode.path)}
          onClose={() => {
            setDeleting(null);
            // Back to the row when it stayed; else to its folder, or the first row.
            focusTreeItemSoon(find(deletingNode.path) ? deletingNode.path : dirname(deletingNode.path) || (latest.current[0]?.path ?? ""));
          }}
        />
      )}
      {coloring && find(coloring) && (
        <ColorDialog
          name={label(coloring)}
          current={colorOf(coloring)}
          onPick={(color) => colorEntry(coloring, color)}
          onClose={() => {
            const path = coloring;
            setColoring(null);
            focusTreeItemSoon(path);
          }}
        />
      )}
      {movingNode && (
        <MoveToDialog
          name={label(movingNode.path)}
          destinations={destinations(movingNode.path)}
          initial={dirname(movingNode.path)}
          onMove={(folder) => arrange(movingNode.path, folder, END)}
          onClose={() => setMoving(null)}
        />
      )}
      {duplicatingNode && duplicating && !duplicating.to && (
        <DuplicateDialog
          name={label(duplicatingNode.path)}
          pages={pagesIn(duplicatingNode).length}
          notes={[duplicating.structure ? tt.duplicateDialog.structure : tt.duplicateDialog.copy]}
          onDuplicate={() => duplicateEntry(duplicatingNode.path, dirname(duplicatingNode.path), duplicating.structure)}
          onClose={() => setDuplicating(null)}
        />
      )}
      {duplicatingNode && duplicating?.to && (
        <MoveToDialog
          name={label(duplicatingNode.path)}
          destinations={destinations(duplicatingNode.path)}
          initial={dirname(duplicatingNode.path)}
          onMove={(folder) => duplicateEntry(duplicatingNode.path, folder, false)}
          onClose={() => setDuplicating(null)}
          as={{
            title: tt.duplicateToDialog.title(label(duplicatingNode.path)),
            destination: tt.duplicateToDialog.destination,
            action: tt.duplicateDialog.duplicate,
            busy: tt.duplicateDialog.duplicating,
            notes: () => (duplicatingNode.kind === "folder" && pagesIn(duplicatingNode).length > 0 ? [tt.duplicateToDialog.pages(pagesIn(duplicatingNode).length)] : []),
          }}
        />
      )}
    </div>
  );
}
