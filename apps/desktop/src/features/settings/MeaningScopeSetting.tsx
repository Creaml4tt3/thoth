import { useEffect, useState } from "react";
import type { MeaningModule, MeaningScope, MeaningSearch } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useDesktopStrings } from "../../strings/index.ts";
import { MODULE_FAILURES } from "../modules/meaning-service.ts";
import { ProgressLine } from "../modules/ProgressLine.tsx";

const SCOPES: MeaningScope[] = ["memories", "all"];

/**
 * Settings → Private Space → Search by meaning (Phase 2): a two-option radio group, Memories or Memories and notes,
 * kept by the host for this Private Space. The group's name carries the chosen option. While the first build runs it
 * shows its progress (a window that opens mid-build starts from the host's numbers); without the module the choice is
 * off and says where to get it.
 */
export function MeaningScopeSetting({ meaning, modules, onOpenModules }: { meaning: MeaningSearch; modules?: MeaningModule | undefined; onOpenModules(): void }) {
  const d = useDesktopStrings();
  const t = d.settings.meaningScope;
  const [scope, setScope] = useState<MeaningScope>("memories");
  const [building, setBuilding] = useState<{ done: number; total: number } | null>(null);
  const [installed, setInstalled] = useState<boolean | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const offs: (() => void)[] = [];
    const keep = (off: () => void) => (live ? offs.push(off) : off());
    void meaning
      .scope()
      .then((state) => {
        if (!live) return;
        setScope(state.scope);
        setBuilding(state.building);
      })
      .catch(() => undefined);
    // Installed: the host has thresholds for the model. Asked again when the module's card changes (a download ends).
    const ask = () =>
      void meaning
        .status()
        .then((s) => live && setInstalled(s !== null))
        .catch(() => live && setInstalled(false));
    ask();
    void modules?.onProgress(ask).then(keep);
    void meaning
      .onBuildProgress?.(({ done, total, failed }) => {
        if (failed) {
          setBuilding(null);
          if (MODULE_FAILURES.has(failed)) setError((d.modules.errors as Record<string, string>)[failed] ?? d.modules.failed.failed);
          return;
        }
        setBuilding(done >= total ? null : { done, total });
      })
      .then(keep);
    return () => {
      live = false;
      for (const off of offs) off();
    };
  }, [meaning, modules]);

  const choose = async (next: MeaningScope) => {
    const before = scope;
    setError(null);
    setScope(next);
    if (next === "memories") setBuilding(null);
    try {
      setScope(await meaning.setScope(next));
    } catch (e) {
      setScope(before);
      const code = (e as { code?: unknown })?.code;
      setError((d.modules.errors as Record<string, string>)[typeof code === "string" ? code : ""] ?? d.modules.failed.failed);
    }
  };

  const missing = installed === false;
  return (
    <div className="set-sub">
      <h3 id="set-meaning-scope">{t.title}</h3>
      <p className="muted">{t.note}</p>
      {/* The chosen option is in the name, so a screen reader hears the state when it lands on the group. */}
      <div role="radiogroup" aria-label={`${t.title}: ${t[scope]}`} className="mode-choices">
        {SCOPES.map((s) => (
          <label key={s} className="mode-choice">
            <input type="radio" name="meaning-scope" value={s} checked={scope === s} disabled={missing} onChange={() => void choose(s)} />
            <b>{t[s]}</b>
          </label>
        ))}
      </div>
      {missing && (
        <div className="set-actions">
          <p className="muted">{t.needsModule}</p>
          <Button variant="ghost" small onClick={onOpenModules}>
            {d.pdfToPage.openSettings}
          </Button>
        </div>
      )}
      {scope === "all" && !missing && <p className="muted">{t.offHint}</p>}
      {building && <ProgressLine done={building.done} total={building.total} text={t.building(building.done, building.total)} />}
      {error && (
        <p role="alert" className="alert alert-danger">
          {error}
        </p>
      )}
    </div>
  );
}
