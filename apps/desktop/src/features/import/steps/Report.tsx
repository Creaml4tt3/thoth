import type { ImportReport } from "@thoth/importer-core";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { tipIfClipped } from "@thoth/app-ui/ui/Tooltip.tsx";
import { useDesktopStrings } from "../../../strings/index.ts";
import { Stat, WarningKinds } from "./Preview.tsx";
import type { Guard } from "../guard.ts";

/**
 * Step 5, Done: the report, and what is next. A run that stopped or failed part-way keeps what came in and offers
 * "Import the other N" (a resume of the same job), and "Remove what was imported…" (asks first). The source was only
 * read.
 */
export function Report({ report, where, openLabel, openName, onOpen, onOther, onAgain, onRemove, guard }: {
  report: ImportReport;
  /** Where the import went, as it reads in a sentence. */
  where: string;
  openLabel: string;
  openName: string;
  onOpen(): void;
  onOther(): void;
  onAgain(): void;
  /** Absent where the job's record cannot say what it wrote. */
  onRemove?: () => void;
  guard: Guard;
}) {
  const w = useDesktopStrings().wizard;
  const t = w.report;
  const total = report.imported.pages + report.imported.attachments + report.imported.databases;
  return (
    <div className="wz-step" data-testid="import-report">
      <p className="muted">{t.lede(where)}</p>
      <div className="wz-stats" role="group" aria-label={t.results}>
        <Stat label={t.stats.pages} value={report.imported.pages} />
        <Stat label={t.stats.attachments} value={report.imported.attachments} />
        <Stat label={t.stats.databases} value={report.imported.databases} />
        <Stat label={t.stats.skipped} value={report.skipped} />
        <Stat label={t.stats.failed} value={report.failed.length} />
        <Stat label={t.stats.warnings} value={report.warnings.length} />
      </div>
      {report.failed.length > 0 && (
        <section aria-labelledby="wz-failed">
          <h4 id="wz-failed" className="label">
            {t.failedItems}
          </h4>
          <ul className="wz-examples">
            {report.failed.map((f) => (
              <li key={f.sourcePath} className="mono">
                {f.sourcePath}: {f.error}
              </li>
            ))}
          </ul>
        </section>
      )}
      {report.links && <p className="muted">{t.links(report.links.resolved, report.links.unresolved, report.links.ambiguous)}</p>}
      <WarningKinds warnings={report.warnings} {...(report.left > 0 ? { extra: { skip: t.notYet(report.left) } } : {})} />
      <p className="wz-safe">{t.safe}</p>
      <div className="wz-actions">
        {onRemove && total > 0 && report.left > 0 && (
          <Button variant="ghost" onClick={guard(onRemove)}>
            {w.undo.remove}
          </Button>
        )}
        <Button variant="ghost" onClick={guard(onAgain)}>
          {t.again}
        </Button>
        {report.left > 0 && (
          <Button variant={total > 0 ? "ghost" : "primary"} onClick={guard(onOther)}>
            {t.other(report.left)}
          </Button>
        )}
        {total > 0 && (
          <Button variant="primary" onClick={guard(onOpen)} aria-label={openLabel} {...tipIfClipped(openName)}>
            <span className="wz-open-label">{openName}</span>
          </Button>
        )}
      </div>
    </div>
  );
}
