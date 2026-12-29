/**
 * Command contract between the TypeScript ports and the native host (ADR-008).
 *
 * One dispatch table is implemented in Rust (`crates/thoth-host`) and exposed
 * through Tauri commands (desktop) and a stdio harness (port contract tests and
 * the e2e dev bridge). TypeScript reaches it only through a `Transport`, so the
 * same `Remote*` port adapters run over every transport.
 *
 * Bytes travel out of band (a raw IPC body, or base64 on stdio), never as JSON
 * arrays of numbers. The webview is untrusted: the host only opens vault roots
 * and import sources that the user picked in a native dialog (or reopened from
 * the host's own recent list), and every path argument is vault- or
 * source-relative.
 */
import type { DirEntry, FileStat, ScanEntry, Writer } from "@thoth/local-store";

export type { Writer };
import type { SourceDirEntry } from "@thoth/importer-core";
import type { AgentProbe, HostEventBatch, HostHistoryRun } from "@thoth/agent-core";

/** SQL values on the wire. Integers outside ±2^53 and blobs are tagged. */
export type WireValue = null | string | number | { $bigint: string } | { $bytes: string };
export type WireRow = Record<string, WireValue>;

/**
 * Error codes a host returns as `{ code, message }`. File-system codes match
 * POSIX errno names because `@thoth/local-store` checks `error.code`.
 */
export type HostErrorCode =
  | "EEXIST"
  | "CONFLICT"
  | "ENOENT"
  | "ENOTDIR"
  | "EISDIR"
  | "ENOTEMPTY"
  | "EACCES"
  | "EIO"
  | "UNSAFE_PATH"
  | "NOT_ALLOWED"
  | "NOT_A_REGULAR_FILE"
  | "BAD_HANDLE"
  | "BAD_ARGUMENT"
  | "SQLITE_ERROR"
  | "SQLITE_BUSY"
  | "SQLITE_CONSTRAINT"
  /** A server could not be reached, or answered something that is not a Thoth server. */
  | "SERVER_UNREACHABLE"
  /** Browser sign-in did not complete (refused, mismatch, timeout, cancelled). The message says which, in plain words. */
  | "SIGN_IN_FAILED"
  /** The agent CLI could not be found or started. */
  | "AGENT_UNAVAILABLE"
  /** A link preview could not be fetched: the page did not answer, took too long, or is not HTML (ADR-0020). */
  | "PREVIEW_UNAVAILABLE"
  /** Connected apps cannot listen here (Windows for now, or no app data folder, or a path too long for a socket). */
  | "UNAVAILABLE"
  /** Another copy of Thoth answers connected apps already. */
  | "BUSY"
  /** The OCR module (ADR-0055): not downloaded yet, already reading, a file over the limits or not readable, a read that stopped answering, a read the person cancelled, or anything else (a changed file, a crash). */
  | "OCR_NOT_INSTALLED"
  | "OCR_BUSY"
  | "OCR_TOO_LARGE"
  | "OCR_BAD_FILE"
  | "OCR_TIMEOUT"
  | "OCR_CANCELLED"
  | "OCR_FAILED"
  /** Meaning search (Phase 2): another download runs, meaning search itself is downloading, it is not downloaded yet, it could not start or answered wrongly, or its files changed on disk. */
  | "MODULE_BUSY"
  | "MEANING_BUSY"
  | "MEANING_NOT_INSTALLED"
  | "MEANING_FAILED"
  | "MEANING_CHANGED"
  | "INTERNAL";

export interface HostError {
  code: HostErrorCode;
  message: string;
}

export interface FolderContents {
  /** A Markdown file somewhere in the folders the index walks. */
  markdown: boolean;
  /** Obsidian's settings folder, `.obsidian/`, at the top. */
  obsidian: boolean;
  /** Thoth's own `.thoth/` folder: it was a Private Space before. */
  thoth: boolean;
}

export interface VaultChangedEvent {
  vault: string;
  /** Vault-relative paths that changed; may be empty when `rescan` is set. */
  paths: string[];
  /** The watcher lost events (overflow, root moved); the client must run a full reconcile. */
  rescan: boolean;
}

type Bytes = Uint8Array;

/** One earlier version of a Private Space page (ADR-0059). Times are ms; `size` and `hash` are of its bytes. */
export interface VersionSummary {
  id: number;
  /** Where the page was when this version was saved. */
  path: string;
  started: number;
  saved: number;
  size: number;
  hash: string;
  by: Writer;
}

/** A page's versions, newest first. `page` is null when the history has no such page; `tooLarge`: over 2 MB, not kept. */
export interface HistoryList {
  page: number | null;
  tooLarge: boolean;
  versions: VersionSummary[];
}

export interface DeletedPage {
  page: number;
  /** Where it was when it was deleted. */
  path: string;
  deletedAt: number;
  deletedBy: Writer | null;
  versions: number;
  /** When its newest version was saved. */
  newest: number;
}

/** A Private Space's backups on this computer (ADR-0059). Times are ms. */
export interface BackupStatus {
  /** The folder backups go to; null: backups are off. */
  folder: string | null;
  /** While backups are off after "Stop backing up": the folder they went to, for "Turn back on". */
  stoppedFolder?: string | null;
  /** The last run, good or not; `reason` says why one failed. */
  last: { at: number; ok: boolean; reason?: "missing" | "full" | "denied" | "failed" } | null;
  lastGood: { at: number; file: string; files: number; bytes: number } | null;
  /** A backup being made now (in any window). */
  running: { done: number; total: number } | null;
  /** This Space's backups in the folder. */
  kept: number;
}

/** What `backup.restore` made (ADR-0059): the new folder, its file count, and the names changed to fit this computer. */
export interface RestoreResult {
  root: string;
  files: number;
  renamed: { from: string; to: string }[];
}

export interface HistoryStatus {
  /** No history on this computer for this Space (no app data folder, or it could not be opened). */
  off: boolean;
  /** The store's size, compressed. */
  bytes: number;
  pages: number;
  versions: number;
  /** The size cap deleted old versions early. */
  capped: boolean;
  /** The first copy of every page, while it runs. */
  baseline: { done: number; total: number } | null;
  /** When the history was found damaged and started again (ms), if it was. */
  brokenAt: number | null;
}

export interface Commands {
  "vault.pick": { args: Record<string, never>; result: string | null };
  "vault.recent": { args: Record<string, never>; result: string[] };
  /** What a picked (or recent) folder already holds, read before it is opened (ADR-0051 rule 4). Writes nothing. */
  "vault.inspect": { args: { root: string }; result: FolderContents };
  /**
   * `shared`: another handle (another window) already has this folder open (ADR-0019); that window ran recovery.
   * `network`: the folder is on a network drive (ADR-0046); the app says that Thoth keeps its own data on this computer.
   */
  "vault.open": { args: { root: string }; result: { vault: string; root: string; label: string; shared: boolean; network?: boolean } };
  "vault.close": { args: { vault: string }; result: null };
  /**
   * Shows the open vault's folder in the system file manager, or with `path` (vault-relative) that file or folder in it,
   * selected where the system can. By handle: the host checks `path` itself (inside the root, no `..`, no symlink, not
   * in `.thoth/`, and it must exist).
   */
  "vault.reveal": { args: { vault: string; path?: string }; result: null };
  /** Moves a page or folder of the open vault (`path`, vault-relative, checked as for `vault.reveal`) to the system Trash. */
  /** With `expectedHash`, only while the file still has that SHA-256 (else `CONFLICT`), checked and moved as one step. */
  "vault.trash": { args: { vault: string; path: string; expectedHash?: string; by?: Writer }; result: null };
  /** True while another handle (another window) has this vault's folder open (ADR-0019). */
  "vault.shared": { args: { vault: string }; result: boolean };

  "fs.stat": { args: { vault: string; path: string }; result: FileStat | null };
  "fs.read": { args: { vault: string; path: string }; result: Bytes };
  /** Each file as `fs.read` reads it, base64, or null when it cannot be read; at most 256 paths and 32 MiB a call. */
  "fs.readMany": { args: { vault: string; paths: string[] }; result: (string | null)[] };
  "fs.list": { args: { vault: string; dir: string }; result: DirEntry[] };
  "fs.scan": { args: { vault: string; skipDirs: string[]; stats: boolean }; result: ScanEntry[] };
  "fs.mkdirp": { args: { vault: string; dir: string }; result: null };
  /** Request bytes: the file content. */
  "fs.write": { args: { vault: string; path: string; exclusive: boolean }; result: null };
  /** With `replaceHash`, `to` is replaced only while it still has that SHA-256 (else `CONFLICT`), checked and renamed as one step. */
  /** `by`: who is writing, for the page's history (ADR-0059); "outside" and "first" are refused. */
  "fs.rename": { args: { vault: string; from: string; to: string; noReplace: boolean; replaceHash?: string; by?: Writer }; result: null };
  "fs.remove": { args: { vault: string; path: string; only?: "file" | "empty-directory" }; result: null };

  "sql.exec": { args: { vault: string; sql: string }; result: null };
  "sql.run": { args: { vault: string; sql: string; params: WireValue[] }; result: { changes: number } };
  /** `[sql, params]` pairs run in order, as `sql.run` runs each; stops at the first that fails. At most 10,000. */
  "sql.batch": { args: { vault: string; statements: [string, WireValue[]][] }; result: null };
  "sql.all": { args: { vault: string; sql: string; params: WireValue[] }; result: WireRow[] };
  "sql.get": { args: { vault: string; sql: string; params: WireValue[] }; result: WireRow | null };

  /** Emits `vault.changed` events until stopped or the vault is closed. */
  "watch.start": { args: { vault: string }; result: null };
  "watch.stop": { args: { vault: string }; result: null };

  "source.pick": { args: { kind: "file" | "directory" | "pdf" }; result: string | null };
  "source.open": { args: { location: string }; result: { source: string; rootKind: "file" | "directory"; label: string; location: string } };
  "source.list": { args: { source: string; dir: string }; result: SourceDirEntry[] };
  "source.file.open": { args: { source: string; path: string }; result: { file: string; size: number } };
  "source.file.read": { args: { file: string; position: number; length: number }; result: Bytes };
  "source.file.close": { args: { file: string }; result: null };
  "source.temp.create": { args: { source: string }; result: { file: string } };
  /** Request bytes: the data to write at `position`. */
  "source.temp.write": { args: { file: string; position: number }; result: null };
  "source.close": { args: { source: string }; result: null };

  /**
   * The image picker (ADR-0028): a png, jpeg, gif, webp, avif, svg, bmp or ico file of at most 20 MB, or null when
   * cancelled. The page never learns the path; `image.read` gives the bytes of a picked image once.
   */
  "image.pick": { args: Record<string, never>; result: { image: string; name: string; size: number } | null };
  "image.read": { args: { image: string }; result: Bytes };
  /**
   * Download as Markdown: a "Save as" dialog that starts with `name` (cleaned to one `.md` file name), then the request
   * bytes are written there. True when saved, false when cancelled. The webview never names or learns the path.
   */
  "file.save": { args: { name: string }; result: boolean };
  /**
   * Share as image: a folder dialog, then each picture written there as a new file, `<base> <i>.<ext>` (`<base> <i>
   * 2.<ext>` … when taken; never replacing a file or following a link). The request bytes are the pictures one after
   * another, cut by `sizes`; at most 10 pictures and 50 MB together (`TOO_LARGE`, before the dialog). The saved names
   * and a handle for `file.reveal_saved`, or `cancelled`. The webview never names or learns the folder.
   */
  "file.save_many": { args: { base: string; sizes: number[]; exts: ("png" | "jpg")[] }; result: { saved: string[]; folder: string } | { cancelled: true } };
  /** Shows the first picture of that save in the file manager. `folder` is the handle `file.save_many` gave, never a path. */
  "file.reveal_saved": { args: { folder: string }; result: null };
  /**
   * A Markdown file the system handed to a file window (ADR-0057), named by the token in the window's address; only
   * that window may use it, and the page never learns the path. `folder` is the folder's name only.
   */
  "opened.stat": { args: { token: string }; result: OpenedFileInfo };
  "opened.read": { args: { token: string }; result: Bytes };
  /** Compare-and-swap on the file's sha256 (`CONFLICT` when it changed or is gone); the new hash. */
  "opened.write": { args: { token: string; expectedHash: string }; result: { hash: string } };
  /** Keep both: a new file `name` (one `.md` file name) next to it; `EEXIST` when taken. */
  "opened.copy": { args: { token: string; name: string }; result: { name: string } };

  // ---- Workspace servers (Phase 2b part 3). The host is the HTTP client: tokens never enter the webview.
  "server.list": { args: Record<string, never>; result: ServerInfo[] };
  /** Fetches `/api/v1/capabilities` from `url` and remembers the server. `https`, or `http` on a loopback host only. */
  "server.add": { args: { url: string }; result: ServerInfo };
  /** Signs out (best effort), deletes the stored secrets and forgets the server. */
  "server.remove": { args: { server: string }; result: null };
  /**
   * Browser sign-in (RFC 8252 loopback + PKCE) against the server's advertised `signIn` endpoints. Resolves when the
   * browser comes back, or rejects with `SIGN_IN_FAILED` (refused, wrong state/iss, timeout after 5 minutes, cancelled).
   */
  "server.signIn": { args: { server: string; provider?: string }; result: ServerInfo };
  "server.signInCancel": { args: { server: string }; result: null };
  /** Stores a personal access token after checking it with `GET /api/v1/me`. The token is not echoed back. */
  "server.useToken": { args: { server: string; token: string }; result: ServerInfo };
  /** Revokes the session on the server (best effort) and deletes the stored secrets. The server stays listed. */
  "server.signOut": { args: { server: string }; result: ServerInfo };
  /**
   * One protocol request, sent by the host with the server's credential. `path` must start with `/api/v1/`.
   * Request bytes: the body (with `contentType`). After a 401 the host refreshes once and retries; if that fails
   * the server becomes `signed-out` and the 401 is returned.
   */
  "api.call": { args: ApiCallArgs; result: ApiCallResult };

  // ---- Agent Hub (ADR-0007). Desktop only: there is no web equivalent (spec 3.3, 14.11).
  /** Finds the provider's CLI (PATH and the usual install folders) and runs its fixed probes. */
  "agent.detect": { args: { provider: string }; result: AgentProbe };
  /** A new, empty, private working directory under the app data folder. `dir` is for display only. */
  "agent.run.create": { args: { provider: string }; result: { run: string; dir: string } };
  "agent.fs.stat": { args: { run: string; path: string }; result: FileStat | null };
  "agent.fs.read": { args: { run: string; path: string }; result: Bytes };
  "agent.fs.list": { args: { run: string; dir: string }; result: DirEntry[] };
  /** Only before `agent.start`. */
  "agent.fs.mkdirp": { args: { run: string; dir: string }; result: null };
  /**
   * Request bytes: the file. Exclusive create, only before `agent.start`. `readOnly` takes the write permission away
   * afterwards (reference copies of workspace pages, ADR-0007).
   */
  "agent.fs.write": { args: { run: string; path: string; readOnly?: boolean }; result: null };
  /**
   * Request bytes: the CLI's stdin (the prompt). The host runs the provider's binary with `argv` only when its policy
   * accepts every argument (`NOT_ALLOWED` otherwise), in the working directory, in its own process group.
   */
  "agent.start": { args: { run: string; argv: string[]; timeoutMs?: number }; result: null };
  /** Output events after `after`; waits up to `waitMs` (at most 10 s) for the first. */
  "agent.events": { args: { run: string; after: number; waitMs: number }; result: HostEventBatch };
  "agent.cancel": { args: { run: string }; result: null };
  /** Stops the run if needed and deletes its working directory. */
  "agent.run.dispose": { args: { run: string }; result: null };
  /** Deletes working directories left by an earlier session. */
  "agent.sweep": { args: Record<string, never>; result: { removed: number } };
  /**
   * Local-only run details (transcript, proposed files) under the app data folder, never in a vault (ADR-0007,
   * "History"). `id` is a run record's UUID and `name` a short flat file name; the host accepts nothing else. Request
   * bytes: the file (replaced atomically).
   */
  "agent.history.write": { args: { id: string; name: string }; result: null };
  "agent.history.read": { args: { id: string; name: string }; result: Bytes };
  /** Every run that has details, oldest first, with when its files last changed. */
  "agent.history.list": { args: Record<string, never>; result: HostHistoryRun[] };
  /** Deletes one run's details. Repeating it is harmless. */
  "agent.history.delete": { args: { id: string }; result: null };

  // ---- Link previews (ADR-0020). Desktop only: the host fetches, the webview has no network.
  /**
   * The Open Graph preview of an `http(s)` link, from the host's cache (app data folder) when fresh. The host connects
   * to public addresses only (checked after DNS, for every hop), follows at most 5 redirects, gives up after 5 s and
   * reads at most 512 KB of HTML. `NOT_ALLOWED`: a scheme, credentials or an address it refuses;
   * `PREVIEW_UNAVAILABLE`: no answer, not HTML, too slow. Every text field is plain text, never HTML.
   */
  "link.preview": { args: { url: string }; result: LinkPreview };
  /** Forgets every cached preview and failure. */
  "link.preview.clear": { args: Record<string, never>; result: null };
  /** Opens an `http(s)` link in the system browser (the webview has no opener). */
  "link.open": { args: { url: string }; result: null };

  // ---- The update notice (ADR-0022). Desktop only: the host asks `latest.json`, the webview gets a verdict.
  /**
   * Asks whether a newer version is out. The host makes the request itself (https only, a public address, 5 s, at most
   * 64 KB): once per start of the app, then at most once in 24 hours across its windows; `force` ("Check now") skips
   * that wait. Nothing is requested when the notice is off. The answer is a verdict, never the file.
   */
  "update.check": { args: { force?: boolean }; result: UpdateCheck };
  /** The person's choice for the notice, after applying `notify` (on or off) and `skip` (a version to skip; `null` forgets it). */
  "update.settings": { args: { notify?: boolean; install?: boolean; installOnQuit?: boolean; skip?: string | null }; result: UpdateSettings };
  // ---- In-app updates (ADR-0034). Desktop only: the host downloads, checks the signature and installs, after Update.
  /** Update was clicked: starts the download (or joins the one going). Progress comes as `update.progress` events. */
  "update.install": { args: Record<string, never>; result: InstallState };
  /** Cancel: stops the download going, if one is. */
  "update.cancel": { args: Record<string, never>; result: InstallState };
  /** The update of the running app, the same for every window. */
  "update.status": { args: { reopen?: boolean }; result: InstallState & { reopen?: string | null } };
  /**
   * "Restart now", once this window has written its edits: the other windows write theirs and close, then the app
   * starts the new version. `busy` (nothing happens) while assistant runs are going, unless `evenIfRunning`. `reopen`:
   * the Private Space this window has open (a recent one), which the new version's first window opens again; it asks
   * with `update.status({ reopen: true })`, once.
   */
  "update.restart": { args: { evenIfRunning?: boolean; reopen?: string }; result: RestartAnswer };
  // ---- The OCR module (ADR-0055). Desktop only: the host downloads, checks and runs it; nothing leaves the computer.
  // `module` picks the card: `"ocr"` (the default; `model` names the model) or `"meaning"` (meaning search, one model; the
  // answer is then a `MeaningModuleStatus`, which `remoteModules` narrows).
  /** The module and its two models. `refresh`: read the signed model list now (Settings → Modules opened). */
  "module.status": { args: { refresh?: boolean; module?: ModuleName }; result: ModuleStatus };
  /** Download was clicked: the model, and the program too if it is missing or older. Progress comes as `module.progress` (meaning: `module.meaning.progress`). */
  "module.install": { args: { model?: OcrModel; module?: ModuleName }; result: ModuleStatus };
  "module.cancel": { args: { module?: ModuleName }; result: ModuleStatus };
  /** Removes a model (a read going is stopped first); the program goes with the last one. OCR's are held for Undo a few seconds. */
  "module.remove": { args: { model?: OcrModel; module?: ModuleName }; result: ModuleStatus };
  /** Undo of an OCR model's Remove: puts its files back, installed, with no download. `OCR_NOT_HELD` once it can't. */
  "module.restore": { args: { model: OcrModel }; result: ModuleStatus };
  /** "Update OCR models automatically" (off by default); meaning search has its own switch. */
  "module.settings": { args: { autoUpdate: boolean; module?: ModuleName }; result: ModuleStatus };
  /**
   * Request bytes: the image (PNG or JPEG, up to 20 MB) or the PDF (up to 50 MB; the first 50 pages). `model` omitted:
   * Fast if it is downloaded, else Second opinion. Pages read come as `ocr.progress`.
   */
  "ocr.read": { args: { kind: "image" | "pdf"; model?: OcrModel }; result: { model: OcrModel; pages: { text: string; source: "ocr" | "text" }[]; total?: number } };
  /** Stops the read going (it answers `OCR_CANCELLED`). */
  "ocr.cancel": { args: Record<string, never>; result: null };
  // ---- Meaning search in recall (Phase 2, spec 2026-12-07 part 5). Desktop only; null whenever it cannot help.
  /** The installed meaning model's thresholds; null: not installed. */
  "meaning.status": { args: Record<string, never>; result: MeaningSettings | null };
  /**
   * The query's similarity to each memory asked (vault-relative paths). A memory without a vector is embedded now, at
   * most 20 per call; `notYet` counts the rest. Null: no meaning this time (recall uses words).
   */
  "meaning.similar": { args: { vault: string; query: string; paths: string[] }; result: MeaningSimilar | null };
  /** Embeds every memory of `folder` that has no vector yet, in the background; returns at once. */
  "meaning.fill": { args: { vault: string; folder: string }; result: null };
  // ---- Meaning search over all notes (Phase 2, spec part 6): a switch per Private Space, kept by the host.
  /** Whether this Private Space's notes are searched by meaning too (default `memories`: memories only). */
  "meaning.scope.get": { args: { vault: string }; result: MeaningScopeState };
  /**
   * Sets it. `all` starts the first build in the background (progress as `meaning.build.progress`) if the module is
   * installed, else when it is; `memories` deletes every page vector. Returns the scope now kept.
   */
  "meaning.scope.set": { args: { vault: string; scope: MeaningScope }; result: MeaningScope };
  /** The pages closest in meaning to `query`, best piece each; null when the scope is `memories` or meaning cannot help. */
  "meaning.pages": { args: { vault: string; query: string; limit: number }; result: MeaningPages | null };
  // ---- Connected apps (ADR-0021). Desktop only: other apps read shared Private Spaces through `thoth-mcp`.
  "mcp.settings": { args: Record<string, never>; result: ConnectedAppsSettings };
  /**
   * Switches Connected apps on or off (the host starts or stops listening), and/or replaces the shared Private Spaces
   * (canonical roots; each must be one the user opened). `UNAVAILABLE` or `BUSY` when it cannot listen.
   */
  "mcp.configure": { args: { enabled?: boolean; spaces?: string[]; share?: string; unshare?: string; memories?: boolean; closed?: boolean; workspaces?: { server: string; workspace: string; name: string }[] }; result: ConnectedAppsSettings };
  /** The user's Allow or Deny for an app that asked (or a change of mind later). */
  "mcp.decide": { args: { app: string; allow: boolean }; result: ConnectedAppsSettings };
  /** Removes an app: it is asked about again the next time it connects. */
  "mcp.forget": { args: { app: string }; result: ConnectedAppsSettings };
  /** This window's answer to an `McpRequest` sent to it. `NOT_ALLOWED` when another window was asked. */
  "mcp.answer": { args: { id: string } & McpAnswer; result: null };
  /** The requests of the last 30 days, newest first (at most 500). */
  "mcp.log": { args: Record<string, never>; result: ConnectedAppsLogEntry[] };
  /**
   * "May propose changes" for an app that connected (ADR-0048); also the answer when it first proposes. `withoutReview`:
   * "Approve all changes" (ADR-0071), off when left out.
   */
  "mcp.mayPropose": { args: { app: string; allow: boolean; withoutReview?: boolean }; result: ConnectedAppsSettings };
  /** "Save memories without asking" for an app that connected (ADR-0052 rule 5). */
  "mcp.mayRemember": { args: { app: string; allow: boolean }; result: ConnectedAppsSettings };
  /**
   * The memory folder for a Private Space this window has open: the user's answer to `folders`, `Memory` or another.
   * `NOT_ALLOWED` unless this window has it open; `BAD_ARGUMENT` for the top level or a hidden folder.
   */
  "mcp.memoryFolder": { args: { root: string; folder: string }; result: ConnectedAppsSettings };
  /**
   * The memory writes without review of the last 30 days in the Private Spaces this window has open, newest first (no
   * text); with `id`, one of them with the file before and after, for Undo. `NOT_ALLOWED` for another Private Space's.
   */
  /**
   * "Use my skills in Claude Code and Codex" for a Private Space this window has open (`on`), and its links brought up to
   * date with its `Skills/` folders (without `on`, only that). `NOT_ALLOWED` unless this window has it open.
   */
  /**
   * Adds thoth-mcp to an app's own MCP settings (ADR-0052 rule 10), backing up any file it edits. `UNAVAILABLE` when
   * the app is not set up on this computer; `EEXIST` when it has another `thoth` server, unless `replace`.
   */
  "mcp.install": { args: { app: SetupApp; replace?: boolean; instructions?: boolean }; result: { status: "added" | "already" | "replaced"; file?: string; backup?: string | null } };
  /**
   * Takes this Thoth out of an app again: its entry, its unedited instructions and its permission (a denied app stays
   * denied). A part that fails is an `error` in the answer, the other is still done, and the call can be repeated.
   */
  "mcp.disconnect": { args: { app: SetupApp }; result: DisconnectReport };
  /** What each app already has of this Thoth's setup, read without changing anything and without any file's contents. */
  "mcp.setupStatus": { args: Record<string, never>; result: Record<SetupApp, SetupState> };
  /** Shows that part's file (as `files` names it) in the file manager. */
  "mcp.revealSetup": { args: { app: SetupApp; what: SetupPart }; result: null };
  "mcp.skillLinks": { args: { root: string; on?: boolean }; result: SkillLinksReport };
  /** The name agents use for this window's shared Private Space now, and how many they see. `NOT_FOUND` when not shared. */
  "mcp.spaceLabel": { args: { root: string }; result: { label: string; shared: number } };
  /** "Use Thoth from the terminal" (ADR-0064): `thoth` on the user's PATH (`on`), or off it; without `on`, what is there. */
  "mcp.terminal": { args: { on?: boolean }; result: TerminalReport };
  "mcp.memoryHistory": { args: { id?: string }; result: { changes: MemoryHistoryChange[] } | MemoryHistoryText };
  /** Every proposed change remembered (no page text), oldest first, and how many wait for review. */
  "mcp.proposals": { args: Record<string, never>; result: { proposals: ConnectedAppProposal[]; open: number } };
  /** One proposal with the page as it was and as proposed (both null once it is settled). */
  "mcp.proposal": { args: { id: string }; result: ConnectedAppProposalText };
  /**
   * This window applied a proposal (compare-and-swap, in its Vault), the user declined it, or the page had changed
   * (`conflicted`). `NOT_ALLOWED` unless this window has the proposal's Private Space open; `CONFLICT` when it is
   * settled already.
   */
  "mcp.settle": { args: { id: string; status: "applied" | "declined" | "conflicted" }; result: ConnectedAppProposal };
  // ---- Problem reports (ADR-0040). Desktop only: the app's local log, which never leaves the computer by itself.
  /**
   * The window's uncaught error, for the local log: the message and the first 5 lines of the stack, redacted by the
   * host. At most 50 per app run are kept; later ones are accepted and dropped.
   */
  "diag.report": { args: { kind: "error" | "rejection"; message: string; stack?: string }; result: null };
  /** The version, the system and the newest 200 lines (at most 64 KB) of the redacted log; `log` is empty when there is none. */
  "diag.collect": { args: Record<string, never>; result: DiagnosticsBundle };
  /** The local log's switch; with `enabled`, sets it first (off empties the log). */
  "diag.settings": { args: { enabled?: boolean }; result: { enabled: boolean } };
  /** Page history (ADR-0059), kept by the host on this computer: a page's versions by its path or by its page id. */
  "history.list": { args: { vault: string; path?: string; page?: number }; result: HistoryList };
  "history.read": { args: { vault: string; version: number }; result: Bytes };
  /** Deleted pages that still have versions, the most recently deleted first (at most 500). */
  "history.deleted": { args: { vault: string }; result: DeletedPage[] };
  "history.status": { args: { vault: string }; result: HistoryStatus };
  /** "Delete page history…": every earlier version of this Space's pages, gone from this computer. */
  "history.clear": { args: { vault: string }; result: null };
  /**
   * Backups (ADR-0059). `choose` shows the host's folder dialog (null: cancelled); `run` makes one now, or with `auto`
   * only when backups are on and the last good one is a day old, and returns when it is done (another window's run
   * is joined at once: `running` says how far it is).
   */
  "backup.status": { args: { vault: string }; result: BackupStatus };
  "backup.choose": { args: { vault: string }; result: BackupStatus | null };
  "backup.stop": { args: { vault: string }; result: BackupStatus };
  /** "Turn back on": backs up again to `stoppedFolder`; ENOENT when that folder is gone. */
  "backup.resume": { args: { vault: string }; result: BackupStatus };
  "backup.run": { args: { vault: string; auto: boolean }; result: BackupStatus };
  "backup.reveal": { args: { vault: string }; result: null };
  /** Asks for a backup, then a folder to put it in (the host's dialogs); unpacks it into a new folder there. Null: cancelled. */
  "backup.restore": { args: { vault: string }; result: RestoreResult | null };
}

/** What `diag.collect` returns, for a problem report. */
export interface DiagnosticsBundle {
  version: string;
  os: string;
  arch: string;
  log: string[];
}

/** A newer version, as the notice shows it. */
export interface UpdateInfo {
  /** Semantic version without a leading "v". */
  version: string;
  /** Release date, `yyyy-mm-dd`, when `latest.json` has one. */
  date?: string;
  /** The page to download it from (opened in the system browser, `link.open`). */
  downloadUrl: string;
  /** The release notes, an `https` link, when `latest.json` has one. */
  notesUrl?: string;
  /** The person chose "Skip this version" for this version or a newer one. */
  skipped: boolean;
  /** Update downloads and installs it in the app (ADR-0034). False: Download opens the downloads page, as before. */
  inApp?: boolean;
  /** "Install updates when you quit" (ADR-0063): this check started its download in the background. */
  background?: boolean;
}

/** Why an update did not install (ADR-0034). Each keeps the Download button. */
export type InstallFailure = "offline" | "verify" | "disk" | "cancelled" | "failed" | "quit";

/**
 * The update of the running app (ADR-0034). `ready.installed`: in place, a restart starts it (macOS, the AppImage);
 * false: the installer runs at restart (Windows). `ready.onQuit`: "Install updates when you quit" installs it as Thoth
 * quits (ADR-0063). `failed` with `quit`: the last quit was to install it and this start is still the old version.
 */
export type InstallState =
  | { phase: "idle" }
  | { phase: "downloading"; received: number; total?: number }
  | { phase: "ready"; version: string; installed: boolean; onQuit?: boolean }
  | { phase: "failed"; reason: InstallFailure }
  | { phase: "restarting" };

export type RestartAnswer = { state: "restarting" } | { state: "busy"; runs: number };

/**
 * What `update.check` found. `unavailable`: this build has no update notice. `off`: the person turned it off. `waiting`:
 * this run of the app asked less than 24 hours ago, so nothing was requested. `failed`: the request or the file was no good (it counts as a
 * check). `current`: nothing newer is offered (a pre-release is never offered to a stable build). `checkedAt`: Unix seconds.
 */
export type UpdateCheck =
  | { state: "unavailable" | "off" }
  | { state: "waiting" | "current" | "failed"; checkedAt: number }
  | { state: "available"; checkedAt: number; update: UpdateInfo };

/** The OCR module's two choices (ADR-0055): Fast (OpenThai 2.1) and Second opinion (PaddleOCR Thai). */
export type OcrModel = "fast" | "second";

export interface ModuleModel {
  id: OcrModel;
  /** The version installed, null: not downloaded. */
  installed: string | null;
  /** A newer version this app can run, when one is installed. */
  update: string | null;
  /** Bytes a Download (or Update) costs now, the program included when it is needed. */
  downloadSize: number;
  /** Bytes on disk. */
  size: number;
  /** False when no version in the list runs on this app: Download is refused until Thoth is updated. */
  offered: boolean;
  /** Just removed, and Undo (`module.restore`) can still put it back. Absent: false. */
  restorable?: boolean;
}

export type ModuleJob =
  | { state: "idle" }
  | { state: "downloading"; model: OcrModel; received: number; total: number | null }
  | { state: "checking"; model: OcrModel }
  | { state: "failed"; model: OcrModel; reason: "offline" | "verify" | "disk" | "cancelled" | "failed" | "test" };

export interface ModuleStatus {
  /** False: OCR isn't available in this build (no program for this computer, or no data folder). */
  available: boolean;
  runtime: string | null;
  models: ModuleModel[];
  autoUpdate: boolean;
  job: ModuleJob;
}

export interface UpdateSettings {
  /** False when this build has no update notice (nothing to set). */
  available: boolean;
  /** The running version. */
  current: string;
  /** "Tell me when a new version is out"; on by default. Off means no request at all. */
  notify: boolean;
  /** "Download and install updates in the app" (ADR-0034); on by default. */
  install?: boolean;
  /** Whether this copy can update itself (the switch shows only then). */
  canInstall?: boolean;
  /** "Install updates when you quit" (ADR-0063); off by default. */
  installOnQuit?: boolean;
  /** Whether this system can install an update quietly as Thoth quits (not the MSI). */
  canInstallOnQuit?: boolean;
  /** The version the person skipped, if any. */
  skipped: string | null;
  /** When the last request was made (Unix seconds), if one was. */
  lastChecked: number | null;
}

/** Connected apps (ADR-0021) as the host keeps them. */
export interface ConnectedAppsSettings {
  /** False where the host cannot listen at all (Windows for now). */
  available: boolean;
  enabled: boolean;
  /** The socket is open. False with `enabled` when listening failed (`error` says why). */
  listening: boolean;
  error: string | null;
  /** Canonical roots of the shared Private Spaces. */
  spaces: string[];
  /**
   * Apps the user allowed or denied; `name` is what the app calls itself (MCP `clientInfo.name`), not verified.
   * `propose`: "May propose changes" (ADR-0048); null until the user answered. `remember`: "Save memories without
   * asking" (ADR-0052), on unless the user turned it off. `withoutReview`: "Approve all changes" (ADR-0071), off by default.
   */
  apps: { name: string; allowed: boolean; decidedAt: string; propose: boolean | null; remember?: boolean; withoutReview?: boolean }[];
  /** The open windows and the Private Space each shows, so that one of them shows a system notification, not all. */
  windows?: { id: string; root: string }[];
  /** Apps waiting for Allow or Deny, oldest first. */
  pending: string[];
  /** Allowed apps that proposed a change and wait for "May propose changes", oldest first. */
  proposers: string[];
  /** "Agents save memories without asking" (ADR-0052 rule 5); on by default. */
  memories?: boolean;
  /** "Let agents use my memory folder while Thoth is closed" (ADR-0052 rule 9); off by default. */
  closed?: boolean;
  /** The memory folder recorded for each Private Space (canonical root → folder), once an app first used memory there. */
  memoryFolders?: Record<string, string>;
  /**
   * Private Spaces (canonical roots) whose `Memory` folder holds pages Thoth did not set up: a window asks the user
   * whether agents may use it or which folder they should use instead (`mcp.memoryFolder`).
   */
  folders?: string[];
  /** Private Spaces whose skills are linked into the home folder (ADR-0052 rule 7). */
  skillLinks?: string[];
  /** Workspaces whose Team memory apps may use (ADR-0052 rule 8); `name` is the `space` apps give. */
  workspaces?: { server: string; workspace: string; name: string }[];
  /** What an app's MCP settings need: the sidecar's absolute path and its arguments. */
  /** `instructions`: the lines "Add the instructions" writes to an agent's own instruction file, and that the user copies. */
  setup: { command: string; args: string[]; instructions?: string } | null;
}

/** One request of a connected app, as logged: never page text or search words. */
export interface ConnectedAppsLogEntry {
  /** UTC, `YYYY-MM-DDTHH:MM:SSZ`. */
  time: string;
  app: string;
  tool: string;
  spaces: string[];
  paths: string[];
  ok: boolean;
  /** The error code when `ok` is false (`DENIED`, `NOT_FOUND`, `NO_SPACE`, …). */
  error?: string;
}

/** A change a connected app proposed (ADR-0048), as the host keeps it. Nothing is written until a window applies it. */
export interface ConnectedAppProposal {
  id: string;
  /** The app's own name (not verified). */
  app: string;
  kind: "create" | "edit" | "append";
  /** The Private Space's canonical root, and its name as the app saw it. */
  root: string;
  space: string;
  path: string;
  pageId: string | null;
  /** The page's version (content hash) the proposal was made from; null for a new page, which must not exist. */
  baseHash: string | null;
  status: "pending" | "applied" | "declined" | "expired" | "conflicted";
  /** UTC, `YYYY-MM-DDTHH:MM:SSZ`. */
  createdAt: string;
  /** While it waits. */
  expiresAt?: string;
  settledAt?: string;
}

export interface ConnectedAppProposalText extends ConnectedAppProposal {
  /** The page when it was proposed (null: a new page, or settled). */
  before: string | null;
  /** The page as proposed (null once settled). */
  after: string | null;
  /** This window was asked to apply it (`apply_proposal`) and still may, without review (ADR-0071). */
  withoutReview?: boolean;
}

/** The apps Thoth sets up itself (ADR-0052 rule 10). */
export type SetupApp = "claude-code" | "codex" | "claude-desktop" | "cursor";

/**
 * What an app already has (`mcp.setupStatus`). `server`: `unavailable` (the app is not on this computer), `none`, `this`
 * (exactly this Thoth), `other` (what an older copy of Thoth wrote), `edited` (made or changed by the user: Thoth never replaces it) or `unknown` (its file cannot be read).
 * `instructions`, for Claude Code and Codex: `outdated` is a block Thoth shipped before (it replaces it), `edited` was
 * changed by hand. `memories`, for Claude Code and Codex: how many memories the app keeps in its own folder, counted by
 * name (never read); null when none or no folder, "999+" above 999, "unknown" when its folder could not be listed.
 * `files`: what setting up writes, and whether that file is backed up first. `names`: the names the app gives when it
 * connects (none known yet: empty). `lastUsed`: its last successful request in the log (UTC), or null.
 */
export interface SetupState {
  server: "unavailable" | "none" | "this" | "other" | "edited" | "unknown";
  instructions?: "unavailable" | "none" | "this" | "outdated" | "edited" | "unknown";
  memories?: number | "999+" | "unknown" | null;
  files: { path: string; what: SetupPart | "skills"; backup: boolean }[];
  names: string[];
  lastUsed: string | null;
}

/** What Thoth writes in an app: its server entry, and the lines in its instruction file. */
export type SetupPart = "server" | "instructions";

/**
 * What became of a part (`mcp.disconnect`): `restored` (the file is exactly as before Thoth), `removed` (only Thoth's
 * lines went), `absent`, or left alone as `edited` (changed by hand) or `other` (another thoth server).
 */
export type DisconnectResult = "restored" | "removed" | "absent" | "edited" | "other" | { error: { code: string; message: string } };

/** `files` names each file changed (with its backup) or left with something of Thoth's. `instructions`: Claude Code and Codex. */
export interface DisconnectReport {
  server: DisconnectResult;
  instructions?: DisconnectResult;
  files: { path: string; what: SetupPart; backup: string | null }[];
}

/** What `opened.stat` says about an opened file: its name, its folder's name (not the path), when it changed and its size. */
export interface OpenedFileInfo {
  name: string;
  folder: string;
  mtimeMs: number;
  size: number;
}

/**
 * `thoth` on PATH (`mcp.terminal`). `how`: `link` (`~/.local/bin/thoth`, macOS and Linux), `copy` (the same place,
 * Linux AppImage) or `path` (the app's folder in the user's PATH, Windows). `path` is that link, copy or folder.
 * `changed` (after a switch): what was done. `onPath` false: `line` is what to add to `profile`. `available` false:
 * this copy of Thoth has no `thoth` (a development build).
 */
export interface TerminalReport {
  available: boolean;
  on?: boolean;
  how?: "link" | "copy" | "path";
  path?: string;
  changed?: "linked" | "copied" | "added" | "already" | "removed" | "nothing";
  madeFolder?: boolean;
  onPath?: boolean;
  profile?: string;
  line?: string;
}

/** What `mcp.skillLinks` did: the skills linked, those not linked (a file or folder of that name was there), and where. */
export interface SkillLinksReport {
  on: boolean;
  linked: string[];
  skipped: string[];
  folders: string[];
}

/** A memory an app saved, changed or forgot without review (ADR-0052 rule 5), as the host's history keeps it for 30 days. */
export interface MemoryHistoryChange {
  id: string;
  /** The app's own name (not verified). */
  app: string;
  action: "created" | "updated" | "forgot";
  /** The Private Space's canonical root, and its name as the app saw it. */
  root: string;
  space: string;
  path: string;
  pageId: string;
  title: string;
  /** The file's version before (null: it was new) and after (null: forgotten). */
  beforeHash: string | null;
  afterHash: string | null;
  /** UTC, `YYYY-MM-DDTHH:MM:SSZ`. */
  createdAt: string;
}

export interface MemoryHistoryText extends MemoryHistoryChange {
  /** The file before (null: it was new) and after (null: forgotten). */
  before: string | null;
  after: string | null;
}

/** The host's `mcp.memories` event: one memory written without review. */
export interface MemoryWritten {
  app: string;
  action: MemoryHistoryChange["action"];
  root: string;
  space: string;
  path: string;
  title: string;
  /** The file's version after the write (null: forgotten); absent from a host before 0.13.0. */
  afterHash?: string | null;
}

/** The host asks a window to answer an app's tool call from its open Vault (event `mcp.request`). */
export type McpRequest = {
  id: string;
  /** The window asked; only it may answer. */
  owner: string;
  /** The Private Space's canonical root (the window's `connection.root`). */
  root: string;
  space: string;
} & (
  | { tool: "search"; args: { query: string; limit: number } }
  | { tool: "list_pages"; args: { folder: string; limit: number } }
  // Open tasks (0.18.0): `memoryFolder` is the one the host recorded for this Space, left out like Templates; null leaves
  // nothing more out. Written out here: this package does not import local-store's TaskQuery.
  | { tool: "list_tasks"; args: { due: "overdue" | "today" | "upcoming" | "none" | "all"; folder: string; limit: number; memoryFolder: string | null } }
  // `today`: the daily note for today (ADR-0051), for `propose_append` (ADR-0052). When it does not exist yet the answer
  // is `{ page: null, today: { path, markdown } }`: where it would go and how it would start.
  | { tool: "read_page"; args: { path: string } | { id: string } | { today: true } }
  | { tool: "backlinks"; args: ({ path: string } | { id: string }) & { limit: number } }
  // Agents' memory (ADR-0052), always in `folder`, the memory folder the host recorded for this Private Space: read,
  // work out a change (`memory_change`), then write it (`memory_commit`) once the host has checked it and the user's
  // switches let it skip review. `memory_folder` says what a folder holds before the host records it.
  | { tool: "recall"; args: McpMemoryFilter & { folder: string; query?: string; limit: number } }
  | { tool: "list_memories"; args: McpMemoryFilter & { folder: string; source?: string; limit: number } }
  | { tool: "memory_change"; args: McpMemoryChange & { folder: string } }
  | {
      tool: "memory_commit";
      // `app`: the app's name as the host cleaned it, for the page's history (ADR-0059).
      args: { folder: string; app?: string } & ({ op: "write"; path: string; text: string; expected: string | null } | { op: "trash"; path: string; expected: string });
    }
  | { tool: "memory_folder"; args: { folder: string } }
  // An app's kept proposal whose review the user turned off (ADR-0071): apply it and settle it, as Apply does.
  | { tool: "apply_proposal"; args: { id: string } }
  // Skills (ADR-0052 rule 7): `Skills/<name>/SKILL.md`; `get_skill` answers `{ skill: null }` when there is none.
  // A workspace's Team memory (ADR-0052 rule 8): the window calls the server as the signed-in user. `root` is then
  // `workspace:<server>/<workspace>`, not a Private Space; the window that was asked answers whatever its Private Space.
  | { tool: "team_recall"; args: McpMemoryFilter & TeamTarget & { query?: string; limit: number } }
  | { tool: "team_list"; args: McpMemoryFilter & TeamTarget & { source?: string; limit: number } }
  | { tool: "team_remember"; args: McpMemoryChange & TeamTarget }
  | { tool: "list_skills"; args: Record<string, never> }
  | { tool: "get_skill"; args: { name: string; file?: string } }
);

/** A workspace on a server, as the window named it in `mcp.configure { workspaces }`. */
export interface TeamTarget {
  server: string;
  workspace: string;
}

export interface McpMemoryFilter {
  kind?: "profile" | "preference" | "work" | "people" | "reference" | "note";
  tags?: string[];
  /** ISO 8601 date or time. */
  since?: string;
  /** ISO 8601 date or time: updated at or before it. */
  until?: string;
  /** recall: the repo or project the agent works in (ADR-0061). */
  project?: string;
  /** recall: only the memories another one replaces. */
  replaced?: boolean;
}

/** What `remember` and `update_memory` may add (ADR-0061): other ways to ask, the memory it replaces, and a last day. */
interface McpMemoryExtras {
  asks?: string[];
  replaces?: string;
  until?: string;
}

/** A memory change an app asked for; `app` is its (self-reported) name, written as the memory's source. */
export type McpMemoryChange =
  | (McpMemoryExtras & {
      op: "remember";
      text: string;
      kind: NonNullable<McpMemoryFilter["kind"]>;
      title?: string;
      topic?: string;
      tags?: string[];
      certainty: "stated" | "inferred";
      app: string;
    })
  | (McpMemoryExtras & {
      op: "update";
      page: { path: string } | { id: string };
      text?: string;
      replacements?: { find: string; replace: string }[];
      expected?: string;
      certainty?: "stated" | "inferred";
      app: string;
    })
  | { op: "forget"; page: { path: string } | { id: string } };

/** The codes a window's answer may carry; the host passes them to the app. */
export type McpAnswerCode = "NOT_FOUND" | "INTERNAL" | "BAD_ARGUMENT" | "CONFLICT" | "FORGOTTEN" | "STATED" | "TOO_LARGE" | "TOO_MANY" | "DENIED";

/** A window's answer to an `McpRequest`: what its Vault found, or why not. */
export type McpAnswer = { result: unknown } | { error: { code: McpAnswerCode; message: string } };

/** What a page says about itself (ADR-0020). Text is decoded, stripped of control characters and cut. */
export interface LinkPreview {
  /** The link asked for (normalized, without its `#fragment`). */
  url: string;
  /** Where the last redirect ended. */
  finalUrl: string;
  /** `og:site_name`, at most 80 characters. */
  siteName?: string;
  /** `og:title`, `twitter:title` or `<title>`, at most 200 characters. */
  title?: string;
  /** `og:description` or `twitter:description`, at most 300 characters. */
  description?: string;
  /** `og:image` or `twitter:image` as a `data:` URL: PNG, JPEG, GIF or WebP (by its bytes), at most 2 MB. */
  image?: string;
}

export interface ServerInfo {
  /** Opaque handle chosen by the host. */
  id: string;
  /** Normalized origin, e.g. `https://api.thothnotes.com` or `http://127.0.0.1:8080`. */
  url: string;
  /** `capabilities.server.name` without control characters, trimmed, at most 64 characters; else the host name (no port). */
  label: string;
  auth: "signed-out" | "browser" | "token";
  /** `GET /me` at sign-in; absent when signed out. */
  account?: { id: string; displayName: string; email?: string };
  /** Providers from `capabilities.signIn`; empty when the server offers only tokens. */
  providers: { id: string; name: string }[];
  /** Limits advertised by the server (the trial shows them); absent when none. */
  limits?: Record<string, number>;
}

export interface ApiCallArgs {
  server: string;
  method: "GET" | "POST" | "PUT" | "DELETE";
  /** `/api/v1/...`, no query string; `..`, `//`, `#` and `?` are refused. */
  path: string;
  query?: Record<string, string>;
  /** Only `if-match`, `if-none-match`, `idempotency-key` and `content-type` are forwarded. */
  headers?: Record<string, string>;
  /** A binary response (an attachment's bytes, ADR-0028): a 2xx body comes as `bodyBase64`, not as text. */
  responseBytes?: boolean;
}

export interface ApiCallResult {
  status: number;
  /** Only `content-type`, `etag`, `location` and `retry-after`. */
  headers: Record<string, string>;
  /** The response body as UTF-8 text (JSON or problem JSON). At most 32 MiB. Empty when `bodyBase64` is set. */
  body: string;
  /** With `responseBytes`, a successful response's body, base64. */
  bodyBase64?: string;
}

/** `MeaningOptions` of `@thoth/local-store`, from the installed model's list entry. */
export interface MeaningSettings {
  floor: number;
  sure: number;
  k: number;
}

export interface MeaningSimilar {
  /** [path, cosine similarity], for the memories that have a vector, in the order asked. */
  similar: [string, number][];
  /** Memories left to words this time. */
  notYet: number;
}

export type MeaningScope = "memories" | "all";

/** `meaning.scope.get`: the switch, and the page build running now for this Private Space (null: none), so a window that opens mid-build shows it. */
export interface MeaningScopeState {
  scope: MeaningScope;
  building: { done: number; total: number } | null;
}

export type ModuleName = "ocr" | "meaning";

export type MeaningJob =
  | { state: "idle" }
  | { state: "downloading"; received: number; total: number | null }
  | { state: "checking" }
  | { state: "failed"; reason: "offline" | "verify" | "disk" | "cancelled" | "failed" | "test" };

/** Meaning search's card (`module.status` with `module: "meaning"`). `reason` says why it is not available. */
export interface MeaningModuleStatus {
  available: boolean;
  reason: "computer" | "build" | null;
  model: string | null;
  installed: string | null;
  program: string | null;
  /** The newer model version the signed list offers, if any. */
  update: string | null;
  downloadSize: number;
  /** Bytes the downloaded model uses. */
  size: number;
  offered: boolean;
  autoUpdate: boolean;
  job: MeaningJob;
}

/** The host's `meaning.fill.progress` event: memories embedded so far, of those to do. */
export interface MeaningFillProgress {
  vault: string;
  done: number;
  total: number;
  /** Only on the last event of a fill that stopped on an error: the host's code for it (`MEANING_FAILED`, …). */
  failed?: string;
}

/** The pages of a `meaning.pages` answer, closest first, with the model's numbers `search` merges them by. */
export interface MeaningPages {
  hits: { path: string; similarity: number; snippet: string }[];
  floor: number;
  sure: number;
  k: number;
}

/** The host's `meaning.build.progress` event: the pieces of a Private Space's pages embedded so far, of those to do. */
export interface MeaningBuildProgress {
  vault: string;
  done: number;
  total: number;
  /** Only on the last event of a build that stopped on an error: the host's code for it. */
  failed?: string;
}

export type CommandName = keyof Commands;

export interface Transport {
  call<C extends CommandName>(command: C, args: Commands[C]["args"], bytes?: Uint8Array): Promise<Commands[C]["result"]>;
  listen(event: "vault.changed", handler: (payload: VaultChangedEvent) => void): Promise<() => void>;
}
