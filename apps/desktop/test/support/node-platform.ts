/**
 * A `Platform` over Node ports on temp directories, for UI tests. The folder
 * picker returns a preset path and the watcher is driven by the test.
 */
import { mkdtemp, rm } from "node:fs/promises";
import type { FakeHistory } from "./history.ts";
import type { FakeBackups } from "./backups.ts";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ConnectedApps, FolderContents, Links, MeaningSearch, Modules, Platform, Updates, VaultChangedEvent, VaultConnection, Windows } from "@thoth/platform";
import { sha256Hex } from "@thoth/domain";
import { NodeSqlDriver, NodeVaultFs } from "@thoth/local-store/node";
import { openNodeSourceHost } from "@thoth/importer-core/node";
import { NodeAgentHost } from "@thoth/agent-core/node";
import { FakeServers } from "../../../../tests/helpers/fake-servers.ts";

type Listener = (event: Omit<VaultChangedEvent, "vault">) => void;

export interface NodePlatform extends Platform {
  /** Path `pickVaultFolder` returns (null simulates cancelling). */
  pickedVault: string | null;
  pickedSource: string | null;
  /** What `pickImage` returns (null simulates cancelling); each call is counted in `imagePicks`. */
  pickedImage: { name: string; bytes: Uint8Array } | null;
  imagePicks: number;
  recent: string[];
  /** What `inspectFolder` says the picked folder holds; unset, a folder with nothing to say (no note is shown). */
  folderContents?: FolderContents;
  /** Fires the watcher listeners like the host would. */
  emit(event?: Partial<Omit<VaultChangedEvent, "vault">>): void;
  /** Number of live watchers. */
  watchers(): number;
  /** Connections handed out so far. */
  connections: VaultConnection[];
  /** What `trash` was asked to delete, vault-relative (it removes them: there is no Trash in tests). */
  trashed: string[];
  /** Folders another (unrendered) window has open: connections to them are `shared`. */
  sharedWith: string[];
  /** Folders the host would say are on a network drive (ADR-0046). */
  onNetwork: string[];
  /** In-memory workspace servers (no server known by default). */
  servers: FakeServers;
  /** Agent CLIs (the fake claude in tests); absent unless asked for, like a host without the Agent Hub. */
  agents?: NodeAgentHost;
  /** More windows (ADR-0019); absent unless asked for, like a host with one window. */
  windows?: FakeWindows;
}

/** The desktop shell's windows, recorded: what was opened, and a way to say another window closed. */
export interface FakeWindows extends Windows {
  opened: { id: string; root: string; tabs: string; at?: { x: number; y: number } }[];
  /** How many other windows `closeThis` sees (0: this is the last one, it stays). */
  others: number;
  closed: number;
  /** Every answer to a close request (`closeThis` with `evenIfLast`), with its request's number. */
  answers: { request: number | undefined; saved: boolean }[];
  /** How many times the page answered a close request with `keepOpen` (its edits could not be written). */
  keptOpen: number;
  /** What an answer with `evenIfLast` gets: true (closed, or waiting in a Quit), false (that request is over). */
  closesOnAnswer: boolean;
  /** The language the page last told the shell. */
  language: string | null;
  /** The shell reports that the window `id` was closed. */
  emitClosed(id: string): void;
  /** The window's close button (or Quit) was used: the shell asks the page to write its edits and close. */
  emitCloseRequested(request?: number): void;
  /** The shell gave up the close request `request` of this window (Keep open, a Quit stopped). */
  emitCloseCancelled(request: number): void;
  /** The system asked to open `page` of the Private Space at `root` (ADR-0057). */
  emitOpenPage(request: { window: string; root: string; page: string }): void;
}

export function createFakeWindows(): FakeWindows {
  const listeners = new Set<(id: string) => void>();
  const closeListeners = new Set<(request: number) => void>();
  const cancelListeners = new Set<(request: number) => void>();
  const openPageListeners = new Set<(request: { window: string; root: string; page: string }) => void>();
  let requests = 0;
  const windows: FakeWindows = {
    opened: [],
    others: 0,
    closed: 0,
    answers: [],
    keptOpen: 0,
    closesOnAnswer: true,
    language: null,
    async keepOpen(request) {
      windows.answers.push({ request, saved: false });
      windows.keptOpen++;
    },
    async open(request) {
      windows.opened.push(request);
    },
    async closeThis(options) {
      if (options?.discard === true) {
        windows.closed++;
        return true;
      }
      if (options?.evenIfLast === true) {
        windows.answers.push({ request: options.request, saved: true });
        if (windows.closesOnAnswer) windows.closed++;
        return windows.closesOnAnswer;
      }
      if (windows.others === 0) return false;
      windows.closed++;
      return true;
    },
    async onClosed(listener) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    async onCloseRequested(listener) {
      closeListeners.add(listener);
      return () => void closeListeners.delete(listener);
    },
    async onCloseCancelled(listener) {
      cancelListeners.add(listener);
      return () => void cancelListeners.delete(listener);
    },
    async setLanguage(lang) {
      windows.language = lang;
    },
    emitClosed(id) {
      for (const listener of [...listeners]) listener(id);
    },
    emitCloseRequested(request = ++requests) {
      for (const listener of [...closeListeners]) listener(request);
    },
    emitCloseCancelled(request) {
      for (const listener of [...cancelListeners]) listener(request);
    },
    async onOpenPage(listener) {
      openPageListeners.add(listener);
      return () => void openPageListeners.delete(listener);
    },
    emitOpenPage(request) {
      for (const listener of [...openPageListeners]) listener(request);
    },
  };
  return windows;
}

export function createNodePlatform(
  options: { vault?: string | null; servers?: FakeServers; agents?: { dataDir: string; searchDirs: string[] }; windows?: FakeWindows; recent?: string[]; links?: Links; updates?: Updates; connectedApps?: ConnectedApps; modules?: Modules; history?: FakeHistory; backups?: FakeBackups; meaning?: MeaningSearch } = {},
): NodePlatform {
  const listeners = new Set<Listener>();
  const connections: VaultConnection[] = [];
  const open: VaultConnection[] = [];
  const platform: NodePlatform = {
    kind: "node",
    pickedVault: options.vault ?? null,
    pickedSource: null,
    pickedImage: null,
    imagePicks: 0,
    recent: options.recent ?? [],
    connections,
    trashed: [],
    sharedWith: [],
    onNetwork: [],
    servers: options.servers ?? new FakeServers(),
    ...(options.agents ? { agents: new NodeAgentHost({ ...options.agents, excludeRoots: () => connections.map((c) => c.root) }) } : {}),
    ...(options.windows ? { windows: options.windows } : {}),
    ...(options.links ? { links: options.links } : {}),
    ...(options.updates ? { updates: options.updates } : {}),
    ...(options.connectedApps ? { connectedApps: options.connectedApps } : {}),
    ...(options.modules ? { modules: options.modules } : {}),
    async pickVaultFolder() {
      return platform.pickedVault;
    },
    async recentVaults() {
      return platform.recent;
    },
    async inspectFolder() {
      return platform.folderContents ?? { markdown: false, obsidian: false, thoth: false };
    },
    async openVault(root) {
      const fs = options.history ? options.history.watch(new NodeVaultFs(root)) : new NodeVaultFs(root);
      await fs.mkdirp(".thoth");
      const sql = new NodeSqlDriver(join(fs.root, ".thoth", "index.sqlite"));
      // Another window of this "app" on the same folder (`sharedWith` stands in for windows a test does not render).
      const others = () => open.filter((c) => c.root === fs.root && c !== connection).length + (platform.sharedWith.includes(fs.root) ? 1 : 0);
      let closed = false;
      const connection: VaultConnection = {
        root: fs.root,
        label: fs.root.split("/").pop() ?? fs.root,
        shared: false,
        network: platform.onNetwork.includes(fs.root),
        isShared: async () => !closed && others() > 0,
        fs,
        sql,
        ...(options.history ? { history: options.history } : {}),
        ...(options.backups ? { backups: options.backups } : {}),
        ...(options.meaning ? { meaning: options.meaning } : {}),
        async trash(path, asked) {
          if (asked?.expectedHash !== undefined && sha256Hex(await fs.readFile(path).catch(() => new Uint8Array())) !== asked.expectedHash)
            throw Object.assign(new Error(`"${path}" changed since`), { code: "CONFLICT" });
          platform.trashed.push(path);
          await fs.remove(path);
          options.history?.trashed(path, asked?.by);
        },
        async watch(listener) {
          listeners.add(listener);
          return async () => void listeners.delete(listener);
        },
        close: async () => {
          closed = true;
          open.splice(open.indexOf(connection), 1);
          await sql.close();
        },
      };
      (connection as { shared: boolean }).shared = others() > 0;
      open.push(connection);
      connections.push(connection);
      return connection;
    },
    async pickImportSource() {
      return platform.pickedSource;
    },
    async pickImage() {
      platform.imagePicks++;
      return platform.pickedImage;
    },
    async openImportSource(location) {
      return openNodeSourceHost(location);
    },
    emit(event = {}) {
      for (const listener of [...listeners]) listener({ paths: [], rescan: false, ...event });
    },
    watchers: () => listeners.size,
  };
  return platform;
}

/** Creates a temp directory; `cleanup` removes everything made through `dir()`. */
export function tempDirs() {
  const made: string[] = [];
  return {
    async dir(prefix = "thoth-ui-"): Promise<string> {
      const path = await mkdtemp(join(tmpdir(), prefix));
      made.push(path);
      return path;
    },
    async cleanup(): Promise<void> {
      // A just-unmounted app may still finish a write into the vault; retry instead of failing with ENOTEMPTY.
      await Promise.all(made.splice(0).map((p) => rm(p, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })));
    },
  };
}
