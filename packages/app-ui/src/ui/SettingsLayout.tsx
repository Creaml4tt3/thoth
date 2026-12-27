import { createContext, Fragment, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { useStrings } from "../strings/index.ts";
import { Icon, type IconName } from "./Icon.tsx";

export interface SettingsSectionLink {
  /** The id of the section's heading (`<h2 id>`). */
  id: string;
  label: string;
  icon: IconName;
  /** The group it is listed under ("You", "This Private Space"…): consecutive sections with the same group share one label. */
  group?: string;
}

/** The section on show (null while none is). A question asked in a section goes away when this changes. */
const ShownSection = createContext<string | null>(null);

/**
 * Calls `close` once the person leaves the Settings section it was first called in (another section, a deep link to
 * one): a risky question asked there goes away with it (spec 6.1). Leaving Settings unmounts it anyway. Outside
 * Settings it does nothing.
 */
export function useClosesOnLeave(close: () => void): void {
  const shown = useContext(ShownSection);
  const at = useRef(shown);
  const latest = useRef(close);
  latest.current = close;
  useEffect(() => {
    if (shown !== at.current) latest.current();
  }, [shown]);
}

/**
 * One setting: its name and hint on the left, its controls on the right. The controls drop below the name before the
 * name is squeezed (and always in a narrow Settings). Any setting that is not a switch (`.set-toggle`) uses it.
 */
export function SettingRow({ name, hint, hintId, className, children }: { name: ReactNode; hint?: ReactNode; hintId?: string; className?: string; children?: ReactNode }) {
  return (
    <div className={`set-row${className ? ` ${className}` : ""}`}>
      <div className="set-row-text">
        <span className="set-row-name">{name}</span>
        {hint !== undefined && (
          <span id={hintId} className="muted set-row-hint">
            {hint}
          </span>
        )}
      </div>
      {children !== undefined && <div className="set-row-controls">{children}</div>}
    </div>
  );
}

/** A checkbox or switch, or the label of one: what flips in place on a click. */
const flipsInPlace = (el: Element): boolean => el.closest('input[type="checkbox"]') !== null || (el.closest("label")?.control?.matches('input[type="checkbox"]') ?? false);

/** The second click of a double-click on a switch or checkbox is dropped, so it flips once (spec 6.1). */
const onceOnFlips = (event: MouseEvent) => {
  if (event.detail > 1 && flipsInPlace(event.target as Element)) {
    event.preventDefault();
    event.stopPropagation();
  }
};

/** Lower case, without diacritics and extra spaces, so "Theme", "thème" and "THEME " all match. Thai has no case and keeps its marks. */
export const searchable = (text: string): string => text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Whether every word of `query` is in `text` (both through `searchable`), in any order. */
export function matchesQuery(text: string, query: string): boolean {
  const words = searchable(query).split(" ").filter(Boolean);
  const hay = searchable(text);
  return words.every((w) => hay.includes(w));
}

/**
 * The parts of a section the search looks at one by one: its direct children, except the heading (which matches the
 * whole section) and a part that only groups others (a sub-section with its own `h3`, searched as one part).
 */
const PARTS = ":scope > :not(h2)";

/** The section chosen last, for the rest of the session (not stored: a new session opens at the first section). */
let lastChosen: string | null = null;
/** The deep-link requests already opened (each tab target is a new object), so one is not opened again. */
const openedFor = new WeakSet<object>();
/** The request a deep link is opened for: the tab target, or (without one) nothing to remember it by. */
const requestOf = (request: object | undefined): object | null => request ?? null;

/**
 * Settings, one section at a time: a vertical tab list of the sections beside the page (a scrolling row above it in a
 * narrow window), and the chosen section's page. Arrow keys, Home and End move between tabs and choose them. Sections
 * whose heading is not on the page (a feature this build lacks) are left out of the list. `initial` opens that section
 * (a deep link) once its heading is on the page, even when it shows up late; a new `request` asks for it again.
 * Sections with a `group` are listed under its label (spec 6.1: You, This Private Space, Connections, App).
 *
 * The search box ("Find a setting") above the list searches every section, hidden ones too: a section whose heading matches shows whole;
 * otherwise only its parts whose text (labels, hints, options) matches show, under the heading. Nothing to keep in
 * sync: a new setting is searchable by being on the page. Escape clears it and the chosen section comes back.
 */
export function SettingsLayout({ sections, initial, request, beforeLeave, children }: { sections: readonly SettingsSectionLink[]; initial?: string | undefined; request?: object | undefined; beforeLeave?: (section: string) => Promise<boolean> | undefined; children: ReactNode }) {
  const strings = useStrings();
  const t = strings.settingsNav;
  const s = strings.settingsSearch;
  const content = useRef<HTMLDivElement>(null);
  const tabList = useRef<HTMLDivElement>(null);
  const [present, setPresent] = useState<readonly string[]>([]);
  const [query, setQuery] = useState("");
  /** The sections with a match, in page order; null while the box is empty. */
  const [found, setFound] = useState<readonly string[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(lastChosen);
  /** A deep link waiting for its section to be on the page. */
  const pending = useRef<string | null>(null);
  const wanted = sections.map((s) => s.id).join("\n");

  const choose = (id: string) => {
    const key = requestOf(request);
    if (pending.current !== null && key !== null) openedFor.add(key);
    pending.current = null;
    lastChosen = id;
    setChosen(id);
    setQuery("");
    content.current?.closest(".page-scroll")?.scrollTo?.({ top: 0 }); // `?.`: jsdom has no Element.scrollTo
  };

  // Which headings are on the page; some sections show up later (they load their state first).
  useLayoutEffect(() => {
    const box = content.current;
    if (!box) return;
    const ids = wanted.split("\n");
    const read = () => {
      const here = ids.filter((id) => box.querySelector(`[id="${id}"]`) !== null);
      setPresent((prev) => (prev.join("\n") === here.join("\n") ? prev : here));
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(box, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, [wanted]);

  // A deep link opens its section once per request: the tab keeps its target, so coming back to the tab (or a restart)
  // must not take the person away from the section they chose since.
  useLayoutEffect(() => {
    const key = requestOf(request);
    if (initial !== undefined && (key === null || !openedFor.has(key))) pending.current = initial;
  }, [initial, request]);
  useLayoutEffect(() => {
    if (pending.current !== null && present.includes(pending.current)) choose(pending.current);
  }, [present, initial, request]);

  const current = chosen !== null && present.includes(chosen) ? chosen : (present[0] ?? null);

  // Shows the chosen section, or filters every section while searching. Runs again when sections appear or change
  // (MutationObserver), but ignores its own `hidden` edits.
  useLayoutEffect(() => {
    const box = content.current;
    if (!box) return;
    const ids = wanted.split("\n");
    const apply = () => {
      const hits: string[] = [];
      for (const section of box.querySelectorAll<HTMLElement>(":scope > section")) {
        const heading = section.querySelector<HTMLElement>(":scope > h2");
        const parts = [...section.querySelectorAll<HTMLElement>(PARTS)];
        const id = heading?.id ?? "";
        if (ids.includes(id)) {
          section.id = `${id}-panel`;
          section.setAttribute("role", "tabpanel");
          section.setAttribute("aria-labelledby", `${id}-tab`);
        }
        if (!query.trim()) {
          section.hidden = id !== current;
          for (const part of parts) part.hidden = false;
          continue;
        }
        const whole = heading !== null && matchesQuery(heading.textContent ?? "", query);
        let any = whole;
        for (const part of parts) {
          // A form control's chosen value is not text: options and labels are (a Select lists its options in
          // `data-search`), so "dark" finds the theme.
          const hit = whole || matchesQuery(`${part.textContent ?? ""} ${[...part.querySelectorAll("[aria-label],[title],[data-search]")].map((el) => `${el.getAttribute("aria-label") ?? ""} ${el.getAttribute("title") ?? ""} ${el.getAttribute("data-search") ?? ""}`).join(" ")}`, query);
          part.hidden = !hit;
          any ||= hit;
        }
        section.hidden = !any;
        if (any && id) hits.push(id);
      }
      setFound((prev) => {
        const next = query.trim() ? hits : null;
        return prev?.join("\n") === next?.join("\n") ? prev : next;
      });
    };
    apply();
    const watch = new MutationObserver((records) => {
      if (records.some((r) => r.type === "childList" || r.type === "characterData")) apply();
    });
    watch.observe(box, { childList: true, subtree: true, characterData: true });
    return () => watch.disconnect();
  }, [query, current, wanted]);

  // In a narrow window the sections are a row that scrolls (editor.css): the chosen one is kept in view.
  useEffect(() => {
    const row = tabList.current;
    if (!row || current === null) return;
    const show = () => {
      const tab = row.querySelector<HTMLElement>(`[id="${current}-tab"]`);
      if (!tab || row.scrollWidth <= row.clientWidth) return;
      const [box, at] = [row.getBoundingClientRect(), tab.getBoundingClientRect()];
      row.scrollLeft += at.left + at.width / 2 - (box.left + box.width / 2);
    };
    show();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(show);
    ro.observe(row);
    return () => ro.disconnect();
  }, [current]);

  const onSearchKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Escape" && query) {
      event.preventDefault();
      event.stopPropagation();
      setQuery("");
    }
  };

  const listed = found === null ? present : present.filter((id) => found.includes(id));
  const tabs = sections.filter((x) => listed.includes(x.id));
  const groups = [...new Set(sections.flatMap((x) => (x.group === undefined ? [] : [x.group])))];
  // The tab that takes Tab focus: the chosen one, or the first while a search hides it.
  const focusable = tabs.some((x) => x.id === current) ? current : (tabs[0]?.id ?? null);

  const navigate = (id: string, focus = false) => {
    const go = () => {
      choose(id);
      if (focus) tabList.current?.querySelector<HTMLElement>(`[id="${id}-tab"]`)?.focus();
    };
    const allowed = current !== null && current !== id ? beforeLeave?.(current) : undefined;
    if (allowed) void allowed.then((ok) => ok && go());
    else go();
  };

  const onTabKey = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
    const last = tabs.length - 1;
    const to = { ArrowDown: index + 1, ArrowRight: index + 1, ArrowUp: index - 1, ArrowLeft: index - 1, Home: 0, End: last }[event.key];
    if (to === undefined || last < 0) return;
    event.preventDefault();
    const next = tabs[(to + tabs.length) % tabs.length]!;
    navigate(next.id, true);
  };

  return (
    <div className="page-scroll settings-scroll">
      <div className="settings-layout">
        <div className="settings-side">
          <input
            type="search"
            className="input settings-search"
            placeholder={s.placeholder}
            aria-label={s.label}
            aria-controls="settings-content"
            value={query}
            onChange={(e) => {
              const value = e.target.value;
              const allowed = value.trim() && current !== null ? beforeLeave?.(current) : undefined;
              if (allowed) void allowed.then((ok) => ok && setQuery(value));
              else setQuery(value);
            }}
            onKeyDown={onSearchKey}
          />
          <div ref={tabList} role="tablist" aria-orientation="vertical" aria-label={t} className="settings-nav">
            {tabs.map((x, index) => {
              const group = x.group === undefined ? undefined : `settings-group-${groups.indexOf(x.group)}`;
              return (
                <Fragment key={x.id}>
                  {/* Not a tab, so hidden from the tab list's children; each tab names it as its description. */}
                  {group !== undefined && x.group !== tabs[index - 1]?.group && (
                    <span id={group} className="settings-group" aria-hidden="true">
                      {x.group}
                    </span>
                  )}
                  <button
                    type="button"
                    role="tab"
                    id={`${x.id}-tab`}
                    aria-controls={`${x.id}-panel`}
                    aria-selected={x.id === current}
                    aria-describedby={group}
                    tabIndex={x.id === focusable ? 0 : -1}
                    className="settings-tab"
                    onClick={() => navigate(x.id)}
                    onKeyDown={(event) => onTabKey(event, index)}
                  >
                    <Icon name={x.icon} />
                    {x.label}
                  </button>
                </Fragment>
              );
            })}
          </div>
        </div>
        <div ref={content} id="settings-content" className="page-col settings" onClickCapture={onceOnFlips}>
          <ShownSection value={found === null ? current : null}>{children}</ShownSection>
          {found !== null && found.length === 0 && <p className="muted settings-none">{s.none(query.trim())}</p>}
        </div>
        <p role="status" className="sr-only">
          {found === null ? "" : s.results(found.length)}
        </p>
      </div>
    </div>
  );
}
