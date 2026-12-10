import { useEffect, useState } from "react";
import type { ImportManifest } from "@thoth/importer-core";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import type { ImportService } from "../service.ts";
import { useDesktopStrings } from "../../../strings/index.ts";
import type { Format, System } from "../model.ts";
import type { Guard } from "../guard.ts";

/**
 * Step 1, Source: Notion or a folder of Markdown, how to get it ready (the old Instructions step), and the pick, which
 * scans at once. Also lists unfinished jobs with Resume.
 */
export function ChooseSource({ service, revision, system, onSystem, scanning, error, onPick, onResume, resumeDisabled, guard }: {
  service: ImportService;
  revision: number;
  system: System;
  onSystem(system: System): void;
  scanning: boolean;
  error: string | null;
  onPick(format: Format): void;
  onResume(job: ImportManifest): void;
  resumeDisabled: boolean;
  guard: Guard;
}) {
  const w = useDesktopStrings().wizard;
  const t = w.source;
  const [jobs, setJobs] = useState<ImportManifest[]>([]);
  useEffect(() => {
    let live = true;
    void service.listJobs().then((list) => live && setJobs(list)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [service, revision]);
  // Notion exports a ZIP; a vault or Bear export is a folder. The other kind stays one click away.
  const formats: Format[] = system === "notion" ? ["zip", "folder"] : ["folder", "zip"];

  return (
    <div className="wz-step">
      <fieldset className="wz-choices" disabled={scanning}>
        <legend className="sr-only">{t.question}</legend>
        {(["notion", "obsidian"] as const).map((id) => (
          <label key={id} className="wz-choice" data-selected={system === id}>
            <input type="radio" name="system" value={id} checked={system === id} onChange={() => onSystem(id)} />
            <span>
              <b>{t.names[id]}</b>
              <span className="muted">{t.hints[id]}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <p className="wz-how">
        <b>{t.ready}</b> {t.how[system]}
      </p>
      {system === "obsidian" && <p className="wz-how">{t.bear}</p>}
      {scanning && (
        <p role="status" className="alert">
          {t.scanning}
        </p>
      )}
      {error && (
        <p role="alert" className="alert alert-danger">
          {error}
        </p>
      )}
      <div className="wz-actions">
        {formats.map((format, i) => (
          <Button key={format} variant={i === 0 ? "primary" : "ghost"} disabled={scanning} onClick={guard(() => onPick(format))}>
            {t[format]}
          </Button>
        ))}
      </div>
      {jobs.length > 0 && (
        <section className="wz-jobs" aria-labelledby="wz-jobs-title">
          <h3 id="wz-jobs-title" className="label">
            {t.unfinished}
          </h3>
          <ul>
            {jobs.map((job) => {
              const done = job.items.filter((i) => i.state === "committed").length;
              const total = job.items.filter((i) => i.state !== "skipped").length;
              return (
                <li key={job.jobId} className="wz-job">
                  <span>
                    <b>{job.sourceLabel}</b> <span className="badge badge-muted">{job.state === "cancelled" || job.state === "failed" ? t.state[job.state] : t.state.interrupted}</span>
                    <span className="muted wz-sub">{t.progress(done, total, job.options.destinationRoot || t.topLevel)}</span>
                  </span>
                  <Button variant="ghost" small disabled={resumeDisabled} onClick={guard(() => onResume(job))} aria-label={t.resumeLabel(job.sourceLabel)}>
                    {t.resume}
                  </Button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </div>
  );
}
