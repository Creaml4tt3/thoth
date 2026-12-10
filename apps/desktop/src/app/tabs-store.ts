/**
 * Open tabs come back on restart, per space (ADR-0016 rule 5, owner decision O5) and per window (ADR-0019). Like the
 * language, the theme and the default editor mode, they are an app preference kept in the webview's localStorage.
 *
 * - A Private Space's key names the vault's folder; a workspace's names its server and workspace (the same workspace
 *   keeps its tabs whichever Private Space it is opened from). Each space has its own tabs.
 * - A window the app opened adds its id (`#<id>`); the main window keeps the key it always had.
 * - A stored list holding tabs of another space (saved before 0.16.0 mixed them) is split on first load: each tab goes
 *   to its own space's list.
 * - The space a window last showed is kept too, so a window comes back where it was.
 *
 * Tabs whose page is gone are dropped by the shell once it knows the pages.
 */
import { allTabs, emptyLayout, MAX_PANES, parseLayout, removeTab, serializeLayout, type Layout } from "@thoth/app-ui/tabs/layout.ts";
import { MAX_TABS, sameTarget, storedTabs, type Tab, type TabTarget } from "@thoth/app-ui/tabs/model.ts";
import { MAIN_WINDOW } from "./windows.ts";

export const TABS_KEY_PREFIX = "thoth.desktop.tabs.";
export const SPACE_KEY_PREFIX = "thoth.desktop.space.";
/** Workspace keys: the prefix, then `ws\n<server>\n<workspace>`, then the window suffix. */
const WS = "ws\n";

/** What a window shows (O5): its Private Space (null) or a workspace on a server. */
export type Space = { server: string; workspace: string } | null;

export const sameSpace = (a: Space, b: Space): boolean => (a === null || b === null ? a === b : a.server === b.server && a.workspace === b.workspace);

/** The space a tab belongs to; undefined for a tab any space can show (a new tab, Settings, Timeline). */
export function spaceOf(target: TabTarget): Space | undefined {
  switch (target.kind) {
    case "workspace":
      return { server: target.server, workspace: target.workspace };
    case "page":
    case "board":
    case "agent-run":
      return null;
    default:
      return undefined;
  }
}

/** The desktop has no Home tab (ADR-0029, amendment of 2026-10-28): one saved before is dropped. */
export const desktopTab = (target: TabTarget): boolean => target.kind !== "home";

/** Stored tabs (a saved layout, or the ones a new window is opened with) as the desktop shows them. */
export const parseDesktopLayout = (raw: string | null | undefined): Layout | null => parseLayout(raw, desktopTab);

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage can be disabled; the tabs then last for the session
  }
}

const suffix = (window: string) => (window === MAIN_WINDOW ? "" : `#${window}`);

export const tabsKey = (root: string, window: string = MAIN_WINDOW, space: Space = null): string =>
  space === null ? `${TABS_KEY_PREFIX}${root}${suffix(window)}` : `${TABS_KEY_PREFIX}${WS}${space.server}\n${space.workspace}${suffix(window)}`;

const read = (key: string): Layout | null => {
  try {
    return parseDesktopLayout(storage()?.getItem(key));
  } catch {
    return null;
  }
};
const write = (key: string, layout: Layout): void => {
  try {
    storage()?.setItem(key, serializeLayout(layout));
  } catch {
    // quota or privacy mode: the tabs last for the session
  }
};
const remove = (match: (key: string) => boolean): void => {
  try {
    const store = storage();
    if (!store) return;
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (key !== null && match(key)) store.removeItem(key);
    }
  } catch {
    // nothing to clear
  }
};

/** Keeps each migrated instance and its pin, reusing matching instances already saved for this space. */
function withTabs(layout: Layout, tabs: readonly Tab[]): Layout {
  const have = allTabs(layout);
  const unmatched = [...have];
  const fresh = tabs.filter((tab) => {
    const match = unmatched.findIndex((saved) => sameTarget(saved.target, tab.target) && Boolean(saved.pinned) === Boolean(tab.pinned));
    if (match < 0) return true;
    unmatched.splice(match, 1);
    return false;
  });
  if (fresh.length === 0) return layout;
  const extra = storedTabs({ tabs: fresh, active: fresh[0]!.id, seq: 0 }).tabs;
  const stored = JSON.parse(serializeLayout(layout)) as { active: number; panes: { active: number; tabs: unknown[] }[] };
  const pane = stored.panes[stored.active]!;
  if (have.length === 1 && have[0]!.target.kind === "blank") pane.tabs = [];
  pane.tabs.push(...extra.splice(0, MAX_TABS - pane.tabs.length));
  if (extra.length) {
    if (stored.panes.length < MAX_PANES) stored.panes.push({ active: 0, tabs: [] });
    const other = stored.panes.find((candidate) => candidate !== pane)!;
    other.tabs.push(...extra);
  }
  return parseDesktopLayout(JSON.stringify(stored)) ?? layout;
}

/**
 * The tabs of `layout` that belong to `space` (and those any space shows); the others are added to their own space's
 * stored list for `window`, and the list kept for `space` is written back when something left it.
 */
export function settleTabs(root: string, window: string, space: Space, layout: Layout): Layout {
  const away = allTabs(layout).filter((t) => {
    const own = spaceOf(t.target);
    return own !== undefined && !sameSpace(own, space);
  });
  if (away.length === 0) return layout;
  const bySpace = new Map<string, { space: Space; tabs: Tab[] }>();
  for (const tab of away) {
    const own = spaceOf(tab.target)!;
    const key = tabsKey(root, window, own);
    const group = bySpace.get(key) ?? { space: own, tabs: [] };
    group.tabs.push(tab);
    bySpace.set(key, group);
  }
  for (const [key, group] of bySpace) write(key, withTabs(read(key) ?? emptyLayout(), group.tabs));
  const kept = away.reduce((l, tab) => removeTab(l, tab.id), layout);
  write(tabsKey(root, window, space), kept);
  return kept;
}

/** The saved tabs (panes, ADR-0030) of a space in this window, or one empty tab. */
export function loadTabs(root: string, window: string = MAIN_WINDOW, space: Space = null): Layout {
  const layout = read(tabsKey(root, window, space));
  return layout ? settleTabs(root, window, space, layout) : emptyLayout();
}

export function saveTabs(root: string, layout: Layout, window: string = MAIN_WINDOW, space: Space = null): void {
  write(tabsKey(root, window, space), layout);
}

/** A window the app opened is gone for good: its tabs in every space, and the space it showed, go too. */
export function clearTabs(root: string, window: string = MAIN_WINDOW): void {
  const end = suffix(window);
  remove((key) => key === tabsKey(root, window) || key === `${SPACE_KEY_PREFIX}${root}${end}` || (window !== MAIN_WINDOW && key.startsWith(`${TABS_KEY_PREFIX}${WS}`) && key.endsWith(end)));
}

/**
 * Drops the saved tabs of a workspace in every window, or of every workspace on `server` when `workspace` is left out
 * (signing out closes that server's workspace tabs, Task 15). Tabs a window shows now are that window's to close.
 */
export function clearWorkspaceTabs(server: string, workspace?: string): void {
  const start = `${TABS_KEY_PREFIX}${WS}${server}\n`;
  remove((key) => {
    if (!key.startsWith(start)) return false;
    if (workspace === undefined) return true;
    const rest = key.slice(start.length);
    return rest === workspace || rest.startsWith(`${workspace}#`);
  });
}

const spaceKey = (root: string, window: string) => `${SPACE_KEY_PREFIX}${root}${suffix(window)}`;

/** The space this window last showed on the Private Space at `root`: that Private Space itself when none is saved. */
export function loadSpace(root: string, window: string = MAIN_WINDOW): Space {
  try {
    const v = JSON.parse(storage()?.getItem(spaceKey(root, window)) ?? "null") as unknown;
    if (typeof v !== "object" || v === null) return null;
    const { server, workspace } = v as Record<string, unknown>;
    return typeof server === "string" && server !== "" && typeof workspace === "string" && workspace !== "" ? { server, workspace } : null;
  } catch {
    return null;
  }
}

export function saveSpace(root: string, space: Space, window: string = MAIN_WINDOW): void {
  try {
    if (space === null) storage()?.removeItem(spaceKey(root, window));
    else storage()?.setItem(spaceKey(root, window), JSON.stringify(space));
  } catch {
    // not remembered: the window comes back on its Private Space
  }
}
