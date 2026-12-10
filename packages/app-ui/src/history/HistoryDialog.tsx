import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { Button } from "../ui/Button.tsx";
import { Modal } from "../ui/Modal.tsx";
import { copyText } from "../ui/clipboard.ts";
import { useStrings } from "../strings/index.ts";
import { compare, groupByDay, sameTextAs, type HistoryEntry, type HistoryPage, type HistorySource } from "./model.ts";

interface Props {
  /** What to call the page (its title or path). */
  title: string;
  source: HistorySource;
  /** False for workspace viewers: no Restore. */
  canRestore: boolean;
  onClose(): void;
  /** After a restore (or its Undo) wrote the page. */
  onRestored?(): void;
  /** Open with this entry selected (a "See what changed" link); else the one before Current. */
  select?: string;
  /** "Open Settings" next to the message that history is not working. */
  onOpenSettings?(): void;
  now?: () => Date;
}

/** Keyboard moves wait this long before the compare side loads, so holding ↓ does not read every version. */
const SETTLE_MS = 100;

/** `undo`: the text the page had right before a restore, and the version it was saved as (for the restore's label). */
type Status = { text: string; undo?: { entry: HistoryEntry; text: string } } | null;

/** The History of one page (spec §1.9): its versions by day, one compared with the page now, and Restore. */
export function HistoryDialog({ title, source, canRestore, onClose, onRestored, select, onOpenSettings, now = () => new Date() }: Props) {
  const t = useStrings().history;
  const lang = useStrings().lang;
  const locale = lang === "th" ? "th-TH" : "en";
  const listId = useId();
  const [page, setPage] = useState<HistoryPage | null>(null);
  const [broken, setBroken] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  // Where the keyboard is in the list: it moves at once, and the compare side follows after SETTLE_MS.
  const [pending, setPending] = useState<string | null>(null);
  const [shown, setShown] = useState<{ id: string; text: string; now: string } | null>(null);
  const [view, setView] = useState<"changes" | "version">("changes");
  const [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const [status, setStatus] = useState<Status>(null);
  const [busy, setBusy] = useState(false);
  const texts = useRef(new Map<string, Promise<string>>());
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const read = useCallback(
    (id: string) => {
      let text = texts.current.get(id);
      if (!text) {
        text = source.read(id);
        texts.current.set(id, text);
        text.catch(() => texts.current.delete(id));
      }
      return text;
    },
    [source],
  );

  /** The first page of versions again (after a restore), keeping the selection where it still exists. */
  const reload = useCallback(
    async (keep?: string | null): Promise<HistoryPage | null> => {
      try {
        const first = await source.list();
        setBroken(false);
        setPage(first);
        const ids = first.entries.map((e) => e.id);
        const wanted = keep && ids.includes(keep) ? keep : select && ids.includes(select) ? select : (ids[1] ?? ids[0] ?? null);
        // The compare's two texts load while the list renders (spec "Performance": the first compare within 100 ms).
        for (const id of [wanted, first.entries.find((e) => e.current)?.id]) if (id) void read(id).catch(() => undefined);
        setSelected(wanted);
        return first;
      } catch {
        setBroken(true);
        setPage({ entries: [], next: null });
        return null;
      }
    },
    [source, select, read],
  );

  useEffect(() => {
    void reload();
  }, [reload]);

  const entries = page?.entries ?? [];
  const current = entries.find((e) => e.current) ?? null;
  const entry = entries.find((e) => e.id === selected) ?? null;

  // Loads the selected version and the page now for the compare side.
  useEffect(() => {
    if (!entry || !current) return setShown(null);
    let live = true;
    void Promise.all([read(entry.id), read(current.id)]).then(
      ([text, nowText]) => live && (setShown({ id: entry.id, text, now: nowText }), setOpen(new Set())),
      () => live && setStatus({ text: t.broken }),
    );
    return () => {
      live = false;
    };
  }, [entry, current, read, t.broken]);

  const when = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const time = (at: number) => new Date(at).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  const dayName = (day: string) =>
    day === "today" ? t.today : day === "yesterday" ? t.yesterday : new Date(`${day}T12:00:00`).toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });

  const groups = useMemo(() => groupByDay(entries, now()), [entries, now]);
  const same = useMemo(() => sameTextAs(entries), [entries]);
  const result = useMemo(() => (shown && shown.id === entry?.id && !entry.current ? compare(shown.text, shown.now) : null), [shown, entry]);
  const tooDifferent = result === "too-different";
  const showVersion = view === "version" || tooDifferent;

  const choose = (id: string, wait: boolean) => {
    if (settle.current) clearTimeout(settle.current);
    // A click selects at once: a keyboard move still waiting is dropped (it may be on another version).
    if (!wait) {
      setPending(null);
      return setSelected(id);
    }
    settle.current = setTimeout(() => setSelected(id), SETTLE_MS);
    setPending(id);
  };
  const active = pending ?? selected;
  useEffect(() => setPending(null), [selected]);
  useEffect(() => () => void (settle.current && clearTimeout(settle.current)), []);

  /** Restore acts only on what is shown: the highlighted version, with its own text loaded (not the one before it). */
  const ready = entry && !entry.current && active === entry.id && shown?.id === entry.id ? { entry, text: shown.text } : null;

  const onListKey = (event: React.KeyboardEvent) => {
    const ids = entries.map((e) => e.id);
    const at = Math.max(0, ids.indexOf(active ?? ""));
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: ids.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const id = ids[Math.min(ids.length - 1, Math.max(0, to))];
    if (id) choose(id, true);
  };

  /** Restores `target` (its text, or `given` for an Undo). */
  const restore = async (target: HistoryEntry, undo: boolean, given?: string) => {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    try {
      const text = given ?? (await read(target.id));
      const before = current;
      const outcome = await source.restore(target, text, undo ? { undo: true } : {});
      if (typeof outcome === "object" && "replaced" in outcome) {
        texts.current.clear();
        onRestored?.();
        const first = await reload(selected);
        // Undo puts back the text the page had right before, which the restore's own save of pending edits may have
        // made a newer version than the Current the list showed. That version is the one under the restore now.
        const was = first?.entries[1] ?? before;
        const back = !undo && was && outcome.replaced !== text ? { undo: { entry: was, text: outcome.replaced } } : {};
        setStatus({ text: t.restored(when(target.at)), ...back });
      } else if (outcome === "conflict") {
        texts.current.clear();
        setStatus({ text: t.conflict });
        await reload(selected);
      } else if (outcome === "error") setStatus({ text: t.failed });
      else setStatus({ text: outcome.refused });
    } catch {
      setStatus({ text: t.failed });
    } finally {
      setBusy(false);
      // The pressed button was disabled while it ran, which drops focus to the page: bring it back to the list.
      const dialog = listRef.current?.closest('[role="dialog"]');
      if (dialog && !dialog.contains(document.activeElement)) listRef.current?.focus();
    }
  };

  const more = async () => {
    if (!page?.next) return;
    try {
      const older = await source.list(page.next);
      setPage({ ...page, entries: [...page.entries, ...older.entries], next: older.next });
    } catch {
      setStatus({ text: t.broken });
    }
  };

  const optionId = (id: string) => `${listId}-${id}`;
  const empty = page !== null && !broken && !page.tooLarge && entries.filter((e) => !e.current).length === 0;

  return (
    <Modal title={t.title(title)} wide onClose={onClose}>
      <div className="history">
        <div className="history-list">
          {page === null ? (
            <p className="muted">{t.loading}</p>
          ) : (
            entries.length > 0 && (
              <div
                ref={listRef}
                className="history-options"
                role="listbox"
                aria-label={t.versions}
                tabIndex={0}
                data-autofocus=""
                aria-activedescendant={active ? optionId(active) : undefined}
                onKeyDown={onListKey}
              >
                {groups.map((group) => (
                  <div key={group.day} role="group" aria-labelledby={`${listId}-${group.day}`}>
                    <div id={`${listId}-${group.day}`} className="history-day" role="presentation">
                      {dayName(group.day)}
                    </div>
                    {group.entries.map((e) => (
                      <div
                        key={e.id}
                        id={optionId(e.id)}
                        role="option"
                        aria-selected={e.id === active}
                        className="history-option"
                        onClick={() => choose(e.id, false)}
                      >
                        <span className="history-time">{time(e.at)}</span>
                        <span className="history-who">{e.label}</span>
                        {e.current && <span className="history-tag">{t.current}</span>}
                        {same.has(e.id) && <span className="history-note">{t.sameAs(when(same.get(e.id)!.at))}</span>}
                      </div>
                    ))}
                  </div>
                ))}
              </div>
            )
          )}
          {page?.next && (
            <Button variant="quiet" small onClick={() => void more()}>
              {t.older}
            </Button>
          )}
          {page?.retentionDays !== undefined && <p className="muted history-small">{t.retention(page.retentionDays)}</p>}
        </div>

        <div className="history-view">
          {broken ? (
            <p role="alert" className="alert alert-danger">
              {t.broken}{" "}
              {onOpenSettings && (
                <Button variant="quiet" small onClick={onOpenSettings}>
                  {t.openSettings}
                </Button>
              )}
            </p>
          ) : page?.tooLarge ? (
            <p>{t.tooLarge}</p>
          ) : empty ? (
            <p>{t.empty}</p>
          ) : (
            entry && (
              <>
                <div className="history-switch" role="group" aria-label={t.viewsLabel}>
                  {(["changes", "version"] as const).map((v) => (
                    <button key={v} type="button" className="history-switch-btn" aria-pressed={view === v} onClick={() => setView(v)}>
                      {t.views[v]}
                    </button>
                  ))}
                </div>
                <p className="history-summary" aria-live="polite">
                  {entry.current ? t.isCurrent : tooDifferent ? t.tooDifferent : result ? (result.added + result.removed === 0 ? t.noChanges : t.summary(result.added, result.removed)) : ""}
                </p>
                {shown?.id === entry.id &&
                  (showVersion || entry.current ? (
                    <pre className="diff history-text" role="region" aria-label={t.versionRegion} tabIndex={0}>
                      {shown.text}
                    </pre>
                  ) : (
                    result &&
                    !tooDifferent && (
                      <div className="diff" role="region" aria-label={t.compareRegion} tabIndex={0}>
                        {result.rows.map((row, i) =>
                          row.kind === "fold" ? (
                            open.has(i) ? (
                              row.lines.map((text, j) => (
                                <div key={`${i}-${j}`} className="diff-line diff-same">
                                  <i aria-hidden="true"> </i>
                                  <span>{text}</span>
                                </div>
                              ))
                            ) : (
                              <button key={i} type="button" className="diff-fold" onClick={() => setOpen(new Set([...open, i]))}>
                                {t.unchanged(row.lines.length)}
                              </button>
                            )
                          ) : (
                            <div key={i} className={`diff-line diff-${row.kind}`} data-kind={row.kind}>
                              <i aria-hidden="true">{row.kind === "add" ? "+" : row.kind === "del" ? "−" : " "}</i>
                              {row.kind !== "same" && <span className="sr-only">{row.kind === "add" ? t.addedLine : t.removedLine}: </span>}
                              <span>{row.text}</span>
                            </div>
                          ),
                        )}
                      </div>
                    )
                  ))}
              </>
            )
          )}
          {status && (
            <p role="status" className="history-status">
              {status.text}{" "}
              {status.undo && (
                <Button variant="quiet" small disabled={busy} onClick={() => void restore(status.undo!.entry, true, status.undo!.text)}>
                  {t.undo}
                </Button>
              )}
            </p>
          )}
        </div>
      </div>
      {/* What Restore will do, said before the click (spec 6.3). */}
      {canRestore && entry && !entry.current && !broken && <p className="history-action">{t.goBackLine(when(entry.at))}</p>}
      <div className="modal-actions">
        <Button variant="quiet" disabled={!shown || shown.id !== entry?.id} onClick={() => shown && void copyText(shown.text).then(() => setStatus({ text: t.copied }))}>
          {t.copy}
        </Button>
        {canRestore && (
          <Button variant="primary" disabled={!ready || busy || broken} onClick={() => ready && void restore(ready.entry, false, ready.text)}>
            {t.restore}
          </Button>
        )}
      </div>
    </Modal>
  );
}
