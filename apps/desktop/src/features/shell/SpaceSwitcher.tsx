import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { ContextMenu, type MenuEntry } from "@thoth/app-ui/order/ContextMenu.tsx";
import { focusTreeItemSoon } from "@thoth/app-ui/order/tree-keys.ts";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { tip } from "@thoth/app-ui/ui/Tooltip.tsx";
import { useShortcutHint } from "@thoth/app-ui/keyboard/hints.ts";
import { workspaceKey, type ServerDirectory, type ServerEntry } from "@thoth/app-ui/workspace/directory.ts";
import { isStarter } from "@thoth/app-ui/workspace/starter.ts";
import { requestShowSidebar, type SidebarHidden } from "@thoth/app-ui/ui/sidebar-hidden.ts";
import { useSession } from "../../app/context.ts";
import { sameSpace, type Space } from "../../app/tabs-store.ts";
import { loadSidebarLayout, saveSectionCollapsed } from "../../app/sidebar-store.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { serverSection } from "./sections.ts";
import { useFolderPicker } from "../onboarding/FolderNote.tsx";
import { currentOs, displayPath } from "../settings/path.ts";

const leaf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;
/** How many recent Private Spaces the menu lists; the picker has them all. */
const SHOWN = 6;
/** The menu opens this far under its button (spec 5.4). */
const GAP = 4;

/**
 * Shows a workspace in the sidebar of the Private Space at `root`: its server's section and the workspace open, focus on
 * its row. The space switcher's way, and Where to next?'s once that Private Space is open.
 */
export function showWorkspace(root: string, servers: ServerDirectory, server: string, workspace: string): void {
  requestShowSidebar();
  const section = serverSection(server);
  const collapsed = loadSidebarLayout(root).collapsed;
  if (collapsed.includes(section)) saveSectionCollapsed(root, collapsed.filter((id) => id !== section));
  servers.expand(server, workspace);
  focusTreeItemSoon(`${workspaceKey(server, workspace)}\n`);
}

/** A server's state beside its name (the switcher's groups, Where to next?): lit only when its workspaces are listed. */
export function serverState(entry: ServerEntry, t: { connected: string; signedOut: string; unreachable: string; connecting: string }): { note: string; live: boolean } {
  if (entry.workspaces !== null) return { note: t.connected, live: true };
  if (entry.info.auth === "signed-out") return { note: t.signedOut, live: false };
  return { note: entry.error !== null ? t.unreachable : t.connecting, live: false };
}

const tile = (name: string) => <span className="ctx-tile">{[...name][0]?.toLocaleUpperCase() ?? ""}</span>;

/**
 * The space button (0.2.6, spec 5.2): the Moon Ibis mark, the space's name with "Private Space" under it, and an up-down
 * chevron. Its menu (spec 5.4) opens 4 px under it on the checked row, with Type to find: "On this Mac", the recent
 * Private Spaces with their folders (this one checked); each server as a group with its state and its workspaces (their
 * section opens and the row takes focus); then Browse Private Spaces (the full picker, ADR-0029), Add a Private Space
 * (a folder you already use) and Connect to a server (Settings › Servers). Tab moves on through the button, and the menu
 * closes when the sidebar hides. Choosing a space swaps the tree, the tabs and the page together (O5); with a workspace
 * on screen the button names it and its server.
 */
export function SpaceSwitcher({ onHome, onSwitch, onSpace, sidebar }: { onHome(): void; onSwitch(root: string): void; onSpace(space: Space): void; sidebar: SidebarHidden }) {
  const { platform, connection, servers, openSettings, options, space } = useSession();
  const t = useDesktopStrings().shell;
  const homeKeys = useShortcutHint("home.open");
  const directory = useSyncExternalStore(servers.subscribe, servers.getState);
  const button = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ at: { x: number; y: number }; width: number; recent: string[] } | null>(null);
  const picker = useFolderPicker(platform, (root) => root !== connection.root && onSwitch(root));

  const open = async () => {
    const r = button.current!.getBoundingClientRect();
    const row = (button.current!.parentElement ?? button.current!).getBoundingClientRect();
    const recent = await platform.recentVaults().catch(() => [] as string[]);
    // As wide as the button's row (the button and Hide sidebar); the window's edge margin keeps it from going further out.
    setMenu({ at: { x: r.left, y: r.bottom + GAP }, width: row.right - r.left, recent: [connection.root, ...recent.filter((root) => root !== connection.root)].slice(0, SHOWN) });
  };

  // It closes when the sidebar hides (⌘\ works inside it); focus in it goes where hiding sends the sidebar's own.
  const isOpen = menu !== null;
  useEffect(() => {
    if (!sidebar.hidden || !isOpen) return;
    const had = document.activeElement?.closest(".space-menu") != null;
    setMenu(null);
    if (had) sidebar.showRef.current?.focus();
  }, [sidebar.hidden, isOpen, sidebar.showRef]);

  const state = (entry: ServerEntry) => serverState(entry, t.switcher);

  const items = (recent: readonly string[]): MenuEntry[] => {
    const demo = options.starterServer && !directory.servers.some((s) => isStarter(options.starterServer, s.info.url));
    return [
      {
        id: "here",
        label: currentOs() === "mac" ? t.switcher.onThisMac : t.switcher.onThisComputer,
        items: recent.map((root) => ({ id: `space:${root}`, label: leaf(root), sub: displayPath(root), icon: <Icon name="folder" />, checked: space === null && root === connection.root, onSelect: () => (root === connection.root ? onSpace(null) : onSwitch(root)) })),
      },
      ...directory.servers.map((entry) => ({
        id: `server:${entry.info.id}`,
        label: entry.info.label,
        separator: true,
        ...state(entry),
        items: (entry.workspaces ?? []).map((w) => ({ id: `ws:${entry.info.id}:${w.id}`, label: w.name, sub: t.switcher.members(w.memberCount), icon: tile(w.name), checked: sameSpace(space, { server: entry.info.id, workspace: w.id }), onSelect: () => onSpace({ server: entry.info.id, workspace: w.id }) })),
      })),
      { id: "all", label: t.switcher.all, icon: <Mark size={16} />, separator: true, ...(homeKeys ? { hint: homeKeys.keys } : {}), onSelect: onHome },
      { id: "add", label: t.switcher.add, icon: <Icon name="plus" />, onSelect: () => void picker.pick() },
      { id: "connect", label: t.switcher.connect, ...(demo ? { sub: t.switcher.demo } : {}), icon: <Icon name="server" />, onSelect: () => openSettings("servers") },
    ];
  };

  // The space on screen: this Private Space, or a workspace with its server under its name (spec 5.2).
  const entry = space ? directory.servers.find((s) => s.info.id === space.server) : undefined;
  const name = space ? (entry?.workspaces?.find((w) => w.id === space.workspace)?.name ?? "") : connection.label;
  const kind = space ? t.workspaceKind(entry?.info.label ?? "") : t.spaceKind;

  return (
    <>
      <button
        ref={button}
        type="button"
        className="ws-home"
        aria-label={space ? t.switcher.workspaceLabel(name, entry?.info.label ?? "") : t.switcher.label(name)}
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        aria-keyshortcuts={homeKeys?.aria}
        {...tip(t.switcher.tip)}
        onClick={() => void open()}
      >
        <Mark size={24} />
        <span className="ws-text">
          <span className="ws-space" title={space ? entry?.info.url : connection.root}>
            {name}
          </span>{" "}
          <span className="ws-kind">{kind}</span>
        </span>
        <svg className="ws-caret" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
          <path d="M5 6.5L8 3.5l3 3M5 9.5l3 3 3-3" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {menu && (
        <ContextMenu
          label={t.switcher.menu}
          className="space-menu"
          at={menu.at}
          width={menu.width}
          find={t.switcher.find}
          tabMovesOn
          items={items(menu.recent)}
          onClose={(restore) => {
            setMenu(null);
            if (restore) button.current?.focus();
          }}
        />
      )}
      {picker.error && (
        <p role="alert" className="tree-note tree-error">
          {picker.error}
        </p>
      )}
      {picker.dialog}
    </>
  );
}
