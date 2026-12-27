import { useEffect, useMemo, useRef, useState } from "react";
import type { ConnectedApps } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { Mark } from "@thoth/app-ui/ui/Mark.tsx";
import { copyText } from "@thoth/app-ui/editor/link-cards.ts";
import { moonAge } from "@thoth/app-ui/home/moon.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { dragRegion } from "../../platform/window-glass.ts";
import { AppList, setupJson } from "../connected-apps/AppList.tsx";
import { rows } from "../connected-apps/app-rows.ts";
import { useAiApps } from "../connected-apps/use-ai-apps.ts";
import { MoonDisc } from "./MoonDisc.tsx";
import { tryPage } from "./try-question.ts";
import ibis from "./art/ibis.webp";
import "../connected-apps/connected-apps.css";
import "./onboarding.css";

/**
 * "Connect your AI apps" (0.21.0): shown once, after the person's very first Private Space is chosen. The same list as
 * Settings, a question to try that this Private Space can answer, and the choice about memories. Its way on is always
 * there: Not now, Finish later once an app is added, Done once one is connected. Where apps cannot connect at all it
 * goes on by itself.
 */
export function ConnectApps({ connectedApps, welcome, onDone }: { connectedApps: ConnectedApps; welcome: string | null; onDone(): void }) {
  const { vault, connection, revision } = useSession();
  const t = useDesktopStrings().aiApps.first;
  const said = useDesktopStrings().aiApps;
  const apps = useAiApps(connectedApps);
  const { settings, status } = apps;
  const [about, setAbout] = useState<string | null>(null);
  const [copied, setCopied] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const age = useMemo(() => moonAge(new Date()), []);

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    let live = true;
    void vault.listPages().then(
      (pages) => live && setAbout(tryPage(pages, welcome)?.title ?? null),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [vault, welcome, revision]);
  const cannot = settings !== null && (!settings.available || !settings.setup);
  const done = useRef(onDone);
  done.current = onDone;
  useEffect(() => {
    if (cannot) done.current();
  }, [cannot]);

  const copy = (text: string) =>
    void copyText(text).then(
      () => setCopied(said.copied),
      () => setCopied(said.copyFailed),
    );
  const shown = settings && status ? rows(status, settings, connection.root, {}) : [];
  const connected = shown.some((r) => r.state === "connected");
  const added = shown.some((r) => r.state !== "ready" && status![r.app].server === "this");
  const asks = settings?.memories === false;
  const question = about === null ? null : t.question(about);

  return (
    <main className="onboarding onboarding-connect" {...dragRegion()}>
      <div className="onboarding-panel connect-panel">
        <header className="connect-head">
          <p className="first-brand">
            <Mark size={20} /> Thoth
          </p>
          <h1 ref={heading} className="first-title connect-title" tabIndex={-1}>
            {t.title}
          </h1>
          <p className="first-lede">{t.lede}</p>
          {question && (
            <div className="connect-try">
              <span className="connect-try-label">{t.tryIt}</span>
              <p>{question}</p>
              <Button small onClick={() => copy(question)}>
                <Icon name="copy" size={14} /> {t.copy}
              </Button>
            </div>
          )}
        </header>
        <section className="connect-space" aria-labelledby="connect-space">
          <div className="connect-art" aria-hidden="true">
            <MoonDisc className="first-moon" age={age} />
            <img className="first-ibis" src={ibis} alt="" width={414} height={720} />
          </div>
          <div className="connect-terms">
            <h2 id="connect-space">
              <Icon name="folder" size={16} /> <span className="connect-space-name">{connection.label}</span> <small>{t.space}</small>
            </h2>
            <p>{t.terms}</p>
            <hr />
            <h3>{t.memory}</h3>
            <p id="connect-memory">{asks ? t.memoryAsk : t.memoryAuto}</p>
            <label>
              <input
                type="checkbox"
                checked={asks}
                disabled={settings === null}
                aria-describedby="connect-memory"
                onChange={(e) => void connectedApps.configure({ memories: !e.target.checked }).then(apps.setSettings, () => void apps.reload())}
              />
              {t.askFirst}
            </label>
          </div>
        </section>
        <div className="connect-apps">
          <AppList connectedApps={connectedApps} apps={apps} place="first-run" />
          <p className="connect-fine">{t.fine}</p>
          <footer className="connect-foot">
            {settings?.setup && (
              <Button variant="quiet" onClick={() => copy(setupJson(settings.setup!))}>
                {t.copySetup}
              </Button>
            )}
            <span role="status" className="connect-copied">
              {copied}
            </span>
            <Button variant={connected ? "primary" : "ghost"} className="connect-go" onClick={onDone}>
              {connected ? t.done : added ? t.later : t.notNow}
              <Icon name="chevron-right" size={14} />
            </Button>
          </footer>
        </div>
      </div>
    </main>
  );
}
