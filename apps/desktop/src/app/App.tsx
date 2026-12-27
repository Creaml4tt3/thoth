import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Vault, type ParsePool } from "@thoth/local-store";
import { decodeText } from "@thoth/content";
import type { Platform, VaultConnection } from "@thoth/platform";
import { STRINGS, StringsContext } from "@thoth/app-ui/strings/index.ts";
import { DESKTOP_STRINGS, DesktopStringsContext, LangPreferenceContext, langPreference, resolveLang, setLangPreference, systemLanguages, type LangPreference } from "../strings/index.ts";
import { Onboarding } from "../features/onboarding/Onboarding.tsx";
import { GettingReady } from "../features/shell/GettingReady.tsx";
import type { WorkspaceChoice } from "../features/onboarding/WhereNext.tsx";
import { openImportSource } from "../features/import/open-source.ts";
import { STARTER_SERVER } from "@thoth/app-ui/workspace/starter.ts";
import { NO_SYSTEM_NOTIFIER } from "@thoth/app-ui/notifications/core.ts";
import { VaultHost } from "./VaultHost.tsx";
import type { AppOptions, CloseFlush } from "./context.ts";
import { CloseUnsaved, useCloseRequests } from "./close.tsx";
import { MAIN_WINDOW, type Launch } from "./windows.ts";
import { loadLastSpace, saveLastSpace } from "./last-space.ts";
import { workerParsePool } from "./worker-parse-pool.ts";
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
  closeSafetyMs: 30_000,
  // The update notice (ADR-0022): right after the app opens (2 s, once the window has settled), then every 24 h while
  // it stays open.
  updateDelayMs: 2_000,
  updateIntervalMs: 24 * 60 * 60 * 1000,
  // Backups (ADR-0059): 2 minutes after the Private Space opens, then every hour; the host backs up once a day.
  backupDelayMs: 120_000,
  backupIntervalMs: 3_600_000,
};

/**
 * A first open shows the Getting ready view only from this many pages: a smaller space indexes in a second or two, and
 * the view would only flash by.
 */
const GETTING_READY_MIN = 1000;

interface Host {
  connection: VaultConnection;
  vault: Vault;
  /** The Web Workers the vault parses pages in; closed with it. */
  parse: ParsePool;
  /** True when the vault had no pages when it was opened: offer onboarding's import step. */
  empty: boolean;
}

async function closeHost(host: Host): Promise<void> {
  await host.vault.close().catch(() => undefined);
  host.parse.close();
  await host.connection.close().catch(() => undefined);
}

/** The UI language: the system's unless one was chosen in Settings, for both the shared and the desktop text. */
export function LanguageRoot({ children, platform }: { children: ReactNode; platform?: Platform }) {
  const [preference, setPreferenceState] = useState<LangPreference>(langPreference);
  const lang = resolveLang(preference, systemLanguages());
  const setPreference = useCallback((next: LangPreference) => {
    setLangPreference(next);
    setPreferenceState(next);
  }, []);
  const choice = useMemo(() => ({ preference, setPreference }), [preference, setPreference]);
  useEffect(() => {
    document.documentElement.lang = lang;
    // The shell asks in this language if the page ever stops answering a close request.
    void platform?.windows?.setLanguage?.(lang).catch(() => undefined);
  }, [lang, platform]);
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
    <LanguageRoot platform={platform}>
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
  /** A first open (the index has no pages): what the scan found, and how far the index is. Read only until it resolves. */
  const [preparing, setPreparing] = useState<{ root: string; connection: VaultConnection; paths: readonly string[]; done: number; total: number } | null>(null);
  /** The page read in that view: the Shell opens it, fresh from disk, once the space is ready. */
  const [reading, setReading] = useState<string | null>(null);
  const merged: AppOptions = { ...DEFAULT_OPTIONS, ...options };

  const openRoot = useCallback(
    async (root: string) => {
      setBusy(true);
      setError(null);
      setReading(null);
      let connection: VaultConnection | undefined;
      const parse = workerParsePool();
      try {
        connection = await platform.openVault(root);
        // Another window has this folder open (ADR-0019): it ran recovery, and what is in `.thoth/tmp` is its work in flight.
        const opening = connection;
        const { vault } = await Vault.open({
          fs: connection.fs,
          sql: connection.sql,
          recover: connection.shared !== true,
          onScan: (paths) => paths.length >= GETTING_READY_MIN && setPreparing({ root, connection: opening, paths, done: 0, total: paths.length }),
          onProgress: (done, total) => setPreparing((p) => p && { ...p, done, total }),
          // Another window is getting this space ready first: the view, without pages or a count, until it is done.
          onWait: () => setPreparing((p) => p ?? { root, connection: opening, paths: [], done: 0, total: 0 }),
          parse,
        });
        const empty = (await vault.listPages()).length === 0;
        const next = { connection, vault, parse, empty };
        hostRef.current = next;
        setHost(next);
        if (launch.id === MAIN_WINDOW) saveLastSpace(root);
      } catch (e) {
        parse.close();
        await connection?.close().catch(() => undefined);
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setPreparing(null);
        setBusy(false);
      }
    },
    [platform, launch.id],
  );

  // A window the app opened on a Private Space shows it at once, with the tabs it was given (only the first time).
  const [launchTabs, setLaunchTabs] = useState(launch.tabs);
  /** A workspace chosen on Where to next?: shown in the sidebar of the Private Space it opened, once. */
  const [startWorkspace, setStartWorkspace] = useState<WorkspaceChoice | null>(null);
  /** The Private Space being opened is the person's very first: "Connect your AI apps" follows it (0.21.0). Never stored. */
  const [first, setFirst] = useState(false);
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
  const windows = platform.windows;
  const { unsaved, dismiss } = useCloseRequests(windows, () => flushOnClose.current(), merged.closeSafetyMs);

  /** Leaves this Private Space: to the picker, or straight into `next` (the switcher, 0.2.6). */
  const switchVault = useCallback(
    (next?: string) => {
      const current = hostRef.current;
      hostRef.current = null;
      setHost(null);
      if (current) {
        setLeft(current.connection.root);
        setFirst(false);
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

  if (!host && preparing)
    return (
      <GettingReady
        root={preparing.root}
        paths={preparing.paths}
        done={preparing.done}
        total={preparing.total}
        readFile={(path) => preparing.connection.fs.readFile(path).then((bytes) => decodeText(bytes).text)}
        onOpen={setReading}
        openExternal={(url) => void platform.links?.open(url).catch(() => undefined)}
      />
    );
  if (!host)
    return (
      <Onboarding
        platform={platform}
        busy={busy}
        error={error}
        left={left}
        starter={merged.starterServer}
        onOpen={(root, workspace, picked) => {
          setStartWorkspace(workspace ?? null);
          setFirst(picked === true);
          void openRoot(root);
        }}
      />
    );
  return (
    <>
      <VaultHost
        key={host.connection.root}
        platform={platform}
        connection={host.connection}
        vault={host.vault}
        options={merged}
        intro={host.empty && launch.root === null}
        // Not over a page opened while a big folder was getting ready: they are reading.
        connectApps={first && launch.id === MAIN_WINDOW && reading === null}
        switchVault={switchVault}
        windowId={launch.id}
        startTabs={host.connection.root === launch.root ? launchTabs : null}
        startPage={host.connection.root === launch.root ? (launch.page ?? null) : null}
        readPage={reading}
        startWorkspace={startWorkspace}
        onStarted={() => {
          setLaunchTabs(null);
          setStartWorkspace(null);
        }}
        flushOnClose={flushOnClose}
      />
      {unsaved && <CloseUnsaved pages={unsaved} windows={windows} onDismiss={dismiss} />}
    </>
  );
}
