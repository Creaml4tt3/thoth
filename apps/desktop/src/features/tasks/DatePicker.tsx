/**
 * The Tasks view's date picker (0.18.0, spec 5.3): Today, Tomorrow, Next week, a month grid and Remove date, beside
 * the chip that opened it. In the grid the arrow keys move by day and week, PageUp/PageDown by month, Enter picks.
 * Escape or a click outside closes it; the view puts focus back on the chip.
 */
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from "react";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { localDay } from "@thoth/app-ui/timeline/timeline.ts";
import { placeBeside } from "@thoth/app-ui/ui/place.ts";
import { useDesktopStrings } from "../../strings/index.ts";

/** A local date from `YYYY-MM-DD`, built from its parts (`new Date("2026-12-16")` is UTC midnight). */
const toDate = (day: string): Date => {
  const [y, m, d] = day.split("-").map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  date.setFullYear(y);
  return date;
};
export const addDays = (day: string, n: number): string => {
  const date = toDate(day);
  date.setDate(date.getDate() + n);
  return localDay(date.getTime());
};
/** The same day of another month, or that month's last day when it has fewer (Jan 31 + 1 month = Feb 28). */
const addMonths = (day: string, n: number): string => {
  const date = toDate(day);
  const want = date.getDate();
  date.setDate(1);
  date.setMonth(date.getMonth() + n);
  const last = new Date(date.getFullYear(), date.getMonth() + 1, 0).getDate();
  date.setDate(Math.min(want, last));
  return localDay(date.getTime());
};

const STEP: Record<string, (day: string) => string> = {
  ArrowLeft: (d) => addDays(d, -1),
  ArrowRight: (d) => addDays(d, 1),
  ArrowUp: (d) => addDays(d, -7),
  ArrowDown: (d) => addDays(d, 7),
  PageUp: (d) => addMonths(d, -1),
  PageDown: (d) => addMonths(d, 1),
};

export function DatePicker({ value, today, onPick, onClose, anchor }: { value: string | null; today: string; onPick(date: string | null): void; onClose(): void; anchor: HTMLElement }) {
  const t = useDesktopStrings().tasks.pick;
  const { lang } = useStrings();
  const [cursor, setCursor] = useState(value ?? today);
  const box = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setPlace(placeBeside(anchor.getBoundingClientRect(), { width: el.offsetWidth, height: el.offsetHeight }, { width: window.innerWidth, height: window.innerHeight }, ["bottom", "top"]));
  }, [anchor]);
  // The focused day follows the cursor (roving tabindex in the grid).
  useEffect(() => {
    grid.current?.querySelector<HTMLElement>(`[data-day="${cursor}"]`)?.focus();
  }, [cursor]);
  useEffect(() => {
    const outside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!box.current?.contains(target) && !anchor.contains(target)) onClose();
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [anchor, onClose]);

  const first = toDate(cursor);
  first.setDate(1);
  // Weeks start on Monday (ISO); blanks before the 1st.
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const month = new Intl.DateTimeFormat(lang, { month: "long", year: "numeric" }).format(first);
  const full = new Intl.DateTimeFormat(lang, { dateStyle: "full" });
  const weekday = new Intl.DateTimeFormat(lang, { weekday: "narrow" });
  const monthStart = localDay(first.getTime());

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      return;
    }
    const step = STEP[event.key];
    if (step && grid.current?.contains(event.target as Node)) {
      event.preventDefault();
      setCursor(step(cursor));
    }
  };

  return (
    <div ref={box} className="tasks-picker" role="dialog" aria-label={t.label} style={place ? { top: place.top, left: place.left } : { visibility: "hidden" }} onKeyDown={onKey}>
      <div className="tasks-picker-quick">
        <button type="button" className="btn btn-sm" onClick={() => onPick(today)}>
          {t.today}
        </button>
        <button type="button" className="btn btn-sm" onClick={() => onPick(addDays(today, 1))}>
          {t.tomorrow}
        </button>
        <button type="button" className="btn btn-sm" onClick={() => onPick(addDays(today, 7))}>
          {t.nextWeek}
        </button>
      </div>
      <div className="tasks-picker-month">
        <button type="button" className="btn btn-sm" aria-label={t.previousMonth} onClick={() => setCursor(addMonths(cursor, -1))}>
          ‹
        </button>
        <span aria-live="polite">{month}</span>
        <button type="button" className="btn btn-sm" aria-label={t.nextMonth} onClick={() => setCursor(addMonths(cursor, 1))}>
          ›
        </button>
      </div>
      <div className="tasks-picker-grid" ref={grid}>
        {Array.from({ length: 7 }, (_, i) => (
          <span key={`w${i}`} className="tasks-picker-weekday" aria-hidden="true">
            {weekday.format(new Date(2024, 0, 1 + i))}
          </span>
        ))}
        {Array.from({ length: lead }, (_, i) => (
          <span key={`b${i}`} aria-hidden="true" />
        ))}
        {Array.from({ length: days }, (_, i) => {
          const day = addDays(monthStart, i);
          return (
            <button
              key={day}
              type="button"
              data-day={day}
              className="tasks-picker-day"
              tabIndex={day === cursor ? 0 : -1}
              aria-label={full.format(toDate(day))}
              aria-pressed={day === value}
              aria-current={day === today ? "date" : undefined}
              onClick={() => onPick(day)}
            >
              {i + 1}
            </button>
          );
        })}
      </div>
      {value !== null && (
        <button type="button" className="btn btn-sm tasks-picker-remove" onClick={() => onPick(null)}>
          {t.remove}
        </button>
      )}
    </div>
  );
}
