/**
 * Home (ADR-0029, spec 5.5): one quiet column. A crumb line with tonight's Moon, a short greeting, the Today card, the
 * pages opened last ("Recent", each with when it was opened) and every favorite. A new tab shows it too, so a new tab
 * is never empty. Each row is a plain button: a click or Enter opens the page in this tab;
 * Cmd/Ctrl+click, a middle-click or Cmd/Ctrl+Enter opens it in a new tab (`open-keys.ts`, as the trees do). The parts
 * are headings and lists, not landmarks: the sidebar's Favorites is the region of that name.
 */
import { type KeyboardEvent, type MouseEvent } from "react";
import { PageIcon } from "../order/icons.tsx";
import { useStrings } from "../strings/index.ts";
import { clickOpens, isMiddleClick, isOpenInNewTabKey } from "../tabs/open-keys.ts";
import { localDay, timeLabel } from "../timeline/timeline.ts";
import { tipIfClipped } from "../ui/Tooltip.tsx";
import { moonAge, moonPath, moonPhase } from "./moon.ts";

export interface HomeRow {
  /** Unique in its list. */
  id: string;
  title: string;
  /** Its space: "Local", or the workspace's name. */
  space: string;
  /** A Private Space page: its badge is the Private Space's colour, else a workspace's. */
  local?: boolean;
  /** The folder it is in; absent at the top level. */
  folder?: string;
  /** Can't be checked now (signed out, still loading). */
  unavailable?: boolean;
  /** When it was opened (ms since the epoch): a recent row shows it in its time column. */
  at?: number;
  open(options: { newTab: boolean }): void;
}

/** When a recent page was opened: the time today, "Yesterday", or a short date. */
function whenLabel(at: number, now: Date, lang: string, yesterday: string): string {
  const day = localDay(at);
  if (day === localDay(now.getTime())) return timeLabel(at, lang);
  if (day === localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1).getTime())) return yesterday;
  return new Intl.DateTimeFormat(lang, { day: "numeric", month: "short" }).format(new Date(at));
}

function Rows({ rows, label, now }: { rows: readonly HomeRow[]; label: string; now?: Date }) {
  const strings = useStrings();
  const t = strings.home;
  return (
    <ul className="home-list" aria-label={label} data-timed={now ? "" : undefined}>
      {rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            className="home-row"
            data-unavailable={row.unavailable || undefined}
            aria-keyshortcuts="Control+Enter Meta+Enter"
            onClick={(event: MouseEvent) => row.open({ newTab: clickOpens(event)?.newTab === true })}
            onMouseDown={(event) => {
              if (event.button === 1) event.preventDefault(); // no auto-scroll cursor
            }}
            onAuxClick={(event) => {
              if (!isMiddleClick(event)) return;
              event.preventDefault();
              row.open({ newTab: true });
            }}
            onKeyDown={(event: KeyboardEvent) => {
              if (!isOpenInNewTabKey(event)) return;
              event.preventDefault();
              row.open({ newTab: true });
            }}
          >
            {!now && <PageIcon />}
            <span className="home-row-main">
              <span className="home-row-title" {...tipIfClipped(row.title)}>
                {row.title}
              </span>
              <span className="home-row-meta">
                <span className={`badge home-badge ${row.local ? "badge-private" : "badge-workspace"}`}>{row.space}</span>
                <span className="home-folder">{row.folder ?? t.topLevel}</span>
              </span>
            </span>
            {/* After the title, so a row's name starts with it; the grid shows it first. */}
            {now && (
              <time className="home-time" dateTime={row.at ? new Date(row.at).toISOString() : undefined}>
                {row.at ? whenLabel(row.at, now, strings.lang, strings.timeline.yesterday) : ""}
              </time>
            )}
          </button>
        </li>
      ))}
    </ul>
  );
}

/** The Today card (ADR-0050): today's date in the reader's language, and whether today's page exists yet. */
export interface HomeToday {
  date: string;
  exists: boolean;
  /** The template today's page starts from (ADR-0051), or null for none. */
  template?: string | null;
  /** Set when the last try to make the page failed. */
  error?: string | null;
  open(options: { newTab: boolean }): void;
}

function TodayCard({ today }: { today: HomeToday }) {
  const t = useStrings().home;
  return (
    <div className="home-section home-today">
      <h2>{t.today}</h2>
      <button
        type="button"
        className="home-row home-today-card"
        aria-describedby="home-today-template"
        aria-keyshortcuts="Control+Enter Meta+Enter"
        onClick={(event: MouseEvent) => today.open({ newTab: clickOpens(event)?.newTab === true })}
        onKeyDown={(event: KeyboardEvent) => {
          if (!isOpenInNewTabKey(event)) return;
          event.preventDefault();
          today.open({ newTab: true });
        }}
      >
        <PageIcon />
        <span className="home-row-main">
          <span className="home-row-title">{today.date}</span>
          <span className="home-row-meta">{today.exists ? t.openToday : t.startToday}</span>
        </span>
      </button>
      <p id="home-today-template" className="muted home-empty">{today.template === null ? t.todayNoTemplate : t.todayTemplate(today.template ?? "Templates/Daily.md")}</p>
      {today.error && (
        <p className="home-empty" role="alert">
          {t.todayFailed(today.error)}
        </p>
      )}
    </div>
  );
}

/** Tonight's Moon, drawn and named (spec 5.5). */
function Tonight({ now }: { now: Date }) {
  const t = useStrings().home;
  const age = moonAge(now);
  return (
    <span className="home-tonight">
      <svg className="home-moon" viewBox="0 0 14 14" aria-hidden="true">
        <circle className="home-moon-dark" cx="7" cy="7" r="6" />
        <path className="home-moon-lit" d={moonPath(age)} />
      </svg>
      {t.tonight(t.moonPhases[moonPhase(age)])}
    </span>
  );
}

/** `now` is the local date for the Moon and the recent rows' times; the desktop renews it at midnight. */
export function HomeView({ recent, favorites, today, onTimeline, now = new Date() }: { recent: readonly HomeRow[]; favorites: readonly HomeRow[]; today?: HomeToday; onTimeline?: () => void; now?: Date }) {
  const t = useStrings().home;
  return (
    <div className="home" data-testid="home">
      <div className="home-inner">
        <header className="home-head">
          <div className="home-crumb">
            <span>{t.title}</span>
            <Tonight now={now} />
          </div>
          <h1>{t.greeting}</h1>
          <p className="muted">{t.lead}</p>
          {onTimeline && (
            // Timeline (ADR-0051 rule 14): opened from Home too.
            <button type="button" className="sec-link home-timeline" onClick={onTimeline}>
              {t.timeline}
            </button>
          )}
        </header>
        {today && <TodayCard today={today} />}
        <div className="home-section">
          <h2>{t.recent}</h2>
          {recent.length > 0 ? <Rows rows={recent} label={t.recent} now={now} /> : <p className="muted home-empty">{t.recentEmpty}</p>}
        </div>
        <div className="home-section home-favorites">
          <h2>{t.favorites}</h2>
          {favorites.length > 0 ? <Rows rows={favorites} label={t.favorites} /> : <p className="muted home-empty">{t.favoritesEmpty}</p>}
        </div>
      </div>
    </div>
  );
}
