/**
 * Home (ADR-0029, spec 5.5, re-laid out with the owner 2026-12-08): one 640 px column in three parts, in the order people
 * use them. A greeting with tonight's Moon, and Timeline as a quiet link; what starts a page (`start`, the desktop's
 * "New page in"); then Recent and Favorites side by side, Favorites only when it has pages. A new tab shows it too, so a
 * new tab is never empty. Each row is a plain button: a click or Enter opens the page in this tab;
 * Cmd/Ctrl+click, a middle-click or Cmd/Ctrl+Enter opens it in a new tab (`open-keys.ts`, as the trees do). The parts
 * are headings and lists, not landmarks: the sidebar's Favorites is the region of that name.
 */
import { type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useStrings } from "../strings/index.ts";
import { clickOpens, isMiddleClick, isOpenInNewTabKey } from "../tabs/open-keys.ts";
import { localDay, timeLabel } from "../timeline/timeline.ts";
import { Icon } from "../ui/Icon.tsx";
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
  return (
    <ul className="home-list" aria-label={label} data-timed={now ? "" : undefined}>
      {rows.map((row) => {
        // Where it is, in quiet text: the space only when it isn't this Private Space, then its folder.
        const where = [row.local ? "" : row.space, row.folder ?? ""].filter(Boolean).join(" · ");
        return (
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
              <span className="home-row-main">
                <span className="home-row-title" {...tipIfClipped(row.title)}>
                  {row.title}
                </span>
                {where && <span className="home-row-meta">{where}</span>}
              </span>
              {/* After the title, so a row's name starts with it; the grid shows it first. */}
              {now && (
                <time className="home-time" dateTime={row.at ? new Date(row.at).toISOString() : undefined}>
                  {row.at ? whenLabel(row.at, now, strings.lang, strings.timeline.yesterday) : ""}
                </time>
              )}
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Tonight's Moon, drawn and named (spec 5.5). */
function Tonight({ now }: { now: Date }) {
  const t = useStrings().home;
  const age = moonAge(now);
  return (
    <p className="home-tonight">
      <svg className="home-moon" viewBox="0 0 14 14" aria-hidden="true">
        <circle className="home-moon-dark" cx="7" cy="7" r="6" />
        <path className="home-moon-lit" d={moonPath(age)} />
      </svg>
      {t.tonight(t.moonPhases[moonPhase(age)])}
    </p>
  );
}

/** Good morning until noon, good afternoon until six, then good evening, by the local clock. */
export const greetingAt = (hour: number): "morning" | "afternoon" | "evening" => (hour < 12 ? "morning" : hour < 18 ? "afternoon" : "evening");

/**
 * `now` is the local date for the Moon and the recent rows' times; the desktop renews it at midnight. The greeting
 * reads the clock (`clock`, for tests) on each render. `start` is what begins a page, between the greeting and Recent.
 */
export function HomeView({
  recent,
  favorites,
  start,
  onTimeline,
  now = new Date(),
  clock = () => new Date(),
}: {
  recent: readonly HomeRow[];
  favorites: readonly HomeRow[];
  start?: ReactNode;
  onTimeline?: () => void;
  now?: Date;
  clock?: () => Date;
}) {
  const t = useStrings().home;
  return (
    <div className="home home-view" data-testid="home">
      <div className="home-inner">
        <header className="home-head">
          <div className="home-hello">
            <h1 tabIndex={-1}>{t.greeting[greetingAt(clock().getHours())]}</h1>
            <Tonight now={now} />
          </div>
          {onTimeline && (
            // Timeline (ADR-0051 rule 14): opened from Home too.
            <button type="button" className="home-link" onClick={onTimeline}>
              <Icon name="clock" size={14} />
              {t.timeline}
            </button>
          )}
        </header>
        {start}
        <div className="home-continue" data-two={favorites.length > 0 ? "" : undefined}>
          <div className="home-section">
            <h2>{t.recent}</h2>
            {recent.length > 0 ? <Rows rows={recent} label={t.recent} now={now} /> : <p className="home-empty">{t.recentEmpty}</p>}
          </div>
          {favorites.length > 0 && (
            <div className="home-section home-favorites">
              <h2>{t.favorites}</h2>
              <Rows rows={favorites} label={t.favorites} />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
