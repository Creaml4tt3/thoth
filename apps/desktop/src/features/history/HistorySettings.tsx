/** Settings → Private Space → Page history (ADR-0059): how much it keeps, the first copy's progress, and its actions. */
import { useCallback, useEffect, useState } from "react";
import type { Vault } from "@thoth/local-store";
import type { HistoryStatus, PageHistory } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Modal } from "@thoth/app-ui/ui/Modal.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { DeletedPages } from "./DeletedPages.tsx";

/** The most deleted pages the host lists (`history::MAX_DELETED_LISTED`): a full list means there may be more. */
const DELETED_LISTED = 500;

/** While the first copy runs, how often its progress is asked. */
const POLL_MS = 2000;

/** "3.4 MB": the store's size in the user's language. */
export function formatSize(bytes: number, locale: string): string {
  const [unit, size] = bytes >= 1024 ** 3 ? ["gigabyte", bytes / 1024 ** 3] : bytes >= 1024 ** 2 ? ["megabyte", bytes / 1024 ** 2] : ["kilobyte", bytes / 1024];
  return new Intl.NumberFormat(locale, { style: "unit", unit, maximumFractionDigits: 1 }).format(size);
}

export function HistorySettings({ history, vault, onOpen, onWritten }: { history: PageHistory; vault: Vault; onOpen(path: string): void; onWritten(path: string): void }) {
  const t = useDesktopStrings().pageHistory;
  const locale = useStrings().lang === "th" ? "th-TH" : "en";
  const [status, setStatus] = useState<HistoryStatus | null>(null);
  const [dialog, setDialog] = useState<"deleted" | "clear" | null>(null);
  const [note, setNote] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [deletedCount, setDeletedCount] = useState(0);

  const load = useCallback(() => history.status().then(setStatus, () => setStatus(null)), [history]);
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!status?.baseline) return;
    const timer = setTimeout(() => void load(), POLL_MS);
    return () => clearTimeout(timer);
  }, [status, load]);

  // Delete page history also empties Deleted pages, so the question says how many go with it.
  useEffect(() => {
    if (dialog !== "clear") return;
    let live = true;
    setDeletedCount(0);
    history.deleted().then((pages) => live && setDeletedCount(pages.length), () => {});
    return () => void (live = false);
  }, [dialog, history]);

  const clear = async () => {
    setBusy(true);
    try {
      await history.clear();
      setNote({ text: t.cleared, error: false });
      setDialog(null);
      await load();
    } catch (error) {
      setNote({ text: t.failed(error instanceof Error ? error.message : String(error)), error: true });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="set-sub">
      <h3>{t.title}</h3>
      {status?.off ? (
        <p className="muted">{t.off}</p>
      ) : (
        <>
          <p className="muted">{t.note(formatSize(status?.bytes ?? 0, locale))}</p>
          {status?.baseline && (
            <p className="muted" role="status">
              {t.baseline(status.baseline.done, status.baseline.total)}
            </p>
          )}
          {status?.capped && <p className="muted">{t.capped}</p>}
          {status?.brokenAt != null && <p className="muted">{t.broken(new Date(status.brokenAt).toLocaleDateString(locale, { dateStyle: "medium" }))}</p>}
          <div className="set-actions">
            <Button variant="ghost" small onClick={() => setDialog("deleted")}>
              {t.deletedPages}
            </Button>
            <Button variant="ghost" small onClick={() => setDialog("clear")}>
              {t.clear}
            </Button>
          </div>
        </>
      )}
      <p className="muted">{t.workspaces}</p>
      {note && (
        <p role={note.error ? "alert" : "status"} className={note.error ? "alert alert-danger" : "muted"}>
          {note.text}
        </p>
      )}
      {dialog === "deleted" && <DeletedPages history={history} vault={vault} onOpen={onOpen} onWritten={onWritten} onClose={() => setDialog(null)} />}
      {dialog === "clear" && (
        <Modal title={t.clearTitle} onClose={() => setDialog(null)}>
          <p>{t.clearBody}</p>
          {deletedCount > 0 && <p>{t.clearDeleted(deletedCount, deletedCount >= DELETED_LISTED)}</p>}
          <div className="modal-actions">
            <Button variant="ghost" data-autofocus="" onClick={() => setDialog(null)}>
              {t.cancel}
            </Button>
            <Button variant="danger" disabled={busy} onClick={() => void clear()}>
              {t.clearConfirm}
            </Button>
          </div>
        </Modal>
      )}
    </div>
  );
}
