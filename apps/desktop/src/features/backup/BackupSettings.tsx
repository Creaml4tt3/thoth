/** Settings → Backups (ADR-0059, spec §2.4): where backups go, the last one, Back up now, and Restore from a backup. */
import { useCallback, useEffect, useRef, useState } from "react";
import type { BackupStatus, Backups, RestoreResult, Windows } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { WorkingMoon } from "@thoth/app-ui/ui/WorkingMoon.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { currentOs, displayPath } from "../settings/path.ts";
import { formatSize } from "../history/HistorySettings.tsx";
import { newWindowId } from "../../app/windows.ts";

/** While a backup runs (here or in another window), how often its progress is asked. */
const POLL_MS = 500;

/**
 * `windows` opens the restored folder in a new window; without it (one window only) "Open it" switches this window to
 * it with `onOpen`.
 */
export function BackupSettings({ backups, windows, onOpen }: { backups: Backups; windows?: Windows | undefined; onOpen: (root: string) => void }) {
  const d = useDesktopStrings();
  const t = d.backups;
  const locale = useStrings().lang === "th" ? "th-TH" : "en";
  const when = (at: number) => new Date(at).toLocaleString(locale, { dateStyle: "medium", timeStyle: "short" });
  const [status, setStatus] = useState<BackupStatus | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [restored, setRestored] = useState<RestoreResult | null>(null);
  const [opened, setOpened] = useState(false);
  // After Stop or Turn back on, focus goes to whichever of the two is shown, so it is not lost with the old buttons.
  const refocus = useRef(false);
  const stopButton = useRef<HTMLButtonElement>(null);
  const resumeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (busy || !refocus.current) return;
    refocus.current = false;
    (stopButton.current ?? resumeButton.current)?.focus();
  }, [busy]);
  const toggle = (action: () => Promise<BackupStatus>) => {
    refocus.current = true;
    void act(action);
  };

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

  const restore = async () => {
    setProblem(null);
    setRestored(null);
    setBusy(true);
    try {
      const result = await backups.restore();
      if (!result) return;
      setRestored(result);
      let inWindow = false;
      if (windows) inWindow = await windows.open({ id: newWindowId(), root: result.root, tabs: "" }).then(() => true, () => false);
      setOpened(inWindow);
    } catch (error) {
      setProblem(t.restoreProblem(error instanceof Error ? error.message : String(error)));
    } finally {
      setBusy(false);
    }
  };

  const running = status?.running ?? null;
  const last = status?.last ?? null;
  return (
    <section aria-labelledby="set-backup" className="set-section">
      <h2 id="set-backup">{t.title}</h2>
      {unavailable ? (
        <p className="muted">{t.unavailable}</p>
      ) : !status ? null : !status.folder && status.stoppedFolder ? (
        <>
          <p role="status" className="set-path" title={status.stoppedFolder} data-testid="backup-stopped">
            {t.stopped(displayPath(status.stoppedFolder))}
          </p>
          <div className="set-actions">
            <Button ref={resumeButton} variant="primary" disabled={busy} onClick={() => toggle(() => backups.resume())}>
              {t.resume}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => void act(() => backups.choose())}>
              {t.choose}
            </Button>
          </div>
        </>
      ) : !status.folder ? (
        <>
          <p className="muted">{t.off}</p>
          <div className="set-actions">
            <Button variant="primary" disabled={busy} onClick={() => void act(() => backups.choose())}>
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
            <Button variant="ghost" disabled={busy} onClick={() => void act(() => backups.choose())}>
              {t.change}
            </Button>
            <Button ref={stopButton} variant="ghost" disabled={busy} onClick={() => toggle(() => backups.stop())}>
              {t.stop}
            </Button>
            <Button variant="ghost" onClick={() => void backups.reveal().catch((e: unknown) => setProblem(t.problem(e instanceof Error ? e.message : String(e))))}>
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
            <Button variant="primary" disabled={busy || running !== null} onClick={() => void backUpNow()}>
              {t.now}
            </Button>
            <span role="status" className="muted">
              {running && <WorkingMoon />}
              {running ? t.running(running.done, running.total) : ""}
            </span>
          </div>
          <p className="muted">{t.schedule}</p>
        </div>
      )}
      <div className="set-group">
        <p className="muted">{t.restoreIntro}</p>
        <div className="set-actions">
          <Button variant="ghost" disabled={busy || running !== null} onClick={() => void restore()}>
            {t.restore}
          </Button>
        </div>
        {restored && (
          <div role="status" data-testid="backup-restored">
            <p className="set-path" title={restored.root}>
              {t.restored(restored.files, displayPath(restored.root))}
            </p>
            {restored.renamed.length > 0 && (
              <>
                <p>{t.renamed(restored.renamed.length)}</p>
                <ul>
                  {restored.renamed.map((r) => (
                    <li key={r.from}>
                      {r.from} → {r.to}
                    </li>
                  ))}
                </ul>
                <p>{t.renamedLinks}</p>
              </>
            )}
            {!opened && (
              <Button variant="primary" onClick={() => onOpen(restored.root)}>
                {t.openRestored}
              </Button>
            )}
          </div>
        )}
      </div>
      {problem && (
        <p role="alert" className="alert alert-danger">
          {problem}
        </p>
      )}
    </section>
  );
}
