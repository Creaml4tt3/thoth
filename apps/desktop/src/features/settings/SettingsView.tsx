import { useContext, useEffect, useState } from "react";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { Select } from "@thoth/app-ui/ui/Select.tsx";
import { STRINGS, useStrings } from "@thoth/app-ui/strings/index.ts";
import { useSession } from "../../app/context.ts";
import { HistorySettings } from "../history/HistorySettings.tsx";
import { BackupSettings } from "../backup/BackupSettings.tsx";
import { LANG_PREFERENCES, LangPreferenceContext, useDesktopStrings, type LangPreference } from "../../strings/index.ts";
import { ImportWizard } from "../import/LazyImportWizard.tsx";
import { ServersSettings } from "../servers/ServersSettings.tsx";
import { AgentSettings } from "../agents/AgentSettings.tsx";
import { NotificationSettings } from "../notifications/NotificationSettings.tsx";
import { ConnectedAppsSettings } from "../connected-apps/ConnectedAppsSettings.tsx";
import { LinkPreviewSettings } from "./LinkPreviewSettings.tsx";
import { DailySettingsSection } from "./DailySettings.tsx";
import { UpdateSettings } from "../updates/UpdateSettings.tsx";
import { ModulesSettings } from "../modules/ModulesSettings.tsx";
import { MeaningScopeSetting } from "./MeaningScopeSetting.tsx";
import { usePageHost } from "@thoth/app-ui/editor/host.ts";
import { SettingRow, SettingsLayout, type SettingsSectionLink } from "@thoth/app-ui/ui/SettingsLayout.tsx";
import { EDITOR_MODES, defaultEditorMode, setDefaultEditorMode, type EditorMode } from "@thoth/app-ui/editor/mode.ts";
import { THEMES, useTheme } from "@thoth/app-ui/ui/theme.ts";
import { desktopTheme } from "./theme.ts";
import { currentOs, displayPath } from "./path.ts";
import { requestTour } from "../tour/store.ts";
import { FeedbackSettings } from "../feedback/Feedback.tsx";

type Rebuild = { state: "idle" } | { state: "running" } | { state: "done"; pages: number } | { state: "error"; message: string };

/**
 * Settings in four groups (spec 6.1). You: Appearance (theme, language), Editor, Notifications. This Private Space: the
 * Private Space (its folder, search index, meaning search and page history), Backup, Today (the daily note), Import.
 * Connections: Servers, the assistant, Connected apps. App: Modules (desktop only), Updates, Help and feedback (with the tour).
 */
export function SettingsView({ section = "top", request }: { section?: "top" | "servers" | "agents" | "import" | "today" | "modules" | "backup" | "connected-apps"; request?: object }) {
  const { connection, vault, refresh, switchVault, openPage, openFolder, openSettings, flushToLeave, platform } = useSession();
  const previews = usePageHost().links;
  const t = useDesktopStrings().settings;
  const modes = useStrings().editor.modes;
  const { preference, setPreference } = useContext(LangPreferenceContext);
  const { theme, setTheme } = useTheme(desktopTheme);
  const themeNames = useStrings().theme;
  const [rebuild, setRebuild] = useState<Rebuild>({ state: "idle" });
  const [importing, setImporting] = useState(false);
  const [mode, setMode] = useState<EditorMode>(defaultEditorMode);
  const [revealError, setRevealError] = useState<string | null>(null);
  // Opened at Import notes (the sidebar's Import button, the palette): the wizard starts and takes focus itself.
  // `request` is the tab's target, new on every open, so asking again after closing the wizard starts it again.
  useEffect(() => {
    if (section !== "import") return;
    setImporting(true);
  }, [section, request]);

  const rebuildIndex = async () => {
    setRebuild({ state: "running" });
    try {
      const report = await vault.rebuildIndex();
      await refresh();
      setRebuild({ state: "done", pages: report.added.length });
    } catch (e) {
      setRebuild({ state: "error", message: e instanceof Error ? e.message : String(e) });
    }
  };

  const reveal = connection.reveal?.bind(connection);
  const showFolder = async () => {
    setRevealError(null);
    try {
      await reveal?.();
    } catch (e) {
      setRevealError(e instanceof Error ? e.message : String(e));
    }
  };

  const d = useDesktopStrings();
  // Every section's heading id, in page order, in four groups (spec 6.1); the list leaves out those this build does not show.
  const g = t.groups;
  const sections: SettingsSectionLink[] = [
    { id: "set-appearance", label: t.appearance, icon: "moon", group: g.you },
    { id: "set-editor", label: t.editor, icon: "pen", group: g.you },
    { id: "set-notifications", label: d.notifications.title, icon: "bell", group: g.you },
    { id: "set-vault", label: t.privateSpace, icon: "folder", group: g.space },
    ...(connection.backups ? [{ id: "set-backup", label: d.backups.title, icon: "archive", group: g.space } as const] : []),
    { id: "set-today", label: d.daily.title, icon: "sun", group: g.space },
    { id: "set-import", label: t.importExport, icon: "import", group: g.space },
    { id: "set-servers", label: d.servers.title, icon: "server", group: g.connections },
    { id: "set-agents", label: d.agents.title, icon: "sparkle", group: g.connections },
    { id: "set-connected-apps", label: d.connectedApps.title, icon: "plug", group: g.connections },
    ...(platform.modules ? [{ id: "set-modules", label: d.modules.title, icon: "module", group: g.app } as const] : []),
    { id: "set-general", label: d.updates.general, icon: "gear", group: g.app },
    { id: "set-feedback", label: d.helpFeedback.title, icon: "speech", group: g.app },
  ];

  /**
   * Import memories lives in Connected apps (spec 2026-11-25 §2): its section is shown and the heading of that part gets
   * focus, with the buttons after it; where Connected apps cannot run, the section's heading, which says why.
   */
  const toMemoryImport = () => {
    document.getElementById("set-connected-apps-tab")?.click();
    let tries = 40;
    const focus = () => {
      const target = document.getElementById("set-mcp-import") ?? document.getElementById("set-connected-apps");
      if (target && !target.closest("[hidden]")) {
        target.scrollIntoView?.({ block: "start" });
        target.focus();
      } else if (--tries > 0) setTimeout(focus, 30);
    };
    focus();
  };

  return (
    <SettingsLayout sections={sections} initial={section === "top" ? undefined : `set-${section}`} request={request} beforeLeave={(id) => (id === "set-import" && importing ? flushToLeave() : undefined)}>
      <h1 className="page-title">{t.title}</h1>

      <section aria-labelledby="set-appearance" className="set-section">
        <h2 id="set-appearance">{t.appearance}</h2>
        <SettingRow name={t.theme} hint={t.themeHint} hintId="set-theme-hint">
          <Select aria-label={t.theme} aria-describedby="set-theme-hint" value={theme} onChange={setTheme} options={THEMES.map((choice) => ({ value: choice, label: themeNames[choice] }))} />
        </SettingRow>
        <SettingRow name={t.language} hint={t.languageHint} hintId="set-language-hint">
          {/* Each language is named in itself, so it can be found whatever the UI language is. */}
          <Select<LangPreference> aria-label={t.language} aria-describedby="set-language-hint" value={preference} onChange={setPreference} options={LANG_PREFERENCES.map((choice) => (choice === "system" ? { value: choice, label: t.system } : { value: choice, label: STRINGS[choice].name, lang: choice }))} />
        </SettingRow>
      </section>

      <section aria-labelledby="set-editor" className="set-section">
        <h2 id="set-editor">{t.editor}</h2>
        <p className="muted">{t.editorNote}</p>
        <fieldset className="mode-choices">
          <legend className="sr-only">{t.defaultMode}</legend>
          {EDITOR_MODES.map((m) => (
            <label key={m.id} className="mode-choice">
              <input
                type="radio"
                name="editor-mode"
                value={m.id}
                aria-label={modes[m.id].label}
                aria-describedby={`editor-mode-${m.id}`}
                checked={mode === m.id}
                onChange={() => {
                  setDefaultEditorMode(m.id);
                  setMode(m.id);
                }}
              />
              <b aria-hidden="true">{modes[m.id].label}</b>
              <span id={`editor-mode-${m.id}`}>{modes[m.id].hint}</span>
            </label>
          ))}
        </fieldset>
        {platform.links && <LinkPreviewSettings links={platform.links} {...(previews ? { onCleared: () => previews.clear() } : {})} />}
      </section>

      <NotificationSettings />

      <section aria-labelledby="set-vault" className="set-section">
        <h2 id="set-vault">{t.privateSpace}</h2>
        {/* One part for the search: the folder, its path and its buttons stay together. */}
        <div className="set-group">
          <SettingRow
            name={
              <>
                {connection.label} <span className="badge badge-private">{t.local}</span>
              </>
            }
            // Short and without the user's name (screenshots); the full path is the tooltip.
            hint={
              <span className="mono set-path" data-testid="vault-location" title={connection.root}>
                {displayPath(connection.root)}
              </span>
            }
          >
            {reveal && (
              <Button variant="ghost" small onClick={() => void showFolder()}>
                {t.reveal[currentOs()]}
              </Button>
            )}
            <Button variant="ghost" small onClick={() => void switchVault()}>
              {t.switchSpace}
            </Button>
          </SettingRow>
          <p className="muted">{t.vaultNote}</p>
          {revealError && (
            <p role="alert" className="alert alert-danger">
              {revealError}
            </p>
          )}
        </div>
        <div className="set-sub">
          <SettingRow name={t.index} hint={t.indexNote}>
            <span role="status" className="muted">
              {rebuild.state === "done" ? t.rebuilt(rebuild.pages) : ""}
            </span>
            <Button variant="ghost" small disabled={rebuild.state === "running"} onClick={() => void rebuildIndex()}>
              {rebuild.state === "running" ? t.rebuilding : t.rebuild}
            </Button>
          </SettingRow>
          {rebuild.state === "error" && (
            <p role="alert" className="alert alert-danger">
              {rebuild.message}
            </p>
          )}
        </div>
        {connection.meaning && <MeaningScopeSetting meaning={connection.meaning} modules={platform.modules?.meaning} onOpenModules={() => openSettings("modules")} />}
        {connection.history && <HistorySettings history={connection.history} vault={vault} onOpen={openPage} onWritten={(path) => void refresh([path]).catch(() => undefined)} />}
      </section>

      {connection.backups && <BackupSettings backups={connection.backups} windows={platform.windows} onOpen={(root) => void switchVault(root)} />}

      <DailySettingsSection />

      <section aria-labelledby="set-import" className="set-section">
        <h2 id="set-import">{t.importExport}</h2>
        {importing ? (
          <ImportWizard
            onClose={() => setImporting(false)}
            onOpenFolder={(folder) => {
              setImporting(false);
              openFolder(folder);
            }}
            onOpenPage={openPage}
          />
        ) : (
          <>
            <p className="muted">{t.importNote}</p>
            <div className="set-actions">
              <Button variant="primary" small onClick={() => openSettings("import")}>
                {t.importFrom}
              </Button>
              {platform.connectedApps && (
                <Button variant="ghost" small onClick={toMemoryImport}>
                  {t.importMemories}
                </Button>
              )}
            </div>
          </>
        )}
      </section>

      <ServersSettings />

      <AgentSettings />

      {platform.connectedApps && <ConnectedAppsSettings connectedApps={platform.connectedApps} />}

      {platform.modules && <ModulesSettings host={platform.modules} />}

      <UpdateSettings />

      <FeedbackSettings>
        <div className="set-sub">
          <h3>{t.gettingStarted}</h3>
          <p className="muted">{t.tourNote}</p>
          <div className="set-actions">
            <Button variant="ghost" onClick={requestTour}>
              {t.showTour}
            </Button>
          </div>
        </div>
      </FeedbackSettings>
    </SettingsLayout>
  );
}
