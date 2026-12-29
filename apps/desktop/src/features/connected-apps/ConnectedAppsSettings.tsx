import { useEffect, useState } from "react";
import type { ConnectedApps, ConnectedAppsLogEntry, ConnectedAppsSettings as Settings, TerminalReport } from "@thoth/platform";
import { loadMemories, MEMORY_FOLDER, NotFoundError } from "@thoth/local-store";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Confirm } from "@thoth/app-ui/ui/Confirm.tsx";
import { once } from "@thoth/app-ui/ui/guards.ts";
import { copyText } from "@thoth/app-ui/editor/link-cards.ts";
import { useSession } from "../../app/context.ts";
import { useDesktopStrings } from "../../strings/index.ts";
import { displayPath, withTilde } from "../settings/path.ts";
import { folderName } from "./names.ts";
import { TeamMemorySettings } from "./TeamMemory.tsx";
import { IMPORT_SKILL, installThothSkills, skillPath, skillState, THOTH_SKILLS } from "./thoth-skills.ts";
import { AppList, setupJson } from "./AppList.tsx";
import { useAiApps, useOfferSkills, type AiApps } from "./use-ai-apps.ts";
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
 * Settings → Connected apps (ADR-0021): the AI apps on this computer, each set up or disconnected with one button
 * (0.21.0); then the switch (off by default) and which Private Spaces apps may read (each ticked on purpose), memory,
 * the apps that connected with the user's Allow or Deny, the setup to paste into any other app, and the request log.
 * An app's name is the one it gave; the section says so.
 */
export function ConnectedAppsSettings({ connectedApps }: { connectedApps: ConnectedApps }) {
  const { platform, connection, openMemories } = useSession();
  const t = useDesktopStrings().connectedApps;
  const apps = useAiApps(connectedApps);
  const { settings, setSettings, reload } = apps;
  const offerSkills = useOfferSkills(connectedApps);
  const [recent, setRecent] = useState<string[]>([]);
  /** The app "Approve all changes" is being asked about. */
  const [approving, setApproving] = useState<string | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [log, setLog] = useState<ConnectedAppsLogEntry[] | null>(null);
  const [notice, setNotice] = useState<boolean | null>(null);
  useEffect(() => void platform.recentVaults().then(setRecent, () => undefined), [platform]);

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
      if (on && root === connection.root) void offerSkills();
      return next;
    });
  const setup = settings.setup ? setupJson(settings.setup) : null;

  return section(
    <>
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

      {settings.setup && <AppList connectedApps={connectedApps} apps={apps} place="settings" />}

      <h3>{t.sharing}</h3>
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

      <h3>{t.memory}</h3>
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

      {setup && <OldMemories connectedApps={connectedApps} apps={apps} settings={settings} />}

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
              {app.allowed && app.propose === true && (
                <span className="set-toggle mcp-app-propose">
                  {/* ADR-0071: off until the user turns it on and confirms; off again at once. */}
                  <input
                    id={`mcp-approve-${i}`}
                    type="checkbox"
                    role="switch"
                    checked={app.withoutReview === true}
                    onChange={(e) => (e.target.checked ? setApproving(app.name) : void change(() => connectedApps.mayPropose(app.name, true, false)))}
                    aria-describedby="mcp-propose-hint"
                  />
                  <label htmlFor={`mcp-approve-${i}`}>{t.approveAll.label}</label>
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

      {approving !== null && (
        <Confirm
          title={t.approveAll.title(approving)}
          cancel={t.approveAll.cancel}
          confirm={t.approveAll.label}
          onClose={() => setApproving(null)}
          onConfirm={() => {
            setApproving(null);
            void change(() => connectedApps.mayPropose(approving, true, true));
          }}
        >
          <p>{t.approveAll.body(approving)}</p>
          <p>{t.approveAll.stillWait}</p>
          <p className="muted small">{t.approveAll.caution(approving)}</p>
        </Confirm>
      )}

      {setup && <OtherApps setup={setup} onCopied={dismissNotice} />}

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

type MemoryApp = "claude-code" | "codex";
const MEMORY_APPS: readonly MemoryApp[] = ["claude-code", "codex"];

/** What a button said: a result under it, or a problem. */
type Said = { text: string; alert?: boolean };
function Result({ said }: { said: Said | undefined }) {
  return (
    <>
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
 * Bringing the memories Claude Code and Codex keep into Thoth (spec 2026-11-25 §2), and Thoth's own skills with a newer
 * version. The host counts the memories by name; the agent brings them in, after asking the person.
 */
function OldMemories({ connectedApps, apps, settings }: { connectedApps: ConnectedApps; apps: AiApps; settings: Settings }) {
  const t = useDesktopStrings().connectedApps.cards;
  const names = useDesktopStrings().aiApps.names;
  const { vault, connection, refresh, revision } = useSession();
  const offerSkills = useOfferSkills(connectedApps);
  const root = connection.root;
  const memoryFolder = settings.memoryFolders?.[root] ?? MEMORY_FOLDER;
  const [outdated, setOutdated] = useState<string[]>([]);
  /** Imported before, by the tags in Thoth's own memory folder: never the other agent's files. */
  const [imported, setImported] = useState<Partial<Record<MemoryApp, number>>>({});
  useEffect(() => {
    let live = true;
    void (async () => {
      const states = await Promise.all(
        THOTH_SKILLS.map(async (s) => skillState(s, await vault.readPage(skillPath(s.name)).then((p) => p.source, (e: unknown) => (e instanceof NotFoundError ? null : s.text)))),
      );
      const { memories } = await loadMemories(vault, memoryFolder).catch(() => ({ memories: [] }));
      if (!live) return;
      setOutdated(THOTH_SKILLS.filter((_, i) => states[i] === "outdated").map((s) => s.name));
      const from = (tag: string) => memories.filter((m) => m.tags.includes(tag)).length;
      setImported({ "claude-code": from("from-claude-code"), codex: from("from-codex") });
    })();
    return () => {
      live = false;
    };
  }, [vault, memoryFolder, revision]);
  const [said, setSaid] = useState<Partial<Record<MemoryApp | "skills", Said>>>({});
  const [busy, setBusy] = useState(false);
  const say = (key: MemoryApp | "skills", text: string, alert = false) => setSaid((s) => ({ ...s, [key]: { text, alert } }));
  const attempt = async (key: MemoryApp | "skills", run: () => Promise<void>) => {
    setBusy(true);
    try {
      await run();
    } catch (error) {
      say(key, t.memories.failed(error instanceof Error ? error.message : String(error)), true);
    } finally {
      setBusy(false);
    }
  };
  const updateSkills = () =>
    attempt("skills", async () => {
      // Only what is there: one deleted on purpose does not come back.
      const done = await installThothSkills(vault, THOTH_SKILLS, { add: () => false });
      if (done.updated.length > 0) await refresh(done.updated.map(skillPath));
      say("skills", [done.updated.length > 0 ? t.skillsUpdated(done.updated) : "", done.kept.length > 0 ? t.skillsKept(done.kept) : ""].filter(Boolean).join(" "));
    });
  const shared = settings.spaces.includes(root);
  /** "Share this Private Space": only this, on the host's list as it is now; Import is the next step. */
  const shareSpace = (app: MemoryApp) =>
    attempt(app, async () => {
      apps.setSettings(await connectedApps.configure({ share: root }));
      await offerSkills();
    });
  /**
   * Import (spec §2): Thoth's import skill goes into the Space, the line to paste is copied, and the agent does the rest
   * after asking the user. It never shares the Space: one that is not shared offers that as its own step first.
   */
  const importMemories = (app: MemoryApp) =>
    attempt(app, async () => {
      // Shared as the host has it now: another window may have stopped sharing it since this one read the list.
      const sharedNow = () => connectedApps.settings().then((s) => s.spaces.includes(root), () => false);
      if (!(await sharedNow())) {
        void apps.reload();
        return say(app, t.memories.needsShare, true);
      }
      const done = await installThothSkills(vault, [IMPORT_SKILL], { still: sharedNow });
      if (done.added.length + done.updated.length > 0) await refresh([skillPath(IMPORT_SKILL.name)]);
      const space = await connectedApps.spaceLabel(root);
      await copyText(space.shared > 1 ? t.memories.promptIn(space.label) : t.memories.prompt);
      const lines = [t.memories.paste(names[app])];
      // "/thoth-import-memories" only when that skill is linked where this agent looks.
      if (settings.skillLinks?.includes(root)) {
        const report = await connectedApps.skillLinks(root);
        const folder = app === "codex" ? "/.agents/skills" : "/.claude/skills";
        if (report.linked.includes(IMPORT_SKILL.name) && report.folders.some((f) => f.replaceAll("\\", "/").endsWith(folder))) {
          lines.push(t.memories.orType(app === "codex" ? "$thoth-import-memories" : "/thoth-import-memories"));
        }
      }
      const count = apps.status?.[app].memories;
      if (count === "999+" || (typeof count === "number" && count > 100)) lines.push(t.memories.manyDays);
      say(app, lines.join(" "));
    });
  return (
    <>
      <h3 id="set-mcp-import" tabIndex={-1}>
        {t.memories.label}
      </h3>
      <ul className="mcp-cards" aria-labelledby="set-mcp-import">
        {MEMORY_APPS.map((app) => {
          const count = apps.status?.[app].memories;
          const some = count === "999+" || (typeof count === "number" && count > 0) ? count : null;
          return (
            <li key={app} className="mcp-card" aria-labelledby={`mcp-import-${app}`} data-testid={`mcp-memories-${app}`}>
              <div className="mcp-card-memories small">
                <b id={`mcp-import-${app}`}>{names[app]}</b>
                {some !== null && <span className="muted">{t.memories.found(some)}</span>}
                {shared ? (
                  <Button variant={some !== null ? "ghost" : "quiet"} small disabled={busy} aria-describedby={`mcp-import-${app}`} onClick={() => void importMemories(app)}>
                    {some !== null ? t.memories.importFound : t.memories.importQuiet}
                  </Button>
                ) : (
                  <>
                    <span id={`mcp-import-${app}-share`} className="muted">
                      {t.memories.needsShare}
                    </span>
                    <Button variant="ghost" small disabled={busy} aria-describedby={`mcp-import-${app}-share`} onClick={() => void shareSpace(app)}>
                      {t.memories.share}
                    </Button>
                  </>
                )}
                {(imported[app] ?? 0) > 0 && <span className="muted">{t.memories.imported(imported[app]!, names[app])}</span>}
              </div>
              <Result said={said[app]} />
            </li>
          );
        })}
      </ul>
      {outdated.length > 0 && (
        <div className="mcp-card-memories small">
          <span>{t.skillsNewer(outdated.length)}</span>
          <Button variant="ghost" small disabled={busy} onClick={() => void updateSkills()}>
            {t.skillsUpdate}
          </Button>
        </div>
      )}
      <Result said={said.skills} />
    </>
  );
}

/** Any other app: the prompt that lets an agent set itself up, the setup to paste, and what to ask first. */
function OtherApps({ setup, onCopied }: { setup: string; onCopied(): void }) {
  const words = useDesktopStrings().connectedApps;
  const t = words.cards;
  const [said, setSaid] = useState<Record<string, Said>>({});
  const copy = (key: string, text: string, done?: () => void) =>
    void copyText(text).then(
      () => {
        setSaid({ [key]: { text: words.copied } });
        done?.();
      },
      () => setSaid({ [key]: { text: words.copyFailed, alert: true } }),
    );
  return (
    <>
      <h3 id="set-mcp-setup">{t.other}</h3>
      <p className="muted small">{t.otherWhat}</p>
      <div className="set-actions">
        <Button variant="ghost" small onClick={() => copy("prompt", t.otherPrompt)}>
          {t.copyPrompt}
        </Button>
      </div>
      <Result said={said.prompt} />
      <p className="muted small">{words.setupHint}</p>
      <pre className="mcp-setup mono" data-testid="mcp-setup" tabIndex={0}>
        {setup}
      </pre>
      <div className="set-actions">
        <Button variant="ghost" small onClick={() => copy("setup", setup, onCopied)}>
          {words.copySetup}
        </Button>
      </div>
      <Result said={said.setup} />
      <h3 id="set-mcp-first-steps">{t.firstSteps}</h3>
      <p className="muted small">{t.firstStepsWhat}</p>
      {t.starters.map((prompt) => (
        <div key={prompt} className="mcp-starter">
          <q>{prompt}</q>
          <Button variant="ghost" small onClick={() => copy("starter", prompt)} aria-label={`${t.copy}: ${prompt}`}>
            {t.copy}
          </Button>
        </div>
      ))}
      <Result said={said.starter} />
    </>
  );
}
