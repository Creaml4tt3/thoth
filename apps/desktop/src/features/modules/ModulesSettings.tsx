import { useEffect, useMemo, useRef, useSyncExternalStore } from "react";
import type { ModuleModel, Modules } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { toast, type ToastHandle } from "@thoth/app-ui/ui/toast.ts";
import { WorkingMoon } from "@thoth/app-ui/ui/WorkingMoon.tsx";
import { useDesktopStrings } from "../../strings/index.ts";
import { createModuleService } from "./service.ts";
import { MeaningCard } from "./MeaningCard.tsx";
import "../updates/updates.css";

/** The Undo toast after Remove: a second less than the host's `UNDO_TIME` (10 s), so its Undo never fails on time. */
const UNDO_TOAST_MS = 9_000;

const codeOf = (error: unknown): string | undefined => (error as { code?: string } | null)?.code;
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Focus that went with a removed button (to the page) or sits in a toast: a row may take it. */
const focusIsFree = (): boolean => {
  const active = document.activeElement;
  return !active || active === document.body || active.closest(".toast") !== null;
};

/**
 * Settings → Modules (ADR-0055): OCR and meaning search, each a separate download. Two choices, Fast and Second opinion, each with its size,
 * Download / Update / Remove / Cancel and a plain line for each failure; and "Update OCR models automatically" (off by
 * default). Nothing is downloaded until the person clicks. Remove is instant, with an Undo toast while the host holds
 * the files (a few seconds); focus goes to the row's Download, and back to its Remove after Undo.
 */
export function ModulesSettings({ host }: { host: Modules }) {
  const t = useDesktopStrings().modules;
  const service = useMemo(() => createModuleService(host), [host]);
  const status = useSyncExternalStore(service.subscribe, service.getState);
  // Opening the section reads the signed model list (plan §5a), so an update shows.
  useEffect(() => void service.refresh(), [service]);

  return (
    <section aria-labelledby="set-modules" className="set-section">
      <h2 id="set-modules">{t.title}</h2>
      <h3>{t.ocrTitle}</h3>
      {status && !status.available ? (
        <p className="muted">{t.unavailable}</p>
      ) : (
        <>
          <p className="muted">{t.ocrNote}</p>
          {status?.models.map((m) => <ModelRow key={m.id} model={m} status={status} service={service} />)}
          {status && (
            <div className="set-toggle">
              <input
                id="modules-auto"
                type="checkbox"
                role="switch"
                checked={status.autoUpdate}
                aria-describedby="modules-auto-hint"
                onChange={(e) => void service.setAutoUpdate(e.target.checked)}
              />
              <label htmlFor="modules-auto">{t.autoUpdate}</label>
              <small id="modules-auto-hint" className="muted">
                {t.autoUpdateHint}
              </small>
            </div>
          )}
        </>
      )}
      {host.meaning && <MeaningCard host={host.meaning} />}
    </section>
  );
}

function ModelRow({ model, status, service }: { model: ModuleModel; status: NonNullable<ReturnType<ReturnType<typeof createModuleService>["getState"]>>; service: ReturnType<typeof createModuleService> }) {
  const t = useDesktopStrings().modules;
  const name = model.id === "fast" ? t.fast : t.second;
  const job = status.job;
  const mine = job.state !== "idle" && job.model === model.id;
  const busy = job.state === "downloading" || job.state === "checking";
  const id = `module-${model.id}`;
  const tid = `modules:${model.id}`;
  const downloadButton = useRef<HTMLButtonElement>(null);
  const removeButton = useRef<HTMLButtonElement>(null);
  // Where focus goes once the row shows the button (the one clicked is gone by then).
  const focusNext = useRef<"download" | "remove" | null>(null);
  useEffect(() => {
    const want = focusNext.current;
    if (!want || (want === "download") === Boolean(model.installed)) return;
    focusNext.current = null;
    const to = want === "download" ? downloadButton.current : removeButton.current;
    if (to && focusIsFree()) to.focus();
  });
  // The Undo toast on screen, if any: when the host's time ends while the pointer or focus keeps it up, it goes.
  const undoToast = useRef<ToastHandle | null>(null);
  const wasRestorable = useRef(model.restorable);
  useEffect(() => {
    const ended = wasRestorable.current && !model.restorable;
    wasRestorable.current = model.restorable;
    if (!ended || !undoToast.current) return;
    const inToast = document.activeElement?.closest(".toast") != null;
    undoToast.current.dismiss();
    undoToast.current = null;
    if (inToast) downloadButton.current?.focus();
  }, [model.restorable]);

  const undo = async () => {
    undoToast.current = null;
    focusNext.current = "remove";
    try {
      await service.restore(model.id);
      toast(t.restored(name), { kind: "success", id: tid });
    } catch (error) {
      focusNext.current = null;
      const code = codeOf(error);
      toast(code === "OCR_NOT_HELD" ? t.undoGone : code === "OCR_BUSY" ? t.errors.MODULE_BUSY : messageOf(error), { kind: "error", id: tid });
    }
  };
  const remove = async () => {
    const freed = model.size;
    focusNext.current = "download";
    try {
      await service.remove(model.id);
    } catch (error) {
      focusNext.current = null;
      return void toast(codeOf(error) === "OCR_BUSY" ? t.errors.MODULE_BUSY : messageOf(error), { kind: "error", id: tid });
    }
    const shown = toast(t.removed(name, t.mb(freed)), {
      kind: "success",
      id: tid,
      duration: UNDO_TOAST_MS,
      actions: [{ label: t.undo, undo: true, onClick: () => void undo() }],
      onRetire: () => {
        if (undoToast.current === shown) undoToast.current = null;
      },
    });
    undoToast.current = shown;
  };
  return (
    <div role="group" aria-labelledby={`${id}-name`} aria-describedby={`${id}-note`} className="set-sub">
      <p>
        <b id={`${id}-name`}>{name}</b>
      </p>
      <p id={`${id}-note`} className="muted">
        {model.id === "fast" ? t.fastNote : t.secondNote}
      </p>
      {model.installed && <p className="muted">{t.uses(t.mb(model.size))}</p>}
      {model.update && <p>{t.updateReady(t.mb(model.downloadSize))}</p>}
      {mine && job.state === "downloading" && (
        <div className="update-progress-row">
          <progress className="update-progress" aria-label={t.progressLabel} {...(job.total ? { max: job.total, value: job.received } : {})} />
          <span className="update-progress-text">{job.received > 0 ? t.progress(job.received, job.total) : <><WorkingMoon />{t.downloading}</>}</span>
        </div>
      )}
      {mine && job.state === "checking" && (
        <p role="status">
          <WorkingMoon />
          {t.checking}
        </p>
      )}
      <div className="set-actions">
        {mine && job.state === "downloading" ? (
          <Button variant="ghost" onClick={() => void service.cancel()}>
            {t.cancel}
          </Button>
        ) : (
          <>
            {!model.installed && !model.offered && <p className="muted">{t.needsUpdate}</p>}
            {!model.installed && model.offered && (
              <Button ref={downloadButton} variant="primary" disabled={busy} onClick={() => void service.install(model.id)}>
                {t.download(t.mb(model.downloadSize))}
              </Button>
            )}
            {model.update && (
              <Button variant="primary" disabled={busy} onClick={() => void service.install(model.id)}>
                {t.update}
              </Button>
            )}
            {model.installed && (
              <Button ref={removeButton} variant="ghost" disabled={busy} onClick={() => void remove()}>
                {t.remove}
              </Button>
            )}
          </>
        )}
      </div>
      {mine && job.state === "failed" && (
        // Cancelled is the person's own choice: said, not alarmed.
        <p role={job.reason === "cancelled" ? "status" : "alert"} className={job.reason === "cancelled" ? "muted" : "alert alert-danger"}>
          {t.failed[job.reason]}
        </p>
      )}
    </div>
  );
}
