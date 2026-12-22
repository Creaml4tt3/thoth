/**
 * Home's "New page in [place]" (spec 5.5, owner 2026-12-08), between the greeting and Recent. The place is this
 * Private Space, or a workspace of a connected server where the person can write. Here: a Blank page, Today's page and
 * the first two templates as cards, and "All templates…". A card makes the page the tree's usual way (New page, then
 * its rename) and a template fills it once the name is set (`requestNewPage({ use })`). A workspace says who will see
 * the page before anything is made and offers Blank only: templates in workspaces come after 0.15.0 (ADR-0060). Its
 * page is made the way the palette's "New page in <workspace>" makes it. One click makes one page: the second click of
 * a double click is ignored, and a workspace page still being made ignores another.
 */
import { useId, useRef, useState, useSyncExternalStore } from "react";
import { roleCan } from "@thoth/workspace-protocol";
import { ContextMenu, type MenuEntry } from "@thoth/app-ui/order/ContextMenu.tsx";
import { requestNewPage } from "@thoth/app-ui/order/new-folder-request.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { clickOpens } from "@thoth/app-ui/tabs/open-keys.ts";
import { once } from "@thoth/app-ui/ui/guards.ts";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { tipIfClipped } from "@thoth/app-ui/ui/Tooltip.tsx";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { exampleOf } from "./examples.ts";
import { starterOf } from "./TemplatePreview.tsx";
import { idOf, useTemplateList } from "./TemplateRow.tsx";

/** How many templates get a card; the rest are behind "All templates…". */
const TEMPLATES_SHOWN = 2;

/** The Today card (ADR-0050): today's date in the reader's language, and whether today's page exists yet. */
export interface HomeToday {
  date: string;
  exists: boolean;
  /** Set when the last try to make the page failed. */
  error?: string | null;
  open(options: { newTab: boolean }): void;
}

interface WorkspacePlace {
  server: string;
  serverName: string;
  workspace: string;
  name: string;
  members: number;
  writable: boolean;
}

export function NewPageIn({ today, newWorkspacePage }: { today?: HomeToday; newWorkspacePage(server: string, workspace: string): Promise<void> }) {
  const strings = useStrings();
  const n = useDesktopStrings().newPage;
  const { connection, servers } = useSession();
  const directory = useSyncExternalStore(servers.subscribe, servers.getState);
  const { items } = useTemplateList();
  const headingId = useId();
  const placeButton = useRef<HTMLButtonElement>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [chosen, setChosen] = useState<{ server: string; workspace: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const making = useRef(false);

  // The workspaces of the servers the app is connected to (as the space switcher lists them).
  const workspaces: WorkspacePlace[] = directory.servers.flatMap((entry) =>
    (entry.workspaces ?? []).map((w) => ({ server: entry.info.id, serverName: entry.info.label, workspace: w.id, name: w.name, members: w.memberCount, writable: roleCan(w.role, "write") })),
  );
  // A chosen workspace that went (signed out, removed, made read-only) puts the place back to this Private Space.
  const place = (chosen && workspaces.find((w) => w.writable && w.server === chosen.server && w.workspace === chosen.workspace)) || null;

  const choose = (next: { server: string; workspace: string } | null) => {
    setChosen(next);
    setError(null);
  };
  const blank = () => {
    if (!place) return requestNewPage();
    if (making.current) return;
    making.current = true;
    setError(null);
    void newWorkspacePage(place.server, place.workspace)
      .catch((failure: unknown) => setError(n.failed(failure instanceof Error ? failure.message : String(failure))))
      .finally(() => void (making.current = false));
  };

  const templates = (items ?? []).slice(0, TEMPLATES_SHOWN).map((item) => {
    const id = idOf(item);
    const starter = starterOf(id);
    return { id, name: item.name, line: starter ? exampleOf(starter.id, strings.lang).goodFor : n.yourTemplate };
  });

  const entries: MenuEntry[] = [
    { id: "here", label: connection.label, sub: n.thisSpace, checked: place === null, onSelect: () => choose(null) },
    ...directory.servers
      .filter((entry) => (entry.workspaces ?? []).length > 0)
      .map(
        (entry): MenuEntry => ({
          id: `server:${entry.info.id}`,
          label: entry.info.label,
          separator: true,
          items: workspaces
            .filter((w) => w.server === entry.info.id)
            .map((w) => ({
              id: `ws:${w.server}:${w.workspace}`,
              label: w.name,
              sub: w.writable ? n.people(w.members) : n.readOnly,
              checked: place?.server === w.server && place.workspace === w.workspace,
              disabled: !w.writable,
              onSelect: () => choose({ server: w.server, workspace: w.workspace }),
            })),
        }),
      ),
  ];

  return (
    <div className="home-section home-start">
      <div className="home-where">
        <h2 id={headingId}>{n.heading}</h2>
        <button
          ref={placeButton}
          type="button"
          className="home-place"
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={() => {
            const r = placeButton.current!.getBoundingClientRect();
            setMenu({ x: r.left, y: r.bottom + 4 });
          }}
        >
          <span className="home-dot" data-shared={place ? "" : undefined} aria-hidden="true" />
          <span className="home-place-name">{place ? place.name : connection.label}</span>
          <span className="home-place-kind">{place ? place.serverName : n.privateSpace}</span>
          <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
            <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      </div>
      {place && (
        <p className="home-shared" role="status">
          <Icon name="people" size={14} />
          {n.sharedWith(place.name, place.serverName, n.people(place.members))}
        </p>
      )}
      <div className="home-cards" role="group" aria-labelledby={headingId}>
        <button type="button" className="home-card" data-blank="" {...tipIfClipped(n.blankLine)} onClick={once(blank)}>
          <Icon name="page-plus" size={18} />
          <span className="home-card-name">{n.blank}</span>
          <span className="home-card-line">{n.blankLine}</span>
        </button>
        {!place && today && (
          <button type="button" className="home-card" onClick={once((event) => today.open({ newTab: clickOpens(event)?.newTab === true }))}>
            <Icon name="calendar" size={18} />
            <span className="home-card-name">{today.exists ? strings.home.openToday : strings.home.startToday}</span>
            <span className="home-card-line">{today.date}</span>
          </button>
        )}
        {!place &&
          templates.map((card) => (
            <button key={card.id} type="button" className="home-card" {...tipIfClipped(card.line)} onClick={once(() => requestNewPage({ use: card.id }))}>
              <Icon name="page" size={18} />
              <span className="home-card-name">{card.name}</span>
              <span className="home-card-line">{card.line}</span>
            </button>
          ))}
      </div>
      {place ? (
        <p className="home-empty">{n.noTemplatesYet}</p>
      ) : (
        <button type="button" className="home-link home-all" aria-haspopup="dialog" onClick={once(() => requestNewPage({ template: true }))}>
          {n.all}
        </button>
      )}
      {(error || (!place && today?.error)) && (
        <p className="home-empty" role="alert">
          {error ?? strings.home.todayFailed(today!.error!)}
        </p>
      )}
      {menu && (
        <ContextMenu
          label={n.heading}
          at={menu}
          items={entries}
          onClose={(restore) => {
            setMenu(null);
            if (restore) placeButton.current?.focus();
          }}
        />
      )}
    </div>
  );
}
