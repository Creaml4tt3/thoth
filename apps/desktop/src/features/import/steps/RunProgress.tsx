import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useDesktopStrings } from "../../../strings/index.ts";
import type { RunView } from "../useImportRun.ts";
import type { Guard } from "../guard.ts";

const PHASES = ["staging", "verifying", "committing"] as const;

/** Step 4, Import: progress by phase, Stop (what is already in stays), and per-item errors as they happen. */
export function RunProgress({ view, where, onStop, guard }: { view: RunView; where: string; onStop(): void; guard: Guard }) {
  const t = useDesktopStrings().wizard.run;
  return (
    <div className="wz-step">
      <p className="muted">{t.lede(where)}</p>
      <ul className="wz-phases">
        {PHASES.map((phase) => {
          const p = view.progress[phase];
          const label = t.phases[phase];
          return (
            <li key={phase}>
              <label htmlFor={`wz-p-${phase}`}>{label}</label>
              <progress id={`wz-p-${phase}`} max={p?.total ?? 1} value={p?.done ?? 0} aria-label={label} />
              <span className="muted mono">{p ? `${p.done} / ${p.total}` : t.waiting}</span>
            </li>
          );
        })}
      </ul>
      {view.failed.length > 0 && (
        <section aria-labelledby="wz-errs">
          <h4 id="wz-errs" className="label">
            {t.errors(view.failed.length)}
          </h4>
          <ul className="wz-examples" role="list">
            {view.failed.map((f) => (
              <li key={f.sourcePath} className="mono">
                {f.sourcePath}: {f.error}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="muted">{t.note}</p>
      <div className="wz-actions">
        <Button variant="danger" onClick={guard(onStop)} disabled={view.cancelling}>
          {t.stop}
        </Button>
      </div>
    </div>
  );
}
