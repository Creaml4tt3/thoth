/**
 * Deleted pages (ADR-0059, spec 6.3): Private Space pages that were deleted, renamed away or moved outside Thoth and
 * still have versions on this computer. Three parts: the list with Find, the chosen page's versions, that version's text,
 * and under them the line that says what Bring back will do. Bring back writes the chosen version as a new file, never
 * over one: in its folder, or at the top when that folder is gone, as `<name> (restored).md` when the name is taken.
 * Its Undo puts the page back in this list; edits made since are kept by the host as "You, before Undo".
 */
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { basename, dirname, stripExtension } from "@thoth/domain";
import { decodeText } from "@thoth/content";
import { ConflictError, NotFoundError, type Vault } from "@thoth/local-store";
import type { DeletedPage, PageHistory, VersionSummary } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { allTabs } from "@thoth/app-ui/tabs/layout.ts";
import { writerLabel } from "@thoth/app-ui/history/model.ts";
import { toast } from "@thoth/app-ui/ui/toast.ts";
import { focusGuarded, once } from "@thoth/app-ui/ui/guards.ts";
import { useSession, type Session } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";

interface Props {
  history: PageHistory;
  vault: Vault;
  /** Opens the page that was brought back. */
  onOpen(path: string): void;
  /** After a page was written or deleted, so the tree and index catch up. */
  onWritten(path: string): void;
  onClose(): void;
}

/** What the Private Space has now, to say before the click where a page comes back. Lower-case NFC, as macOS compares. */
export interface Taken {
  files: ReadonlySet<string>;
  /** Each folder by its lower-case NFC path, to the path as it is on disk. */
  folders: ReadonlyMap<string, string>;
}

const key = (path: string) => path.normalize("NFC").toLowerCase();

export async function readTaken(vault: Vault): Promise<Taken> {
  const [{ files }, folders] = await Promise.all([vault.scanFiles(), vault.listFolders()]);
  return { files: new Set(files.map(key)), folders: new Map(folders.map((f) => [key(f), f])) };
}

/** Where `path` comes back: its folder, or the top when that folder is gone; then the names to try there, in order. */
export function placeOf(path: string, taken: Taken, restoredName: (name: string, n: number) => string): { folderGone: boolean; candidates: (n: number) => string } {
  const dir = dirname(path);
  const folder = dir === "" ? "" : taken.folders.get(key(dir));
  const at = folder ? `${folder}/` : "";
  const name = stripExtension(basename(path));
  const ext = path.slice(path.lastIndexOf("."));
  return { folderGone: folder === undefined, candidates: (n) => `${at}${n === 0 ? name : restoredName(name, n)}${ext}` };
}

/** The first of `candidates` no file has now: the path Bring back will write, said before the click. */
export function plannedPath(candidates: (n: number) => string, taken: Taken): string {
  let n = 0;
  while (n < 999 && taken.files.has(key(candidates(n)))) n++;
  return candidates(n);
}

/** Writes `text` at the first of `candidates` no file has, taken exclusively (so a file made since is never written over). */
export async function bringBack(vault: Vault, candidates: (n: number) => string, text: string, version: VersionSummary): Promise<{ path: string; hash: string }> {
  for (let n = 0; n < 1000; n++) {
    const candidate = candidates(n);
    try {
      const hash = await vault.writePage(candidate, text, { expectedHash: null, by: { kind: "restore", from: version.id, at: version.saved } });
      return { path: candidate, hash };
    } catch (error) {
      if (!(error instanceof ConflictError)) throw error;
    }
  }
  throw new Error("Could not find a free name");
}

/** The last Bring back, while its Undo can still run. */
interface Done {
  path: string;
  hash: string;
  historyVersion: number | undefined;
  version: VersionSummary;
  said: string;
}

interface UndoDeps {
  vault: Vault;
  history: PageHistory;
  trash: NonNullable<Session["connection"]["trash"]>;
  flushAll: Session["flushAll"];
  tabs: Session["tabs"];
  onWritten(path: string): void;
}

/**
 * Takes back a Bring back: every pending edit is written first, then the page goes to the Trash while it is still that
 * text (a later edit makes it a conflict, never a loss). The host keeps the edits made since as "You, before Undo".
 */
async function undoBringBack({ vault, history, trash, flushAll, tabs, onWritten }: UndoDeps, done: Done): Promise<"undone" | "unsaved" | "moved"> {
  if (!(await flushAll())) return "unsaved";
  const current = await vault.readPage(done.path).catch((error: unknown) => {
    if (error instanceof NotFoundError || (error as { code?: unknown }).code === "ENOENT") return null;
    throw error;
  });
  if (!current) return "moved";
  const { hash } = current;
  if (hash !== done.hash) {
    const { versions } = await history.list({ path: done.path });
    if (versions[0]?.hash !== hash || !versions.some((version) => version.id === done.historyVersion)) return "moved";
  }
  await trash(done.path, { expectedHash: hash, by: { kind: "restore", from: done.version.id, at: done.version.saved, undo: true } });
  for (const tab of allTabs(tabs.layout)) if (tab.target.kind === "page" && tab.target.path === done.path) tabs.close(tab.id);
  onWritten(done.path);
  return "undone";
}

/**
 * The list, which had focus while loading, goes when there is nothing to list or it failed to load: focus moves to what
 * took its place, so it stays in the dialog and Escape still closes it.
 */
const keepFocus = (el: HTMLElement | null) => {
  if (el && el.closest(".modal")?.contains(document.activeElement) === false) el.focus();
};

const nameOf = (path: string) => stripExtension(basename(path));

export function DeletedPages({ history, vault, onOpen, onWritten, onClose }: Props) {
  const t = useDesktopStrings().pageHistory.deleted;
  const ui = useStrings();
  const { connection, flushAll, tabs } = useSession();
  const locale = ui.lang === "th" ? "th-TH" : "en";
  const when = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const listId = useId();
  const [pages, setPages] = useState<DeletedPage[] | null>(null);
  const [taken, setTaken] = useState<Taken | null>(null);
  const [broken, setBroken] = useState(false);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<number | null>(null);
  // Each loaded result keeps the id it belongs to, so a slow answer for the page or version before is never used.
  const [listed, setListed] = useState<{ page: number; versions: VersionSummary[] } | null>(null);
  const [version, setVersion] = useState<number | null>(null);
  const [loaded, setLoaded] = useState<{ version: number; text: string } | null>(null);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [busy, setBusy] = useState(false);
  const undoRef = useRef<HTMLButtonElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const focus = useRef<"undo" | "list" | null>(null);
  // One Bring back or Undo at a time, even for two clicks before the next render.
  const running = useRef(false);

  /** The list and what the Space has, again; `select`: the page to choose (by its path in the list), else the first. */
  const load = useCallback(
    async (select?: string) => {
      const [list, now] = await Promise.all([history.deleted(), readTaken(vault)]);
      setPages(list);
      setTaken(now);
      setSelected((list.find((p) => p.path === select) ?? list[0])?.page ?? null);
    },
    [history, vault],
  );

  useEffect(() => {
    void load().catch(() => setBroken(true));
  }, [load]);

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

  // Focus after Bring back goes to its Undo; after Undo, to the list on the page it put back (spec 6.3). Each waits until
  // its target is there and enabled (the buttons are disabled while one runs).
  useEffect(() => {
    if (focus.current === "undo" && undoRef.current && !undoRef.current.disabled) {
      focus.current = null;
      // A second Enter right after the one that brought the page back does not take it back.
      focusGuarded(undoRef.current);
    } else if (focus.current === "list" && listRef.current && page && !busy) {
      focus.current = null;
      listRef.current.focus();
    }
  });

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
  const place = page && taken ? placeOf(page.path, taken, t.restoredName) : null;
  const planned = place && taken ? plannedPath(place.candidates, taken) : null;
  const whereOf = (path: string) => dirname(path) || connection.label;

  /** What Bring back will do, or did: where the page goes, and its new name when its own is taken. */
  const explain = (from: string, to: string, folderGone: boolean) =>
    (folderGone ? t.folderGone(dirname(from), connection.label) : t.comesBack(whereOf(to))) + (nameOf(to) !== nameOf(from) ? ` ${t.renamed(nameOf(from), nameOf(to))}` : "");

  const restore = async () => {
    if (!page || !chosen || text === null || !place || running.current) return;
    running.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const { path, hash } = await bringBack(vault, place.candidates, text, chosen);
      // The host can reuse the newest version when Bring back writes its exact bytes.
      const newest = await history.list({ path }).then((list) => list.versions[0], () => undefined);
      const historyVersion = newest?.hash === hash ? newest.id : undefined;
      onWritten(path);
      focus.current = "undo";
      setDone({ path, hash, historyVersion, version: chosen, said: `${t.broughtBack(nameOf(path), whereOf(path))}${place.folderGone ? ` ${t.folderGoneAfter(dirname(page.path))}` : ""}${nameOf(path) !== nameOf(page.path) ? ` ${t.renamedAfter(nameOf(page.path))}` : ""}` });
      await load().catch(() => setBroken(true));
    } catch (error) {
      setStatus({ text: t.failed(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const trash = connection.trash?.bind(connection);
  const deps = trash ? { vault, history, trash, flushAll, tabs, onWritten } : null;
  const undo = async () => {
    if (!done || !deps || running.current) return;
    running.current = true;
    setBusy(true);
    setStatus(null);
    try {
      const result = await undoBringBack(deps, done);
      if (result === "unsaved") return setStatus({ text: t.unsaved, error: true });
      setDone(null);
      if (result === "moved") return setStatus({ text: t.moved, error: true });
      setFilter("");
      setStatus({ text: t.undone(nameOf(done.path)) });
      focus.current = "list";
      await load(done.path).catch(() => setBroken(true));
    } catch (error) {
      setStatus({ text: t.undoFailed(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  // Closed (Open, Close, Esc) while the last Bring back can still be undone: its Undo goes on in a toast, so the page can
  // be read and edited first. It never takes focus there.
  const handOver = useRef<{ done: Done; deps: UndoDeps } | null>(null);
  handOver.current = done && deps ? { done, deps } : null;
  useEffect(
    () => () => {
      const last = handOver.current;
      if (!last) return;
      toast(last.done.said, {
        kind: "success",
        id: "bring-back",
        closeLabel: ui.modal.close,
        actions: [
          {
            label: ui.history.undo,
            undo: true,
            onClick: () =>
              void undoBringBack(last.deps, last.done).then(
                (result) => toast(result === "undone" ? t.undone(nameOf(last.done.path)) : t[result], { kind: result === "undone" ? "info" : "error", id: "bring-back", closeLabel: ui.modal.close }),
                (error: unknown) => toast(t.undoFailed(error instanceof Error ? error.message : String(error)), { kind: "error", id: "bring-back", closeLabel: ui.modal.close }),
              ),
          },
        ],
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, when the dialog goes: what it hands over is in the ref
    [],
  );

  const empty = pages !== null && pages.length === 0;

  return (
    <Modal title={t.title} wide onClose={onClose}>
      <p className="muted">{t.trashHint}</p>
      {done && (
        <p role="status" className="history-status history-said">
          {done.said}{" "}
          {deps && (
            <Button ref={undoRef} variant="quiet" small disabled={busy} onClick={once(() => void undo())}>
              {ui.history.undo}
            </Button>
          )}{" "}
          <Button
            variant="quiet"
            small
            onClick={() => {
              onOpen(done.path);
              onClose();
            }}
          >
            {t.open(nameOf(done.path))}
          </Button>
        </p>
      )}
      {status && (
        <p role={status.error ? "alert" : "status"} className={status.error ? "alert alert-danger" : "history-status"}>
          {status.text}
        </p>
      )}
      {broken ? (
        <p ref={keepFocus} tabIndex={-1} role="alert" className="alert alert-danger">
          {t.broken}
        </p>
      ) : empty ? (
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
              <div
                ref={listRef}
                className="history-options"
                role="listbox"
                aria-label={t.list}
                tabIndex={0}
                data-autofocus=""
                aria-activedescendant={selected !== null ? `${listId}-${selected}` : undefined}
                onKeyDown={onListKey}
              >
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
          </div>
        </div>
      )}
      {/* What Bring back will do, said before the click: where the page goes and, when its name is taken, its new name. */}
      {page && place && planned && <p className="history-action">{explain(page.path, planned, place.folderGone)}</p>}
      <div className="modal-actions">
        <Button variant="primary" disabled={!page || !chosen || text === null || !planned || busy} onClick={once(() => void restore())}>
          {t.bringBack}
        </Button>
      </div>
    </Modal>
  );
}
