import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from "react";
import type { Platform } from "@thoth/platform";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { tipIfClipped } from "@thoth/app-ui/ui/Tooltip.tsx";
import { ServerDirectory } from "@thoth/app-ui/workspace/directory.ts";
import type { StarterServer } from "@thoth/app-ui/workspace/starter.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { currentOs, displayPath } from "../settings/path.ts";
import { serverState } from "../shell/SpaceSwitcher.tsx";
import { ConnectServer } from "../servers/ConnectServer.tsx";
import { moonAge } from "@thoth/app-ui/home/moon.ts";
import { MoonDisc } from "./MoonDisc.tsx";
import ibisWalk from "./art/ibis-walk.webp";
import { dragRegion } from "../../platform/window-glass.ts";

export interface WorkspaceChoice {
  server: string;
  workspace: string;
}

interface Props {
  platform: Platform;
  busy: boolean;
  /** Why the last open failed, or the folder picker's error. */
  shown: string | null;
  /** The recent Private Spaces, the one just left first. */
  listed: readonly string[];
  left: string | null;
  starter: StarterServer | null;
  onOpen(root: string, workspace?: WorkspaceChoice): void;
  onPick(): void;
}

const leaf = (path: string): string => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Arrow keys, Home and End move between the rows (the action buttons included), in the order they are drawn. */
function moveFocus(event: KeyboardEvent<HTMLElement>) {
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step === undefined && event.key !== "Home" && event.key !== "End") return;
  const rows = [...event.currentTarget.querySelectorAll<HTMLButtonElement>("[data-row]:not(:disabled)")];
  const at = rows.indexOf(event.target as HTMLButtonElement);
  if (at < 0) return;
  event.preventDefault();
  const next = event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : Math.min(rows.length - 1, Math.max(0, at + step!));
  rows[next]?.focus();
}

/**
 * Where to next? (0.15.0): the space switcher's places as a page, after leaving a Private Space or at a launch with
 * recent ones and none open. On this computer (the space just left first), each server known to the host with its
 * state and workspaces, then New Private Space, Open a folder and Connect to a server. The walking ibis faces the list.
 *
 * The servers come from a directory of this screen's own (no Private Space is open, so there is no session's): it
 * lists them and their workspaces and never polls. Choosing a workspace opens the first Private Space listed and shows
 * the workspace in its sidebar, as the switcher does inside one. Connect uses Settings › Servers' steps (ConnectServer).
 */
/**
 * A double click's second click (detail 2) is not a second open. Busy alone cannot stop it: an open that fails at once
 * has turned busy off again before the second click lands. Keys (detail 0) always count.
 */
const firstClick = (e: MouseEvent) => e.detail < 2;

export function WhereNext({ platform, busy, shown, listed, left, starter, onOpen, onPick }: Props) {
  const d = useDesktopStrings();
  const t = d.onboarding;
  const w = t.whereNext;
  const s = d.shell.switcher;
  const ids = useId();
  const places = useRef<HTMLDivElement>(null);
  const servers = useMemo(() => new ServerDirectory(platform.servers, { pollMs: 0 }), [platform]);
  useEffect(() => {
    void servers.start();
    return () => servers.dispose();
  }, [servers]);
  const directory = useSyncExternalStore(servers.subscribe, servers.getState);
  const [connect, setConnect] = useState<{ server: string | null } | null>(null);
  const closeConnect = useCallback(() => setConnect(null), []);

  // Back from a Private Space: focus was on a control that is gone; it starts on the space just left.
  useEffect(() => {
    if (left !== null) places.current?.querySelector<HTMLButtonElement>("[data-row]")?.focus();
  }, [left]);

  const age = useMemo(() => moonAge(new Date()), []);
  const host = listed[0]!;

  return (
    <main className="onboarding onboarding-first onboarding-next" {...dragRegion()}>
      <div className="onboarding-panel first-panel">
        <div className="first-copy">
          <p className="first-brand">
            <Mark size={20} /> Thoth
          </p>
          <h1 className="first-title next-title">{w.title}</h1>
          <p className="first-lede">{w.lede}</p>
          {shown && (
            <p role="alert" className="alert alert-danger first-alert">
              {shown}
            </p>
          )}
          <div className="next-places" ref={places} onKeyDown={moveFocus} aria-busy={busy || undefined}>
            <section aria-labelledby={`${ids}-here`} className="recent">
              <h2 id={`${ids}-here`} className="label recent-label">
                {currentOs() === "mac" ? s.onThisMac : s.onThisComputer}
              </h2>
              <ul>
                {listed.map((root) => (
                  <li key={root}>
                    <button type="button" className="recent-item" data-row disabled={busy} onClick={(e) => firstClick(e) && onOpen(root)} title={root} {...tipIfClipped(root)}>
                      <Icon name="folder" size={16} />
                      <span className="recent-text">
                        <b>{leaf(root)}</b> <span>{displayPath(root, 64)}</span>
                      </span>
                      {root === left && (
                        <>
                          {" "}
                          <span className="next-badge">{w.justLeft}</span>
                        </>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            </section>
            {directory.servers.map((entry) => {
              const state = serverState(entry, s);
              return (
                <section key={entry.info.id} aria-label={w.server(entry.info.label, state.note)} className="recent">
                  <h2 className="label recent-label next-server">
                    <span className="next-server-name">{entry.info.label}</span>{" "}
                    <span className="next-state">
                      <span className="next-dot" data-live={state.live ? "" : undefined} />
                      {state.note}
                    </span>
                  </h2>
                  {(entry.workspaces !== null || entry.info.auth === "signed-out") && (
                    <ul>
                      {(entry.workspaces ?? []).map((ws, i) => (
                        <li key={ws.id}>
                          <button type="button" className="recent-item" data-row disabled={busy} onClick={(e) => firstClick(e) && onOpen(host, { server: entry.info.id, workspace: ws.id })}>
                            <Icon name="people" size={16} />
                            <span className="recent-text">
                              <b>{ws.name}</b> <span>{s.members(ws.memberCount)}</span>
                            </span>
                          </button>
                        </li>
                      ))}
                      {entry.info.auth === "signed-out" && (
                        <li>
                          <button type="button" className="recent-item" data-row disabled={busy} onClick={() => setConnect({ server: entry.info.id })}>
                            <Icon name="plug" size={16} />
                            <span className="recent-text">
                              <b>{w.signIn(entry.info.label)}</b>
                            </span>
                          </button>
                        </li>
                      )}
                    </ul>
                  )}
                </section>
              );
            })}
            <div className="next-actions">
              <Button variant="primary" data-row disabled={busy} onClick={onPick}>
                <Icon name="folder-plus" size={16} />
                {busy ? t.opening : w.newSpace}
              </Button>
              <Button variant="quiet" data-row disabled={busy} onClick={onPick}>
                <Icon name="folder" size={16} />
                {w.openFolder}
              </Button>
              <Button variant="quiet" data-row disabled={busy} onClick={() => setConnect({ server: null })}>
                <Icon name="server" size={16} />
                {s.connect}
              </Button>
            </div>
          </div>
        </div>
        <div className="first-stage" aria-hidden="true">
          <MoonDisc className="first-moon" age={age} />
          {/* The ibis walks toward the list with a page in its hands, on to the next place. */}
          <img className="first-ibis next-ibis" src={ibisWalk} alt="" width={533} height={720} />
        </div>
      </div>
      {connect && <ConnectServer directory={servers} starter={starter} server={connect.server} onClose={closeConnect} />}
    </main>
  );
}
