/**
 * Favorites of workspace pages (ADR-0027): per person and local to this app, never sent to the server. One versioned
 * localStorage key holds a list per server address, account and workspace:
 * `{"v":1,"lists":[{"server":"https://…","account":"usr_…","workspace":"…","pages":["…"]}]}`. Only ids are kept: no
 * page title, no text. The desktop keeps it in its webview, the web client in the browser.
 *
 * Lists keep the order in which their workspace got its first favorite; pages keep the order the person gave them. A
 * change in another window reaches subscribers through the `storage` event.
 */

export const WORKSPACE_FAVORITES_KEY = "thoth.favorites.workspaces";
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
  /** Starred folders (2026-12-15): folder page ids, kept apart so a folder briefly gone is never taken for a gone page. */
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
    const ids = (raw: unknown) => (Array.isArray(raw) ? [...new Set(raw.filter((p): p is string => text(p)))].slice(0, MAX_PAGES) : []);
    const pages = ids(e["pages"]);
    const folders = ids(e["folders"]);
    const scope = { server: e["server"], account: e["account"], workspace: e["workspace"] };
    if ((pages.length > 0 || folders.length > 0) && !out.some((l) => same(l, scope))) out.push({ ...scope, pages, ...(folders.length > 0 ? { folders } : {}) });
  }
  return out;
}

export interface WorkspaceFavorites {
  get(scope: WorkspaceScope, kind?: FavoriteKind): string[];
  /** Writes one of the scope's lists; returns false (writing nothing) when it would grow past the cap. */
  set(scope: WorkspaceScope, ids: readonly string[], kind?: FavoriteKind): boolean;
  /** Every list of `account` on `server`, in the order their workspaces got their first favorite. */
  lists(server: string, account: string): WorkspaceFavoritesList[];
  subscribe(listener: () => void): () => void;
  /** Changes with every change heard (here or in another window): a `useSyncExternalStore` snapshot. */
  version(): number;
}

export function createWorkspaceFavorites(storage: () => StorageLike | null): WorkspaceFavorites {
  /** What was written last, for when storage is unavailable (the favorites then last for the session). */
  let fallback: WorkspaceFavoritesList[] = [];
  let version = 0;
  const listeners = new Set<() => void>();
  const read = (): WorkspaceFavoritesList[] => {
    try {
      const s = storage();
      return s ? parseWorkspaceFavorites(s.getItem(WORKSPACE_FAVORITES_KEY)) : fallback;
    } catch {
      return fallback;
    }
  };
  const write = (lists: WorkspaceFavoritesList[]) => {
    fallback = lists;
    try {
      const s = storage();
      if (s && lists.length === 0) {
        if (s.removeItem) s.removeItem(WORKSPACE_FAVORITES_KEY);
        else s.setItem(WORKSPACE_FAVORITES_KEY, ""); // reads as none
      }
      else s?.setItem(WORKSPACE_FAVORITES_KEY, JSON.stringify({ v: VERSION, lists }));
    } catch {
      // quota or privacy mode: they last for the session
    }
    version++;
    for (const listener of [...listeners]) listener();
  };
  return {
    get: (scope, kind = "pages") => read().find((l) => same(l, scope))?.[kind] ?? [],
    set: (scope, ids, kind = "pages") => {
      const lists = read();
      const at = lists.findIndex((l) => same(l, scope));
      const was: Pick<WorkspaceFavoritesList, "pages" | "folders"> = at >= 0 ? lists[at]! : { pages: [] };
      const next = [...new Set(ids)];
      if (next.length > MAX_PAGES && next.length > (was[kind]?.length ?? 0)) return false;
      const both = { pages: was.pages, folders: was.folders ?? [], [kind]: next.slice(0, MAX_PAGES) };
      const entry = { server: scope.server, account: scope.account, workspace: scope.workspace, pages: both.pages, ...(both.folders.length > 0 ? { folders: both.folders } : {}) };
      const keep = entry.pages.length > 0 || both.folders.length > 0;
      if (at >= 0) lists.splice(at, 1, ...(keep ? [entry] : []));
      else if (keep) lists.push(entry);
      write(lists.slice(0, MAX_LISTS));
      return true;
    },
    version: () => version,
    lists: (server, account) => read().filter((l) => l.server === server && l.account === account),
    subscribe: (listener) => {
      const onStorage = (event: StorageEvent) => {
        if (event.key !== WORKSPACE_FAVORITES_KEY && event.key !== null) return;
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
