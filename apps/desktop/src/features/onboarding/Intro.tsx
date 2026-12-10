import { useMemo, useRef, useState } from "react";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { WorkingMoon } from "@thoth/app-ui/ui/WorkingMoon.tsx";
import { moonAge } from "@thoth/app-ui/home/moon.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { ImportWizard } from "../import/LazyImportWizard.tsx";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { seedWelcome } from "./welcome.ts";
import { MoonDisc } from "./MoonDisc.tsx";
import { dragRegion } from "../../platform/window-glass.ts";

/**
 * Shown once for an empty Private Space, on the same floating page as the first screen: start writing, which writes
 * the Welcome pages the first time (ADR-0032) and hands back the page to open, or bring notes in first. While the
 * Welcome pages are written a small moon fills in the button (motion rule 8); a second press does nothing.
 */
export function Intro({ onContinue }: { onContinue(welcome?: string): void }) {
  const { connection, vault, openPage, openFolder } = useSession();
  const t = useDesktopStrings().onboarding;
  const lang = useStrings().lang;
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const age = useMemo(() => moonAge(new Date()), []);

  const start = () => {
    if (started.current) return;
    started.current = true;
    setBusy(true);
    // The pages are a help, not the user's data: if they cannot be written, the space opens as it is.
    void seedWelcome(vault, lang)
      .catch(() => null)
      .then((welcome) => onContinue(welcome ?? undefined));
  };

  if (importing) {
    return (
      <main className="onboarding onboarding-wizard" {...dragRegion()}>
        <div className="onboarding-panel wizard-panel">
          <ImportWizard
            onClose={() => {
              setImporting(false);
              onContinue();
            }}
            onOpenFolder={(folder) => {
              setImporting(false);
              onContinue();
              openFolder(folder);
            }}
            onOpenPage={openPage}
          />
        </div>
      </main>
    );
  }

  return (
    <main className="onboarding onboarding-ready" {...dragRegion()}>
      <div className="onboarding-panel ready-panel">
        <div className="ready-inner">
          <span className="ready-mark" aria-hidden="true">
            <MoonDisc className="ready-moon" age={age} />
            <Mark size={40} />
          </span>
          <h1 className="first-title ready-title">{t.ready}</h1>
          <p className="first-lede">
            <b>{connection.label}</b>
            {t.readyLede}
          </p>
          <div className="ready-ctas">
            <Button variant="primary" onClick={start} disabled={busy} aria-busy={busy || undefined} data-autofocus>
              {busy && <WorkingMoon />}
              {t.startWriting}
            </Button>
            <Button variant="ghost" onClick={() => setImporting(true)} disabled={busy}>
              {t.importFrom}
            </Button>
          </div>
        </div>
      </div>
    </main>
  );
}
