/**
 * What the app shell needs from the host it runs on (ADR-008). Desktop
 * implements it over Tauri; tests implement it over Node ports or the Rust
 * stdio harness. Domain logic (Vault, import pipeline) runs in TypeScript on
 * top of the ports a `Platform` hands out.
 */
import type { AgentHost } from "@thoth/agent-core";
import type { SourceHost } from "@thoth/importer-core";
import type { SqlDriver, VaultFs, Writer } from "@thoth/local-store";
import type { FolderContents, OpenedFileInfo, ApiCallArgs, ApiCallResult, ConnectedAppProposal, ConnectedAppProposalText, ConnectedAppsLogEntry, ConnectedAppsSettings, BackupStatus, RestoreResult, DeletedPage, DiagnosticsBundle, DisconnectReport, HistoryList, HistoryStatus, MemoryHistoryChange, MemoryHistoryText, MemoryWritten, SetupApp, SetupPart, SetupState, SkillLinksReport, TerminalReport, InstallState, LinkPreview, MeaningFillProgress, MeaningModuleStatus, MeaningPages, MeaningScopeState, MeaningScope, MeaningSettings, MeaningSimilar, ModuleStatus, OcrModel, McpAnswer, McpRequest, RestartAnswer, ServerInfo, UpdateCheck, UpdateSettings, VaultChangedEvent } from "./ipc.ts";

export type * from "./ipc.ts";

export interface VaultConnection {
  readonly root: string;
  readonly label: string;
  /**
   * Another window of the app already had this folder open when this connection was made (ADR-0019). That window ran
   * the start-up recovery (journal, agent runs, transfers); this one must not, since what it would recover is in flight.
   */
  readonly shared?: boolean;
  /** The folder is on a network drive (ADR-0046). Absent where the host cannot tell. */
  readonly network?: boolean;
  readonly fs: VaultFs;
  readonly sql: SqlDriver;
  /** Starts the filesystem watcher. It is a trigger only: listeners should debounce into `vault.reconcile()`. */
  watch(listener: (event: Omit<VaultChangedEvent, "vault">) => void): Promise<() => Promise<void>>;
  /** Is another window on this folder now? Absent where there is only ever one window (it is never shared then). */
  isShared?(): Promise<boolean>;
  /**
   * Shows this folder in Finder, File Explorer or Files; with `path` (vault-relative), that page or folder in it,
   * selected (on Linux, the folder that holds it). Absent where there is no file manager to open.
   */
  reveal?(path?: string): Promise<void>;
  /**
   * Deletes a page or folder (vault-relative) by moving it to the system Trash, where it can be put back from. With
   * `expectedHash`, a file only while it still has that SHA-256 (`CONFLICT` otherwise), checked and moved as one step.
   */
  trash?(path: string, options?: { expectedHash?: string; by?: Writer }): Promise<void>;
  /** Earlier versions of this Space's pages, kept by the host on this computer (ADR-0059). Absent: no page history. */
  readonly history?: PageHistory;
  /** Backups of this Space to a folder the user picks (ADR-0059). Absent: no backups here. */
  readonly backups?: Backups;
  /** Meaning search in recall (Phase 2), when the host has the module. Absent: words only. */
  readonly meaning?: MeaningSearch;
  close(): Promise<void>;
}

/** The host's meaning search for one open Private Space (`meaning.*`). Every call answers null when it cannot help. */
export interface MeaningSearch {
  /** The installed model's thresholds; null: not installed. */
  status(): Promise<MeaningSettings | null>;
  similar(query: string, paths: readonly string[]): Promise<MeaningSimilar | null>;
  /** Embeds the memories of `folder` without a vector, in the background. */
  fill(folder: string): Promise<void>;
  /** Whether this Private Space's pages are searched by meaning too. */
  scope(): Promise<MeaningScopeState>;
  setScope(scope: MeaningScope): Promise<MeaningScope>;
  /** This Space's page build progress (the host's `meaning.build.progress`, for this Space only). Returns the remover. */
  onBuildProgress?(listener: (progress: { done: number; total: number; failed?: string }) => void): Promise<() => void>;
  /** The pages closest in meaning to `query` (what `Vault.search` merges in); null: words only. */
  pages(query: string, limit: number): Promise<MeaningPages | null>;
}

/** Backups of one open Private Space (`backup.*`). */
export interface Backups {
  status(): Promise<BackupStatus>;
  /** The host's folder dialog; null when cancelled. */
  choose(): Promise<BackupStatus | null>;
  stop(): Promise<BackupStatus>;
  /** "Turn back on" with the folder from before "Stop backing up" (`stoppedFolder`), without a dialog. */
  resume(): Promise<BackupStatus>;
  run(auto: boolean): Promise<BackupStatus>;
  reveal(): Promise<void>;
  /** Restore from a backup: the host asks for the ZIP and a folder, and unpacks into a new folder there. Null: cancelled. */
  restore(): Promise<RestoreResult | null>;
}

/** The host's page history of one open Private Space (`history.*`). */
export interface PageHistory {
  list(page: { path: string } | { page: number }): Promise<HistoryList>;
  read(version: number): Promise<Uint8Array>;
  deleted(): Promise<DeletedPage[]>;
  status(): Promise<HistoryStatus>;
  clear(): Promise<void>;
}

export interface Platform {
  readonly kind: "tauri" | "bridge" | "node";
  /** Native folder picker. Returns null when the user cancels. */
  pickVaultFolder(): Promise<string | null>;
  recentVaults(): Promise<string[]>;
  /** What a picked folder already holds, read before it is opened (ADR-0051 rule 4). Absent where the host cannot tell. */
  inspectFolder?(root: string): Promise<FolderContents>;
  /** Opens a vault root the user picked (or one from `recentVaults`); the host refuses any other path. */
  openVault(root: string): Promise<VaultConnection>;
  /** Native picker for an import source: an archive file, a folder, or a PDF to make a page from (ADR-0055). */
  pickImportSource(kind: "file" | "directory" | "pdf"): Promise<string | null>;
  openImportSource(location: string): Promise<SourceHost>;
  /**
   * Native picker for an image to add to a page (ADR-0028): its file name and bytes, or null when cancelled. Absent
   * where the host has none. The page never learns where the file was.
   */
  pickImage?(): Promise<{ name: string; bytes: Uint8Array } | null>;
  /**
   * Download as Markdown: a "Save as" dialog starting with `name`, then `bytes` written where the person chose. True when
   * saved, false when cancelled. Absent where the host has none (the browser downloads instead).
   */
  saveFile?(name: string, bytes: Uint8Array): Promise<boolean>;
  /**
   * Share as image: a folder dialog, then each picture saved there as a new file named from `base` (never replacing
   * one). The saved file names, and a way to show them in the file manager; null when cancelled. Absent where the host
   * has none.
   */
  saveFiles?(base: string, files: { ext: "png" | "jpg"; bytes: Uint8Array }[]): Promise<{ names: string[]; reveal(): Promise<void> } | null>;
  /** One Markdown file the system handed to this window (ADR-0057), by its token. Absent where the host has none. */
  openedFile?: OpenedFiles;
  /** Workspace servers. The host holds every credential; the webview only names a server by its handle. */
  readonly servers: Servers;
  /**
   * Agent CLIs on this computer (ADR-0007). Only a native host has them; absent means the Agent Hub is unavailable
   * (a browser can never spawn a process, spec 14.11).
   */
  readonly agents?: AgentHost;
  /** More windows of the app on a Private Space (ADR-0019). Only the desktop shell has them; absent: one window only. */
  readonly windows?: Windows;
  /** Link previews and opening web links (ADR-0020). Only a native host has them; absent: links show as links. */
  readonly links?: Links;
  /** The notice that a new desktop version is out (ADR-0022). Only the desktop host has it; absent: no notice (the web client is always current). */
  readonly updates?: Updates;
  /** Other apps reading shared Private Spaces over MCP (ADR-0021). Only the desktop host has it; absent: no such setting. */
  readonly connectedApps?: ConnectedApps;
  /** Downloadable modules: OCR (ADR-0055). Only the desktop host has them; absent: no Modules section, no image text. */
  readonly modules?: Modules;
  /** The app's local log for problem reports (ADR-0040). Only the desktop host has it; absent: no log, nothing reported. */
  readonly diagnostics?: Diagnostics;
}

/** What the host does for problem reports (ADR-0040): it keeps a small redacted log on this computer and hands it over on request. */
export interface Diagnostics {
  /** An uncaught error of this window, for the host's log (it redacts, shortens and caps it). */
  report(e: { kind: "error" | "rejection"; message: string; stack?: string }): Promise<void>;
  /** The version, the system and the newest lines of the redacted log. */
  collect(): Promise<DiagnosticsBundle>;
  /** Whether the app keeps its local log; `setEnabled(false)` also deletes what it holds. */
  enabled(): Promise<boolean>;
  setEnabled(on: boolean): Promise<boolean>;
}

/** What the host does for the update notice (ADR-0022): it asks `latest.json` and keeps the person's choice. */
export interface Updates {
  /** Asks whether a newer version is out (once per start, then at most once in 24 hours; `force` skips the wait; nothing when the notice is off). */
  check(options?: { force?: boolean }): Promise<UpdateCheck>;
  settings(): Promise<UpdateSettings>;
  /** Turns the notice on or off. Off means no request at all. */
  setNotify(on: boolean): Promise<UpdateSettings>;
  /** "Skip this version": no notice for it or any older one. */
  skip(version: string): Promise<UpdateSettings>;
  /** "Download and install updates in the app" on or off (ADR-0034). */
  setInstall(on: boolean): Promise<UpdateSettings>;
  /** "Install updates when you quit" on or off (ADR-0063). */
  setInstallOnQuit(on: boolean): Promise<UpdateSettings>;
  /** Update: the host downloads, checks the signature and installs (ADR-0034). */
  install(): Promise<InstallState>;
  cancel(): Promise<InstallState>;
  status(): Promise<InstallState>;
  /** After an update's restart: the Private Space to open again, once (null: none). */
  takeReopen(): Promise<string | null>;
  /** "Restart now", after this window wrote its edits; `reopen`: its Private Space, opened again after the restart. */
  restart(options?: { evenIfRunning?: boolean; reopen?: string }): Promise<RestartAnswer>;
  /** The host's `update.progress` events. */
  onProgress(listener: (state: InstallState) => void): Promise<() => void>;
}

/** The OCR module (ADR-0055): its download, and reading the text of an image or a PDF on this computer. */
export interface Modules {
  /** `refresh`: read the signed model list now. */
  status(options?: { refresh?: boolean }): Promise<ModuleStatus>;
  install(model: OcrModel): Promise<ModuleStatus>;
  cancel(): Promise<ModuleStatus>;
  /** Its files are held for a few seconds so `restore` (Undo) can put them back. */
  remove(model: OcrModel): Promise<ModuleStatus>;
  /** Undo of the last Remove of `model`, while its status says `restorable`; rejects with `OCR_NOT_HELD` once it can't. */
  restore(model: OcrModel): Promise<ModuleStatus>;
  setAutoUpdate(on: boolean): Promise<ModuleStatus>;
  /** The text of an image or a PDF, page by page. Rejects with `OCR_*` codes. */
  /** `total`: a PDF's page count (more than the pages read past 50). */
  read(kind: "image" | "pdf", bytes: Uint8Array, model?: OcrModel): Promise<{ model: OcrModel; pages: { text: string; source: "ocr" | "text" }[]; total?: number }>;
  cancelRead(): Promise<void>;
  /** The host's `module.progress` events (the whole status). */
  onProgress(listener: (status: ModuleStatus) => void): Promise<() => void>;
  /** The host's `ocr.progress` events: pages read so far. */
  onReadProgress(listener: (progress: { page: number; pages: number }) => void): Promise<() => void>;
  /** Meaning search's card (the same `module.*` commands with `module: "meaning"`). Absent: this host has none. */
  readonly meaning?: MeaningModule;
}

/** Meaning search as a module: one model, its own download and its own automatic-update switch. */
export interface MeaningModule {
  status(options?: { refresh?: boolean }): Promise<MeaningModuleStatus>;
  install(): Promise<MeaningModuleStatus>;
  cancel(): Promise<MeaningModuleStatus>;
  remove(): Promise<MeaningModuleStatus>;
  setAutoUpdate(on: boolean): Promise<MeaningModuleStatus>;
  /** The host's `module.meaning.progress` events (the whole status). */
  onProgress(listener: (status: MeaningModuleStatus) => void): Promise<() => void>;
  /** The host's `meaning.fill.progress` events: memories made ready for meaning search so far. */
  onFillProgress(listener: (progress: MeaningFillProgress) => void): Promise<() => void>;
}

/** Connected apps (ADR-0021): the user's settings, and the requests the host sends a window to answer. */
export interface ConnectedApps {
  settings(): Promise<ConnectedAppsSettings>;
  /** `share`: add one Space to the list as the host has it now (never undoes another window's change). */
  /** `share` and `unshare` change one Private Space on the host's list as it is now; `spaces` replaces the whole list. */
  configure(change: { enabled?: boolean; spaces?: string[]; share?: string; unshare?: string; memories?: boolean; closed?: boolean; workspaces?: { server: string; workspace: string; name: string }[] }): Promise<ConnectedAppsSettings>;
  decide(app: string, allow: boolean): Promise<ConnectedAppsSettings>;
  forget(app: string): Promise<ConnectedAppsSettings>;
  log(): Promise<ConnectedAppsLogEntry[]>;
  answer(id: string, answer: McpAnswer): Promise<void>;
  /** "May propose changes" for an app (ADR-0048), and with it "Approve all changes" (ADR-0071; off when left out). */
  mayPropose(app: string, allow: boolean, withoutReview?: boolean): Promise<ConnectedAppsSettings>;
  /** "Save memories without asking" for an app (ADR-0052). */
  mayRemember(app: string, allow: boolean): Promise<ConnectedAppsSettings>;
  /** The memory folder for a Private Space this window has open (ADR-0052 rule 1). */
  memoryFolder(root: string, folder: string): Promise<ConnectedAppsSettings>;
  /** Adds thoth-mcp to an app's own MCP settings (ADR-0052 rule 10). */
  install(app: SetupApp, replace?: boolean): Promise<{ status: "added" | "already" | "replaced"; file?: string; backup?: string | null }>;
  /** Adds Thoth's instructions to Claude Code's ~/.claude/CLAUDE.md or Codex's ~/.codex/AGENTS.md. */
  instruct(app: "claude-code" | "codex"): Promise<{ status: "added" | "already" | "replaced"; file?: string; backup?: string | null }>;
  /** Takes this Thoth out of an app's settings and instructions, and forgets that it was allowed. Safe to repeat. */
  disconnect(app: SetupApp): Promise<DisconnectReport>;
  /** What each app already has of this Thoth's setup and instructions; changes nothing. */
  setupStatus(): Promise<Record<SetupApp, SetupState>>;
  /** Shows the app's settings or instruction file in the file manager. */
  revealSetup(app: SetupApp, what: SetupPart): Promise<void>;
  /** Links this window's Private Space's skills into the home folder (`on`), or only brings the links up to date. */
  skillLinks(root: string, on?: boolean): Promise<SkillLinksReport>;
  /** The name agents use for this window's shared Private Space, and how many Spaces they see. */
  spaceLabel(root: string): Promise<{ label: string; shared: number }>;
  /** "Use Thoth from the terminal" (ADR-0064): `thoth` on PATH (`on`), or off it; without `on`, what is there now. */
  terminal(on?: boolean): Promise<TerminalReport>;
  /** Memory writes without review in this window's Private Spaces, newest first (ADR-0052). */
  memoryHistory(): Promise<MemoryHistoryChange[]>;
  /** One of them with the file before and after, for Undo. */
  memoryChange(id: string): Promise<MemoryHistoryText>;
  /** An app saved, changed or forgot a memory without review. Returns the remover. */
  onMemories(listener: (written: MemoryWritten) => void): Promise<() => void>;
  proposals(): Promise<{ proposals: ConnectedAppProposal[]; open: number }>;
  proposal(id: string): Promise<ConnectedAppProposalText>;
  settle(id: string, status: "applied" | "declined" | "conflicted"): Promise<ConnectedAppProposal>;
  /** Proposals were added or settled; `open` is how many wait for review. Returns the remover. */
  onProposals(listener: (open: number) => void): Promise<() => void>;
  /** A request for some window (each window answers only those whose `owner` is its own id). Returns the remover. */
  onRequest(listener: (request: McpRequest) => void): Promise<() => void>;
  /** The questions waiting for an answer (Allow or Deny, "May propose changes", the memory folder) changed. Returns the remover. */
  onPending(listener: (apps: string[]) => void): Promise<() => void>;
}

/** What the host does with web links (ADR-0020): it fetches their previews and opens them in the browser. */
export interface Links {
  preview(url: string): Promise<LinkPreview>;
  /** Forgets every cached preview. */
  clearPreviews(): Promise<void>;
  open(url: string): Promise<void>;
}

/** The `opened.*` commands of a file window (ADR-0057). */
export interface OpenedFiles {
  stat(token: string): Promise<OpenedFileInfo>;
  read(token: string): Promise<Uint8Array>;
  write(token: string, bytes: Uint8Array, expectedHash: string): Promise<{ hash: string }>;
  copy(token: string, name: string, bytes: Uint8Array): Promise<{ name: string }>;
}

/** What a window asks of the app shell about windows (ADR-0019). Window ids are `space-` and lowercase letters or digits. */
export interface Windows {
  /**
   * Opens a new window `id` on the Private Space at `root` (a folder the user opened), showing `tabs` (a stored tab
   * list, `serializeTabs`), near the screen point `at` when given. Rejects when it could not be opened.
   */
  open(request: { id: string; root: string; tabs: string; at?: { x: number; y: number } }): Promise<void>;
  /**
   * Closes this window if another window of the app is open, and says whether it did (the last window stays). With
   * `evenIfLast` it answers `onCloseRequested`'s `request` after the edits were written: it closes (during a Quit, once
   * every window has saved), and says true; false when that request is no longer open. `discard`: the person chose to
   * close it and lose what could not be saved; closing the last window quits the app.
   */
  closeThis(options?: { evenIfLast?: boolean; request?: number; discard?: boolean }): Promise<boolean>;
  /** Another window was closed by the user (not by quitting the app); its id. Returns the remover. */
  onClosed(listener: (id: string) => void): Promise<() => void>;
  /**
   * The window's close button, or Quit, was used (`request`: this request's number). The page locks itself, writes its
   * edits, then calls `closeThis({ evenIfLast: true, request })`, or `keepOpen(request)` when they could not be written.
   * Quit closes the windows only once every one has saved; a page that does not answer within a few seconds is closed
   * only if the person says so. Returns the remover.
   */
  onCloseRequested(listener: (request: number) => void): Promise<() => void>;
  /** The answer to `onCloseRequested` when the edits could not be written: the window stays open and a Quit stops. */
  keepOpen?(request: number): Promise<void>;
  /** The shell gave up this window's close request `request` (Keep open, a Quit that stopped): it unlocks. Returns the remover. */
  onCloseCancelled?(listener: (request: number) => void): Promise<() => void>;
  /** Tells the shell the page's language, for its own question if the page stops answering. */
  setLanguage?(lang: "en" | "th"): Promise<void>;
  /**
   * The system asked to open a Markdown file of a Private Space (Open With, ADR-0057): the window the shell chose, the
   * Space's root and the page path. Every window hears it; only the one named acts. Optional: a shell without file opening never sends it. Returns the remover.
   */
  onOpenPage?(listener: (request: { window: string; root: string; page: string }) => void): Promise<() => void>;
  /** A file window (ADR-0057) asks the shell to open its file's folder as a Private Space; the window then closes. */
  promoteFile?(token: string): Promise<void>;
}

export interface Servers {
  list(): Promise<ServerInfo[]>;
  add(url: string): Promise<ServerInfo>;
  remove(server: string): Promise<void>;
  signIn(server: string, provider?: string): Promise<ServerInfo>;
  cancelSignIn(server: string): Promise<void>;
  useToken(server: string, token: string): Promise<ServerInfo>;
  signOut(server: string): Promise<ServerInfo>;
  /** One protocol request; `body` is sent as the request bytes. */
  call(args: ApiCallArgs, body?: Uint8Array): Promise<ApiCallResult>;
  /**
   * Server-sent change hints of one workspace (`events.sse`, ADR-0041). Optional: a host that cannot hold a stream
   * leaves it out and the app polls the change feed. `open` once the stream is up, `hint` per hint, `end` once when it
   * ends or fails (never after the returned closer was called).
   */
  events?(server: string, workspace: string, on: { open(): void; hint(): void; end(): void }): () => void;
}
