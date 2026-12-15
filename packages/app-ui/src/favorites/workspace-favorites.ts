/**
 * Favorites of workspace pages (ADR-0027): per person and local to this app, never sent to the server. One versioned
 * localStorage key holds a list per server address, account and workspace:
 * `{"v":1,"lists":[{"server":"https://…","account":"usr_…","workspace":"…","pages":["…"]}]}`. Only ids are kept: no
 * page title, no text. The desktop keeps it in its webview, the web client in the browser.
 *
 * Starred folders (2026-12-15) are kept the same way under a key of their own, `thoth.favorites.workspace-folders`
 * (their ids in `pages`), so an older build, which rewrites the pages key from what it understands, cannot erase them.
 *
 * Lists keep the order in which their workspace got its first favorite; pages keep the order the person gave them. A
 * change in another window reaches subscribers through the `storage` event.
 */

export const WORKSPACE_FAVORITES_KEY = "thoth.favorites.workspaces";
export const WORKSPACE_FOLDER_FAVORITES_KEY = "thoth.favorites.workspace-folders";
const VERSION = 1;
const MAX_LISTS = 64;
const MAX_PAGES = 200;

export interface WorkspaceScope {
  /** The server's address (`ServerInfo.url`): the same server keeps its favorites when it is added again. */
  server: string;
  /** The signed-in account's id: two people on one computer each have their own. */
  account: string;
  workspace: string;
}

export interface WorkspaceFavoritesList extends WorkspaceScope {
  pages: string[];
  /** The workspace's starred folders (their own key), when it has any. */
  folders?: string[];
}

/** Which of a workspace's lists: its starred pages or its starred folders. */
export type FavoriteKind = "pages" | "folders";

type StorageLike = Pick<Storage, "getItem" | "setItem"> & Partial<Pick<Storage, "removeItem">>;

const text = (v: unknown, max = 512): v is string => typeof v === "string" && v.length > 0 && v.length <= max && !/[\u0000-\u001f]/.test(v);
const same = (a: WorkspaceScope, b: WorkspaceScope) => a.server === b.server && a.account === b.account && a.workspace === b.workspace;

export function parseWorkspaceFavorites(raw: string | null | undefined): WorkspaceFavoritesList[] {
  if (!raw) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return [];
  }
  if (typeof data !== "object" || data === null || (data as { v?: unknown }).v !== VERSION || !Array.isArray((data as { lists?: unknown }).lists)) return [];
  const out: WorkspaceFavoritesList[] = [];
  for (const entry of (data as { lists: unknown[] }).lists.slice(0, MAX_LISTS)) {
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as Record<string, unknown>;
    if (!text(e["server"], 2048) || !text(e["account"]) || !text(e["workspace"]) || !Array.isArray(e["pages"])) continue;
    const pages = [...new Set((e["pages"] as unknown[]).filter((p): p is string => text(p)))].slice(0, MAX_PAGES);
    const scope = { server: e["server"], account: e["account"], workspace: e["workspace"] };
    if (pages.length > 0 && !out.some((l) => same(l, scope))) out.push({ ...scope, pages });
  }
  return out;
}

export interface WorkspaceFavorites {
  get(scope: WorkspaceScope, kind?: FavoriteKind): string[];
  /** Writes one of the scope's lists; false (nothing written) when it would grow past a cap or could not be stored. */
  set(scope: WorkspaceScope, ids: readonly string[], kind?: FavoriteKind): boolean;
  /** Every list of `account` on `server`, in the order their workspaces got their first favorite, folders joined in. */
  lists(server: string, account: string): WorkspaceFavoritesList[];
  subscribe(listener: () => void): () => void;
  /** Changes with every change heard (here or in another window): a `useSyncExternalStore` snapshot. */
  version(): number;
}

/** One key's lists. */
function keyStore(key: string, storage: () => StorageLike | null) {
  /** What was written last, for when storage is unavailable (the favorites then last for the session). */
  let fallback: WorkspaceFavoritesList[] = [];
  let failed = false;
  const read = (): WorkspaceFavoritesList[] => {
    if (failed) return fallback;
    try {
      const s = storage();
      return s ? parseWorkspaceFavorites(s.getItem(key)) : fallback;
    } catch {
      return fallback;
    }
  };
  const write = (lists: WorkspaceFavoritesList[]): boolean => {
    fallback = lists;
    try {
      const s = storage();
      if (s && lists.length === 0) {
        if (s.removeItem) s.removeItem(key);
        else s.setItem(key, ""); // reads as none
      } else s?.setItem(key, JSON.stringify({ v: VERSION, lists }));
      failed = false;
      return true;
    } catch {
      // quota or privacy mode: they last for the session, and the caller hears it was not stored
      failed = true;
      return false;
    }
  };
  return {
    read,
    get: (scope: WorkspaceScope) => read().find((l) => same(l, scope))?.pages ?? [],
    set: (scope: WorkspaceScope, ids: readonly string[]): boolean => {
      const lists = read();
      const at = lists.findIndex((l) => same(l, scope));
      const next = [...new Set(ids)];
      if (next.length > MAX_PAGES && next.length > (lists[at]?.pages.length ?? 0)) return false;
      const entry = { server: scope.server, account: scope.account, workspace: scope.workspace, pages: next.slice(0, MAX_PAGES) };
      if (at >= 0) lists.splice(at, 1, ...(entry.pages.length > 0 ? [entry] : []));
      else if (entry.pages.length > 0) {
        if (lists.length >= MAX_LISTS) return false; // a new workspace's first star past the cap is refused, not dropped
        lists.push(entry);
      }
      return write(lists);
    },
  };
}

export function createWorkspaceFavorites(storage: () => StorageLike | null): WorkspaceFavorites {
  let version = 0;
  const listeners = new Set<() => void>();
  const stores = { pages: keyStore(WORKSPACE_FAVORITES_KEY, storage), folders: keyStore(WORKSPACE_FOLDER_FAVORITES_KEY, storage) };
  const changed = () => {
    version++;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: (scope, kind = "pages") => stores[kind].get(scope),
    set: (scope, ids, kind = "pages") => {
      const ok = stores[kind].set(scope, ids);
      changed();
      return ok;
    },
    version: () => version,
    lists: (server, account) => {
      const mine = (l: WorkspaceScope) => l.server === server && l.account === account;
      const pages = stores.pages.read().filter(mine);
      const folders = stores.folders.read().filter(mine);
      const out: WorkspaceFavoritesList[] = pages.map((l) => {
        const f = folders.find((x) => same(x, l))?.pages;
        return f ? { ...l, folders: f } : l;
      });
      for (const f of folders) if (!out.some((l) => same(l, f))) out.push({ server: f.server, account: f.account, workspace: f.workspace, pages: [], folders: f.pages });
      return out;
    },
    subscribe: (listener) => {
      const onStorage = (event: StorageEvent) => {
        if (event.key !== WORKSPACE_FAVORITES_KEY && event.key !== WORKSPACE_FOLDER_FAVORITES_KEY && event.key !== null) return;
        version++;
        listener();
      };
      listeners.add(listener);
      globalThis.addEventListener?.("storage", onStorage);
      return () => {
        listeners.delete(listener);
        globalThis.removeEventListener?.("storage", onStorage);
      };
    },
  };
}
