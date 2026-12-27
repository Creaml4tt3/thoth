/**
 * The Tasks view (0.18.0, spec 5.3): every open checkbox of the Private Space, from the index, in four groups by due
 * date (Overdue, Today, Upcoming, No date). Templates and the recorded memory folder are left out. A row opens its page
 * with the caret on the task. The day changes at local midnight, and the groups move over by themselves.
 * Space (or the checkbox) ticks a row, with Undo; D (or the chip) sets its date (spec 5.4, `edit.ts`).
 */
import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import type { TaskDue, TaskEdit, TaskRow } from "@thoth/local-store";
import { requestCaretAt } from "@thoth/app-ui/editor/caret-request.ts";
import { usePageHost } from "@thoth/app-ui/editor/host.ts";
import { motionOff } from "@thoth/app-ui/ui/presence.ts";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { clickOpens, isMiddleClick, isOpenInNewTabKey } from "@thoth/app-ui/tabs/open-keys.ts";
import { TEMPLATES_FOLDER } from "@thoth/app-ui/templates/folder.ts";
import { localDay } from "@thoth/app-ui/timeline/timeline.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { DatePicker } from "./DatePicker.tsx";
import { changeTask } from "./edit.ts";
import { msToMidnight } from "./today.ts";
import { useMemoryFolderOf } from "../connected-apps/memory-folder.ts";
import "./tasks.css";

type Group = Exclude<TaskDue, "all">;
const GROUPS: readonly Group[] = ["overdue", "today", "upcoming", "none"];
/** Rows per group before "Show more" (spec 5.3: keeps a 10k-page Space fast). */
export const PAGE_ROWS = 200;
const FILTER_MS = 150;
/** How long a ticked row stays, struck through, before it leaves (matches .tasks-row-ticked in tasks.css). */
const LEAVE_MS = 300;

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
/** Made once per language and kind (this year's dates, or with the year): a list draws hundreds of dates. */
const dateFormats = new Map<string, Intl.DateTimeFormat>();

function shortDate(day: string, today: string, lang: string): string {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  date.setFullYear(y);
  const withYear = day.slice(0, 4) !== today.slice(0, 4);
  const key = `${lang}\n${withYear}`;
  let format = dateFormats.get(key);
  if (!format) dateFormats.set(key, (format = new Intl.DateTimeFormat(lang, { month: "short", day: "numeric", ...(withYear ? { year: "numeric" } : {}) })));
  return format.format(date);
}

export function TasksView() {
  const { platform, vault, connection, revision, refresh, openPage } = useSession();
  const host = usePageHost();
  const t = useDesktopStrings().tasks;
  const { lang } = useStrings();
  // The clock is read again at each local midnight (plus a second, so the new day has begun everywhere).
  const [clock, setClock] = useState(() => Date.now());
  const today = localDay(clock);
  useEffect(() => {
    const timer = setTimeout(() => setClock(Date.now()), msToMidnight(new Date()) + 1000);
    return () => clearTimeout(timer);
  }, [clock]);

  // As the window's Connected apps last read it: undefined until then; null when none is recorded (spec: then nothing
  // more is left out), or when this window has no Connected apps at all.
  const known = useMemoryFolderOf(connection.root);
  const memory = platform.connectedApps ? known : null;

  const [filter, setFilter] = useState("");
  const [words, setWords] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setWords(filter.trim()), FILTER_MS);
    return () => clearTimeout(timer);
  }, [filter]);

  const [pages, setPages] = useState<Record<Group, number>>({ overdue: 1, today: 1, upcoming: 1, none: 1 });
  const [data, setData] = useState<Loaded | null>(null);
  // While a ticked row is struck through, a new list waits (else the row would vanish before its motion).
  const held = useRef<{ until: number; next: Loaded | null }>({ until: 0, next: null });
  const release = () => {
    const next = held.current.next;
    held.current = { until: 0, next: null };
    if (next) setData(next);
  };
  const apply = (next: Loaded) => {
    const wait = held.current.until - Date.now();
    if (wait <= 0) return setData(next);
    held.current.next = next;
    setTimeout(release, wait);
  };
  useEffect(() => {
    if (memory === undefined) return;
    let live = true;
    const query = { today, words, exclude: memory === null ? [TEMPLATES_FOLDER] : [TEMPLATES_FOLDER, memory] };
    void Promise.all([Promise.all(GROUPS.map((due) => vault.listTasks({ ...query, due, limit: PAGE_ROWS * pages[due] }))), vault.taskCounts(query)])
      .then(([lists, counts]) => {
        if (!live) return;
        const groups = Object.fromEntries(GROUPS.map((g, i) => [g, lists[i]!])) as Loaded["groups"];
        apply({ groups, open: counts.overdue + counts.today + counts.upcoming + counts.none, done: counts.done });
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

  const rowEl = (key: string) => [...(listRef.current?.querySelectorAll<HTMLElement>(".tasks-row") ?? [])].find((el) => el.dataset["key"] === key);

  // What came of the last edit, said politely; "Open page" when the page has unsaved edits.
  const [status, setStatus] = useState<{ text: string; open?: TaskRow } | null>(null);
  const refused = (outcome: Exclude<TaskEdit | "unsaved", { hash: string }>, row: TaskRow) =>
    setStatus(outcome === "unsaved" ? { text: t.unsaved, open: row } : { text: outcome === "not-editable" ? t.notEditable : t.changed });
  const ctx = { host, root: connection.root, vault, refresh };

  const [ticked, setTicked] = useState<string | null>(null);
  // Gone from the list: when the task comes back (Undo, or its page), its row is not ticked.
  useEffect(() => {
    if (!shownRows.some((r) => rowKey(r) === ticked)) setTicked(null);
  }, [data]);
  const tick = async (row: TaskRow) => {
    if (row.repeats) {
      // A toast, not the view's status: the page opens in this tab, in place of the view.
      toast(t.repeatHint);
      open(row, false);
      return;
    }
    const at = shownRows.findIndex((r) => rowKey(r) === rowKey(row));
    const next = shownRows[at + 1] ?? shownRows[at - 1];
    if (!motionOff()) {
      held.current.until = Date.now() + LEAVE_MS;
      setTicked(rowKey(row));
    }
    const outcome = await changeTask(ctx, row, { done: true });
    if (typeof outcome === "string") {
      setTicked(null);
      release();
      refused(outcome, row);
      return;
    }
    setStatus(null);
    if (next) rowEl(rowKey(next))?.focus();
    toast(t.ticked(row.text), { kind: "success", duration: 5000, actions: [{ label: t.undo, undo: true, onClick: () => void undo(row, outcome.hash) }] });
  };
  const undo = async (row: TaskRow, hash: string) => {
    setTicked((key) => (key === rowKey(row) ? null : key));
    const outcome = await changeTask(ctx, { path: row.path, hash, check: row.check }, { done: false });
    if (typeof outcome === "string") toast(outcome === "unsaved" ? t.unsaved : outcome === "not-editable" ? t.notEditable : t.undoChanged);
  };

  // The picker keeps the row as it was when it opened: a pick is bound to that row's hash.
  const [picker, setPicker] = useState<{ row: TaskRow; anchor: HTMLElement } | null>(null);
  const chipAfter = useRef<string | null>(null);
  useEffect(() => {
    const key = chipAfter.current;
    if (key === null) return;
    const chip = rowEl(key)?.querySelector<HTMLElement>(".tasks-chip");
    if (!chip) return;
    chipAfter.current = null;
    chip.focus();
  }, [data]);
  const openPicker = (row: TaskRow, anchor: HTMLElement | null | undefined) => {
    if (!row.dueFixed && anchor) setPicker({ row, anchor });
  };
  const closePicker = () => {
    const anchor = picker?.anchor;
    setPicker(null);
    if (anchor?.isConnected) anchor.focus();
  };
  const pick = async (date: string | null) => {
    if (!picker) return;
    const { row } = picker;
    closePicker();
    // The row may move to another group: its chip is focused again once the new list is in.
    chipAfter.current = rowKey(row);
    const outcome = await changeTask(ctx, row, { due: date });
    if (typeof outcome === "string") return refused(outcome, row);
    setStatus({ text: date === null ? t.dueRemoved(row.text) : t.dueSet(row.text, shortDate(date, today, lang)) });
  };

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
    } else if (event.key === " ") {
      event.preventDefault();
      void tick(row);
    } else if ((event.key === "d" || event.key === "D") && !event.metaKey && !event.ctrlKey && !event.altKey) {
      event.preventDefault();
      openPicker(row, event.currentTarget.querySelector<HTMLElement>(".tasks-chip"));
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
                <li key={key} data-key={key} className={ticked === key ? "tasks-row tasks-row-ticked" : "tasks-row"} tabIndex={key === stop ? 0 : -1} onFocus={() => setFocused(key)} onKeyDown={onRowKey(row)}>
                  <input type="checkbox" className="tasks-check" tabIndex={-1} checked={ticked === key} aria-label={t.checkLabel(row.text)} onChange={() => void tick(row)} />
                  <button type="button" tabIndex={-1} className={g === "overdue" ? "tasks-text tasks-danger" : "tasks-text"} {...clickOpen(row)}>
                    {row.text}
                  </button>
                  {row.due === null ? (
                    // An unreadable or doubled date (dueFixed) is shown, never changed here: a second marker is never added.
                    <button type="button" tabIndex={-1} className={row.dueFixed ? "tasks-chip" : "tasks-chip tasks-add"} aria-label={t.addDateLabel} disabled={row.dueFixed} onClick={(event) => openPicker(row, event.currentTarget)}>
                      {t.addDate}
                    </button>
                  ) : (
                    <button type="button" tabIndex={-1} className={row.due === today ? "tasks-chip tasks-chip-today" : "tasks-chip"} aria-label={t.chipLabel(shortDate(row.due, today, lang))} onClick={(event) => openPicker(row, event.currentTarget)}>
                      <span aria-hidden="true">📅 </span>
                      {row.due === today ? t.todayChip : shortDate(row.due, today, lang)}
                    </button>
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
        <div className="tasks-status">
          <p role="status" className="small">
            {status?.text ?? ""}
          </p>
          {status?.open && (
            <button type="button" className="link-button small" onClick={() => open(status.open!, false)}>
              {t.openPage}
            </button>
          )}
        </div>
        <div className="tasks-groups" ref={listRef}>
          {body()}
        </div>
        {picker && <DatePicker value={picker.row.due} today={today} anchor={picker.anchor} onPick={(date) => void pick(date)} onClose={closePicker} />}
      </div>
    </div>
  );
}
