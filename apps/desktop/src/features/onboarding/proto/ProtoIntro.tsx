import { useMemo, useRef, useState } from "react";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { ImportWizard } from "../../import/LazyImportWizard.tsx";
import { useSession } from "../../../app/context.ts";
import { useDesktopStrings } from "../../../strings/index.ts";
import { seedWelcome } from "../welcome.ts";
import { MoonDisc, moonPhase } from "./moon.tsx";
import "./proto.css";

/**
 * Mock-up (`pnpm proto` only) of `Intro.tsx` in the 0.15.0 frame: the same two ways on (Start writing, which writes
 * the Welcome pages once, or Import first), on the floating page. While the Welcome pages are written, a small moon
 * fills in the button instead of a spinner; a second press does nothing.
 */
export function ProtoIntro({ onContinue }: { onContinue(welcome?: string): void }) {
  const { connection, vault, openPage, openFolder } = useSession();
  const t = useDesktopStrings().onboarding;
  const lang = useStrings().lang;
  const [importing, setImporting] = useState(false);
  const [busy, setBusy] = useState(false);
  const started = useRef(false);
  const phase = useMemo(() => moonPhase(), []);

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
      <main className="pfr-ground">
        <div className="pfr-panel pfr-wizard">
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
    <main className="pfr-ground">
      <div className="pfr-panel pfr-ready">
        <div className="pfr-ready-inner">
          <span className="pfr-ready-mark" aria-hidden="true">
            <MoonDisc className="pfr-ready-moon" phase={phase} size={88} />
            <Mark size={40} />
          </span>
          <h1 className="pfr-title pfr-ready-title">{t.ready}</h1>
          <p className="pfr-lede">
            <b>{connection.label}</b>
            {t.readyLede}
          </p>
          <div className="pfr-ctas">
            <Button variant="primary" className="pfr-btn" onClick={start} disabled={busy} aria-busy={busy || undefined} data-autofocus>
              {busy && <span className="pfr-fill" aria-hidden="true" />}
              {t.startWriting}
            </Button>
            <Button variant="quiet" className="pfr-btn pfr-btn-quiet" onClick={() => setImporting(true)} disabled={busy}>
              {t.importFrom}
            </Button>
          </div>
        </div>
      </div>
    </main>
  );
}
