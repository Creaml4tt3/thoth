/**
 * "Choose a template" (spec 2026-12-03 §4.3, §5): a filter field over the person's templates and Thoth's starters,
 * as the search palette's combobox. Up, Down, Home and End move the highlight, Enter uses it, Escape closes. Options
 * hold no controls, so "Edit" is one button for the highlighted template, after the list.
 */
import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from "react";
import { Modal } from "../ui/Modal.tsx";
import { Button } from "../ui/Button.tsx";
import { searchable } from "../ui/SettingsLayout.tsx";
import { useStrings } from "../strings/index.ts";

export interface PickerItem {
  id: string;
  name: string;
  group: "yours" | "starters";
  description?: string;
  /** A template in a subfolder of Templates: that subfolder. */
  folder?: string;
}

interface Props {
  items: PickerItem[];
  startersHidden: boolean;
  onPick(id: string): void;
  onEdit(id: string): void;
  onToggleStarters(): void;
  onClose(): void;
  /** Why the last action failed (Edit could not write the starter), shown in the dialog. */
  error?: string | null;
  /**
   * Mock-up only (`pnpm proto`, apps/desktop/src/features/templates/proto/): a wide dialog with a preview of the
   * highlighted template beside the list, the keys under it and a Use button. Absent in the app.
   */
  proto?: { aside(current: PickerItem | undefined): ReactNode; use(name: string): string; keys: string };
}

export function TemplatePicker({ items, startersHidden, onPick, onEdit, onToggleStarters, onClose, error = null, proto }: Props) {
  const t = useStrings().templates;
  const listId = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const shown = useMemo(() => {
    const words = searchable(query).split(" ").filter(Boolean);
    const matches = (item: PickerItem) => {
      const text = searchable(`${item.name} ${item.folder ?? ""}`);
      return words.every((w) => text.includes(w));
    };
    // Grouped as listed: the person's own, then the starters.
    return [...items.filter((i) => i.group === "yours" && matches(i)), ...items.filter((i) => i.group === "starters" && matches(i))];
  }, [items, query]);
  useEffect(() => setActive(0), [query]);
  const index = Math.min(active, Math.max(0, shown.length - 1));
  const current = shown[index];
  const optionId = (i: number) => `${listId}-${i}`;
  // The highlighted option stays in view as the keys move it (the list scrolls).
  const activeId = current ? optionId(index) : null;
  useEffect(() => {
    if (activeId) document.getElementById(activeId)?.scrollIntoView?.({ block: "nearest" });
  }, [activeId]);

  const onKeyDown = (event: KeyboardEvent) => {
    const last = shown.length - 1;
    const to = { ArrowDown: Math.min(index + 1, last), ArrowUp: Math.max(index - 1, 0), Home: 0, End: last }[event.key];
    if (to !== undefined) {
      event.preventDefault();
      setActive(Math.max(0, to));
    } else if (event.key === "Enter" && current) {
      event.preventDefault();
      onPick(current.id);
    }
  };

  const group = (name: "yours" | "starters", label: string) => {
    const entries = shown.map((item, i) => ({ item, i })).filter(({ item }) => item.group === name);
    if (entries.length === 0) return null;
    const headingId = `${listId}-${name}`;
    return (
      <ul role="group" aria-labelledby={headingId} className="results template-group">
        <li role="presentation" id={headingId} className="palette-label">
          {label}
        </li>
        {entries.map(({ item, i }) => (
          <li
            key={item.id}
            id={optionId(i)}
            role="option"
            aria-selected={i === index}
            {...(item.description ? { "aria-describedby": `${optionId(i)}-d` } : {})}
            className="result"
            onMouseEnter={() => setActive(i)}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(item.id)}
          >
            <span className="result-line">
              <b className="result-title">{item.name}</b>
              {item.folder && (
                <span className="result-path">
                  <span className="sr-only">, </span>
                  {item.folder}
                </span>
              )}
            </span>
            {/* Out of the option's name (it is its description), and read once, through aria-describedby. */}
            {item.description && (
              <span id={`${optionId(i)}-d`} className="snippet template-description" aria-hidden="true">
                {item.description}
              </span>
            )}
          </li>
        ))}
      </ul>
    );
  };

  return (
    <Modal title={t.title} onClose={onClose} wide={proto !== undefined}>
      <input
        data-autofocus
        className="input template-filter"
        role="combobox"
        aria-expanded={shown.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={current ? optionId(index) : undefined}
        aria-label={t.filter}
        placeholder={t.filter}
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={onKeyDown}
      />
      {(() => {
        const list = (
          <>
            <div id={listId} role="listbox" aria-label={t.title} className="template-list">
              {group("yours", t.yours)}
              {group("starters", t.starters)}
            </div>
            {shown.length === 0 && <p className="muted">{items.length === 0 ? t.empty : t.none}</p>}
          </>
        );
        return proto ? (
          <div className="tplp-body">
            <div className="tplp-list">{list}</div>
            {proto.aside(current)}
          </div>
        ) : (
          list
        );
      })()}
      {error && (
        <p role="alert" className="alert alert-danger">
          {error}
        </p>
      )}
      <div className="set-actions template-footer">
        {current && (
          <Button variant="ghost" small onClick={() => onEdit(current.id)}>
            {t.edit(current.name)}
          </Button>
        )}
        <Button variant="quiet" small onClick={onToggleStarters}>
          {startersHidden ? t.show : t.hide}
        </Button>
        {proto && (
          <>
            <span className="tplp-keys" aria-hidden="true">
              {proto.keys}
            </span>
            {current && (
              <Button variant="primary" small onClick={() => onPick(current.id)}>
                {proto.use(current.name)}
              </Button>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
