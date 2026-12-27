import { type ReactNode, useEffect, useState } from "react";
import type { ConnectedApps } from "@thoth/platform";
import { copyText } from "@thoth/app-ui/editor/link-cards.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Icon } from "@thoth/app-ui/ui/Icon.tsx";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import ibis from "../onboarding/art/ibis.webp";
import { tryPage } from "../onboarding/try-question.ts";
import { currentOs } from "../settings/path.ts";
import { rows } from "./app-rows.ts";
import { useAiApps } from "./use-ai-apps.ts";
import "./connected-apps.css";

/** Cards dismissed on this computer: `use`, and each app's Almost there. */
const DISMISSED = "thoth.desktop.connectDismissed";
/** The apps found on this computer before: another one gets a card. Absent until the first read, whose apps are not news. */
const SEEN = "thoth.desktop.appsSeen";

function load(key: string): string[] | null {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(key) ?? "null");
    return Array.isArray(list) ? list.map(String) : null;
  } catch {
    return null;
  }
}
function add(key: string, ids: readonly string[]): string[] {
  const all = [...new Set([...(load(key) ?? []), ...ids])];
  try {
    localStorage.setItem(key, JSON.stringify(all));
  } catch {
    // Not kept: the card comes back in the next window.
  }
  return all;
}

/**
 * The one card about AI apps on Home (0.21.0), the first of: an app is set up but not connected yet, a new app is on
 * this computer, nothing is set up. Nothing while the apps are not read, or cannot be.
 */
export function HomeConnect({ connectedApps }: { connectedApps: ConnectedApps }) {
  const { vault, connection, revision, openSettings } = useSession();
  const { lang } = useStrings();
  const t = useDesktopStrings().aiApps;
  const { settings, status, unread } = useAiApps(connectedApps, { maxAgeMs: 60_000 });
  const [dismissed, setDismissed] = useState(() => load(DISMISSED) ?? []);
  const [seen, setSeen] = useState(() => load(SEEN));
  const [question, setQuestion] = useState<string | null>(null);
  const [copied, setCopied] = useState("");

  const shown = settings?.available && settings.setup && status && !unread ? rows(status, settings, connection.root, {}) : null;
  // The first read's apps are not new, and one set up already never is.
  const known = shown?.filter((r) => seen === null || r.state !== "ready").map((r) => r.app).filter((app) => !seen?.includes(app));
  const news = known && (seen === null || known.length > 0) ? known.join() : null;
  useEffect(() => {
    if (news !== null) setSeen(add(SEEN, news.split(",").filter(Boolean)));
  }, [news]);

  // An app whose own name Thoth does not know yet is left out: Thoth could not see it finish.
  const almost = shown?.filter((r) => r.state === "added" && status![r.app].names.length > 0 && !dismissed.includes(r.app)).map((r) => r.app) ?? [];
  const waiting = almost.length > 0;
  useEffect(() => {
    if (!waiting) return;
    let live = true;
    void vault.listPages().then(
      (pages) => {
        const page = tryPage(pages, null);
        if (live) setQuestion(page && t.first.question(page.title));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [waiting, vault, revision, t]);

  if (!shown) return null;
  const review = () => openSettings("connected-apps");
  const dismiss = (key: string, ids: readonly string[]) => {
    if (key === SEEN) setSeen(add(key, ids));
    else setDismissed(add(key, ids));
    // Its button goes with it: the keyboard goes on from the page's title.
    document.querySelector<HTMLElement>(".home-view h1")?.focus();
  };
  const card = (title: string, line: string, action: ReactNode, onDismiss: () => void) => (
    <section className="home-connect" aria-labelledby="home-connect" data-testid="home-connect">
      <img src={ibis} alt="" />
      <div>
        <h2 id="home-connect">{title}</h2>
        <p>{line}</p>
      </div>
      {action}
      <button type="button" className="icon-btn" aria-label={t.home.dismiss} title={t.home.dismiss} onClick={onDismiss}>
        <Icon name="close" size={16} />
      </button>
    </section>
  );

  if (waiting) {
    const names = new Intl.ListFormat(lang).format(almost.map((app) => t.names[app]));
    return card(
      t.home.almost,
      t.home.almostLine(names),
      question && (
        <>
          <p className="home-connect-ask">{question}</p>
          <Button
            small
            onClick={() =>
              void copyText(question).then(
                () => setCopied(t.copied),
                () => setCopied(t.copyFailed),
              )
            }
          >
            <Icon name="copy" size={14} /> {t.first.copy}
          </Button>
          <span role="status">{copied}</span>
        </>
      ),
      () => dismiss(DISMISSED, almost),
    );
  }
  const found = seen === null ? undefined : shown.find((r) => r.state === "ready" && !seen.includes(r.app));
  if (found) {
    const act = () => dismiss(SEEN, [found.app]);
    const open = () => {
      act();
      review();
    };
    return card(
      t.home.found(t.names[found.app], currentOs()),
      t.home.foundLine,
      <Button small onClick={open}>
        {t.home.review}
      </Button>,
      act,
    );
  }
  if (shown.length === 0 || shown.some((r) => r.state !== "ready") || settings!.apps.length > 0 || dismissed.includes("use")) return null;
  return card(
    t.home.use,
    t.home.useLine,
    <Button small onClick={review}>
      {t.home.connect}
    </Button>,
    () => dismiss(DISMISSED, ["use"]),
  );
}
