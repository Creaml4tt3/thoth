import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Vault } from "@thoth/local-store";
import type { Platform, VaultConnection } from "@thoth/platform";
import { STRINGS, StringsContext } from "@thoth/app-ui/strings/index.ts";
import { DESKTOP_STRINGS, DesktopStringsContext, LangPreferenceContext, langPreference, resolveLang, setLangPreference, systemLanguages, type LangPreference } from "../strings/index.ts";
import { Onboarding } from "../features/onboarding/Onboarding.tsx";
import { openImportSource } from "../features/import/open-source.ts";
import { STARTER_SERVER } from "@thoth/app-ui/workspace/starter.ts";
import { NO_SYSTEM_NOTIFIER } from "@thoth/app-ui/notifications/core.ts";
import { VaultHost } from "./VaultHost.tsx";
import type { AppOptions, CloseFlush } from "./context.ts";
import { Button } from "@thoth/app-ui/ui/Button.tsx";
import { useDesktopStrings } from "../strings/index.ts";
import { MAIN_WINDOW, type Launch } from "./windows.ts";
import { loadLastSpace, saveLastSpace } from "./last-space.ts";
import "./app.css";

export const DEFAULT_OPTIONS: AppOptions = {
  autosaveMs: 1000,
  reconcileDebounceMs: 300,
  openImportSource,
  now: () => new Date(),
  pollMs: 5000,
  starterServer: STARTER_SERVER,
  notifier: NO_SYSTEM_NOTIFIER,
  messageMs: 6000,
  // The update notice (ADR-0022): right after the app opens (2 s, once the window has settled), then every 24 h while
  // it stays open.
  updateDelayMs: 2_000,
  updateIntervalMs: 24 * 60 * 60 * 1000,
  // Backups (ADR-0059): 2 minutes after the Private Space opens, then every hour; the host backs up once a day.
  backupDelayMs: 120_000,
  backupIntervalMs: 3_600_000,
};

interface Host {
  connection: VaultConnection;
  vault: Vault;
  /** True when the vault had no pages when it was opened: offer onboarding's import step. */
  empty: boolean;
}

async function closeHost(host: Host): Promise<void> {
  await host.vault.close().catch(() => undefined);
  await host.connection.close().catch(() => undefined);
}

/** The UI language: the system's unless one was chosen in Settings, for both the shared and the desktop text. */
export function LanguageRoot({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<LangPreference>(langPreference);
  const lang = resolveLang(preference, systemLanguages());
  const setPreference = useCallback((next: LangPreference) => {
    setLangPreference(next);
    setPreferenceState(next);
  }, []);
  const choice = useMemo(() => ({ preference, setPreference }), [preference, setPreference]);
  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);
  return (
    <LangPreferenceContext.Provider value={choice}>
      <StringsContext.Provider value={STRINGS[lang]}>
        <DesktopStringsContext.Provider value={DESKTOP_STRINGS[lang]}>{children}</DesktopStringsContext.Provider>
      </StringsContext.Provider>
    </LangPreferenceContext.Provider>
  );
}

const MAIN_LAUNCH: Launch = { id: MAIN_WINDOW, root: null, tabs: null };

/** `launch`: which window this is and what it opens at once (ADR-0019); the main window by default. */
export function App({ platform, options, launch = MAIN_LAUNCH }: { platform: Platform; options?: Partial<AppOptions>; launch?: Launch }) {
  return (
    <LanguageRoot>
      <AppBody platform={platform} options={options} launch={launch} />
    </LanguageRoot>
  );
}

function AppBody({ platform, options, launch }: { platform: Platform; options?: Partial<AppOptions> | undefined; launch: Launch }) {
  const [host, setHost] = useState<Host | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** The Private Space this window just left (ADR-0029, amendment of 2026-10-28): the picker lists it first. */
  const [left, setLeft] = useState<string | null>(null);
  const hostRef = useRef<Host | null>(null);
  const merged: AppOptions = { ...DEFAULT_OPTIONS, ...options };

  const openRoot = useCallback(
    async (root: string) => {
      setBusy(true);
      setError(null);
      let connection: VaultConnection | undefined;
      try {
        connection = await platform.openVault(root);
        // Another window has this folder open (ADR-0019): it ran recovery, and what is in `.thoth/tmp` is its work in flight.
        const { vault } = await Vault.open({ fs: connection.fs, sql: connection.sql, recover: connection.shared !== true });
        const empty = (await vault.listPages()).length === 0;
        const next = { connection, vault, empty };
        hostRef.current = next;
        setHost(next);
        if (launch.id === MAIN_WINDOW) saveLastSpace(root);
      } catch (e) {
        await connection?.close().catch(() => undefined);
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setBusy(false);
      }
    },
    [platform, launch.id],
  );

  // A window the app opened on a Private Space shows it at once, with the tabs it was given (only the first time).
  const [launchTabs, setLaunchTabs] = useState(launch.tabs);
  const launched = useRef(false);
  useEffect(() => {
    if (launched.current || launch.root === null) return;
    launched.current = true;
    void openRoot(launch.root);
  }, [launch.root, openRoot]);

  // At launch the main window opens a Private Space by itself: the one "Restart now" into an update named (ADR-0034),
  // else the one open when the app last quit.
  const reopened = useRef(false);
  useEffect(() => {
    if (reopened.current || launch.id !== MAIN_WINDOW || launch.root !== null || options?.reopenLast === false) return;
    reopened.current = true;
    void (platform.updates?.takeReopen() ?? Promise.resolve(null))
      .catch(() => null)
      .then((root) => {
        // Otherwise the Private Space open when the app last quit (ADR-0029, 2026-11-20); a folder that is gone shows
        // the picker with why (openRoot's error), and is forgotten so the next launch doesn't try it again.
        const last = root ?? loadLastSpace();
        if (!last) return;
        return openRoot(last).then(() => {
          if (!hostRef.current) {
            saveLastSpace(null);
            setLeft(last);
          }
        });
      });
  }, [launch, platform, openRoot, options?.reopenLast]);

  // The window's close button, or Quit (ADR-0019): write the open page's edits, then close, even the last window. A
  // window whose edits could not be written stays open and says which pages (Quit then stops too, in the shell).
  const flushOnClose = useRef<() => Promise<CloseFlush>>(async () => ({ saved: true, pages: [] }));
  const [unsaved, setUnsaved] = useState<string[] | null>(null);
  const windows = platform.windows;
  useEffect(() => {
    if (!windows) return;
    let live = true;
    let stop: (() => void) | undefined;
    void windows
      .onCloseRequested(() => {
        setUnsaved(null);
        void flushOnClose
          .current()
          .catch((): CloseFlush => ({ saved: false, pages: [] }))
          .then(async (result): Promise<unknown> => {
            if (result.saved) return windows.closeThis({ evenIfLast: true });
            if (live) setUnsaved(result.pages);
            return windows.keepOpen?.();
          })
          .catch(() => undefined);
      })
      .then((remove) => {
        if (live) stop = remove;
        else remove();
      })
      .catch(() => undefined);
    return () => {
      live = false;
      stop?.();
    };
  }, [windows]);

  /** Leaves this Private Space: to the picker, or straight into `next` (the switcher, 0.2.6). */
  const switchVault = useCallback(
    (next?: string) => {
      const current = hostRef.current;
      hostRef.current = null;
      setHost(null);
      if (current) {
        setLeft(current.connection.root);
        void closeHost(current);
      }
      if (launch.id === MAIN_WINDOW && !next) saveLastSpace(null);
      if (next) void openRoot(next);
    },
    [openRoot, launch.id],
  );

  useEffect(
    () => () => {
      const current = hostRef.current;
      hostRef.current = null;
      if (current) void closeHost(current);
    },
    [],
  );

  if (!host) return <Onboarding platform={platform} busy={busy} error={error} left={left} onOpen={openRoot} />;
  return (
    <>
      <VaultHost
        key={host.connection.root}
        platform={platform}
        connection={host.connection}
        vault={host.vault}
        options={merged}
        intro={host.empty && launch.root === null}
        switchVault={switchVault}
        windowId={launch.id}
        startTabs={host.connection.root === launch.root ? launchTabs : null}
        startPage={host.connection.root === launch.root ? (launch.page ?? null) : null}
        onStarted={() => setLaunchTabs(null)}
        flushOnClose={flushOnClose}
      />
      {unsaved && <CloseUnsaved pages={unsaved} onDismiss={() => setUnsaved(null)} />}
    </>
  );
}

/** Said when the close button or Quit found edits that could not be written: the window stayed open. */
function CloseUnsaved({ pages, onDismiss }: { pages: string[]; onDismiss(): void }) {
  const t = useDesktopStrings();
  return (
    <p role="alert" className="alert alert-danger close-unsaved">
      {t.shell.closeUnsaved(pages)}{" "}
      <Button variant="quiet" small onClick={onDismiss}>
        {t.transfer.dismiss}
      </Button>
    </p>
  );
}
