/**
 * Mock-up only (`pnpm proto`): a new tab, re-laid out (owner 2026-12-08: "very crowded"). One column, one heading
 * level, three parts in the order people use them:
 *
 *   1. A greeting and tonight's moon, with Timeline as a quiet link (was: the big mark, greeting, lead and link).
 *   2. Start: "New page in [place ▾]", then Blank, Today's page and two templates as cards, and "All templates…".
 *      Today's card replaces the old Today section, and its "Uses Templates/Daily.md" note goes (it is in Settings).
 *   3. Continue: Recent and Favorites side by side; Favorites shows only when it has pages (no empty-state line).
 *
 * The place is this Private Space by default. The others are made up (fake-spaces.ts): choosing one shows who would see
 * the page, and a workspace offers only Blank (templates in workspaces come after 0.15.0, ADR-0060). Making a page in
 * a made-up place only says what the app would do.
 */
import { useRef, useState, type MouseEvent } from "react";
import type { HomeRow, HomeToday } from "@thoth/app-ui/home/HomeView.tsx";
import { requestNewPage } from "@thoth/app-ui/order/new-folder-request.ts";
import { ContextMenu, type MenuItem } from "@thoth/app-ui/order/ContextMenu.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { clickOpens } from "@thoth/app-ui/tabs/open-keys.ts";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { useSession } from "../../../app/context.ts";
import { MoonDisc, moonPhase } from "../../onboarding/proto/moon.tsx";
import { STARTERS } from "../starters.ts";
import { idOf, useTemplateList } from "../TemplateRow.tsx";
import { exampleOf } from "./examples.ts";
import { FAKE_PRIVATE, FAKE_SERVERS, type Place } from "./fake-spaces.ts";
import { newTabStrings } from "./newtab-strings.ts";
import { protoStrings } from "./strings.ts";
import "./templates-proto.css";

const TEMPLATES_SHOWN = 2;
const RECENT_SHOWN = 6;

export function ProtoNewTab({ recent, favorites, today, onTimeline }: { recent: readonly HomeRow[]; favorites: readonly HomeRow[]; today: HomeToday; onTimeline(): void }) {
  const lang = useStrings().lang;
  const p = protoStrings(lang);
  const n = newTabStrings(lang);
  const { connection } = useSession();
  const { items } = useTemplateList();
  const here: Place = { kind: "here", id: "here", name: connection.label, detail: n.privateSpace };
  const [place, setPlace] = useState<Place>(here);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const placeButton = useRef<HTMLButtonElement>(null);
  const shared = place.kind === "workspace";
  const fake = place.kind !== "here";

  // One double click makes one page.
  const once = (event: MouseEvent, act: () => void) => event.detail <= 1 && act();
  const make = (use?: string) => {
    if (fake) return void toast(n.wouldMake(place.name), { kind: "info", id: "proto-place" });
    requestNewPage(use ? { use } : {});
  };

  const templates = (items ?? []).slice(0, TEMPLATES_SHOWN).map((item) => {
    const starter = item.kind === "starter" ? item.starter : STARTERS.find((s) => s.file.en === item.name || s.file.th === item.name || s.name[lang] === item.name);
    return { id: idOf(item), name: item.name, line: starter ? exampleOf(starter.id, lang).goodFor : p.yourTemplate };
  });

  const menuItems: MenuItem[] = [
    { id: here.id, label: `${here.name} · ${n.thisSpace}`, checked: place.id === here.id, onSelect: () => setPlace(here) },
    ...FAKE_PRIVATE.map((f, i): MenuItem => ({ id: f.id, label: f.name, hint: n.privateSpace, checked: place.id === f.id, ...(i === 0 ? {} : {}), onSelect: () => setPlace(f) })),
    ...FAKE_SERVERS.flatMap((s) =>
      s.workspaces.map((w, i): MenuItem => ({ id: w.id, label: w.name, hint: s.name, checked: place.id === w.id, ...(i === 0 ? { separator: true } : {}), onSelect: () => setPlace(w) })),
    ),
  ];

  const hour = new Date().getHours();
  const greeting = hour < 12 ? n.morning : hour < 18 ? n.afternoon : n.evening;
  const phase = moonPhase();

  return (
    <div className="ntab" data-testid="home">
      <div className="ntab-inner">
        <header className="ntab-head">
          <div>
            <h1 className="ntab-hello">{greeting}</h1>
            <p className="ntab-moon">
              <MoonDisc className="ntab-moon-disc" phase={phase} size={14} />
              {n.tonight(n.phaseName(phase))}
            </p>
          </div>
          <button type="button" className="ntab-link" onClick={onTimeline}>
            <Icon name="clock" size={14} />
            {n.timeline}
          </button>
        </header>

        <section className="ntab-section" aria-labelledby="ntab-start">
          <div className="ntab-where">
            <h2 id="ntab-start" className="ntab-h2">
              {n.newPageIn}
            </h2>
            <button
              ref={placeButton}
              type="button"
              className="ntab-place"
              aria-haspopup="menu"
              aria-expanded={menu !== null}
              onClick={() => {
                const r = placeButton.current!.getBoundingClientRect();
                setMenu({ x: r.left, y: r.bottom + 4 });
              }}
            >
              <span className={`ntab-dot${shared ? " ntab-dot-shared" : ""}`} aria-hidden="true" />
              <span className="ntab-place-name">{place.name}</span>
              <span className="ntab-place-kind">{place.kind === "workspace" ? place.server : n.privateSpace}</span>
              <svg className="ntab-chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          </div>
          {shared && (
            <p className="ntab-shared" role="status">
              <Icon name="people" size={14} />
              {n.sharedWith(place.server, place.detail)}
            </p>
          )}
          <div className="ntab-cards">
            <button type="button" className="ntab-card ntab-card-blank" onClick={(e) => once(e, () => make())}>
              <Icon name="page-plus" size={18} />
              <span className="ntab-card-name">{p.blank_}</span>
              <span className="ntab-card-line">{p.blankLine}</span>
            </button>
            {!shared && (
              <button type="button" className="ntab-card" onClick={(e) => once(e, () => (fake ? make() : today.open({ newTab: clickOpens(e)?.newTab === true })))}>
                <Icon name="calendar" size={18} />
                <span className="ntab-card-name">{today.exists ? n.openToday : n.startToday}</span>
                <span className="ntab-card-line">{today.date}</span>
              </button>
            )}
            {!shared &&
              templates.map((c) => (
                <button key={c.id} type="button" className="ntab-card" onClick={(e) => once(e, () => make(c.id))}>
                  <Icon name="page" size={18} />
                  <span className="ntab-card-name">{c.name}</span>
                  <span className="ntab-card-line">{c.line}</span>
                </button>
              ))}
          </div>
          {shared ? (
            <p className="ntab-note">{n.noTemplatesYet}</p>
          ) : (
            <button type="button" className="ntab-link ntab-all" aria-haspopup="dialog" onClick={(e) => once(e, () => (fake ? make() : requestNewPage({ template: true })))}>
              {p.allTemplates}
            </button>
          )}
          {today.error && (
            <p className="ntab-note" role="alert">
              {today.error}
            </p>
          )}
        </section>

        <div className={`ntab-continue${favorites.length > 0 ? " ntab-two" : ""}`}>
          <section className="ntab-section" aria-labelledby="ntab-recent">
            <h2 id="ntab-recent" className="ntab-h2">
              {n.recent}
            </h2>
            {recent.length > 0 ? <Rows rows={recent.slice(0, RECENT_SHOWN)} /> : <p className="ntab-note">{n.recentEmpty}</p>}
          </section>
          {favorites.length > 0 && (
            <section className="ntab-section" aria-labelledby="ntab-fav">
              <h2 id="ntab-fav" className="ntab-h2">
                {n.favorites}
              </h2>
              <Rows rows={favorites} />
            </section>
          )}
        </div>
      </div>
      {menu && (
        <ContextMenu
          label={n.newPageIn}
          at={menu}
          items={menuItems}
          onClose={(restore) => {
            setMenu(null);
            if (restore) placeButton.current?.focus();
          }}
        />
      )}
    </div>
  );
}

/** A page row: its title, and where it is in quiet text (the space only when it isn't this Private Space). */
function Rows({ rows }: { rows: readonly HomeRow[] }) {
  return (
    <ul className="ntab-list">
      {rows.map((row) => (
        <li key={row.id}>
          <button type="button" className="ntab-row" data-unavailable={row.unavailable || undefined} onClick={(e) => row.open({ newTab: clickOpens(e)?.newTab === true })}>
            <span className="ntab-row-title">{row.title}</span>
            <span className="ntab-row-where">{[row.local ? "" : row.space, row.folder ?? ""].filter(Boolean).join(" · ")}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}
