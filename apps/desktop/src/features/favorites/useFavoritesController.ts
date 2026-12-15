/**
 * Favorites in the desktop app (ADR-0027): the Private Space's in `.thoth/favorites.json` (stable page ids, written with
 * compare-and-swap), each workspace's in this app's localStorage (per server address, account and workspace; never
 * sent, `useWorkspaceFavorites`). The shell owns one controller and hands it to the views: the Favorites section, the
 * star in a page's header, the tree and tab menus, the palette and Cmd/Ctrl+D.
 *
 * A Private Space favorite whose page is not in the index is not shown. Its id stays in the file until the next change
 * to the favorites, which writes only ids that are pages; a page that comes back first (an undo, a sync) is a favorite
 * again. Workspace favorites drop out as `useWorkspaceFavorites` says.
 *
 * Starred folders (2026-12-15) come first: the Private Space's in `.thoth/folder-favorites.json` by path, a
 * workspace's in its local list by folder id. One that is not there stays, muted, until it is back or removed. Opening
 * one shows it in the sidebar, switching to its space first when the window shows another.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { basename, type PageSummary } from "@thoth/domain";
import { FavoritesFullError, favoritePage, MAX_FOLDER_FAVORITES, readFavorites, readFolderFavorites, readOrder, updateFavorites, updateFolderFavorites } from "@thoth/local-store";
import type { FavoriteRef, FavoritesApi } from "@thoth/app-ui/favorites/context.ts";
import type { FavoriteItem } from "@thoth/app-ui/favorites/FavoritesList.tsx";
import { moveInGroup } from "@thoth/app-ui/favorites/list.ts";
import { useWorkspaceFavorites, workspaceRefOf } from "@thoth/app-ui/favorites/useWorkspaceFavorites.ts";
import { createWorkspaceFavorites } from "@thoth/app-ui/favorites/workspace-favorites.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { remoteTitle } from "@thoth/app-ui/tabs/remote.ts";
import { requestRevealWorkspacePage } from "@thoth/app-ui/workspace/WorkspaceTree.tsx";
import { useSession } from "../../app/context.ts";
import { loadSidebarLayout, saveSectionCollapsed } from "../../app/sidebar-store.ts";
import { useDesktopStrings } from "../../strings/index.ts";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** One store for the app: every window reads the same key, and hears the others through the `storage` event. */
export const workspaceFavorites = createWorkspaceFavorites(storage);

const PRIVATE_GROUP = "private";
const privateKey = (id: string) => `p:${id}`;
const folderKey = (path: string) => `f:${path}`;

export interface FavoritesController {
  api: FavoritesApi;
  /** In order: the Private Space's, then each workspace's. Empty: the section is hidden. */
  items: FavoriteItem[];
  open(key: string, options: { newTab: boolean }): void;
  move(key: string, to: number): void;
  remove(key: string): void;
  /** What was last said (added, removed), for the live region. */
  said: string;
  error: string | null;
  dismissError(): void;
}

export function useFavoritesController({ pages, current }: { pages: readonly PageSummary[] | null; current: FavoriteRef | null }): FavoritesController {
  const { vault, revision, refresh, flushAll, openPage, openWorkspacePage, openFolder, servers, space, switchSpace, connection } = useSession();
  const t = useStrings().favorites;
  const untitled = useStrings().tabs.untitled;
  const local = useDesktopStrings().shell.local;
  const [privateIds, setPrivateIds] = useState<string[]>([]);
  const [privateFolders, setPrivateFolders] = useState<string[]>([]);
  /** The starred folders found missing when last looked at, and the label colours (`.thoth/order.json`). */
  const [folderInfo, setFolderInfo] = useState<{ missing: Set<string>; colors: Record<string, string> }>(() => ({ missing: new Set(), colors: {} }));
  const [said, setSaid] = useState("");
  const [error, setError] = useState<string | null>(null);
  const remote = useWorkspaceFavorites(servers, workspaceFavorites, current?.kind === "workspace" ? current : null);

  // The file is read again after every change to the index and when the window comes back (another window may have
  // starred something; the watcher does not report `.thoth/`).
  const [readTick, setReadTick] = useState(0);
  useEffect(() => {
    const again = () => setReadTick((n) => n + 1);
    globalThis.addEventListener?.("focus", again);
    return () => globalThis.removeEventListener?.("focus", again);
  }, []);
  useEffect(() => {
    let live = true;
    void readFavorites(vault).then((read) => live && setPrivateIds(read.pages));
    // Only the starred folders are looked at (one stat each), never the whole Private Space: a save stays cheap.
    void readFolderFavorites(vault).then(async (read) => {
      if (!live) return;
      setPrivateFolders(read.folders);
      if (read.folders.length === 0) return;
      const [kinds, order] = await Promise.all([Promise.all(read.folders.map((f) => vault.fs.stat(f).then((s) => s?.kind, () => undefined))), readOrder(vault)]);
      if (live) setFolderInfo({ missing: new Set(read.folders.filter((_, i) => kinds[i] !== "directory")), colors: order.colors ?? {} });
    });
    return () => {
      live = false;
    };
  }, [vault, revision, readTick]);

  const byId = useMemo(() => new Map((pages ?? []).map((p) => [p.id, p])), [pages]);
  const byPath = useMemo(() => new Map((pages ?? []).map((p) => [p.path, p])), [pages]);
  const known = useMemo(() => new Set((pages ?? []).map((p) => p.id)), [pages]);

  const items = useMemo<FavoriteItem[]>(() => {
    const mine = privateIds.flatMap((id): FavoriteItem[] => {
      const page = byId.get(id);
      if (!page) return [];
      return [{ key: privateKey(id), group: PRIVATE_GROUP, title: page.title, hint: local, detail: page.path, ...(current?.kind === "private" && current.path === page.path ? { current: true } : {}) }];
    });
    const folders = privateFolders.map(
      (path): FavoriteItem => ({
        key: folderKey(path),
        group: PRIVATE_GROUP,
        title: basename(path),
        hint: local,
        detail: path,
        folder: { color: folderInfo.colors[path] ?? null },
        ...(folderInfo.missing.has(path) ? { missing: true } : {}),
      }),
    );
    return [...folders, ...mine, ...remote.items];
  }, [privateIds, privateFolders, folderInfo, byId, remote.items, current, local]);

  const fail = useCallback(
    (failure: unknown) => setError(failure instanceof FavoritesFullError ? t.full(failure.max) : t.failed(failure instanceof Error ? failure.message : String(failure))),
    [t],
  );

  /** Changes to the file run one after another, so two quick stars in this window do not race each other. */
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const enqueue = useCallback(
    (job: () => Promise<void>) => {
      const run = chain.current.then(job).catch(fail);
      chain.current = run;
      return run;
    },
    [fail],
  );

  const has = useCallback(
    (ref: FavoriteRef): boolean => {
      if (ref.kind === "workspace") return remote.has(ref);
      if (ref.folder) return privateFolders.includes(ref.path);
      const page = byPath.get(ref.path);
      return page !== undefined && privateIds.includes(page.id);
    },
    [byPath, privateIds, privateFolders, remote],
  );

  const toggle = useCallback(
    (ref: FavoriteRef) => {
      setError(null);
      if (ref.kind === "workspace") {
        if (!remote.can(ref)) return;
        const title = remoteTitle(servers.getState(), ref) || untitled;
        const now = remote.toggle(ref, ref.folder ? "folders" : "pages");
        if (now === "full") setError(t.full(MAX_FOLDER_FAVORITES));
        else setSaid(now ? t.added(title) : t.removed(title));
        return;
      }
      if (ref.folder) {
        const { path } = ref;
        const on = privateFolders.includes(path);
        void enqueue(async () => {
          // What was written decides what is shown and said.
          const written = await updateFolderFavorites(vault, (list) => (on ? list.filter((f) => f !== path) : [...list, path]));
          setPrivateFolders(written);
          setSaid(written.includes(path) ? t.added(basename(path)) : t.removed(basename(path)));
        });
        return;
      }
      const page = byPath.get(ref.path);
      const title = page?.title ?? ref.path;
      const on = has(ref);
      void enqueue(async () => {
        if (on && page) {
          setPrivateIds(await updateFavorites(vault, (list) => list.filter((id) => id !== page.id), { keep: known }));
        } else {
          // Starring gives the page a stable id in its frontmatter (ADR-0003): what is on screen is written first.
          if (!(await flushAll())) return;
          const id = await favoritePage(vault, ref.path);
          setPrivateIds((list) => (list.includes(id) ? list : [...list, id]));
          await refresh();
        }
        setSaid(on ? t.removed(title) : t.added(title));
      });
    },
    [remote, servers, untitled, t, byPath, has, enqueue, vault, known, flushAll, refresh, privateFolders],
  );

  const can = useCallback((ref: FavoriteRef) => (ref.kind === "private" ? true : remote.can(ref)), [remote]);

  const refOf = useCallback(
    (key: string): FavoriteRef | null => {
      const ws = workspaceRefOf(key);
      if (ws) return { kind: "workspace", ...ws, ...(items.find((i) => i.key === key)?.folder ? { folder: true as const } : {}) };
      if (key.startsWith("f:")) return { kind: "private", path: key.slice(2), folder: true };
      const page = key.startsWith("p:") ? byId.get(key.slice(2)) : undefined;
      return page ? { kind: "private", path: page.path } : null;
    },
    [byId, items],
  );

  const open = useCallback(
    (key: string, options: { newTab: boolean }) => {
      const ref = refOf(key);
      const how = options.newTab ? { newTab: true } : undefined;
      if (ref?.folder) {
        // A folder is shown in the sidebar (its space's tree), never opened as a tab.
        const item = items.find((i) => i.key === key);
        if (item?.missing) return setError(t.missingSaid(item.title));
        setError(null);
        if (ref.kind === "private") {
          void (space === null ? Promise.resolve(true) : switchSpace(null)).then((ok) => ok && openFolder(ref.path, { openFirstPage: false, focus: true }));
        } else {
          const target = { server: ref.server, workspace: ref.workspace };
          // The server's section unfolds, so the row can be seen and focused.
          const { collapsed } = loadSidebarLayout(connection.root);
          if (collapsed.includes(`server:${ref.server}`)) saveSectionCollapsed(connection.root, collapsed.filter((c) => c !== `server:${ref.server}`));
          const here = space !== null && space.server === target.server && space.workspace === target.workspace;
          void (here ? Promise.resolve(true) : switchSpace(target)).then((ok) => ok && requestRevealWorkspacePage({ ...target, page: ref.page }));
        }
        return;
      }
      if (ref?.kind === "private") openPage(ref.path, how);
      else if (ref) openWorkspacePage({ server: ref.server, workspace: ref.workspace, page: ref.page }, how);
    },
    [refOf, openPage, openWorkspacePage, items, t, space, switchSpace, openFolder, connection.root],
  );

  const move = useCallback(
    (key: string, to: number) => {
      setError(null);
      const ws = workspaceRefOf(key);
      if (ws) return remote.move(ws, to);
      if (key.startsWith("f:")) {
        const path = key.slice(2);
        void enqueue(async () => setPrivateFolders(await updateFolderFavorites(vault, (list) => moveInGroup(list, path, to))));
        return;
      }
      const id = key.slice(2);
      // `to` counts the favorites shown; the file may hold others (pages gone for now), which this write drops.
      void enqueue(async () => {
        setPrivateIds(await updateFavorites(vault, (list) => moveInGroup(list.filter((x) => known.has(x)), id, to), { keep: known }));
      });
    },
    [remote, enqueue, vault, known],
  );

  const remove = useCallback(
    (key: string) => {
      const ref = refOf(key);
      if (ref) toggle(ref);
    },
    [refOf, toggle],
  );

  const api = useMemo<FavoritesApi>(() => ({ has, toggle, can }), [has, toggle, can]);
  return { api, items, open, move, remove, said, error, dismissError: () => setError(null) };
}
