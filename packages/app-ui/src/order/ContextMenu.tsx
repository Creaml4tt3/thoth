import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Icon } from "../ui/Icon.tsx";

/** The gap kept between a menu and the window edge. */
const MARGIN = 8;
/** Type to find forgets the typed letters after this long without a key (spec 5.4). */
export const TYPE_RESET_MS = 500;

export interface MenuItem {
  id: string;
  label: string;
  /** Shown after the label, for example "F2". */
  hint?: string;
  disabled?: boolean;
  /** Destroys something (Delete…): shown in the danger colour. */
  danger?: boolean;
  /** One of a set where one is current (the space switcher): a `menuitemradio`, checked or not. */
  checked?: boolean;
  /** A line above it, starting a new group. */
  separator?: boolean;
  /** A second, quieter line under the label (a folder path), read as part of its name (it is visible text, WCAG 2.5.3). */
  sub?: string;
  /** Drawn before the label. */
  icon?: ReactNode;
  onSelect(): void;
}

/** A titled run of items (the space switcher's "On this Mac" and each server), announced with its heading. */
export interface MenuGroup {
  id: string;
  label: string;
  /** After the label, in its own case: a server's state ("Connected"), with a dot that is lit when `live`. */
  note?: string;
  live?: boolean;
  separator?: boolean;
  items: MenuItem[];
}

export type MenuEntry = MenuItem | MenuGroup;
const isGroup = (entry: MenuEntry): entry is MenuGroup => "items" in entry;

/** The element dialogs and menus mount into, so they inherit the app's theme tokens. */
export function shellRoot(): HTMLElement {
  return document.querySelector<HTMLElement>(".shell") ?? document.body;
}

interface Props {
  label: string;
  /** Screen position (a pointer click) or the element the menu opens from (a key press). */
  at: { x: number; y: number };
  items: MenuEntry[];
  /** Closes the menu. `restoreFocus` is false when the chosen action moves focus itself. */
  onClose(restoreFocus: boolean): void;
  /**
   * Opt-in type-ahead (the space switcher): this hint ("Type to find") heads the menu, typed letters show in its place
   * and move focus to the first row whose label starts with them, and they are forgotten after `TYPE_RESET_MS`.
   */
  find?: string;
  /** Opt-in: Tab and Shift+Tab move on from the opener (focus goes back to it first), instead of stopping there. */
  tabMovesOn?: boolean;
  className?: string;
  width?: number;
}

/**
 * A small menu for one tree row: opened by right click, the Menu key or Shift+F10. Up/Down move, Enter or a click
 * chooses, Escape or a click elsewhere closes. Focus returns to the row unless the action takes it elsewhere.
 */
export function ContextMenu({ label, at, items, onClose, find, tabMovesOn = false, className, width }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const ids = useId();
  const [typed, setTyped] = useState("");
  const typing = useRef({ text: "", timer: undefined as ReturnType<typeof setTimeout> | undefined });
  const close = useRef(onClose);
  close.current = onClose;
  const [place, setPlace] = useState<{ left: number; top: number; maxHeight: number | undefined; origin: string } | null>(null);

  // Before paint: open at the point, flip above / to the left when it would overflow, then keep it inside the window.
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const viewW = document.documentElement.clientWidth || window.innerWidth;
    const viewH = document.documentElement.clientHeight || window.innerHeight;
    const size = el.getBoundingClientRect();
    const cap = viewH - 2 * MARGIN;
    const height = Math.min(size.height, cap);
    const flipY = at.y + height > viewH - MARGIN && at.y - height >= MARGIN;
    const flipX = at.x + size.width > viewW - MARGIN && at.x - size.width >= MARGIN;
    const clamp = (v: number, size: number, view: number) => Math.max(MARGIN, Math.min(v, view - MARGIN - size));
    setPlace({
      left: flipX ? at.x - size.width : clamp(at.x, size.width, viewW),
      top: flipY ? at.y - height : clamp(at.y, height, viewH),
      maxHeight: size.height > cap ? cap : undefined,
      origin: `${flipY ? "bottom" : "top"} ${flipX ? "right" : "left"}`,
    });
  }, [at.x, at.y, width]);

  useEffect(() => {
    // A menu of choices opens on the current one (the space switcher, spec 5.4); others on their first item.
    (box.current?.querySelector<HTMLElement>('button[aria-checked="true"]:not([disabled])') ?? box.current?.querySelector<HTMLElement>("button:not([disabled])"))?.focus();
    const onDown = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) close.current(false);
    };
    document.addEventListener("pointerdown", onDown, true);
    const state = typing.current;
    return () => {
      document.removeEventListener("pointerdown", onDown, true);
      clearTimeout(state.timer);
    };
  }, []);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const buttons = [...(box.current?.querySelectorAll<HTMLButtonElement>("button:not([disabled])") ?? [])];
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const go = (i: number) => {
      event.preventDefault();
      buttons[(i + buttons.length) % buttons.length]?.focus();
    };
    if (event.key === "ArrowDown") go(at + 1);
    else if (event.key === "ArrowUp") go(at - 1);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(buttons.length - 1);
    else if (event.key === "Tab" && tabMovesOn) {
      // Not prevented: once the opener has focus back, the browser's own Tab moves on from it.
      event.stopPropagation();
      close.current(true);
    } else if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      close.current(true);
    } else if (find !== undefined && [...event.key].length === 1 && /\S/u.test(event.key) && !event.metaKey && !event.ctrlKey && !event.altKey && !event.nativeEvent.isComposing) {
      event.preventDefault();
      const t = typing.current;
      t.text += event.key.toLocaleLowerCase();
      setTyped(t.text);
      clearTimeout(t.timer);
      t.timer = setTimeout(() => {
        t.text = "";
        setTyped("");
      }, TYPE_RESET_MS);
      buttons.find((b) => (b.querySelector(".ctx-text")?.textContent ?? "").toLocaleLowerCase().startsWith(t.text))?.focus();
    }
  };

  const row = (item: MenuItem) => (
    <button
      key={item.id}
      type="button"
      role={item.checked === undefined ? "menuitem" : "menuitemradio"}
      aria-checked={item.checked}
      className={`ctx-item${item.danger ? " ctx-danger" : ""}${item.separator ? " ctx-sep" : ""}`}
      disabled={item.disabled}
      onClick={() => {
        onClose(false);
        item.onSelect();
      }}
    >
      {item.icon && (
        <span className="ctx-icon" aria-hidden="true">
          {item.icon}
        </span>
      )}
      {item.sub ? (
        <span className="ctx-main">
          <span className="ctx-text">{item.label}</span> <span className="ctx-sub">{item.sub}</span>
        </span>
      ) : (
        <span className="ctx-text">{item.label}</span>
      )}
      {item.hint && <kbd aria-hidden="true">{item.hint}</kbd>}
      {item.checked !== undefined && (
        <span className="ctx-check" aria-hidden="true">
          {item.checked && <Icon name="done" size={14} />}
        </span>
      )}
    </button>
  );

  const style: CSSProperties = {
    width,
    ...(place
      ? { left: place.left, top: place.top, maxHeight: place.maxHeight, overflowY: place.maxHeight ? "auto" : undefined, transformOrigin: place.origin }
      : { left: at.x, top: at.y }), // replaced before paint; not hidden, so the first item can take focus
  };

  return createPortal(
    <div ref={box} className={`ctx-menu${className ? ` ${className}` : ""}`} role="menu" aria-label={label} aria-describedby={find !== undefined ? `${ids}-find` : undefined} style={style} onKeyDown={onKeyDown}>
      {find !== undefined && (
        <div className="ctx-find" aria-hidden="true">
          <Icon name="search" size={14} />
          {typed ? <span className="ctx-typed">{typed}</span> : null}
          <span id={`${ids}-find`} hidden={typed !== "" || undefined}>
            {find}
          </span>
        </div>
      )}
      {items.map((entry, e) =>
        isGroup(entry) ? (
          <div key={entry.id} role="group" aria-labelledby={`${ids}-g${e}`} className={`ctx-group${entry.separator ? " ctx-sep" : ""}`}>
            <div className="ctx-label" id={`${ids}-g${e}`}>
              <span className="ctx-label-name">{entry.label}</span>
              {entry.note && (
                <>
                  {" "}
                  <span className="ctx-dot" data-live={entry.live ? "" : undefined} />
                  <span className="ctx-note">{entry.note}</span>
                </>
              )}
            </div>
            {entry.items.map(row)}
          </div>
        ) : (
          row(entry)
        ),
      )}
    </div>,
    shellRoot(),
  );
}
