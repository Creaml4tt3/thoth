/** Settings → Backups (ADR-0059, spec §2.4): where backups go, the last one, Back up now, and Restore from a backup. */
import { useCallback, useEffect, useState } from "react";
import type { BackupStatus, Backups } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { currentOs, displayPath } from "../settings/path.ts";
import { formatSize } from "../history/HistorySettings.tsx";

/** While a backup runs (here or in another window), how often its progress is asked. */
const POLL_MS = 500;

export function BackupSettings({ backups }: { backups: Backups }) {
  const d = useDesktopStrings();
  const t = d.backups;
  const locale = useStrings().lang === "th" ? "th-TH" : "en";
  const when = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    () =>
      backups.status().then(
        (s) => (setStatus(s), setUnavailable(false)),
        () => setUnavailable(true),
      ),
    [backups],
  );
  useEffect(() => void load(), [load]);
  useEffect(() => {
    if (!status?.running) return;
    const timer = setTimeout(() => void load(), POLL_MS);
    return () => clearTimeout(timer);
  }, [status, load]);

  const act = async (action: () => Promise<BackupStatus | null>) => {
    setProblem(null);
    setBusy(true);
    try {
      const next = await action();
      if (next) setStatus(next);
    } catch (error) {
      setProblem(t.problem(error instanceof Error ? error.message : String(error)));
    } finally {
      setBusy(false);
    }
  };
  const backUpNow = () => {
    // The host answers when the backup is done; meanwhile its progress is polled.
    const run = act(() => backups.run(false));
    setTimeout(() => void load(), POLL_MS);
    return run;
  };

  const running = status?.running ?? null;
  const last = status?.last ?? null;
  return (
    <section aria-labelledby="set-backup" className="set-section">
      <h2 id="set-backup">{t.title}</h2>
      {unavailable ? (
        <p className="muted">{t.unavailable}</p>
      ) : !status ? null : !status.folder ? (
        <>
          <p className="muted">{t.off}</p>
          <div className="set-actions">
            <Button variant="primary" small disabled={busy} onClick={() => void act(() => backups.choose())}>
              {t.choose}
            </Button>
          </div>
        </>
      ) : (
        <div className="set-group">
          <p className="set-path" title={status.folder} data-testid="backup-folder">
            {t.goesTo(displayPath(status.folder))}
          </p>
          <p className="muted">{t.cloud}</p>
          <div className="set-actions">
            <Button variant="ghost" small disabled={busy} onClick={() => void act(() => backups.choose())}>
              {t.change}
            </Button>
            <Button variant="ghost" small disabled={busy} onClick={() => void act(() => backups.stop())}>
              {t.stop}
            </Button>
            <Button variant="ghost" small onClick={() => void backups.reveal().catch((e: unknown) => setProblem(t.problem(e instanceof Error ? e.message : String(e))))}>
              {d.settings.reveal[currentOs()]}
            </Button>
          </div>
          <p>{status.lastGood ? t.last(when(status.lastGood.at), status.lastGood.files, formatSize(status.lastGood.bytes, locale)) : t.none}</p>
          {last && !last.ok && (
            <p role="alert" className="alert alert-danger">
              {t.failed(t.reasons[last.reason ?? "failed"], status.lastGood ? when(status.lastGood.at) : null)}
            </p>
          )}
          <div className="set-actions">
            <Button variant="primary" small disabled={busy || running !== null} onClick={() => void backUpNow()}>
              {t.now}
            </Button>
            <span role="status" className="muted">
              {running ? t.running(running.done, running.total) : ""}
            </span>
          </div>
          <p className="muted">{t.schedule}</p>
        </div>
      )}
      {problem && (
        <p role="alert" className="alert alert-danger">
          {problem}
        </p>
      )}
    </section>
  );
}
