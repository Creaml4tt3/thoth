import { Fragment, useCallback, useEffect, useState } from "react";
import type { ConnectedApps, ConnectedAppsLogEntry, ConnectedAppsSettings as Settings, SetupApp, SetupState, TerminalReport } from "@thoth/platform";
import { listSkills, loadMemories, MEMORY_FOLDER, NotFoundError } from "@thoth/local-store";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { once } from "@thoth/app-ui/ui/guards.ts";
import { copyText } from "@thoth/app-ui/editor/link-cards.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { displayPath, withTilde } from "../settings/path.ts";
import { folderName } from "./names.ts";
import { TeamMemorySettings } from "./TeamMemory.tsx";
import { installThothSkills, skillPath, skillState, THOTH_SKILLS } from "./thoth-skills.ts";
import { offerSkills } from "./skills-offered.ts";
import "./connected-apps.css";

/**
 * The one-time "copy the setup again" notice (ADR-0031): the identifier change moved the socket the setup names, so an
 * app set up before stops connecting. Webview storage starts empty after that change, so the notice shows to whoever
 * has apps on record when first looking here, until they dismiss it or copy the setup. Someone with no apps the first
 * time they look is marked as having seen it: any app they set up later uses the setup shown now.
 */
export const SETUP_NOTICE_KEY = "thoth.desktop.connectedApps.setupNoticeSeen";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null; // storage can be disabled; the notice then shows each time until dismissed
  }
}

const noticeSeen = () => storage()?.getItem(SETUP_NOTICE_KEY) === "1";
function markNoticeSeen() {
  try {
    storage()?.setItem(SETUP_NOTICE_KEY, "1");
  } catch {
    // full or disabled storage: shown again next time
  }
}

/**
 * Settings → Connected apps (ADR-0021): the switch (off by default), which Private Spaces apps may read (each ticked
 * on purpose), the apps that connected with the user's Allow or Deny, the setup to paste into an app, and the request
 * log. An app's name is the one it gave; the section says so.
 */
export function ConnectedAppsSettings({ connectedApps }: { connectedApps: ConnectedApps }) {
  const { platform, connection, openMemories, vault, refresh } = useSession();
  const t = useDesktopStrings().connectedApps;
  const [settings, setSettings] = useState<Settings | null>(null);
  const [recent, setRecent] = useState<string[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [copy, setCopy] = useState<"idle" | "done" | "failed">("idle");
  const [log, setLog] = useState<ConnectedAppsLogEntry[] | null>(null);
  const [notice, setNotice] = useState<boolean | null>(null);

  const reload = useCallback(() => connectedApps.settings().then(setSettings, () => undefined), [connectedApps]);
  useEffect(() => {
    void reload();
    void platform.recentVaults().then(setRecent, () => undefined);
    let live = true;
    let stop: (() => void) | undefined;
    // An app that connects, or an answer given in another window, changes the list.
    void connectedApps.onPending(() => void reload()).then((remove) => (live ? (stop = remove) : remove()));
    return () => {
      live = false;
      stop?.();
    };
  }, [connectedApps, platform, reload]);

  // Decided once, from the first settings seen.
  useEffect(() => {
    if (!settings || notice !== null) return;
    const show = !noticeSeen() && settings.apps.length > 0;
    if (!show) markNoticeSeen();
    setNotice(show);
  }, [settings, notice]);
  const dismissNotice = () => {
    markNoticeSeen();
    setNotice(false);
  };

  /** This window's Space is shared, as the host has it now (another window may have changed it). */
  const stillShared = (root: string) => () => connectedApps.settings().then((s) => s.spaces.includes(root), () => false);
  const shareSkills = () =>
    offerSkills(vault, connection.root, THOTH_SKILLS, { shared: stillShared(connection.root) })
      .then((written) => (written.length > 0 ? refresh(written) : undefined))
      .catch(() => undefined);
  const change = async (run: () => Promise<Settings>) => {
    setFailure(null);
    try {
      setSettings(await run());
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      void reload();
    }
  };

  const section = (body: React.ReactNode) => (
    <section aria-labelledby="set-connected-apps" className="set-section connected-apps" data-testid="connected-apps-settings">
      <h2 id="set-connected-apps" tabIndex={-1}>
        {t.title}
      </h2>
      <p className="muted">{t.intro}</p>
      {body}
    </section>
  );
  if (!settings) return section(null);
  if (!settings.available) return section(<p className="muted">{t.unavailable}</p>);

  const roots = [...new Set([connection.root, ...recent, ...settings.spaces])];
  // One Space changed on the host's list as it is now: this window's copy may be older than another window's change.
  const toggleSpace = (root: string, on: boolean) =>
    void change(async () => {
      const next = await connectedApps.configure(on ? { share: root } : { unshare: root });
      // Shared from here: this window writes Thoth's skills into its own Space (another Space's window does on open).
      if (on && root === connection.root) void shareSkills();
      return next;
    });
  const setup = settings.setup ? JSON.stringify({ mcpServers: { thoth: { command: settings.setup.command, args: settings.setup.args } } }, null, 2) : null;
  const copySetup = async () => {
    if (!setup) return;
    try {
      await copyText(setup);
      setCopy("done");
      dismissNotice();
    } catch {
      setCopy("failed");
    }
  };

  return section(
    <>
      <div className="set-toggle">
        <input
          id="mcp-enabled"
          type="checkbox"
          role="switch"
          checked={settings.enabled}
          onChange={(e) => void change(() => connectedApps.configure({ enabled: e.target.checked }))}
          aria-describedby="mcp-enabled-hint"
        />
        <label htmlFor="mcp-enabled">{t.enable}</label>
        <small id="mcp-enabled-hint" className="muted">
          {t.enableHint}
        </small>
      </div>
      {notice && setup && (
        <div role="note" aria-labelledby="mcp-setup-moved" className="alert alert-warning mcp-setup-moved">
          <p id="mcp-setup-moved">
            <strong>{t.setupMoved.title}</strong>
          </p>
          <p>{t.setupMoved.body}</p>
          <div className="set-actions">
            <Button variant="ghost" small onClick={dismissNotice}>
              {t.setupMoved.dismiss}
            </Button>
          </div>
        </div>
      )}
      {settings.enabled && !settings.listening && settings.error && (
        <p role="alert" className="alert alert-danger">
          {t.notListening(settings.error)}
        </p>
      )}
      {failure && (
        <p role="alert" className="alert alert-danger">
          {failure}
        </p>
      )}

      <fieldset className="mcp-spaces">
        <legend>{t.spaces}</legend>
        <p className="muted small">{t.spacesHint}</p>
        {roots.map((root) => (
          <label key={root} className="mcp-space">
            <input type="checkbox" checked={settings.spaces.includes(root)} onChange={(e) => toggleSpace(root, e.target.checked)} />
            <span className="mcp-space-name">{folderName(root)}</span>
            <span className="mono muted small mcp-space-path" title={root}>
              {displayPath(root)}
            </span>
            {settings.spaces.includes(root) && settings.memoryFolders?.[root] && <span className="muted small mcp-space-memory">{t.memoryFolder(settings.memoryFolders[root])}</span>}
          </label>
        ))}
      </fieldset>

      {/* ADR-0052 rule 5: on by default; off, every memory waits for review as a proposal. */}
      <div className="set-toggle">
        <input
          id="mcp-memories"
          type="checkbox"
          role="switch"
          checked={settings.memories !== false}
          onChange={(e) => void change(() => connectedApps.configure({ memories: e.target.checked }))}
          aria-describedby="mcp-memories-hint"
        />
        <label htmlFor="mcp-memories">{t.memories}</label>
        <small id="mcp-memories-hint" className="muted">
          {t.memoriesHint}
        </small>
      </div>
      {/* ADR-0052 rule 9: off by default; on, thoth-mcp answers the memory tools itself while Thoth is closed. */}
      <div className="set-toggle">
        <input
          id="mcp-closed"
          type="checkbox"
          role="switch"
          checked={settings.closed === true}
          onChange={(e) => void change(() => connectedApps.configure({ closed: e.target.checked }))}
          aria-describedby="mcp-closed-hint"
        />
        <label htmlFor="mcp-closed">{t.closed}</label>
        <small id="mcp-closed-hint" className="muted">
          {t.closedHint}
        </small>
      </div>
      <div className="set-actions">
        <Button variant="ghost" small onClick={openMemories}>
          {t.memoriesView.open}
        </Button>
      </div>

      <TeamMemorySettings connectedApps={connectedApps} settings={settings} onChange={setSettings} />

      <SkillLinks connectedApps={connectedApps} on={settings.skillLinks?.includes(connection.root) ?? false} onChange={() => void reload()} />

      <TerminalCommand connectedApps={connectedApps} />

      <h3 id="set-mcp-apps">{t.apps}</h3>
      <p className="muted small">{t.selfReported}</p>
      <p id="mcp-propose-hint" className="muted small">
        {t.mayProposeHint}
      </p>
      {settings.apps.length === 0 && settings.pending.length === 0 ? (
        <p className="muted">{t.noApps}</p>
      ) : (
        <ul className="mcp-apps" aria-labelledby="set-mcp-apps">
          {settings.pending.map((name) => (
            <li key={`pending:${name}`} aria-label={name} className="mcp-app">
              <span className="mcp-app-name">{name}</span>
              <span className="badge">{t.waiting}</span>
            </li>
          ))}
          {settings.apps.map((app, i) => (
            <li key={app.name} aria-label={app.name} className="mcp-app">
              <span className="mcp-app-name">{app.name}</span>
              <span className={`badge ${app.allowed ? "badge-allowed" : "badge-denied"}`}>{app.allowed ? t.allowed : t.denied}</span>
              {app.allowed && (
                <span className="set-toggle mcp-app-propose">
                  {/* ADR-0048: off until the user turns it on; each change still waits for review. */}
                  <input
                    id={`mcp-propose-${i}`}
                    type="checkbox"
                    role="switch"
                    checked={app.propose === true}
                    onChange={(e) => void change(() => connectedApps.mayPropose(app.name, e.target.checked))}
                    aria-describedby="mcp-propose-hint"
                  />
                  <label htmlFor={`mcp-propose-${i}`}>{t.mayPropose}</label>
                  {settings.proposers.includes(app.name) && <span className="badge">{t.waiting}</span>}
                </span>
              )}
              {app.allowed && settings.memories !== false && (
                <span className="set-toggle mcp-app-propose">
                  <input
                    id={`mcp-remember-${i}`}
                    type="checkbox"
                    role="switch"
                    checked={app.remember !== false}
                    onChange={(e) => void change(() => connectedApps.mayRemember(app.name, e.target.checked))}
                    aria-describedby="mcp-memories-hint"
                  />
                  <label htmlFor={`mcp-remember-${i}`}>{t.mayRemember}</label>
                </span>
              )}
              <span className="mcp-app-actions">
                {/* Flips in place: the second click of a double-click must not flip it back (spec 6.1). */}
                <Button variant="ghost" small onClick={once(() => void change(() => connectedApps.decide(app.name, !app.allowed)))}>
                  {app.allowed ? t.revoke : t.allow}
                </Button>
                <Button variant="quiet" small onClick={() => void change(() => connectedApps.forget(app.name))}>
                  {t.remove}
                </Button>
              </span>
            </li>
          ))}
        </ul>
      )}

      {setup && (
        <>
          <h3 id="set-mcp-setup" tabIndex={-1}>
            {t.setup}
          </h3>
          {settings.setup && <SetupCards connectedApps={connectedApps} setup={settings.setup} settings={settings} onSettings={() => void reload()} />}
          <p className="muted small">{t.setupHint}</p>
          <pre className="mcp-setup mono" data-testid="mcp-setup" tabIndex={0}>
            {setup}
          </pre>
          <div className="set-actions">
            <Button variant="ghost" small onClick={() => void copySetup()}>
              {t.copySetup}
            </Button>
            <span role="status" className="muted">
              {copy === "done" ? t.copied : copy === "failed" ? t.copyFailed : ""}
            </span>
          </div>
        </>
      )}

      <h3>{t.log}</h3>
      <p className="muted small">{t.logHint}</p>
      <div className="set-actions">
        <Button variant="ghost" small onClick={() => void connectedApps.log().then(setLog, () => setLog([]))}>
          {log ? t.refreshLog : t.showLog}
        </Button>
      </div>
      {log && <RequestLog entries={log} />}
    </>,
  );
}

function RequestLog({ entries }: { entries: ConnectedAppsLogEntry[] }) {
  const t = useDesktopStrings().connectedApps;
  if (entries.length === 0) return <p className="muted">{t.noRequests}</p>;
  const when = (time: string) => {
    const date = new Date(time);
    return Number.isNaN(date.getTime()) ? time : t.when(date);
  };
  const tool = (name: string) => (t.tools as Record<string, string>)[name] ?? t.tools.unknown;
  const result = (entry: ConnectedAppsLogEntry) => (entry.ok ? t.answered : ((t.refused as Record<string, string>)[entry.error ?? ""] ?? t.failed(entry.error ?? "?")));
  return (
    <div className="mcp-log-wrap">
      <table className="mcp-log" aria-label={t.logLabel}>
        <thead>
          <tr>
            <th scope="col">{t.columns.time}</th>
            <th scope="col">{t.columns.app}</th>
            <th scope="col">{t.columns.tool}</th>
            <th scope="col">{t.columns.pages}</th>
            <th scope="col">{t.columns.result}</th>
          </tr>
        </thead>
        <tbody>
          {entries.map((entry, i) => (
            <tr key={`${entry.time}-${i}`} data-ok={entry.ok}>
              <td className="mcp-log-time">{when(entry.time)}</td>
              <td>{entry.app}</td>
              <td>{tool(entry.tool)}</td>
              <td className="mcp-log-paths">
                {entry.paths.map((p) => (
                  <span key={p} className="mono">
                    {p}
                  </span>
                ))}
              </td>
              <td>{result(entry)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * "Use this Private Space's skills in Claude Code and Codex" (ADR-0052 rule 7): the host links each `Skills/<name>`
 * folder into the home folder's skills folders, never over anything there, and says what it linked.
 */
function SkillLinks({ connectedApps, on, onChange }: { connectedApps: ConnectedApps; on: boolean; onChange(): void }) {
  const { connection } = useSession();
  const t = useDesktopStrings().connectedApps.skills;
  const [said, setSaid] = useState<{ text: string; alert?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const turn = async (next: boolean) => {
    setBusy(true);
    try {
      const report = await connectedApps.skillLinks(connection.root, next);
      setSaid({ text: report.on ? [t.linked(report.linked), report.skipped.length > 0 ? t.skipped(report.skipped) : ""].filter(Boolean).join(" ") : t.off });
    } catch (error) {
      setSaid({ text: t.failed(error instanceof Error ? error.message : String(error)), alert: true });
    } finally {
      setBusy(false);
      onChange();
    }
  };
  return (
    <>
      <h3 id="set-mcp-skills">{t.title}</h3>
      <div className="set-toggle">
        <input id="mcp-skill-links" type="checkbox" role="switch" checked={on} disabled={busy} onChange={(e) => void turn(e.target.checked)} aria-describedby="mcp-skill-links-hint" />
        <label htmlFor="mcp-skill-links">{t.toggle}</label>
        <small id="mcp-skill-links-hint" className="muted">
          {t.hint}
        </small>
      </div>
      <p role="status" className="muted small">
        {said && !said.alert ? said.text : ""}
      </p>
      {said?.alert && (
        <p role="alert" className="alert alert-danger small">
          {said.text}
        </p>
      )}
    </>
  );
}

/**
 * "Use Thoth from the terminal" (ADR-0064): the host puts the bundled `thoth` on the user's PATH (a link or copy in
 * ~/.local/bin, or the app's folder in the Windows user PATH), says exactly what it changed, and undoes only that.
 */
function TerminalCommand({ connectedApps }: { connectedApps: ConnectedApps }) {
  const t = useDesktopStrings().connectedApps.terminal;
  const [report, setReport] = useState<TerminalReport | null>(null);
  const [said, setSaid] = useState<{ text: string; alert?: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    void connectedApps.terminal().then(
      (r) => live && setReport(r),
      () => live && setReport({ available: false }),
    );
    return () => {
      live = false;
    };
  }, [connectedApps]);
  if (!report) return null;
  const turn = async (on: boolean) => {
    setBusy(true);
    try {
      const done = await connectedApps.terminal(on);
      setReport(done);
      const path = withTilde(done.path ?? "");
      const folder = path.replace(/[\/][^\/]*$/, "");
      const lines = [
        done.madeFolder ? t.madeFolder(folder) : "",
        { linked: t.linked(path), copied: t.copied(path), added: t.added(path), already: t.already(path), removed: done.how === "path" ? t.removedPath(path) : t.removed(path), nothing: t.nothing }[done.changed ?? "nothing"],
      ];
      setSaid({ text: lines.filter(Boolean).join(" ") });
    } catch (error) {
      setSaid({ text: t.failed(error instanceof Error ? error.message : String(error)), alert: true });
    } finally {
      setBusy(false);
    }
  };
  const missing = report.on && report.onPath === false && report.how !== "path" && report.line;
  return (
    <>
      <h3 id="set-mcp-terminal">{t.title}</h3>
      {report.available ? (
        <div className="set-toggle">
          <input id="mcp-terminal" type="checkbox" role="switch" checked={report.on === true} disabled={busy} onChange={(e) => void turn(e.target.checked)} aria-describedby="mcp-terminal-hint" />
          <label htmlFor="mcp-terminal">{t.toggle}</label>
          <small id="mcp-terminal-hint" className="muted">
            {t.hint}
          </small>
        </div>
      ) : (
        <p className="muted small">{t.unavailable}</p>
      )}
      <p role="status" className="muted small">
        {said && !said.alert ? said.text : ""}
      </p>
      {said?.alert && (
        <p role="alert" className="alert alert-danger small">
          {said.text}
        </p>
      )}
      {missing && (
        <>
          <p className="muted small">{t.notOnPath(withTilde(report.profile ?? ""))}</p>
          <pre className="mcp-setup mono" data-testid="mcp-terminal-line" tabIndex={0}>
            {report.line}
          </pre>
        </>
      )}
    </>
  );
}

const SETUP_APPS: SetupApp[] = ["claude-code", "codex", "claude-desktop", "cursor"];

/** A word for a POSIX shell: as it is when it is safe, else in single quotes. */
const shellWord = (word: string) => (/^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replace(/'/g, "'\\''")}'`);

/**
 * Set up an app (ADR-0052 rule 10): one card per app, each saying what it changes; the host edits the app's own
 * settings (backing up the file first) or runs Claude Code's own command. A `thoth` server already there is replaced
 * only when the user says so. Any other agent gets a prompt to copy. Each card says what its app has now, checked by the
 * host when the section opens and after each button.
 */
function SetupCards({
  connectedApps,
  setup,
  settings,
  onSettings,
}: {
  connectedApps: ConnectedApps;
  setup: { command: string; args: string[]; instructions?: string };
  settings: Settings;
  onSettings(): void;
}) {
  const t = useDesktopStrings().connectedApps.cards;
  const skillsT = useDesktopStrings().connectedApps.skills;
  const { vault, connection, refresh, revision } = useSession();
  const root = connection.root;
  const memoryFolder = settings.memoryFolders?.[root] ?? MEMORY_FOLDER;
  // This Space's skills (for "links your N skills"), Thoth's own skills with a newer version, and memories imported
  // before, by agent (`from-claude-code`, `from-codex` tags in Thoth's own memory folder: never the other agent's files).
  const [skillCount, setSkillCount] = useState(0);
  const [outdated, setOutdated] = useState<string[]>([]);
  const [imported, setImported] = useState<Partial<Record<"claude-code" | "codex", number>>>({});
  useEffect(() => {
    let live = true;
    void (async () => {
      const skills = await listSkills(vault).catch(() => []);
      const states = await Promise.all(
        THOTH_SKILLS.map(async (s) => skillState(s, await vault.readPage(skillPath(s.name)).then((p) => p.source, (e: unknown) => (e instanceof NotFoundError ? null : s.text)))),
      );
      const { memories } = await loadMemories(vault, memoryFolder).catch(() => ({ memories: [] }));
      if (!live) return;
      setSkillCount(skills.filter((s) => !THOTH_SKILLS.some((b) => b.name === s.name)).length);
      setOutdated(THOTH_SKILLS.filter((_, i) => states[i] === "outdated").map((s) => s.name));
      const from = (tag: string) => memories.filter((m) => m.tags.includes(tag)).length;
      setImported({ "claude-code": from("from-claude-code"), codex: from("from-codex") });
    })();
    return () => {
      live = false;
    };
  }, [vault, memoryFolder, revision]);
  type Key = SetupApp | "other" | `starter-${number}`;
  const [said, setSaid] = useState<Partial<Record<Key, { text: string; alert?: boolean; replace?: boolean }>>>({});
  const [busy, setBusy] = useState<SetupApp | null>(null);
  const [state, setState] = useState<Partial<Record<SetupApp, SetupState>>>({});
  // Without an answer the cards just show no status line.
  const check = useCallback(() => connectedApps.setupStatus().then(setState, () => setState({})), [connectedApps]);
  useEffect(() => void check(), [check]);
  const command = ["claude", "mcp", "add", "--scope", "user", "thoth", "--", setup.command, ...setup.args].map(shellWord).join(" ");
  const say = (app: Key, text: string, more: { alert?: boolean; replace?: boolean } = {}) => setSaid((s) => ({ ...s, [app]: { text, ...more } }));
  const run = async (app: SetupApp, replace = false) => {
    const name = t.apps[app].name;
    setBusy(app);
    try {
      const done = await connectedApps.install(app, replace);
      const text = done.status === "already" ? t.already(name) : done.status === "replaced" ? t.replaced(name) : t.added(name);
      const lines = [done.backup ? `${text} ${t.backup(done.backup)}` : text];
      // Claude Code and Codex: Thoth's own skills go into the Space, and the Space's skills are linked for them.
      if (app === "claude-code" || app === "codex") lines.push(...(await addSkills()));
      say(app, lines.join(" "));
    } catch (error) {
      const code = (error as { code?: string }).code;
      // A refused replace, or an entry written by hand: replacing again cannot work.
      if (code === "EEXIST" && (replace || state[app]?.server === "edited")) say(app, t.serverEdited(name), { alert: true });
      else if (code === "EEXIST") say(app, t.exists(name), { replace: true });
      else if (code === "UNAVAILABLE") say(app, t.notThere(name), { alert: true });
      else say(app, t.failed(error instanceof Error ? error.message : String(error)), { alert: true });
    } finally {
      setBusy(null);
      void check();
    }
  };
  /** Writes Thoth's own skills and links the Space's skills; returns what to say. */
  const addSkills = async (): Promise<string[]> => {
    const lines: string[] = [];
    const done = await installThothSkills(vault);
    if (done.added.length > 0) lines.push(t.skillsAdded(done.added));
    if (done.updated.length > 0) lines.push(t.skillsUpdated(done.updated));
    if (done.kept.length > 0) lines.push(t.skillsKept(done.kept));
    if (done.added.length + done.updated.length > 0) await refresh(THOTH_SKILLS.map((s) => skillPath(s.name)));
    const report = await connectedApps.skillLinks(root, true);
    lines.push(t.skillsLinked(report.linked.length));
    if (report.skipped.length > 0) lines.push(skillsT.skipped(report.skipped));
    onSettings();
    return lines;
  };
  const updateSkills = async (app: SetupApp) => {
    const done = await installThothSkills(vault);
    if (done.updated.length > 0) await refresh(done.updated.map(skillPath));
    say(app, [done.updated.length > 0 ? t.skillsUpdated(done.updated) : "", done.kept.length > 0 ? t.skillsKept(done.kept) : ""].filter(Boolean).join(" "));
  };
  const shared = settings.spaces.includes(root);
  /** "Share this Private Space": only this, on the host's list as it is now; Import is the next step. */
  const shareSpace = async (app: "claude-code" | "codex") => {
    setBusy(app);
    try {
      await connectedApps.configure({ share: root });
      onSettings();
      const written = await offerSkills(vault, root, THOTH_SKILLS, { shared: () => connectedApps.settings().then((s) => s.spaces.includes(root), () => false) });
      if (written.length > 0) await refresh(written);
    } catch (error) {
      say(app, t.failed(error instanceof Error ? error.message : String(error)), { alert: true });
    } finally {
      setBusy(null);
    }
  };
  /**
   * Import (spec §2): Thoth's import skill goes into the Space, the line to paste is copied, and the agent does the rest
   * after asking the user. It never shares the Space: one that is not shared offers that as its own step first.
   */
  const importMemories = async (app: "claude-code" | "codex") => {
    const name = t.apps[app].name;
    if (!shared) return say(app, t.memories.needsShare, { alert: true });
    setBusy(app);
    // Shared as the host has it now: another window may have stopped sharing it since this one read the list.
    const sharedNow = () => connectedApps.settings().then((s) => s.spaces.includes(root), () => false);
    try {
      if (!(await sharedNow())) {
        onSettings();
        say(app, t.memories.needsShare, { alert: true });
        return;
      }
      const done = await installThothSkills(vault, THOTH_SKILLS, { still: sharedNow });
      if (done.added.length + done.updated.length > 0) await refresh(THOTH_SKILLS.map((s) => skillPath(s.name)));
      const space = await connectedApps.spaceLabel(root);
      await copyText(space.shared > 1 ? t.memories.promptIn(space.label) : t.memories.prompt);
      const lines = [t.memories.paste(name)];
      // "/thoth-import-memories" only when that skill is linked where this agent looks.
      if (settings.skillLinks?.includes(root)) {
        const report = await connectedApps.skillLinks(root);
        const folder = app === "codex" ? "/.agents/skills" : "/.claude/skills";
        if (report.linked.includes("thoth-import-memories") && report.folders.some((f) => f.replaceAll("\\", "/").endsWith(folder))) {
          lines.push(t.memories.orType(app === "codex" ? "$thoth-import-memories" : "/thoth-import-memories"));
        }
      }
      const count = state[app]?.memories;
      if (count === "999+" || (typeof count === "number" && count > 100)) lines.push(t.memories.manyDays);
      say(app, lines.join(" "));
    } catch (error) {
      say(app, t.memories.failed(error instanceof Error ? error.message : String(error)), { alert: true });
    } finally {
      setBusy(null);
    }
  };
  // Claude Code and Codex read an instruction file Thoth can add to; Claude Desktop and Cursor keep theirs in settings.
  const instruct = async (app: "claude-code" | "codex") => {
    setBusy(app);
    try {
      const done = await connectedApps.instruct(app);
      const file = done.file ?? "";
      const text = done.status === "already" ? t.instructedAlready(file) : done.status === "replaced" ? t.instructedReplaced(file) : t.instructed(file);
      say(app, done.backup ? `${text} ${t.backup(done.backup)}` : text);
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code === "EEXIST") say(app, t.instructionsEdited, { alert: true });
      else if (code === "UNAVAILABLE") say(app, t.notThere(t.apps[app].name), { alert: true });
      else say(app, t.failed(error instanceof Error ? error.message : String(error)), { alert: true });
    } finally {
      setBusy(null);
      void check();
    }
  };
  const copy = (key: Key, text: string) =>
    void copyText(text).then(
      () => say(key, t.copied),
      () => say(key, t.failed(""), { alert: true }),
    );
  const result = (key: Key) => {
    const r = said[key];
    return (
      <>
        <p role="status" className="muted small">
          {r && !r.alert ? r.text : ""}
        </p>
        {r?.alert && (
          <p role="alert" className="alert alert-danger small">
            {r.text}
          </p>
        )}
      </>
    );
  };
  return (
    <>
      <p className="muted small">{t.lede}</p>
      {setup.instructions && <p className="muted small">{t.instructionsWhat}</p>}
      <ul className="mcp-cards" data-testid="mcp-setup-cards">
        {SETUP_APPS.map((app) => {
          const now = state[app];
          const instructions = now?.instructions && now.instructions !== "unavailable" ? now.instructions : null;
          return (
            <li key={app} className="mcp-card" aria-labelledby={`mcp-card-${app}`}>
              <b id={`mcp-card-${app}`}>{t.apps[app].name}</b>
              {now && (
                <p id={`mcp-card-${app}-state`} className="mcp-card-state small" data-state={now.server}>
                  <span className={now.server === "this" ? "badge badge-allowed" : "badge"}>
                    {now.server === "this" && <span aria-hidden="true">✓ </span>}
                    {t.server[now.server]}
                  </span>
                  {instructions && <span className="muted">{t.instructionsState[instructions]}</span>}
                </p>
              )}
              <span className="muted small">{t.apps[app].what}</span>
              {(app === "claude-code" || app === "codex") && <span className="muted small">{t.skillsWhat(skillCount)}</span>}
              <div className="set-actions">
                <Button variant="primary" small disabled={busy !== null} onClick={() => void run(app)} aria-describedby={now ? `mcp-card-${app} mcp-card-${app}-state` : `mcp-card-${app}`}>
                  {now?.server === "this" ? t.setUpAgain : t.setUp}
                </Button>
                {(said[app]?.replace || now?.server === "other") && (
                  <Button variant="ghost" small disabled={busy !== null} onClick={() => void run(app, true)}>
                    {t.replace}
                  </Button>
                )}
                {app === "claude-code" && (
                  <Button variant="ghost" small onClick={() => copy(app, command)}>
                    {t.copyCommand}
                  </Button>
                )}
                {setup.instructions &&
                  (app === "claude-code" || app === "codex" ? (
                    <Button variant="ghost" small disabled={busy !== null} onClick={() => void instruct(app)}>
                      {t.addInstructions}
                    </Button>
                  ) : (
                    <Button variant="ghost" small onClick={() => copy(app, setup.instructions!)}>
                      {t.copyInstructions}
                    </Button>
                  ))}
              </div>
              {(app === "claude-code" || app === "codex") && (
                <div className="mcp-card-memories small" data-testid={`mcp-memories-${app}`}>
                  <span id={`mcp-memories-${app}`}>{t.memories.label}</span>
                  {(now?.memories === "999+" || (typeof now?.memories === "number" && now.memories > 0)) && <span className="muted">{t.memories.found(now.memories)}</span>}
                  {shared ? (
                    <Button
                      variant={now?.memories === "999+" || (typeof now?.memories === "number" && now.memories > 0) ? "ghost" : "quiet"}
                      small
                      disabled={busy !== null}
                      aria-describedby={`mcp-card-${app} mcp-memories-${app}`}
                      onClick={() => void importMemories(app)}
                    >
                      {now?.memories === "999+" || (typeof now?.memories === "number" && now.memories > 0) ? t.memories.importFound : t.memories.importQuiet}
                    </Button>
                  ) : (
                    <>
                      <span id={`mcp-memories-${app}-share`} className="muted">
                        {t.memories.needsShare}
                      </span>
                      <Button variant="ghost" small disabled={busy !== null} aria-describedby={`mcp-memories-${app}-share`} onClick={() => void shareSpace(app)}>
                        {t.memories.share}
                      </Button>
                    </>
                  )}
                  {(imported[app] ?? 0) > 0 && <span className="muted">{t.memories.imported(imported[app]!, t.apps[app].name)}</span>}
                </div>
              )}
              {(app === "claude-code" || app === "codex") && outdated.length > 0 && (
                <div className="mcp-card-memories small">
                  <span>{t.skillsNewer(outdated.length)}</span>
                  <Button variant="ghost" small disabled={busy !== null} onClick={() => void updateSkills(app)}>
                    {t.skillsUpdate}
                  </Button>
                </div>
              )}
              {result(app)}
            </li>
          );
        })}
        <li className="mcp-card" aria-labelledby="mcp-card-other">
          <b id="mcp-card-other">{t.other}</b>
          <span className="muted small">{t.otherWhat}</span>
          <div className="set-actions">
            <Button variant="ghost" small onClick={() => copy("other", t.otherPrompt)}>
              {t.copyPrompt}
            </Button>
          </div>
          {result("other")}
        </li>
        <li className="mcp-card" aria-labelledby="mcp-card-first-steps">
          <b id="mcp-card-first-steps">{t.firstSteps}</b>
          <span className="muted small">{t.firstStepsWhat}</span>
          {t.starters.map((prompt, i) => (
            <Fragment key={i}>
              <div className="mcp-starter">
                <q>{prompt}</q>
                <Button variant="ghost" small onClick={() => copy(`starter-${i}`, prompt)} aria-label={`${t.copy}: ${prompt}`}>
                  {t.copy}
                </Button>
              </div>
              {result(`starter-${i}`)}
            </Fragment>
          ))}
        </li>
      </ul>
    </>
  );
}
