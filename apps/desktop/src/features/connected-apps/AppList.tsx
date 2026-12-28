import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { ConnectedApps, ConnectedAppsSettings, SetupApp, SetupPart } from "@thoth/platform";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { armAfter, once } from "@thoth/app-ui/ui/guards.ts";
import { copyText } from "@thoth/app-ui/editor/link-cards.ts";
import { useStrings } from "@thoth/app-ui/strings/index.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { currentOs, withTilde } from "../settings/path.ts";
import { rows, unmatched, type AppRow } from "./app-rows.ts";
import { folderName } from "./names.ts";
import { offered } from "./skills-offered.ts";
import { installThothSkills, skillPath, THOTH_SKILLS } from "./thoth-skills.ts";
import { useOfferSkills, type AiApps } from "./use-ai-apps.ts";

const LETTERS: Record<SetupApp, string> = { "claude-code": "CC", codex: "CX", "claude-desktop": "CD", cursor: "CU" };

/** A word for a POSIX shell: as it is when it is safe, else in single quotes. */
const shellWord = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`);
export const claudeCommand = (setup: { command: string; args: string[] }) => ["claude", "mcp", "add", "--scope", "user", "thoth", "--", setup.command, ...setup.args].map(shellWord).join(" ");
const CLAUDE_REMOVE = "claude mcp remove --scope user thoth";
/** The setup to paste into any other app's MCP settings. */
export const setupJson = (setup: { command: string; args: string[] }) => JSON.stringify({ mcpServers: { thoth: { command: setup.command, args: setup.args } } }, null, 2);

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
const codeOf = (error: unknown) => (error as { code?: string } | null)?.code;
/** The two that read an instruction file and skills folders Thoth can add to. */
const reads = (app: SetupApp): app is "claude-code" | "codex" => app === "claude-code" || app === "codex";

type Action = "setUp" | "update" | "disconnect" | "turnOn" | "allow" | "dontAllow" | "instruct" | "check";
/** An action that failed: why, what Try again does, and a command the person can run instead. */
type Failure = { reason: string; again: Action; command?: string };

/** When an app was last used, in words: "just now", then minutes, hours and days ago. */
function ago(iso: string, lang: string, now = Date.now()): string | null {
  const minutes = Math.floor((now - Date.parse(iso)) / 60_000);
  if (!(minutes >= 2)) return null;
  const format = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  if (minutes < 60) return format.format(-minutes, "minute");
  return minutes < 48 * 60 ? format.format(-Math.floor(minutes / 60), "hour") : format.format(-Math.floor(minutes / 1440), "day");
}

/**
 * The AI apps on this computer (spec 2026-12-26): one row each, with its state, one button and "What changes", which
 * names every file before anything is written. Set up does everything in one press, and each part can be done again, so
 * Try again repeats the press. It never allows an app: the person answers the app's first request, here in its row or
 * on the waiting card. One action runs at a time.
 */
export function AppList({ connectedApps, apps, place }: { connectedApps: ConnectedApps; apps: AiApps; place: "first-run" | "settings" }) {
  const { vault, connection, refresh } = useSession();
  const root = connection.root;
  const quietSkills = useOfferSkills(connectedApps);
  const { settings, status, unread, reload } = apps;
  const t = useDesktopStrings().aiApps;
  const words = useDesktopStrings().connectedApps;
  const lang = useStrings().lang;
  const headingId = useId();
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const [failures, setFailures] = useState<Partial<Record<SetupApp, Failure>>>({});
  const [notes, setNotes] = useState<Partial<Record<SetupApp, string[]>>>({});
  const [said, setSaid] = useState("");
  /** An answer to an app without a row of its own that could not be saved. */
  const [unsaved, setUnsaved] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const os = currentOs();
  // Under the screen's own title, or under the section's in Settings.
  const [Title, Name] = place === "settings" ? (["h3", "h4"] as const) : (["h2", "h3"] as const);

  const without = <T,>(all: Partial<Record<SetupApp, T>>, app: SetupApp) => ({ ...all, [app]: undefined });
  const note = (app: SetupApp, ...lines: string[]) => setNotes((all) => ({ ...all, [app]: [...(all[app] ?? []), ...lines] }));

  /** Connected apps on and this Private Space shared: only what is not yet, on the host's settings as they are now. */
  const share = async (): Promise<boolean> => {
    const now = await connectedApps.settings();
    const on = now.enabled && now.listening;
    const shared = now.spaces.includes(root);
    if (on && shared) return false;
    const next = await connectedApps.configure({ ...(on ? {} : { enabled: true }), ...(shared ? {} : { share: root }) });
    if (!next.listening) throw new Error(words.notListening(next.error ?? ""));
    return !shared;
  };
  const instruct = async (app: "claude-code" | "codex") => {
    try {
      await connectedApps.instruct(app);
    } catch (error) {
      if (codeOf(error) !== "EEXIST") throw error; // changed by hand: left alone, and the row says so
    }
  };
  const setUp = async (app: SetupApp, replace: boolean) => {
    const newlyShared = await share();
    await connectedApps.install(app, ...(replace ? [true] : []));
    if (!reads(app)) return newlyShared ? quietSkills() : undefined;
    await instruct(app);
    // One the person deleted does not come back.
    const seen = offered(root);
    const done = await installThothSkills(vault, THOTH_SKILLS, { add: (name) => !seen.includes(name) });
    if (done.added.length + done.updated.length > 0) await refresh(THOTH_SKILLS.map((s) => skillPath(s.name)));
    if (done.kept.length > 0) note(app, words.cards.skillsKept(done.kept));
    const { skipped } = await connectedApps.skillLinks(root, true);
    if (skipped.length > 0) note(app, words.skills.skipped(skipped));
  };
  const act = async (row: AppRow, action: Action): Promise<void> => {
    const { app } = row;
    switch (action) {
      case "setUp":
      case "update":
        return setUp(app, action === "update");
      case "disconnect": {
        const report = await connectedApps.disconnect(app);
        for (const part of [report.server, report.instructions]) if (typeof part === "object") throw Object.assign(new Error(part.error.message), { code: part.error.code });
        return;
      }
      case "turnOn":
        return (await share()) ? quietSkills() : undefined;
      case "allow":
        // The one asking now; for an app denied before, every name it was denied under.
        for (const name of row.asking.length > 0 ? row.asking.slice(0, 1) : row.denied) await connectedApps.decide(name, true);
        return;
      case "dontAllow":
        await connectedApps.decide(row.asking[0]!, false);
        return;
      case "instruct":
        return reads(app) ? instruct(app) : undefined;
      case "check":
        return;
    }
  };
  const failureOf = (row: AppRow, action: Action, error: unknown): Failure => {
    const { app } = row;
    // The claude command ran and failed: its message says to run it yourself.
    const claudeFailed = app === "claude-code" && codeOf(error) === "INTERNAL";
    if ((codeOf(error) !== "UNAVAILABLE" && !claudeFailed) || (action !== "setUp" && action !== "update" && action !== "disconnect")) return { reason: t.failed(messageOf(error)), again: action };
    if (app !== "claude-code") return { reason: t.notThere(t.names[app]), again: action };
    const command = action === "disconnect" ? CLAUDE_REMOVE : settings?.setup ? claudeCommand(settings.setup) : undefined;
    return { reason: claudeFailed ? t.failed(messageOf(error)) : t.noClaude, again: action, ...(command ? { command } : {}) };
  };
  const run = async (row: AppRow, action: Action) => {
    if (running.current) return;
    running.current = true;
    const { app } = row;
    // The pressed button goes or changes: focus waits on the app's name, still in its row.
    list.current?.querySelector<HTMLElement>(`[data-app="${app}"] .ai-app-name`)?.focus({ preventScroll: true });
    setBusy(true);
    setSaid("");
    setFailures((all) => without(all, app));
    setNotes((all) => without(all, app));
    let failed: Failure | null = null;
    let taken = false;
    try {
      await act(row, action);
    } catch (error) {
      // Another thoth server appeared since the list was read: the new read says whose, and the row what to do.
      if (codeOf(error) === "EEXIST") taken = true;
      else failed = failureOf(row, action, error);
    }
    const now = await reload();
    if (taken && now?.[app].server !== "other" && now?.[app].server !== "edited") failed = { reason: t.taken(t.names[app]), again: action };
    if (failed) setFailures((all) => ({ ...all, [app]: failed }));
    else if (!taken) setSaid(t.said[action === "update" ? "setUp" : action](t.names[app]));
    running.current = false;
    setBusy(false);
  };
  const copy = (text: string) =>
    void copyText(text).then(
      () => setSaid(t.copied),
      () => setSaid(t.copyFailed),
    );
  const reveal = (app: SetupApp, what: SetupPart) => void connectedApps.revealSetup(app, what).catch((error: unknown) => note(app, t.failed(messageOf(error))));
  const again = () => void reload();

  if (!settings || !status) {
    if (!unread) return <div className="ai-apps" aria-busy="true" />;
    return (
      <div className="ai-apps ai-apps-none">
        <p>{t.unread}</p>
        <Button small onClick={again}>
          {t.checkAgain}
        </Button>
      </div>
    );
  }

  const shown = rows(status, settings, root, Object.fromEntries(Object.entries(failures).flatMap(([app, f]) => (f ? [[app, f.reason]] : []))));
  // Off Settings no waiting card shows, so an app nobody knows by name asks here.
  const others = place === "first-run" ? unmatched(status, settings) : [];

  const button = (row: AppRow, action: Action, label: string, variant: "primary" | "ghost" | "quiet" = "ghost") => (
    <Button key={action} variant={variant} small disabled={busy} aria-label={`${label} ${t.names[row.app]}`} onClick={once(() => void run(row, action))}>
      {label}
    </Button>
  );
  const viewFile = (row: AppRow, what: SetupPart) => (
    <Button key="view" small aria-label={`${t.viewFile} ${t.names[row.app]}`} onClick={() => reveal(row.app, what)}>
      {t.viewFile}
    </Button>
  );

  /** What the row says and its one button. */
  const describe = (row: AppRow): { state?: string; hint: ReactNode; action?: ReactNode; more?: ReactNode[] } => {
    const disconnect = place === "settings" ? [button(row, "disconnect", t.disconnect, "quiet")] : [];
    switch (row.state) {
      case "ready":
        return { hint: row.files.filter((f) => f.what !== "skills").map((f) => f.path.split(/[\\/]/).at(-1)).join(" · "), action: button(row, "setUp", t.setUp, "primary") };
      case "added":
        return { state: t.states.added, hint: t.next[row.app], action: button(row, "disconnect", t.undo, "quiet") };
      case "connected": {
        const when = row.lastUsed ? ago(row.lastUsed, lang) : null;
        return { state: t.states.connected, hint: row.lastUsed ? (when ? t.used(when) : t.usedNow) : t.notUsed, action: button(row, "disconnect", t.disconnect) };
      }
      case "denied":
        return { state: t.states.denied, hint: t.deniedHint, action: button(row, "allow", t.allow), more: disconnect };
      case "off":
        return { state: t.states.off, hint: t.offHint, action: button(row, "turnOn", t.turnOn), more: disconnect };
      case "older":
        return { state: t.states.older, hint: t.olderHint, action: button(row, "update", t.update) };
      case "edited":
        return { state: t.states.edited, hint: t.editedHint, action: viewFile(row, "server") };
      case "failed": {
        const failure = failures[row.app];
        if (!failure) return { hint: t.unknown, action: button(row, "check", t.tryAgain) };
        const command = failure.command;
        return {
          hint: (
            <span role="alert" className="ai-app-failed">
              {failure.reason}
            </span>
          ),
          action: button(row, failure.again, t.tryAgain),
          more: command
            ? [
                <Button key="command" small onClick={() => copy(command)}>
                  {t.copyCommand}
                </Button>,
              ]
            : [],
        };
      }
      case "request":
        return { hint: "" };
    }
  };

  /** The memory instructions, for an app set up without them, and for the two Thoth cannot write them for. */
  const instructionsLine = (row: AppRow): ReactNode => {
    if (row.instructions === "edited" && row.state !== "edited" && row.state !== "failed")
      return (
        <p className="ai-app-line">
          <span>{t.instructionsEdited}</span> {viewFile(row, "instructions")}
        </p>
      );
    if (row.state !== "added" && row.state !== "connected" && row.state !== "off") return null;
    if (row.instructions === "none" || row.instructions === "outdated") {
      const old = row.instructions === "outdated";
      return (
        <p className="ai-app-line">
          <span>{old ? t.instructionsOld : t.instructionsMissing}</span> {button(row, "instruct", old ? t.updateInstructions : t.addInstructions)}
        </p>
      );
    }
    const text = settings.setup?.instructions;
    if (reads(row.app) || !text || place !== "settings") return null;
    return (
      <p className="ai-app-line">
        <span>{t.instructionsMissing}</span>{" "}
        <Button small aria-label={`${t.copyInstructions} ${t.names[row.app]}`} onClick={() => copy(text)}>
          {t.copyInstructions}
        </Button>
      </p>
    );
  };

  const request = (name: string, allow: () => void, deny: () => void) => <Request key={name} name={name} settings={settings} disabled={busy} onAllow={allow} onDeny={deny} />;
  const decide = async (name: string, allow: boolean) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setSaid("");
    setUnsaved("");
    try {
      await connectedApps.decide(name, allow);
      setSaid(allow ? t.said.allow(name) : t.said.dontAllow(name));
    } catch (error) {
      setUnsaved(t.failed(messageOf(error)));
    }
    await reload();
    running.current = false;
    setBusy(false);
  };

  return (
    <div className="ai-apps">
      {shown.length + others.length === 0 ? (
        <div className="ai-apps-none">
          <Title id={headingId}>{t.none(os)}</Title>
          <p>{t.noneHint}</p>
          <Button variant="primary" small onClick={again}>
            {t.checkAgain}
          </Button>
        </div>
      ) : (
        <>
          <div className="ai-apps-head">
            <Title id={headingId}>{t.found(os)}</Title>
            {place === "settings" && (
              <Button variant="quiet" small onClick={again}>
                {t.checkAgain}
              </Button>
            )}
          </div>
          <ul ref={list} className="ai-apps-list" aria-labelledby={headingId} data-testid="ai-apps" aria-busy={busy || undefined}>
            {shown.map((row) => {
              const { state, hint, action, more = [] } = describe(row);
              const lines = notes[row.app] ?? [];
              const canDisconnect = place === "settings" && row.app === "codex" && (row.state === "connected" || row.state === "denied" || row.state === "off");
              return (
                <li key={row.app} className="ai-app" data-app={row.app} data-state={row.state} aria-labelledby={`${headingId}-${row.app}`}>
                  <span className="ai-app-tile" aria-hidden="true">
                    {LETTERS[row.app]}
                  </span>
                  <div className="ai-app-about">
                    <Name id={`${headingId}-${row.app}`} className="ai-app-name" tabIndex={-1}>
                      {t.names[row.app]}
                    </Name>
                    {state && <span className="ai-app-state">{state}</span>}
                    {hint && <p>{hint}</p>}
                  </div>
                  {action && <div className="ai-app-action">{action}</div>}
                  <div className="ai-app-more">
                    {row.state === "request" && request(row.asking[0]!, () => void run(row, "allow"), () => void run(row, "dontAllow"))}
                    {instructionsLine(row)}
                    {lines.map((line) => (
                      <p key={line}>{line}</p>
                    ))}
                    {(row.state === "ready" || row.state === "older" || row.state === "failed") && <Changes row={row} settings={settings} root={root} />}
                    {canDisconnect && <p>{t.both}</p>}
                    {more.length > 0 && <div className="ai-app-buttons">{more}</div>}
                  </div>
                </li>
              );
            })}
            {others.map((name) => (
              <li key={`asking:${name}`} className="ai-app" data-state="request" aria-label={name}>
                <div className="ai-app-more">{request(name, () => void decide(name, true), () => void decide(name, false))}</div>
              </li>
            ))}
          </ul>
        </>
      )}
      <p role="status" className="ai-apps-said" data-testid="ai-apps-said">
        {said}
      </p>
      {unsaved && (
        <p role="alert" className="ai-app-failed">
          {unsaved}
        </p>
      )}
    </div>
  );
}

/** What Set up writes, named before it is written: each file, the skill pages, and that it shares this Private Space. */
function Changes({ row, settings, root }: { row: AppRow; settings: ConnectedAppsSettings; root: string }) {
  const t = useDesktopStrings().aiApps.changes;
  const folders = row.files.filter((f) => f.what === "skills");
  const path = (p: string) => <span className="mono">{withTilde(p)}</span>;
  return (
    <details className="ai-app-changes">
      <summary>{t.title}</summary>
      <ul>
        {!(settings.enabled && settings.spaces.includes(root)) && <li>{t.share(folderName(root))}</li>}
        {row.files
          .filter((f) => f.what !== "skills")
          .map((f) => (
            <li key={f.path}>
              {f.what === "instructions" ? t.instructions : row.app === "claude-code" ? t.serverByClaude : t.server} {path(f.path)}
              {f.backup && <small>{t.backup}</small>}
            </li>
          ))}
        {folders.length > 0 && (
          <li>
            {t.skillPages}{" "}
            {THOTH_SKILLS.map((s, i) => (
              <span key={s.name}>
                {i > 0 && ", "}
                <span className="mono">{skillPath(s.name)}</span>
              </span>
            ))}
          </li>
        )}
        {folders.length > 0 && (
          <li>
            {t.skillLinks}{" "}
            {folders.map((f, i) => (
              <span key={f.path}>
                {i > 0 && ", "}
                {path(f.path)}
              </span>
            ))}
          </li>
        )}
      </ul>
      <p>{t.undo}</p>
    </details>
  );
}

/** An app's first request, in its row. The buttons arrive by themselves, so a click on its way elsewhere does nothing. */
function Request({ name, settings, disabled, onAllow, onDeny }: { name: string; settings: ConnectedAppsSettings; disabled: boolean; onAllow(): void; onDeny(): void }) {
  const { prompt } = useDesktopStrings().connectedApps;
  const t = useDesktopStrings().aiApps;
  const id = useId();
  const guard = useRef<ReturnType<typeof armAfter> | null>(null);
  useEffect(() => {
    const armed = (guard.current = armAfter());
    return armed.stop;
  }, []);
  const press = (act: () => void) => (event: { detail: number }) => {
    if (guard.current?.accepts(event)) act();
  };
  return (
    <div role="group" aria-labelledby={id} className="ai-app-request">
      <p id={id}>
        <strong>{prompt.title(name)}</strong>
      </p>
      <p>{settings.spaces.length > 0 ? prompt.body(settings.spaces.map(folderName).join(", ")) : prompt.nothingShared}</p>
      <p>{prompt.caution(name)}</p>
      <div className="ai-app-buttons">
        <Button small disabled={disabled} onClick={press(onDeny)}>
          {t.dontAllow}
        </Button>
        <Button variant="primary" small disabled={disabled} onClick={press(onAllow)}>
          {t.allow}
        </Button>
      </div>
    </div>
  );
}
