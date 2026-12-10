/**
 * Deleted pages (ADR-0059, spec §1.9): Private Space pages that were deleted, renamed away or moved outside Thoth and
 * still have versions on this computer. Bring back writes the chosen version as a new file, never over one: at its
 * last path, or `<name> 2.md` when that is taken.
 */
import { useEffect, useId, useMemo, useState } from "react";
import { basename, dirname, stripExtension } from "@thoth/domain";
import { decodeText } from "@thoth/content";
import { ConflictError, type Vault } from "@thoth/local-store";
import type { DeletedPage, PageHistory, VersionSummary } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { writerLabel } from "@thoth/app-ui/history/model.ts";
import { useDesktopStrings } from "../../strings/index.ts";

interface Props {
  history: PageHistory;
  vault: Vault;
  /** Opens the page that was brought back. */
  onOpen(path: string): void;
  /** After a page was written, so the tree and index catch up. */
  onWritten(path: string): void;
  onClose(): void;
}

/** `path`, else `<name> 2.md`, `<name> 3.md`…: the first that no file has, taken exclusively. */
export async function bringBack(vault: Vault, path: string, text: string, version: VersionSummary): Promise<string> {
  const dir = dirname(path);
  const name = stripExtension(basename(path));
  const ext = path.slice(path.lastIndexOf("."));
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? path : `${dir ? `${dir}/` : ""}${name} ${n}${ext}`;
    try {
      await vault.writePage(candidate, text, { expectedHash: null, by: { kind: "restore", from: version.id, at: version.saved } });
      return candidate;
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new Error("Could not find a free name");
}

/**
 * The list, which had focus while loading, goes when there is nothing to list or it failed to load: focus moves to what
 * took its place, so it stays in the dialog and Escape still closes it.
 */
const keepFocus = (el: HTMLElement | null) => {
  if (el && el.closest(".modal")?.contains(document.activeElement) === false) el.focus();
};

export function DeletedPages({ history, vault, onOpen, onWritten, onClose }: Props) {
  const t = useDesktopStrings().pageHistory.deleted;
  const ui = useStrings();
  const locale = ui.lang === "th" ? "th-TH" : "en";
  const when = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const listId = useId();
  const [pages, setPages] = useState<DeletedPage[] | null>(null);
  const [broken, setBroken] = useState(false);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  // Each loaded result keeps the id it belongs to, so a slow answer for the page or version before is never used.
  const [listed, setListed] = useState<{ page: number; versions: VersionSummary[] } | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<{ version: number; text: string } | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void history.deleted().then(
      (list) => {
        setPages(list);
        setSelected(list[0]?.page ?? null);
      },
      () => setBroken(true),
    );
  }, [history]);

  const shown = useMemo(() => {
    const words = filter.trim().toLowerCase();
    return (pages ?? []).filter((p) => !words || p.path.toLowerCase().includes(words));
  }, [pages, filter]);
  const page = shown.find((p) => p.page === selected) ?? null;

  useEffect(() => {
    if (selected === null) return setListed(null);
    let live = true;
    void history.list({ page: selected }).then(
      (list) => {
        if (!live) return;
        setListed({ page: selected, versions: list.versions });
        setVersion(list.versions[0]?.id ?? null);
      },
      () => live && setBroken(true),
    );
    return () => void (live = false);
  }, [history, selected]);

  useEffect(() => {
    // Text read for this version before does not count: only this read, once it worked, offers Bring back.
    setLoaded(null);
    if (version === null) return;
    let live = true;
    void history.read(version).then(
      (bytes) => live && setLoaded({ version, text: decodeText(bytes).text }),
      () => live && setLoaded(null),
    );
    return () => void (live = false);
  }, [history, version]);

  const onListKey = (event: React.KeyboardEvent) => {
    const ids = shown.map((p) => p.page);
    const at = Math.max(0, ids.indexOf(selected ?? -1));
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: ids.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    const id = ids[Math.min(ids.length - 1, Math.max(0, to))];
    if (id !== undefined) setSelected(id);
  };

  // Only what belongs together: the selected page's versions, the chosen one of them, and that version's text.
  const versions = listed !== null && listed.page === page?.page ? listed.versions : [];
  const chosen = versions.find((v) => v.id === version) ?? null;
  const text = chosen !== null && loaded?.version === chosen.id ? loaded.text : null;
  const restore = async () => {
    if (!page || !chosen || text === null) return;
    setBusy(true);
    setStatus(null);
    try {
      const path = await bringBack(vault, page.path, text, chosen);
      onWritten(path);
      onOpen(path);
      onClose();
    } catch (error) {
      setStatus(t.failed(error instanceof Error ? error.message : String(error)));
      setBusy(false);
    }
  };

  return (
    <Modal title={t.title} wide onClose={onClose}>
      <p className="muted">{t.trashHint}</p>
      {broken ? (
        <p ref={keepFocus} tabIndex={-1} role="alert" className="alert alert-danger">
          {t.broken}
        </p>
      ) : pages !== null && pages.length === 0 ? (
        <p ref={keepFocus} tabIndex={-1}>
          {t.empty}
        </p>
      ) : (
        <div className="history">
          <div className="history-list">
            <input type="search" className="input" aria-label={t.filter} placeholder={t.filter} value={filter} onChange={(e) => setFilter(e.target.value)} />
            {shown.length === 0 && pages !== null ? (
              <p className="muted">{t.noMatch}</p>
            ) : (
              <div className="history-options" role="listbox" aria-label={t.list} tabIndex={0} data-autofocus="" aria-activedescendant={selected !== null ? `${listId}-${selected}` : undefined} onKeyDown={onListKey}>
                {shown.map((p) => (
                  <div key={p.page} id={`${listId}-${p.page}`} role="option" aria-selected={p.page === selected} className="history-option history-option-page" onClick={() => setSelected(p.page)}>
                    <span className="history-who">{p.path}</span>
                    <span className="history-note">
                      {t.deletedOn(when(p.deletedAt))}
                      {p.deletedBy?.kind === "outside" ? ` · ${t.outside}` : ""}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="history-view">
            {page && (
              <>
                <fieldset className="history-versions">
                  <legend>{t.versions}</legend>
                  {versions.map((v) => (
                    <label key={v.id} className="history-version">
                      <input type="radio" name={`${listId}-version`} checked={v.id === version} onChange={() => setVersion(v.id)} />
                      <span className="history-time">{when(v.saved)}</span> <span>{writerLabel(v.by, ui.history.by, when)}</span>
                    </label>
                  ))}
                </fieldset>
                {text !== null && (
                  <pre className="diff history-text" role="region" aria-label={t.text} tabIndex={0}>
                    {text}
                  </pre>
                )}
              </>
            )}
            {status && (
              <p role="alert" className="alert alert-danger">
                {status}
              </p>
            )}
          </div>
        </div>
      )}
      <div className="modal-actions">
        <Button variant="primary" disabled={!page || !chosen || text === null || busy} onClick={() => void restore()}>
          {t.bringBack}
        </Button>
      </div>
    </Modal>
  );
}
