import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { MeaningModule } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { WorkingMoon } from "@thoth/app-ui/ui/WorkingMoon.tsx";
import { useDesktopStrings } from "../../strings/index.ts";
import { createMeaningCardService } from "./meaning-service.ts";
import { ProgressLine } from "./ProgressLine.tsx";

/**
 * Settings → Modules → Meaning search (Phase 2): the same states as OCR's card with one model: not available (this
 * computer or this build), Download, downloading with progress and Cancel, the check, installed (what it uses, Update,
 * Remove), a plain line for each failure and for each refused call, the memory fill's progress and its own automatic-
 * update switch. Nothing is downloaded until the person clicks.
 */
export function MeaningCard({ host }: { host: MeaningModule }) {
  const t = useDesktopStrings().modules;
  const service = useMemo(() => createMeaningCardService(host), [host]);
  const { status, error, fill } = useSyncExternalStore(service.subscribe, service.getState);
  useEffect(() => void service.refresh(), [service]);

  const job = status?.job;
  const busy = job?.state === "downloading" || job?.state === "checking";
  const installed = status?.installed != null;
  const errorText = error ? ((t.errors as Record<string, string>)[error] ?? t.failed.failed) : null;
  return (
    <div role="group" aria-labelledby="module-meaning-name" aria-describedby={status?.available ? "module-meaning-note" : undefined} className="set-sub">
      <h3 id="module-meaning-name">{t.meaningTitle}</h3>
      {status && !status.available ? (
        <p className="muted">{status.reason === "computer" ? t.meaningUnavailable : t.meaningUnavailableBuild}</p>
      ) : (
        status && (
          <>
            <p id="module-meaning-note" className="muted">
              {t.meaningNote}
            </p>
            {installed && <p className="muted">{t.uses(t.mb(status.size))}</p>}
            {status.update && <p>{t.updateReady(t.mb(status.downloadSize))}</p>}
            {job?.state === "downloading" && (
              <div className="update-progress-row">
                <progress className="update-progress" aria-label={t.progressLabel} {...(job.total ? { max: job.total, value: job.received } : {})} />
                <span className="update-progress-text">{job.received > 0 ? t.progress(job.received, job.total) : <><WorkingMoon />{t.downloading}</>}</span>
              </div>
            )}
            {job?.state === "checking" && (
              <p role="status">
                <WorkingMoon />
                {t.meaningChecking}
              </p>
            )}
            {fill && <ProgressLine done={fill.done} total={fill.total} text={t.meaningFilling(fill.done, fill.total)} />}
            <div className="set-actions">
              {job?.state === "downloading" ? (
                <Button variant="ghost" onClick={() => void service.cancel()}>
                  {t.cancel}
                </Button>
              ) : (
                <>
                  {!installed && !status.offered && <p className="muted">{t.needsUpdate}</p>}
                  {!installed && status.offered && (
                    <Button variant="primary" disabled={busy} onClick={() => void service.install()}>
                      {t.download(t.mb(status.downloadSize))}
                    </Button>
                  )}
                  {status.update && (
                    <Button variant="primary" disabled={busy} onClick={() => void service.install()}>
                      {t.update}
                    </Button>
                  )}
                  {installed && (
                    <Button variant="ghost" disabled={busy} onClick={() => void service.remove()}>
                      {t.remove}
                    </Button>
                  )}
                </>
              )}
            </div>
            {job?.state === "failed" && (
              // Cancelled is the person's own choice: said, not alarmed.
              <p role={job.reason === "cancelled" ? "status" : "alert"} className={job.reason === "cancelled" ? "muted" : "alert alert-danger"}>
                {job.reason === "test" ? t.meaningFailedTest : t.failed[job.reason]}
              </p>
            )}
            {errorText && (
              <p role="alert" className="alert alert-danger">
                {errorText}
              </p>
            )}
            <div className="set-toggle">
              <input
                id="modules-meaning-auto"
                type="checkbox"
                role="switch"
                checked={status.autoUpdate}
                aria-describedby="modules-meaning-auto-hint"
                onChange={(e) => void service.setAutoUpdate(e.target.checked)}
              />
              <label htmlFor="modules-meaning-auto">{t.meaningAutoUpdate}</label>
              <small id="modules-meaning-auto-hint" className="muted">
                {t.meaningAutoUpdateHint}
              </small>
            </div>
          </>
        )
      )}
    </div>
  );
}
