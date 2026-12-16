/**
 * The Tasks view (0.18.0, spec 5.3): every open checkbox of the Private Space, from the index, in four groups by due
 * date (Overdue, Today, Upcoming, No date). Templates and the recorded memory folder are left out. A row opens its page
 * with the caret on the task. The day changes at local midnight, and the groups move over by themselves.
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { TaskDue, TaskRow } from "@thoth/local-store";
import { requestCaretAt } from "@thoth/app-ui/editor/caret-request.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { clickOpens, isMiddleClick, isOpenInNewTabKey } from "@thoth/app-ui/tabs/open-keys.ts";
import { TEMPLATES_FOLDER } from "@thoth/app-ui/templates/folder.ts";
import { localDay } from "@thoth/app-ui/timeline/timeline.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { msToMidnight } from "./today.ts";
import "./tasks.css";

type Group = Exclude<TaskDue, "all">;
const GROUPS: readonly Group[] = ["overdue", "today", "upcoming", "none"];
/** Rows per group before "Show more" (spec 5.3: keeps a 10k-page Space fast). */
export const PAGE_ROWS = 200;
const FILTER_MS = 150;

interface Loaded {
  groups: Record<Group, { rows: TaskRow[]; total: number }>;
  open: number;
  done: number;
}

const rowKey = (row: TaskRow) => `${row.path}\n${row.check}`;

/** "folder / title", with the heading after a › when there is one that is not just the title again (the page's H1). */
function whereOf(row: TaskRow): string {
  const folders = row.path.split("/").slice(0, -1);
  const heading = row.heading && row.heading.toLowerCase() !== row.title.toLowerCase() ? ` › ${row.heading}` : "";
  return [...folders, row.title].join(" / ") + heading;
}

/** "Dec 10" in the UI language, with the year when it is not this year's. */
function shortDate(day: string, today: string, lang: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  date.setFullYear(y);
  return new Intl.DateTimeFormat(lang, { month: "short", day: "numeric", ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }) }).format(date);
}

export function TasksView() {
  const { platform, vault, connection, revision, openPage } = useSession();
  const t = useDesktopStrings().tasks;
  const { lang } = useStrings();
  // The clock is read again at each local midnight (plus a second, so the new day has begun everywhere).
  const [clock, setClock] = useState(() => Date.now());
  const today = localDay(clock);
  useEffect(() => {
    const timer = setTimeout(() => setClock(Date.now()), msToMidnight(new Date()) + 1000);
    return () => clearTimeout(timer);
  }, [clock]);

  // undefined while settings load; null when no memory folder is recorded (spec: then nothing more is left out).
  const [memory, setMemory] = useState<string | null | undefined>(platform.connectedApps ? undefined : null);
  useEffect(() => {
    let live = true;
    void platform.connectedApps
      ?.settings()
      .then((s) => s.memoryFolders?.[connection.root] ?? null)
      .catch(() => null)
      .then((folder) => live && setMemory(folder));
    return () => {
      live = false;
    };
  }, [platform, connection.root]);

  const [filter, setFilter] = useState("");
  const [words, setWords] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setWords(filter.trim()), FILTER_MS);
    return () => clearTimeout(timer);
  }, [filter]);

  const [pages, setPages] = useState<Record<Group, number>>({ overdue: 1, today: 1, upcoming: 1, none: 1 });
  const [data, setData] = useState<Loaded | null>(null);
  useEffect(() => {
    if (memory === undefined) return;
    let live = true;
    const query = { today, words, exclude: memory === null ? [TEMPLATES_FOLDER] : [TEMPLATES_FOLDER, memory] };
    void Promise.all([Promise.all(GROUPS.map((due) => vault.listTasks({ ...query, due, limit: PAGE_ROWS * pages[due] }))), vault.taskCounts(query)])
      .then(([lists, counts]) => {
        if (!live) return;
        const groups = Object.fromEntries(GROUPS.map((g, i) => [g, lists[i]!])) as Loaded["groups"];
        setData({ groups, open: counts.overdue + counts.today + counts.upcoming + counts.none, done: counts.done });
      })
      .catch(() => undefined); // a closed index while the window goes; the next revision reads again
    return () => {
      live = false;
    };
  }, [vault, revision, today, words, memory, pages]);

  // One row is the list's Tab stop (roving tabindex): the last one focused, else the first.
  const [focused, setFocused] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const shownRows = data ? GROUPS.flatMap((g) => data.groups[g].rows) : [];
  const stop = shownRows.some((r) => rowKey(r) === focused) ? focused : shownRows[0] ? rowKey(shownRows[0]) : null;

  const open = (row: TaskRow, newTab: boolean) => {
    requestCaretAt(row.path, row.check);
    openPage(row.path, newTab ? { newTab: true } : undefined);
  };
  const clickOpen = (row: TaskRow) => ({
    onClick: (event: MouseEvent) => open(row, clickOpens(event)?.newTab === true),
    onMouseDown: (event: MouseEvent) => {
      if (event.button === 1) event.preventDefault(); // no auto-scroll cursor
    },
    onAuxClick: (event: MouseEvent) => {
      if (!isMiddleClick(event)) return;
      event.preventDefault();
      open(row, true);
    },
  });

  const onRowKey = (row: TaskRow) => (event: KeyboardEvent<HTMLLIElement>) => {
    if (event.target !== event.currentTarget || event.nativeEvent.isComposing) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const rows = [...(listRef.current?.querySelectorAll<HTMLElement>(".tasks-row") ?? [])];
      rows[rows.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    } else if (event.key === "Enter") {
      event.preventDefault();
      open(row, isOpenInNewTabKey(event));
    }
  };

  const body = () => {
    if (data === null) return null;
    if (data.open === 0) {
      if (words !== "") return <p className="home-empty">{t.noMatch}</p>;
      if (data.done > 0) return <p className="home-empty">{t.allDone}</p>;
      return (
        <p className="home-empty">
          {t.empty.before}
          <code>{t.empty.code}</code>
          {t.empty.after}
        </p>
      );
    }
    return GROUPS.map((g) => {
      const { rows, total } = data.groups[g];
      if (total === 0) return null;
      return (
        <section key={g} className="home-section tasks-group" data-group={g}>
          <h2 className={g === "overdue" ? "tasks-danger" : undefined}>
            {t.groups[g]} <span className="tasks-count">{total.toLocaleString()}</span>
          </h2>
          <ul className="tasks-list" aria-label={t.groupLabel(t.groups[g], total)}>
            {rows.map((row) => {
              const key = rowKey(row);
              return (
                <li key={key} className="tasks-row" tabIndex={key === stop ? 0 : -1} onFocus={() => setFocused(key)} onKeyDown={onRowKey(row)}>
                  <span className="tasks-box" aria-hidden="true" />
                  <button type="button" tabIndex={-1} className={g === "overdue" ? "tasks-text tasks-danger" : "tasks-text"} {...clickOpen(row)}>
                    {row.text}
                  </button>
                  {row.due === null ? (
                    <span className="tasks-chip tasks-add">{t.addDate}</span>
                  ) : (
                    <span className={row.due === today ? "tasks-chip tasks-chip-today" : "tasks-chip"}>
                      <span aria-hidden="true">📅 </span>
                      {row.due === today ? t.todayChip : shortDate(row.due, today, lang)}
                    </span>
                  )}
                  {row.repeats && <span className="tasks-repeats">{t.repeats}</span>}
                  <button type="button" tabIndex={-1} className="tasks-page" {...clickOpen(row)}>
                    {whereOf(row)}
                  </button>
                </li>
              );
            })}
          </ul>
          {rows.length < total && (
            <button type="button" className="link-button tasks-more" onClick={() => setPages((p) => ({ ...p, [g]: p[g] + 1 }))}>
              {t.showMore}
            </button>
          )}
        </section>
      );
    });
  };

  return (
    <div className="home tasks" data-testid="tasks">
      <div className="home-inner">
        <header className="home-head tasks-head">
          <h1>{t.title}</h1>
          {data && data.open > 0 && <p>{t.open(data.open)}</p>}
        </header>
        <input type="search" className="input tasks-filter" aria-label={t.filter} placeholder={t.filter} value={filter} onChange={(event) => setFilter(event.target.value)} />
        <div className="tasks-groups" ref={listRef}>
          {body()}
        </div>
      </div>
    </div>
  );
}
