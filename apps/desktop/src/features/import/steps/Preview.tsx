import type { ImportManifest, ImportPreview } from "@thoth/importer-core";
import type { ImportWarning } from "@thoth/domain";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useDesktopStrings } from "../../../strings/index.ts";
import { describeWarning, SEVERITY_ORDER, WARNING_KINDS, warningKind, type WarningKind } from "../warnings.ts";
import type { Guard } from "../guard.ts";

export interface WarningGroup {
  code: string;
  severity: string;
  count: number;
  examples: { sourcePath?: string | undefined; message: string }[];
}

/** Groups warnings by code, worst severity first. */
export function groupWarnings(warnings: readonly ImportWarning[]): WarningGroup[] {
  const groups = new Map<string, WarningGroup>();
  for (const w of warnings) {
    const g = groups.get(w.code) ?? { code: w.code, severity: w.severity, count: 0, examples: [] };
    g.count++;
    if (SEVERITY_ORDER[w.severity]! < SEVERITY_ORDER[g.severity]!) g.severity = w.severity;
    if (g.examples.length < 5) g.examples.push({ sourcePath: w.sourcePath, message: w.message });
    groups.set(w.code, g);
  }
  return [...groups.values()].sort((a, b) => SEVERITY_ORDER[a.severity]! - SEVERITY_ORDER[b.severity]! || b.count - a.count);
}

/** Every warning in a manifest (and source rejections). */
export const manifestWarnings = (manifest: ImportManifest): ImportWarning[] => [...manifest.warnings, ...manifest.items.flatMap((i) => i.warnings)];

export function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="wz-stat">
      <b>{value}</b>
      <span>{label}</span>
    </div>
  );
}

export function WarningList({ groups }: { groups: WarningGroup[] }) {
  const w = useDesktopStrings().wizard;
  return (
    <ul className="wz-warnings">
      {groups.map((g) => {
        const info = describeWarning(g.code, w);
        return (
          <li key={g.code} data-severity={g.severity}>
            <b>{info.title}</b> <span className="badge badge-muted">{g.count}</span>
            <p>{info.explanation}</p>
            <details>
              <summary>{w.preview.files}</summary>
              <ul className="wz-examples">
                {g.examples.map((e, i) => (
                  <li key={i} className="mono">
                    {e.sourcePath ? `${e.sourcePath}: ` : ""}
                    {e.message}
                  </li>
                ))}
                {g.count > g.examples.length && <li className="muted">{w.preview.andMore(g.count - g.examples.length)}</li>}
              </ul>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

/** What the scan found, as its three kinds: what won't come in, what comes in differently, and what is good to know. */
export function WarningKinds({ warnings, extra }: { warnings: readonly ImportWarning[]; extra?: Partial<Record<WarningKind, string>> }) {
  const w = useDesktopStrings().wizard;
  const groups = groupWarnings(warnings);
  const by = (kind: WarningKind) => groups.filter((g) => warningKind(g.code, g.severity) === kind);
  const shown = WARNING_KINDS.filter((kind) => by(kind).length > 0 || extra?.[kind]);
  if (shown.length === 0) return <p className="muted">{w.preview.noWarnings}</p>;
  return (
    <>
      {shown.map((kind) => (
        <section key={kind} className="wz-kind" data-kind={kind} aria-labelledby={`wz-kind-${kind}`}>
          <h4 id={`wz-kind-${kind}`} className="label">
            {w.preview.kinds[kind]}
          </h4>
          {extra?.[kind] && <p className="muted">{extra[kind]}</p>}
          {by(kind).length > 0 && <WarningList groups={by(kind)} />}
        </section>
      ))}
    </>
  );
}

/** Step 2, Scan: what the scan found. Nothing is written yet. */
export function Preview({ preview, manifest, onBack, onNext, guard }: { preview: ImportPreview; manifest: ImportManifest; onBack(): void; onNext(): void; guard: Guard }) {
  const w = useDesktopStrings().wizard;
  const t = w.preview;
  const { links } = preview;
  return (
    <div className="wz-step">
      <p className="muted">{t.lede}</p>
      <div className="wz-stats" role="group" aria-label={t.contents}>
        <Stat label={t.stats.pages} value={preview.pages} />
        <Stat label={t.stats.folders} value={preview.folders} />
        <Stat label={t.stats.attachments} value={preview.attachments} />
        <Stat label={t.stats.databases} value={preview.databases} />
        <Stat label={t.stats.skipped} value={preview.skipped} />
      </div>
      <section aria-labelledby="wz-links">
        <h4 id="wz-links" className="label">
          {t.links}
        </h4>
        <div className="wz-stats" role="group" aria-label={t.links}>
          <Stat label={t.linkStats.resolved} value={links.resolved} />
          <Stat label={t.linkStats.unresolved} value={links.unresolved} />
          <Stat label={t.linkStats.ambiguous} value={links.ambiguous} />
          <Stat label={t.linkStats.external} value={links.external} />
        </div>
      </section>
      {preview.previousImports.length > 0 && (
        <p role="note" className="alert alert-warning">
          {t.already(preview.previousImports.length, preview.previousImports.map((p) => p.destinationRoot || w.source.topLevel).join(", "))}
        </p>
      )}
      <WarningKinds warnings={manifestWarnings(manifest)} {...(preview.duplicateTitles.length > 0 ? { extra: { info: `${t.duplicates(preview.duplicateTitles.length)}. ${t.duplicatesNote}` } } : {})} />
      <p className="wz-safe">{t.safe}</p>
      <div className="wz-actions">
        <Button variant="quiet" onClick={guard(onBack)}>
          {w.back}
        </Button>
        <Button variant="primary" onClick={guard(onNext)}>
          {w.continue}
        </Button>
      </div>
    </div>
  );
}
