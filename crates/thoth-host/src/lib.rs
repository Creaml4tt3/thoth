//! Native host for Thoth's platform ports (ADR-0008, Decision 5).
//!
//! `Host::call` is one transport-independent dispatch for every command in
//! `packages/platform/src/ipc.ts`. The Tauri shell and the stdio test harness
//! are thin adapters over it. The caller (the webview) is untrusted:
//!
//! - Vault roots and import sources open only if the user picked them in this
//!   process, the root is in the host's own recent list, or the embedder
//!   allowed it explicitly; roots are canonicalized and system/home roots are
//!   refused.
//! - Every later call names an opaque, unguessable handle; handles are typed by
//!   prefix and file handles are bound to the source that opened them.
//! - Paths are vault/source-relative and resolved with `openat` from a root
//!   directory fd that is held for the life of the handle.
//! - Workspace servers are reached only by the host (`remote`): the webview names a server by its handle and
//!   never receives an access token, refresh token or personal access token.
//! - Agent CLIs (`agent`, ADR-0007) run only as a known provider's binary found by the host, with an argument list
//!   the provider's policy accepts, in a private working directory under the data folder.
//!
//! On Windows the file layer is `win/` (`NtCreateFile` relative to a directory handle, reparse points refused),
//! `vault_fs_windows.rs` and `source_windows.rs`, with the same module names and contract.
pub mod agent;
#[cfg(unix)]
mod at;
pub mod backup;
pub mod data_dir;
pub mod diagnostics;
pub mod error;
mod handles;
pub mod history;
pub mod index_home;
pub mod install;
pub mod links;
pub mod mcp;
pub mod meaning;
pub mod modules;
pub mod network;
pub mod opened;
mod page_meaning;
/// The event of a meaning build's progress (`{ vault, done, total }`), for the shell to send to the windows.
pub use page_meaning::BUILD_EVENT as MEANING_BUILD_EVENT;
/// The event of the memory fill's progress (`{ vault, done, total }`), the same shape as a build's.
pub const MEANING_FILL_EVENT: &str = "meaning.fill.progress";
pub mod paths;
pub mod recall_meaning;
pub mod remote;
#[cfg_attr(windows, path = "source_windows.rs")]
pub mod source;
pub mod sql;
pub mod updates;
#[cfg_attr(windows, path = "vault_fs_windows.rs")]
pub mod vault_fs;
pub mod watch;
#[cfg(windows)]
mod win;

pub use error::{HostError, HostResult};
pub use remote::{Browser, KEYCHAIN_SERVICE, LEGACY_KEYCHAIN_SERVICE, MemorySecretStore, MovingSecretStore, SecretStore};

use agent::Agents;
use history::{History, Writer};
use links::{LinkOptions, LinkPreviews};
use modules::{ModuleOptions, Modules};
use paths::{canonical, canonicalize_path, check_root_policy};
use remote::Remote;
#[cfg(unix)]
use rustix::fs::{Mode, OFlags};
use serde_json::{Value, json};
use source::{OpenFile, Source};
use sql::Sql;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use updates::{UpdateOptions, Updates};
use vault_fs::VaultFs;
use watch::Watcher;

/// Every command name in the contract (`Commands` in ipc.ts).
#[rustfmt::skip] // grouped by family, one family per line
pub const COMMANDS: &[&str] = &[
    "vault.pick", "vault.recent", "vault.inspect", "vault.open", "vault.close", "vault.reveal", "vault.shared", "vault.trash",
    "fs.stat", "fs.read", "fs.readMany", "fs.list", "fs.scan", "fs.mkdirp", "fs.write", "fs.rename", "fs.remove",
    "sql.exec", "sql.run", "sql.batch", "sql.all", "sql.get",
    "watch.start", "watch.stop",
    "source.pick", "source.open", "source.list", "source.file.open", "source.file.read", "source.file.close",
    "source.temp.create", "source.temp.write", "source.close",
    "image.pick", "image.read",
    "file.save", "file.save_many", "file.reveal_saved",
    "opened.stat", "opened.read", "opened.write", "opened.copy",
    "server.list", "server.add", "server.remove", "server.signIn", "server.signInCancel", "server.useToken", "server.signOut",
    "api.call",
    "agent.detect", "agent.run.create", "agent.fs.stat", "agent.fs.read", "agent.fs.list", "agent.fs.mkdirp", "agent.fs.write",
    "agent.start", "agent.events", "agent.cancel", "agent.run.dispose", "agent.sweep",
    "agent.history.write", "agent.history.read", "agent.history.list", "agent.history.delete",
    "link.preview", "link.preview.clear", "link.open",
    "update.check", "update.settings", "update.install", "update.cancel", "update.status", "update.restart",
    "module.status", "module.install", "module.cancel", "module.remove", "module.restore", "module.settings", "ocr.read", "ocr.cancel",
    "meaning.status", "meaning.similar", "meaning.fill", "meaning.scope.get", "meaning.scope.set", "meaning.pages",
    "mcp.settings", "mcp.configure", "mcp.decide", "mcp.forget", "mcp.answer", "mcp.log",
    "mcp.mayPropose", "mcp.proposals", "mcp.proposal", "mcp.settle",
    "mcp.mayRemember", "mcp.memoryFolder", "mcp.memoryHistory", "mcp.skillLinks", "mcp.install", "mcp.disconnect", "mcp.setupStatus", "mcp.revealSetup",
    "mcp.spaceLabel", "mcp.terminal",
    "diag.report", "diag.collect", "diag.settings",
    "history.list", "history.read", "history.deleted", "history.status", "history.clear",
    "backup.status", "backup.choose", "backup.stop", "backup.resume", "backup.run", "backup.reveal", "backup.restore",
];

pub const VAULT_CHANGED: &str = "vault.changed";
const MAX_OPEN_VAULTS: usize = 64;
const MAX_OPEN_SOURCES: usize = 64;
const MAX_RECENT: usize = 20;
/// The Private Space to open again after an update's restart (ADR-0034), in the app data folder; read once.
const REOPEN_FILE: &str = "update-reopen.json";
/// The largest image a page accepts (ADR-0028), and the image types it shows.
pub const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;
pub const IMAGE_EXTENSIONS: &[&str] = &["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp", "ico"];
const MAX_PICKED_IMAGES: usize = 16;
/// `meaning.similar`'s limits: the memory folder's 2,000 (with room), and the largest memory file read.
const MAX_MEANING_PATHS: usize = 5000;
const MAX_MEANING_FILE: u64 = 1024 * 1024;
/// The most pages `meaning.pages` returns.
const MAX_MEANING_PAGES: u64 = 50;
/// The most `file.save_many` saves kept for `file.reveal_saved`; past it the earlier ones are forgotten.
const MAX_SAVED_PICTURES: usize = 16;
/// The most pictures one `file.save_many` saves, the most bytes they have together, and the longest their base name is.
const MAX_SAVE_MANY_FILES: usize = 10;
const MAX_SAVE_MANY_BYTES: usize = 50 * 1024 * 1024;
const MAX_SAVE_BASE_BYTES: usize = 200;
/// The most webview error reports one Host logs (`diag.report`); later ones are accepted and dropped.
const MAX_REPORTS: usize = 50;
/// A reported message or stack is cut to this many characters before it is formatted, so a huge one costs little.
const MAX_REPORT_CHARS: usize = 4096;
/// A reported stack keeps its first lines only.
const MAX_STACK_LINES: usize = 5;

/// Native pickers. The desktop shell shows dialogs; the harness returns fixed paths.
pub trait Picker: Send + Sync {
    fn pick_vault(&self) -> Option<PathBuf>;
    fn pick_source(&self, directory: bool) -> Option<PathBuf>;
    /// An image file to add to a page (ADR-0028). None: cancelled, or no picker (the default).
    fn pick_image(&self) -> Option<PathBuf> {
        None
    }
    /// A PDF to make a page from (ADR-0055, `source.pick { kind: "pdf" }`). None: cancelled, or no picker (the default).
    fn pick_pdf(&self) -> Option<PathBuf> {
        None
    }
    /// Where to save a downloaded page (`file.save`): a "Save as" dialog that starts with `name`. None: cancelled, or no
    /// dialog (the default).
    fn pick_save(&self, _name: &str) -> Option<PathBuf> {
        None
    }
    /// A Thoth backup to restore (ADR-0059, `backup.restore`), the dialog opening in `start` (the backup folder) when
    /// given. None: cancelled, or no picker (the default).
    fn pick_backup(&self, _start: Option<&Path>) -> Option<PathBuf> {
        None
    }
    /// The folder to save pictures into (`file.save_many`, Share as image). None: cancelled, or no picker (the default).
    fn pick_folder(&self) -> Option<PathBuf> {
        None
    }
}

/// Shows an open vault's folder in the system file manager (Finder, File Explorer, Files), or an entry in it selected.
/// The desktop shell launches it; the harness and tests record the paths. `root` is always the canonical root of an
/// open vault; `entry`, when given, is `root` joined with a vault-relative path the host has checked: an existing file
/// or folder inside the root, reached without following a symlink, and not in `.thoth/`. Three exceptions, none
/// named by the webview: the backup folder (`backup.reveal`), a picture this host saved in the folder the person picked
/// for it (`file.reveal_saved`), and the settings or instruction file of an app Thoth sets up (`mcp.revealSetup`).
pub trait FileManager: Send + Sync {
    fn reveal(&self, root: &Path, entry: Option<&Path>) -> HostResult<()>;
    /// Moves `entry` (checked as for `reveal`, and never the root) to the system Trash, where it can be put back from.
    /// Refused where there is none.
    fn trash(&self, _root: &Path, _entry: &Path) -> HostResult<()> {
        Err(HostError::not_allowed("There is no Trash here"))
    }
}

/// Receives host events (`vault.changed` with its JSON payload).
pub type EventSink = Arc<dyn Fn(&str, Value) + Send + Sync>;

pub struct HostConfig {
    /// Where the recent-vaults list is persisted. `None` keeps it in memory only.
    pub data_dir: Option<PathBuf>,
    /// Roots the embedder trusts outright (test harness); they and their descendants may be opened.
    pub allow_roots: Vec<PathBuf>,
    pub picker: Arc<dyn Picker>,
    pub events: EventSink,
    /// Test hook: make `link()` fail so no-replace rename takes the exclusive-copy fallback.
    pub disable_hardlink: bool,
    /// Refresh tokens and personal access tokens of workspace servers (the OS keychain on desktop).
    pub secrets: Arc<dyn SecretStore>,
    /// Opens the browser for server sign-in.
    pub browser: Arc<dyn Browser>,
    /// Shows a vault folder in the file manager (`vault.reveal`).
    pub file_manager: Arc<dyn FileManager>,
    /// Test hook (stdio harness only): search only these folders for agent CLIs instead of `PATH` and the usual
    /// install locations. The desktop shell always passes `None`.
    pub agent_search_dirs: Option<Vec<PathBuf>>,
    /// Test hook (stdio harness only, `--link-preview-loopback`): link previews may fetch from loopback addresses (a
    /// local test server). Every other address rule still applies. The desktop shell always passes `false`.
    pub link_preview_loopback: bool,
}

struct VaultEntry {
    /// Who opened it (a window of the desktop app, ADR-0019; "" in the harness): `Host::release` closes it with the window.
    owner: String,
    root: PathBuf,
    fs: VaultFs,
    sql: Mutex<Sql>,
    watcher: Mutex<Option<Watcher>>,
    /// The Space's page history (ADR-0059), opened at its first use; None when it is off.
    history: std::sync::OnceLock<Option<Arc<History>>>,
    /// Where its search index database is (ADR-0046); `meaning.sqlite` and the meaning switch are in the same folder.
    index_db: PathBuf,
}

struct FileEntry {
    source: String,
    file: Mutex<OpenFile>,
}

#[derive(Default)]
struct State {
    picked_vaults: HashSet<PathBuf>,
    picked_sources: HashSet<PathBuf>,
    /// Images the user picked and the page has not read yet (`image.pick`, then `image.read` once).
    picked_images: HashMap<String, PathBuf>,
    /// Each `file.save_many`'s folder and its first picture's name, by handle (`file.reveal_saved`).
    saved_pictures: HashMap<String, (PathBuf, String)>,
    vaults: HashMap<String, Arc<VaultEntry>>,
    sources: HashMap<String, Arc<Mutex<Source>>>,
    files: HashMap<String, Arc<FileEntry>>,
    /// Markdown files the system handed to a window (ADR-0057), by token.
    opened: HashMap<String, opened::Opened>,
}

pub struct Host {
    config: HostConfig,
    home: Option<PathBuf>,
    allow_roots: Vec<PathBuf>,
    /// Shared with Connected apps (`mcp`), which asks which Private Spaces are open and in which window.
    state: Arc<Mutex<State>>,
    remote: Remote,
    agents: Agents,
    links: LinkPreviews,
    updates: Updates,
    /// The OCR module (ADR-0055); unavailable until `with_updates` names the app version.
    modules: Arc<Modules>,
    mcp: mcp::Relay,
    /// Where the app's log files are (`diag.collect`); `None`: no log.
    log_dir: Option<PathBuf>,
    /// The running version, from the update options; "" until `with_updates`.
    version: String,
    /// Webview error reports logged so far (`diag.report`), per Host, which is per app run in the desktop shell.
    reported: AtomicUsize,
    /// One compare-and-rename (`fs.rename` with `replaceHash`) at a time, across every handle: two windows saving the
    /// same page cannot both pass the check (ADR-0019).
    replace: Mutex<()>,
    /// Where a host without a usable data folder keeps its indexes (ADR-0046): made on first use, removed with the host.
    scratch_indexes: std::sync::OnceLock<tempfile::TempDir>,
    /// The open page histories, one per Space however many windows have it open (ADR-0059).
    histories: history::Histories,
    /// Backups of the Private Spaces (ADR-0059): one run at a time per Space.
    backups: backup::Backups,
    /// Meaning search in recall (spec 2026-12-07 part 5), on the modules' warm thoth-embed.
    meaning: Arc<MeaningSearch>,
}

/// (root, path) → (size, modified time, the text embedded).
type MeaningTexts = HashMap<(PathBuf, String), (u64, f64, String)>;

/// Meaning search's state in the app: its failures, the memory texts read for it, and the background fills running.
#[derive(Default)]
struct MeaningSearch {
    searcher: Arc<recall_meaning::Searcher>,
    /// Per Private Space root and memory path: the file's size and modified time, and what is embedded for it.
    texts: Mutex<MeaningTexts>,
    /// The Private Spaces a fill runs for now (at most one each).
    filling: Arc<Mutex<HashSet<PathBuf>>>,
    /// The Private Spaces whose pages are being embedded now (at most one build each).
    building: Mutex<HashMap<PathBuf, Arc<page_meaning::Slot>>>,
}

type Reply = (Value, Option<Vec<u8>>);

impl Host {
    pub fn new(config: HostConfig) -> Self {
        let home = std::env::var_os(HOME_VAR).map(PathBuf::from).and_then(|h| canonicalize_path(&h).ok());
        let allow_roots = config.allow_roots.iter().filter_map(|r| canonicalize_path(r).ok()).collect();
        let remote = Remote::new(config.data_dir.clone(), config.secrets.clone(), config.browser.clone());
        let agents = Agents::new(config.data_dir.clone(), config.agent_search_dirs.clone());
        let links = LinkPreviews::new(config.data_dir.clone(), LinkOptions { allow_loopback: config.link_preview_loopback, ..LinkOptions::default() });
        let state = Arc::new(Mutex::new(State::default()));
        let open: mcp::OpenSpaces = {
            let state = state.clone();
            Arc::new(move || lock(&state).vaults.values().map(|v| mcp::OpenSpace { root: v.root.clone(), owner: v.owner.clone() }).collect())
        };
        let mcp = mcp::Relay::new(config.data_dir.as_ref().map(|d| d.join(mcp::DIR)), config.events.clone(), open, mcp::McpOptions::default());
        mcp.refresh_terminal(home.as_deref());
        let updates = Updates::new(config.data_dir.clone(), UpdateOptions::off());
        let modules = Modules::new(ModuleOptions::new(None, ""));
        Self {
            config,
            home,
            allow_roots,
            state,
            remote,
            agents,
            links,
            updates,
            modules,
            mcp,
            log_dir: None,
            version: String::new(),
            reported: AtomicUsize::new(0),
            replace: Mutex::new(()),
            scratch_indexes: std::sync::OnceLock::new(),
            histories: history::Histories::default(),
            backups: backup::Backups::default(),
            meaning: Arc::default(),
        }
    }

    /// Turns the update notice on (ADR-0022): `options` name the running version and where `latest.json` is. A host
    /// built with `Host::new` alone has no notice and never makes that request. The test switch of link previews
    /// (`link_preview_loopback`) applies to it too, so a test can serve `latest.json` from a local server.
    #[must_use]
    pub fn with_updates(mut self, mut options: UpdateOptions) -> Self {
        // The desktop shell may set it for a local test of a debug build (ADR-0034); the harness's switch adds to it.
        options.allow_loopback |= self.config.link_preview_loopback;
        options.events = Some(self.config.events.clone());
        self.version = options.current.clone();
        self.modules = Modules::new(ModuleOptions {
            events: Some(self.config.events.clone()),
            ..ModuleOptions::new(self.config.data_dir.as_ref().map(|d| d.join("modules").join("ocr")), &options.current)
        });
        self.hook_modules();
        self.updates = Updates::new(self.config.data_dir.clone(), options);
        self
    }

    /// Replaces the OCR module's options (tests and the stdio harness): its downloads, list and test.
    #[must_use]
    pub fn with_modules(mut self, options: ModuleOptions) -> Self {
        self.modules = Modules::new(ModuleOptions { events: Some(self.config.events.clone()), ..options });
        self.hook_modules();
        self
    }

    /// Makes the modules tell this host when meaning search has just been installed (`meaning_installed`).
    fn hook_modules(&self) {
        let (state, meaning, events, folders) = (self.state.clone(), self.meaning.clone(), self.config.events.clone(), self.mcp.folder_lookup());
        self.modules.on_meaning_installed(Arc::new(move |modules: &Arc<Modules>| {
            after_install(&page_meaning::Env { modules: modules.clone(), meaning: meaning.clone(), events: events.clone() }, &state, &*folders);
        }));
    }

    /// Where `diag.collect` reads the app's log from (0.3.0); `None` (the default) means there is no log.
    #[must_use]
    pub fn with_log_dir(mut self, dir: Option<PathBuf>) -> Self {
        self.log_dir = dir;
        self
    }

    /// `diag.report`: the webview's uncaught error, into the local log (never redacted here: the logger's formatter
    /// does that for every record).
    fn report(&self, args: &Value) -> HostResult<()> {
        let kind = str_arg(args, "kind")?;
        if !matches!(kind, "error" | "rejection") {
            return Err(HostError::bad_argument("kind must be \"error\" or \"rejection\""));
        }
        let cut = |s: &str| s.chars().take(MAX_REPORT_CHARS).collect::<String>();
        let message = cut(str_arg(args, "message")?);
        let stack = match args.get("stack") {
            None | Some(Value::Null) => String::new(),
            Some(Value::String(s)) => cut(s).lines().take(MAX_STACK_LINES).collect::<Vec<_>>().join(" | "),
            Some(_) => return Err(HostError::bad_argument("stack must be a string")),
        };
        if self.reported.fetch_add(1, Ordering::Relaxed) < MAX_REPORTS {
            log::error!(target: "webview", "{kind}: {message}{}{stack}", if stack.is_empty() { "" } else { " | " });
        }
        Ok(())
    }

    fn state(&self) -> MutexGuard<'_, State> {
        self.state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    /// Dispatches one command. `bytes` is the out-of-band request body (`fs.write`, `source.temp.write`, `api.call`).
    pub fn call(&self, command: &str, args: &Value, bytes: Option<&[u8]>) -> HostResult<Reply> {
        self.call_as("", command, args, bytes)
    }

    /// `call`, made by `owner` (the label of the desktop window that asked). Vaults it opens and agent runs it creates
    /// are that owner's: `release(owner)` ends them when the window closes. Handles stay usable by any caller.
    pub fn call_as(&self, owner: &str, command: &str, args: &Value, bytes: Option<&[u8]>) -> HostResult<Reply> {
        let json = |v: Value| Ok((v, None));
        let null = || Ok((Value::Null, None));
        if !args.is_object() {
            return Err(HostError::bad_argument("Arguments must be an object"));
        }
        let wants_bytes = matches!(
            command,
            "fs.write"
                | "source.temp.write"
                | "api.call"
                | "agent.fs.write"
                | "agent.start"
                | "agent.history.write"
                | "file.save"
                | "file.save_many"
                | "ocr.read"
                | "opened.write"
                | "opened.copy"
        );
        if bytes.is_some() && !wants_bytes {
            return Err(HostError::bad_argument(format!("{command} takes no request bytes")));
        }
        match command {
            "vault.pick" => json(self.pick_vault()),
            "vault.recent" => json(json!(self.recent())),
            "vault.inspect" => json(self.inspect_folder(str_arg(args, "root")?)?),
            "vault.open" => json(self.open_vault(owner, str_arg(args, "root")?)?),
            "vault.close" => {
                self.close_vault(str_arg(args, "vault")?)?;
                null()
            }
            // Is another window open on this vault's folder right now? (ADR-0019) Its owner's other handles (a page that
            // reloaded) do not count.
            "vault.shared" => {
                let entry = self.vault(args)?;
                json(json!(self.shared_with_others(&entry.root, &entry.owner)))
            }
            // Names a vault by its handle, never a path: only a folder the user opened can be shown, and in it only an
            // entry its own path checks accept (`revealable`).
            "vault.reveal" => {
                let entry = self.vault(args)?;
                match args.get("path") {
                    None | Some(Value::Null) => self.config.file_manager.reveal(&entry.root, None)?,
                    Some(Value::String(path)) => {
                        let target = revealable(&entry, path)?;
                        self.config.file_manager.reveal(&entry.root, Some(&target))?;
                    }
                    Some(_) => return Err(HostError::bad_argument("path must be a string")),
                }
                null()
            }
            // Deleting a page or folder of the Private Space: to the system Trash, where it can be put back from. By
            // handle, with the same checks as `vault.reveal`.
            "vault.trash" => {
                let entry = self.vault(args)?;
                let path = str_arg(args, "path")?;
                let by = writer_arg(args)?;
                let target = revealable(&entry, path)?;
                match args.get("expectedHash") {
                    None | Some(Value::Null) => self.config.file_manager.trash(&entry.root, &target)?,
                    // Undo of a memory an agent saved: trashed only while it is still what was saved, checked and moved
                    // under the lock every compare-and-swap of this host takes, so an edit in another window is never lost.
                    Some(Value::String(expected)) => {
                        let _one_at_a_time = lock(&self.replace);
                        let current = entry.fs.read(path).map(|bytes| hex_digest(&bytes)).ok();
                        if current.as_deref() != Some(expected.as_str()) {
                            return Err(HostError::new("CONFLICT", format!("\"{path}\" changed since: open it to edit it")));
                        }
                        self.config.file_manager.trash(&entry.root, &target)?;
                    }
                    Some(_) => return Err(HostError::bad_argument("expectedHash must be a string")),
                }
                if let Some(history) = self.history(&entry) {
                    history.trashed(path, &by);
                }
                null()
            }
            "fs.stat" => json(self.vault(args)?.fs.stat(str_arg(args, "path")?)?),
            "fs.read" => Ok((Value::Null, Some(self.vault(args)?.fs.read(str_arg(args, "path")?)?))),
            "fs.readMany" => json(read_many(&self.vault(args)?.fs, args)?),
            "fs.list" => json(self.vault(args)?.fs.list(str_arg(args, "dir")?)?),
            "fs.scan" => {
                let skip = match args.get("skipDirs") {
                    None | Some(Value::Null) => Vec::new(),
                    Some(Value::Array(names)) => names
                        .iter()
                        .map(|n| n.as_str().map(str::to_owned).ok_or_else(|| HostError::bad_argument("skipDirs must be strings")))
                        .collect::<HostResult<Vec<_>>>()?,
                    Some(_) => return Err(HostError::bad_argument("skipDirs must be an array")),
                };
                let stats = match args.get("stats") {
                    None | Some(Value::Null) => true,
                    Some(Value::Bool(b)) => *b,
                    Some(_) => return Err(HostError::bad_argument("stats must be a boolean")),
                };
                json(self.vault(args)?.fs.scan(&skip, stats)?)
            }
            "fs.mkdirp" => {
                self.vault(args)?.fs.mkdirp(str_arg(args, "dir")?)?;
                null()
            }
            "fs.write" => {
                let data = bytes.ok_or_else(|| HostError::bad_argument("fs.write needs request bytes"))?;
                self.vault(args)?.fs.write(str_arg(args, "path")?, data, bool_arg(args, "exclusive")?)?;
                null()
            }
            "fs.rename" => {
                let vault = self.vault(args)?;
                let (from, to) = (str_arg(args, "from")?, str_arg(args, "to")?);
                let by = writer_arg(args)?;
                let history = self.history(&vault);
                // A save's new text, read from Thoth's staged file before the rename moves it (ADR-0059).
                let incoming =
                    history.as_ref().filter(|_| history::sweep::is_staged(from) && history::sweep::is_page(to)).and_then(|_| vault.fs.read(from).ok());
                match args.get("replaceHash") {
                    None | Some(Value::Null) => vault.fs.rename(from, to, bool_arg(args, "noReplace")?)?,
                    Some(Value::String(expected)) => {
                        let _one_at_a_time = lock(&self.replace);
                        let current = match vault.fs.read(to) {
                            Ok(bytes) => {
                                let hash = hex_digest(&bytes);
                                if hash == *expected
                                    && let Some(history) = &history
                                {
                                    // Kept before the rename, so a crash between the two cannot lose the text it replaces
                                    // (an outside edit Thoth had not seen). A history failure is logged, never the save's.
                                    history.replacing(from, to, &bytes);
                                }
                                Some(hash)
                            }
                            Err(e) if e.code == "ENOENT" => None,
                            Err(e) => return Err(e),
                        };
                        if current.as_deref() != Some(expected.as_str()) {
                            return Err(HostError::new("CONFLICT", format!("\"{to}\" changed before it could be replaced")));
                        }
                        vault.fs.rename(from, to, false)?;
                    }
                    Some(_) => return Err(HostError::bad_argument("replaceHash must be a string")),
                }
                if let Some(history) = history {
                    history.renamed(&vault.fs, from, to, incoming, &by);
                }
                null()
            }
            "fs.remove" => {
                let vault = self.vault(args)?;
                let path = str_arg(args, "path")?;
                match args.get("only") {
                    None | Some(Value::Null) => vault.fs.remove(path)?,
                    Some(Value::String(kind)) if kind == "file" => vault.fs.unlink(path, false)?,
                    Some(Value::String(kind)) if kind == "empty-directory" => vault.fs.unlink(path, true)?,
                    _ => return Err(HostError::bad_argument("only must be \"file\" or \"empty-directory\"")),
                }
                null()
            }
            "sql.exec" => {
                let vault = self.vault(args)?;
                lock(&vault.sql).exec(str_arg(args, "sql")?)?;
                null()
            }
            "sql.batch" => {
                let vault = self.vault(args)?;
                let Some(Value::Array(statements)) = args.get("statements") else {
                    return Err(HostError::bad_argument("statements must be an array"));
                };
                json(lock(&vault.sql).batch(statements)?)
            }
            "sql.run" | "sql.all" | "sql.get" => {
                let vault = self.vault(args)?;
                let text = str_arg(args, "sql")?;
                let params = match args.get("params") {
                    None => &[][..],
                    Some(Value::Array(p)) => p.as_slice(),
                    Some(_) => return Err(HostError::bad_argument("params must be an array")),
                };
                let sql = lock(&vault.sql);
                json(match command {
                    "sql.run" => sql.run(text, params)?,
                    "sql.all" => sql.all(text, params)?,
                    _ => sql.get(text, params)?,
                })
            }
            "watch.start" => {
                self.watch_start(str_arg(args, "vault")?)?;
                null()
            }
            "watch.stop" => {
                lock(&self.vault(args)?.watcher).take();
                null()
            }
            "source.pick" => {
                let picked = match str_arg(args, "kind")? {
                    "file" => self.config.picker.pick_source(false),
                    "directory" => self.config.picker.pick_source(true),
                    "pdf" => self.config.picker.pick_pdf(),
                    _ => return Err(HostError::bad_argument("kind must be \"file\", \"directory\" or \"pdf\"")),
                };
                json(self.allow_source(picked))
            }
            "source.open" => json(self.open_source(str_arg(args, "location")?)?),
            "source.list" => {
                let source = self.source(str_arg(args, "source")?)?;
                let listed = lock(&source).list(str_arg(args, "dir")?)?;
                json(listed)
            }
            "source.file.open" => {
                let id = str_arg(args, "source")?;
                let source = self.source(id)?;
                let file = lock(&source).open_file(str_arg(args, "path")?)?;
                let size = file.size;
                let handle = self.add_file(id, file)?;
                json(json!({ "file": handle, "size": size }))
            }
            "source.file.read" => {
                let entry = self.file(str_arg(args, "file")?)?;
                let position = u64_arg(args, "position")?;
                let length = usize::try_from(u64_arg(args, "length")?).map_err(|_| HostError::bad_argument("length is too large"))?;
                let data = lock(&entry.file).read(position, length)?;
                Ok((Value::Null, Some(data)))
            }
            "source.file.close" => {
                self.close_file(str_arg(args, "file")?)?;
                null()
            }
            "source.temp.create" => {
                let id = str_arg(args, "source")?;
                let source = self.source(id)?;
                let file = lock(&source).create_temp()?;
                json(json!({ "file": self.add_file(id, file)? }))
            }
            "source.temp.write" => {
                let data = bytes.ok_or_else(|| HostError::bad_argument("source.temp.write needs request bytes"))?;
                if data.len() as u64 > source::MAX_TEMP_BYTES {
                    return Err(HostError::bad_argument("Write is too large"));
                }
                let entry = self.file(str_arg(args, "file")?)?;
                lock(&entry.file).write(u64_arg(args, "position")?, data)?;
                null()
            }
            "source.close" => {
                self.close_source(str_arg(args, "source")?)?;
                null()
            }
            "image.pick" => json(self.pick_image()?),
            "image.read" => Ok((Value::Null, Some(self.read_picked_image(str_arg(args, "image")?)?))),
            "opened.stat" => json(opened::stat(&self.opened_path(owner, args)?)?),
            "opened.read" => Ok((Value::Null, Some(opened::read(&self.opened_path(owner, args)?)?))),
            "opened.write" => {
                let path = self.opened_path(owner, args)?;
                let data = bytes.ok_or_else(|| HostError::bad_argument("opened.write needs request bytes"))?;
                let _one_at_a_time = lock(&self.replace);
                json(json!({ "hash": opened::write(&path, str_arg(args, "expectedHash")?, data, hex_digest)? }))
            }
            "opened.copy" => {
                let path = self.opened_path(owner, args)?;
                let data = bytes.ok_or_else(|| HostError::bad_argument("opened.copy needs request bytes"))?;
                json(opened::copy(&path, str_arg(args, "name")?, data)?)
            }
            "file.save" => {
                let data = bytes.ok_or_else(|| HostError::bad_argument("file.save needs request bytes"))?;
                json(json!(self.save_file(str_arg(args, "name")?, data)?))
            }
            "file.save_many" => json(self.save_many(args, bytes.unwrap_or_default())?),
            "file.reveal_saved" => {
                self.reveal_saved(str_arg(args, "folder")?)?;
                null()
            }
            "server.list" => json(self.remote.list()),
            "server.add" => json(self.remote.add(str_arg(args, "url")?)?),
            "server.remove" => {
                self.remote.remove(str_arg(args, "server")?)?;
                null()
            }
            "server.signIn" => {
                let provider = match args.get("provider") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(p)) => Some(p.as_str()),
                    Some(_) => return Err(HostError::bad_argument("provider must be a string")),
                };
                json(self.remote.sign_in(str_arg(args, "server")?, provider)?)
            }
            "server.signInCancel" => {
                self.remote.cancel_sign_in(str_arg(args, "server")?)?;
                null()
            }
            "server.useToken" => json(self.remote.use_token(str_arg(args, "server")?, str_arg(args, "token")?)?),
            "server.signOut" => json(self.remote.sign_out(str_arg(args, "server")?)?),
            "api.call" => json(self.remote.api_call(args, bytes)?),
            "agent.detect" => json(self.agents.detect(str_arg(args, "provider")?, &self.open_roots())?),
            "agent.run.create" => json(self.agents.create_for(owner, str_arg(args, "provider")?)?),
            "agent.fs.stat" => json(self.agents.stat(str_arg(args, "run")?, str_arg(args, "path")?)?),
            "agent.fs.read" => Ok((Value::Null, Some(self.agents.read(str_arg(args, "run")?, str_arg(args, "path")?)?))),
            "agent.fs.list" => json(self.agents.list(str_arg(args, "run")?, str_arg(args, "dir")?)?),
            "agent.fs.mkdirp" => {
                self.agents.mkdirp(str_arg(args, "run")?, str_arg(args, "dir")?)?;
                null()
            }
            "agent.fs.write" => {
                let data = bytes.ok_or_else(|| HostError::bad_argument("agent.fs.write needs request bytes"))?;
                self.agents.write(str_arg(args, "run")?, str_arg(args, "path")?, data, bool_arg(args, "readOnly")?)?;
                null()
            }
            "agent.start" => {
                let argv = match args.get("argv") {
                    Some(Value::Array(items)) => items
                        .iter()
                        .map(|v| v.as_str().map(str::to_owned))
                        .collect::<Option<Vec<_>>>()
                        .ok_or_else(|| HostError::bad_argument("argv must be strings"))?,
                    _ => return Err(HostError::bad_argument("argv must be an array")),
                };
                let timeout = match args.get("timeoutMs") {
                    None | Some(Value::Null) => None,
                    Some(_) => Some(u64_arg(args, "timeoutMs")?),
                };
                self.agents.start(str_arg(args, "run")?, &argv, bytes.unwrap_or_default(), timeout, &self.open_roots())?;
                null()
            }
            "agent.events" => json(self.agents.events(str_arg(args, "run")?, u64_arg(args, "after")?, u64_arg(args, "waitMs")?)?),
            "agent.cancel" => {
                self.agents.cancel(str_arg(args, "run")?)?;
                null()
            }
            "agent.run.dispose" => {
                self.agents.dispose(str_arg(args, "run")?)?;
                null()
            }
            "agent.sweep" => json(json!({ "removed": self.agents.sweep()? })),
            "agent.history.write" => {
                let data = bytes.ok_or_else(|| HostError::bad_argument("agent.history.write needs request bytes"))?;
                self.agents.history_write(str_arg(args, "id")?, str_arg(args, "name")?, data)?;
                null()
            }
            "agent.history.read" => Ok((Value::Null, Some(self.agents.history_read(str_arg(args, "id")?, str_arg(args, "name")?)?))),
            "agent.history.list" => json(self.agents.history_list()?),
            "agent.history.delete" => {
                self.agents.history_delete(str_arg(args, "id")?)?;
                null()
            }
            // Link previews (ADR-0020): the host fetches, under its own address and size rules; the webview gets text.
            "link.preview" => json(self.links.preview(str_arg(args, "url")?)?),
            "link.preview.clear" => {
                self.links.clear()?;
                null()
            }
            // Opens a web link in the system browser (the webview has no opener permission).
            "link.open" => {
                let url = links::openable(str_arg(args, "url")?)?;
                self.config.browser.open(url.as_str())?;
                null()
            }
            // The update notice (ADR-0022): the host asks `latest.json`; the webview gets a verdict, never a page.
            "update.check" => {
                let answer = self.updates.check(bool_arg(args, "force")?);
                // The signed model list goes with a real check (same schedule, same privacy), only when OCR is installed.
                if matches!(answer["state"].as_str(), Some("current" | "available")) && self.modules.wants_list() {
                    let modules = self.modules.clone();
                    std::thread::spawn(move || modules.refresh());
                }
                json(answer)
            }
            "update.settings" => json(self.updates.settings(args)?),
            // In-app updates (ADR-0034): only after the person clicked Update; progress comes as `update.progress`.
            "update.install" => json(self.updates.install()?),
            "update.cancel" => json(self.updates.cancel()),
            "update.status" => json(self.update_status(bool_arg(args, "reopen")?)),
            "update.restart" => json(self.update_restart(args)?),
            // The OCR module (ADR-0055): downloads only after Download; progress comes as `module.progress`.
            // `module` picks the card: OCR (the default) or meaning search; each has its own status and job.
            "module.status" => {
                if bool_arg(args, "refresh")? {
                    self.modules.refresh();
                }
                json(if modules_meaning(args)? { self.modules.meaning_status() } else { self.modules.status() })
            }
            "module.install" => json(if modules_meaning(args)? { self.modules.install_meaning()? } else { self.modules.install(modules_model(args)?)? }),
            "module.cancel" => json(if modules_meaning(args)? { self.modules.cancel_meaning() } else { self.modules.cancel() }),
            "module.remove" => json(if modules_meaning(args)? { self.modules.remove_meaning()? } else { self.modules.remove(modules_model(args)?)? }),
            // Undo of an OCR model's Remove, for a short time after it (meaning search has no Undo).
            "module.restore" => json(self.modules.restore(modules_model(args)?)?),
            "module.settings" => json(if modules_meaning(args)? { self.modules.meaning_settings(args)? } else { self.modules.settings(args)? }),
            // The bytes are the image or PDF; they go to the program on stdin and nowhere else. Pages: `ocr.progress`.
            "ocr.read" => {
                let data = bytes.ok_or_else(|| HostError::bad_argument("ocr.read needs request bytes"))?;
                json(self.modules.read_as(owner, args, data)?)
            }
            "ocr.cancel" => {
                self.modules.cancel_read(owner);
                null()
            }
            // Meaning search in recall (spec 2026-12-07 part 5): null whenever it cannot help, never an error but for
            // bad arguments, so recall falls back to words. Memory text goes to the program on stdin and nowhere else.
            "meaning.status" => json(self.modules.meaning_thresholds().map_or(Value::Null, |(_, t)| json!(t))),
            "meaning.similar" => json(self.meaning_similar(args)?),
            "meaning.fill" => {
                self.meaning_fill(args)?;
                null()
            }
            // Meaning search over all notes (spec part 6): a switch per Private Space, and the pages closest in meaning.
            "meaning.scope.get" => {
                let entry = self.vault(args)?;
                let building = page_meaning::building_progress(&self.meaning_env(), &entry.root).map(|(done, total)| json!({ "done": done, "total": total }));
                json(json!({ "scope": page_meaning::load_scope(&entry.index_db).as_str(), "building": building }))
            }
            "meaning.scope.set" => {
                let entry = self.vault(args)?;
                let scope =
                    page_meaning::Scope::parse(str_arg(args, "scope")?).ok_or_else(|| HostError::bad_argument("scope must be \"memories\" or \"all\""))?;
                page_meaning::set_scope(&self.meaning_env(), &entry, str_arg(args, "vault")?, scope)?;
                json(json!(scope.as_str()))
            }
            "meaning.pages" => {
                let limit = args
                    .get("limit")
                    .and_then(Value::as_u64)
                    .filter(|n| (1..=MAX_MEANING_PAGES).contains(n))
                    .ok_or_else(|| HostError::bad_argument("limit must be 1 to 50"))?;
                json(page_meaning::pages(&self.meaning_env(), &*self.vault(args)?, str_arg(args, "query")?, limit as usize)?)
            }
            // Connected apps (ADR-0021): the switch, the shared Private Spaces and each app's Allow or Deny, set by the
            // user in a window; `mcp.answer` is a window's answer to an app's request (`mcp.request` event).
            "mcp.settings" => json(self.mcp.settings()),
            "mcp.configure" => {
                let mut opened = self.recent();
                opened.extend(self.open_roots().iter().map(|r| r.to_string_lossy().into_owned()));
                json(self.mcp.configure(args, &opened)?)
            }
            "mcp.decide" => {
                let allow = match args.get("allow") {
                    Some(Value::Bool(b)) => *b,
                    _ => return Err(HostError::bad_argument("allow must be a boolean")),
                };
                json(self.mcp.decide(str_arg(args, "app")?, allow)?)
            }
            "mcp.forget" => json(self.mcp.forget(str_arg(args, "app")?)?),
            // Proposed changes (ADR-0048): the per-app switch, the list, one with its text, and a window's report that it
            // applied one (compare-and-swap, in its Vault), the user declined it, or the page had changed.
            "mcp.mayPropose" => {
                let allow = match args.get("allow") {
                    Some(Value::Bool(b)) => *b,
                    _ => return Err(HostError::bad_argument("allow must be a boolean")),
                };
                let without_review = match args.get("withoutReview") {
                    None | Some(Value::Null) => false,
                    Some(Value::Bool(b)) => *b,
                    _ => return Err(HostError::bad_argument("withoutReview must be a boolean")),
                };
                json(self.mcp.may_propose(str_arg(args, "app")?, allow, without_review)?)
            }
            // Agents' memory (ADR-0052): the per-app "Save memories without asking", and a window's answer naming the
            // memory folder of a Private Space it has open.
            "mcp.mayRemember" => {
                let allow = match args.get("allow") {
                    Some(Value::Bool(b)) => *b,
                    _ => return Err(HostError::bad_argument("allow must be a boolean")),
                };
                json(self.mcp.may_remember(str_arg(args, "app")?, allow)?)
            }
            "mcp.memoryFolder" => json(self.mcp.memory_folder(owner, str_arg(args, "root")?, str_arg(args, "folder")?)?),
            "mcp.memoryHistory" => {
                let id = match args.get("id") {
                    None | Some(Value::Null) => None,
                    Some(Value::String(id)) => Some(id.as_str()),
                    _ => return Err(HostError::bad_argument("id must be a memory change's id")),
                };
                json(self.mcp.memory_history(owner, id)?)
            }
            "mcp.skillLinks" => {
                let on = match args.get("on") {
                    None | Some(Value::Null) => None,
                    Some(Value::Bool(b)) => Some(*b),
                    _ => return Err(HostError::bad_argument("on must be a boolean")),
                };
                json(self.mcp.skill_links(owner, str_arg(args, "root")?, on, self.home.as_deref())?)
            }
            "mcp.install" if matches!(args.get("instructions"), Some(Value::Bool(true))) => {
                json(self.mcp.instruct(str_arg(args, "app")?, self.home.as_deref())?)
            }
            "mcp.install" => {
                let replace = matches!(args.get("replace"), Some(Value::Bool(true)));
                let claude = |a: &[String]| self.agents.run_once("claude", a);
                json(self.mcp.install(str_arg(args, "app")?, replace, self.home.as_deref(), &claude)?)
            }
            "mcp.disconnect" => {
                let claude = |a: &[String]| self.agents.run_once("claude", a);
                json(self.mcp.disconnect(str_arg(args, "app")?, self.home.as_deref(), &claude)?)
            }
            "mcp.setupStatus" => json(self.mcp.setup_status(self.home.as_deref())?),
            // The file Thoth left alone because the user changed it: named by app and part, never by a path.
            "mcp.revealSetup" => {
                let file = self.mcp.setup_file(str_arg(args, "app")?, str_arg(args, "what")?, self.home.as_deref())?;
                self.config.file_manager.reveal(file.parent().unwrap_or(&file), Some(&file))?;
                null()
            }
            "mcp.spaceLabel" => json(self.mcp.space_label(owner, str_arg(args, "root")?)?),
            // "Use Thoth from the terminal" (ADR-0064): `thoth` on the user's PATH, or off it, and what changed.
            "mcp.terminal" => {
                let on = match args.get("on") {
                    None | Some(Value::Null) => None,
                    Some(Value::Bool(b)) => Some(*b),
                    _ => return Err(HostError::bad_argument("on must be a boolean")),
                };
                json(self.mcp.terminal(on, self.home.as_deref())?)
            }
            "mcp.proposals" => json(self.mcp.proposals()),
            "mcp.proposal" => json(self.mcp.proposal(str_arg(args, "id")?)?),
            "mcp.settle" => json(self.mcp.settle(owner, str_arg(args, "id")?, str_arg(args, "status")?)?),
            "mcp.answer" => {
                self.mcp.answer(owner, str_arg(args, "id")?, args)?;
                null()
            }
            "mcp.log" => json(self.mcp.log()),
            // Problem reports (ADR-0040): the webview's errors into the local log, and the redacted log back.
            "diag.report" => {
                self.report(args)?;
                null()
            }
            "diag.collect" => {
                let log = self.log_dir.as_deref().map_or_else(Vec::new, |d| diagnostics::tail(d, diagnostics::TAIL_LINES, diagnostics::TAIL_BYTES));
                json(json!({ "version": self.version, "os": std::env::consts::OS, "arch": std::env::consts::ARCH, "log": log }))
            }
            // The local log's switch (Settings): off stops the log and deletes what it holds.
            "diag.settings" => {
                match args.get("enabled") {
                    None | Some(Value::Null) => {}
                    Some(Value::Bool(on)) => diagnostics::set_switch(*on, self.config.data_dir.as_deref(), self.log_dir.as_deref()),
                    Some(_) => return Err(HostError::bad_argument("enabled must be a boolean")),
                }
                json(json!({ "enabled": diagnostics::log_enabled() }))
            }
            // Page history (ADR-0059): read by the window that has the Space open; written by the host only.
            "history.list" => {
                let entry = self.vault(args)?;
                let Some(history) = self.history(&entry) else { return json(json!({ "page": null, "tooLarge": false, "versions": [] })) };
                let (page, too_large, versions) = match (args.get("path"), args.get("page")) {
                    (Some(Value::String(path)), None) => history.store().list(path)?,
                    (None, Some(page)) => history.store().list_page(page.as_i64().ok_or_else(|| HostError::bad_argument("page must be a page id"))?)?,
                    _ => return Err(HostError::bad_argument("history.list takes a path or a page")),
                };
                json(json!({ "page": page, "tooLarge": too_large, "versions": versions }))
            }
            "history.read" => {
                let entry = self.vault(args)?;
                let version = args.get("version").and_then(Value::as_i64).ok_or_else(|| HostError::bad_argument("version must be a version id"))?;
                let history = self.history(&entry).ok_or_else(|| HostError::new("ENOENT", "There is no such version"))?;
                Ok((Value::Null, Some(history.store().read(version)?)))
            }
            "history.deleted" => {
                let entry = self.vault(args)?;
                json(match self.history(&entry) {
                    Some(history) => json!(history.store().deleted_pages(history::MAX_DELETED_LISTED)?),
                    None => json!([]),
                })
            }
            "history.status" => {
                let entry = self.vault(args)?;
                json(match self.history(&entry) {
                    Some(history) => {
                        let mut status = history.store().status()?;
                        status["off"] = json!(false);
                        status["baseline"] = history.progress().map_or(Value::Null, |(done, total)| json!({ "done": done, "total": total }));
                        status
                    }
                    None => json!({ "off": true, "bytes": 0, "pages": 0, "versions": 0, "capped": false, "baseline": null, "brokenAt": null }),
                })
            }
            "history.clear" => {
                let entry = self.vault(args)?;
                if let Some(history) = self.history(&entry) {
                    history.store().clear()?;
                }
                null()
            }
            // Backups (ADR-0059): the folder is picked in the host's own dialog, so the window never names a path.
            "backup.status" => json(self.with_backup(&*self.vault(args)?, |t| Ok(self.backups.status(t)))?),
            "backup.choose" => {
                let entry = self.vault(args)?;
                let Some(picked) = self.config.picker.pick_source(true) else { return null() };
                json(self.with_backup(&entry, |t| self.backups.choose(t, &picked))?)
            }
            "backup.stop" => json(self.with_backup(&*self.vault(args)?, |t| self.backups.stop(t))?),
            "backup.resume" => json(self.with_backup(&*self.vault(args)?, |t| self.backups.resume(t))?),
            "backup.run" => {
                let auto = bool_arg(args, "auto")?;
                json(self.with_backup(&*self.vault(args)?, |t| self.backups.run(t, auto, history::sweep::now_ms()))?)
            }
            "backup.reveal" => {
                let folder = self.with_backup(&*self.vault(args)?, |t| Ok(backup::load(t.dir).folder))?;
                let folder = folder.ok_or_else(|| HostError::bad_argument("Backups are off"))?;
                self.config.file_manager.reveal(Path::new(&folder), None)?;
                null()
            }
            "backup.restore" => {
                let entry = self.vault(args)?;
                json(self.restore_backup(&entry)?)
            }
            _ => Err(HostError::bad_argument(format!("Unknown command {command:?}"))),
        }
    }

    // ------------------------------------------------------------- vaults

    fn pick_vault(&self) -> Value {
        let Some(picked) = self.config.picker.pick_vault() else { return Value::Null };
        let Ok(root) = canonicalize_path(&picked) else { return Value::Null };
        let shown = root.to_string_lossy().into_owned();
        self.state().picked_vaults.insert(root);
        Value::String(shown)
    }

    fn vault_allowed(&self, root: &Path) -> bool {
        self.state().picked_vaults.contains(root) || self.allow_roots.iter().any(|r| root.starts_with(r)) || self.recent().iter().any(|r| Path::new(r) == root)
    }

    /// What a picked folder already holds, before it is opened (ADR-0051 rule 4): a Markdown file (looked for in the
    /// folders the index walks, at most `INSPECT_DIRS` of them), Obsidian's settings, Thoth's own folder. Reads only.
    fn inspect_folder(&self, raw: &str) -> HostResult<Value> {
        const INSPECT_DIRS: usize = 2000;
        const SKIPPED: [&str; 5] = [".thoth", ".obsidian", ".git", ".trash", "node_modules"];
        let root = canonical(raw)?;
        if !self.vault_allowed(&root) {
            return Err(HostError::not_allowed(format!("{raw} was not picked by the user")));
        }
        check_root_policy(&root, self.home.as_deref(), self.config.data_dir.as_deref())?;
        let fs = VaultFs::new(open_root_dir(&root)?, true);
        let entries = |dir: &str| -> Vec<(String, String)> {
            let listed = fs.list(dir).unwrap_or(Value::Null);
            let rows = listed.as_array().map(Vec::as_slice).unwrap_or_default();
            rows.iter().filter_map(|e| Some((e.get("name")?.as_str()?.to_owned(), e.get("kind")?.as_str()?.to_owned()))).collect()
        };
        let top = entries("");
        let has_dir = |wanted: &str| top.iter().any(|(name, kind)| kind == "directory" && name.to_lowercase() == wanted);
        let mut markdown = false;
        let mut queue = std::collections::VecDeque::from([String::new()]);
        let mut walked = 0;
        'walk: while let Some(dir) = queue.pop_front() {
            walked += 1;
            if walked > INSPECT_DIRS {
                break;
            }
            for (name, kind) in if dir.is_empty() { top.clone() } else { entries(&dir) } {
                let lower = name.to_lowercase();
                if kind == "file" && (lower.ends_with(".md") || lower.ends_with(".markdown")) {
                    markdown = true;
                    break 'walk;
                }
                if kind == "directory" && !SKIPPED.contains(&lower.as_str()) {
                    queue.push_back(if dir.is_empty() { name } else { format!("{dir}/{name}") });
                }
            }
        }
        Ok(json!({ "markdown": markdown, "obsidian": has_dir(".obsidian"), "thoth": has_dir(".thoth") }))
    }

    fn open_vault(&self, owner: &str, raw: &str) -> HostResult<Value> {
        let root = canonical(raw)?;
        if !self.vault_allowed(&root) {
            return Err(HostError::not_allowed(format!("{raw} was not picked by the user")));
        }
        check_root_policy(&root, self.home.as_deref(), self.config.data_dir.as_deref())?;
        if self.state().vaults.len() >= MAX_OPEN_VAULTS {
            return Err(HostError::bad_argument("Too many open vaults"));
        }
        let fd = open_root_dir(&root)?;
        let fs = VaultFs::new(fd, self.config.disable_hardlink);
        fs.mkdirp(".thoth")?;
        // The index lives in the app's data folder (ADR-0046). The folders on the way are checked by `index_home`;
        // SQLITE_OPEN_NOFOLLOW refuses a link anywhere in the path (on Windows, where SQLite ignores that flag,
        // `index_home` checks the database files too).
        let index_db = self.index_database(&root)?;
        #[cfg(windows)]
        let db = win::paths::for_win32(&index_db);
        #[cfg(not(windows))]
        let db = index_db.clone();
        // The first handle on this folder in this app deletes the index an older Thoth left in `.thoth/`. A later one
        // finds it gone (or one an older Thoth made since, which the next first open deletes).
        if !self.state().vaults.values().any(|v| v.root == root) {
            drop_old_index(&fs, &root);
        }
        let sql = Sql::open(&db)?;
        let network = network::on_network(&root);
        let label = root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let handle = handles::new_handle("vault")?;
        let shown = root.to_string_lossy().into_owned();
        let entry = Arc::new(VaultEntry {
            owner: owner.to_owned(),
            root: root.clone(),
            fs,
            sql: Mutex::new(sql),
            watcher: Mutex::new(None),
            history: std::sync::OnceLock::new(),
            index_db,
        });
        // Another window has this folder open: it ran recovery, and what is in `.thoth/tmp` may be its work in flight.
        // A handle this owner opened before (its page reloaded) is not another window.
        let shared = {
            let mut state = self.state();
            let shared = state.vaults.values().any(|v| v.root == root && v.owner != owner);
            state.vaults.insert(handle.clone(), entry);
            shared
        };
        self.remember(&shown);
        Ok(json!({ "vault": handle, "root": shown, "label": label, "shared": shared, "network": network }))
    }

    /// `root`'s index database: in the data folder, or this host's own temporary folder when it has none or the data
    /// folder cannot hold it (read-only, full, not a folder). The index is a cache, so that does not stop the Private
    /// Space from opening. A link on the way is still refused, never worked around.
    fn index_database(&self, root: &Path) -> HostResult<PathBuf> {
        if let Some(data) = &self.config.data_dir {
            match index_home::canonical_base(data).and_then(|base| index_home::database(&base, root)) {
                Ok(db) => return Ok(db),
                Err(e) if e.code == "UNAVAILABLE" || e.code == "SQLITE_ERROR" => return Err(e),
                // The code only: the message has the data folder's path in it.
                Err(e) => log::warn!("The search index is kept in a temporary folder: the data folder cannot hold it ({})", e.code),
            }
        }
        let scratch = match self.scratch_indexes.get() {
            Some(dir) => dir,
            None => {
                let dir = tempfile::Builder::new().prefix("thoth-indexes-").tempdir().map_err(|e| HostError::io(&e, "mkdir", "temporary index folder"))?;
                self.scratch_indexes.get_or_init(|| dir)
            }
        };
        index_home::database(&index_home::canonical_base(scratch.path())?, root)
    }

    /// Has an owner other than `owner` (another window) a handle open on `root`?
    fn shared_with_others(&self, root: &Path, owner: &str) -> bool {
        self.state().vaults.values().any(|v| v.root == root && v.owner != owner)
    }

    fn close_vault(&self, handle: &str) -> HostResult<()> {
        let entry = self.state().vaults.remove(handle).ok_or_else(|| HostError::bad_handle("vault"))?;
        lock(&entry.watcher).take();
        Ok(())
    }

    fn vault(&self, args: &Value) -> HostResult<Arc<VaultEntry>> {
        let handle = str_arg(args, "vault")?;
        self.state().vaults.get(handle).cloned().ok_or_else(|| HostError::bad_handle("vault"))
    }

    /// `meaning.similar { vault, query, paths }`: the query's similarity to each memory asked that has (or now gets)
    /// a vector, as `[[path, similarity], …]`, and how many were left to words; null when meaning cannot help.
    fn meaning_similar(&self, args: &Value) -> HostResult<Value> {
        let entry = self.vault(args)?;
        let query = str_arg(args, "query")?;
        let paths: Vec<&str> = args
            .get("paths")
            .and_then(Value::as_array)
            .ok_or_else(|| HostError::bad_argument("paths must be a list"))?
            .iter()
            .map(Value::as_str)
            .collect::<Option<_>>()
            .ok_or_else(|| HostError::bad_argument("paths must be strings"))?;
        if paths.len() > MAX_MEANING_PATHS {
            return Err(HostError::bad_argument("Too many paths"));
        }
        let Some((key, _)) = self.modules.meaning_thresholds() else { return Ok(Value::Null) };
        let texts = self.meaning_texts(&entry, &paths);
        let pairs: Vec<(&str, &str)> = texts.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect();
        let Some(index) = meaning::MeaningIndex::open_beside(&entry.index_db, &key) else { return Ok(Value::Null) };
        Ok(match self.meaning.searcher.similar(self.modules.embedder(), &index, query, &pairs) {
            Some(found) => json!({ "similar": found.sims.iter().map(|(p, s)| json!([p, s])).collect::<Vec<_>>(), "notYet": found.not_yet }),
            None => Value::Null,
        })
    }

    /// The memories of `paths` that can be read (at most 1 MB each), with what is embedded for each; files read before
    /// and unchanged since come from memory.
    fn meaning_texts(&self, entry: &VaultEntry, paths: &[&str]) -> Vec<(String, String)> {
        let mut cache = lock(&self.meaning.texts);
        paths
            .iter()
            .filter_map(|path| {
                let stat = entry.fs.stat(path).ok()?;
                let (size, mtime) = (stat["size"].as_u64()?, stat["mtimeMs"].as_f64().unwrap_or(0.0));
                if stat["kind"] != "file" || size > MAX_MEANING_FILE {
                    return None;
                }
                let key = (entry.root.clone(), (*path).to_owned());
                if let Some((s, m, text)) = cache.get(&key)
                    && (*s, *m) == (size, mtime)
                {
                    return Some(((*path).to_owned(), text.clone()));
                }
                let text = recall_meaning::memory_text(&String::from_utf8_lossy(&entry.fs.read(path).ok()?));
                cache.insert(key, (size, mtime, text.clone()));
                Some(((*path).to_owned(), text))
            })
            .collect()
    }

    /// `meaning.fill { vault, folder }`: embeds every memory of `folder` without a vector, on a thread of its own (the
    /// app calls it when the module is installed and when a memory changes). One fill per Private Space at a time.
    fn meaning_fill(&self, args: &Value) -> HostResult<()> {
        let entry = self.vault(args)?;
        let folder = mcp::tools::memory_folder(str_arg(args, "folder")?)?;
        start_fill(&self.meaning_env(), &entry, str_arg(args, "vault")?, &folder);
        Ok(())
    }

    /// What a background fill or build needs, cheap to clone.
    fn meaning_env(&self) -> page_meaning::Env {
        page_meaning::Env { modules: self.modules.clone(), meaning: self.meaning.clone(), events: self.config.events.clone() }
    }

    /// What the install hook does (`hook_modules`): the memories of every open Private Space are embedded at once, and
    /// the pages of those that search all their notes. Tests call it without a download.
    #[cfg(test)]
    fn meaning_installed(&self) {
        after_install(&self.meaning_env(), &self.state, &*self.mcp.folder_lookup());
    }

    /// Canonical roots of the open vaults: an agent's environment never names one.
    fn open_roots(&self) -> Vec<PathBuf> {
        self.state().vaults.values().map(|v| v.root.clone()).collect()
    }

    fn watch_start(&self, handle: &str) -> HostResult<()> {
        let entry = self.state().vaults.get(handle).cloned().ok_or_else(|| HostError::bad_handle("vault"))?;
        let mut slot = lock(&entry.watcher);
        if slot.is_some() {
            return Ok(());
        }
        let events = self.config.events.clone();
        let vault = handle.to_owned();
        let history = self.history(&entry);
        if let Some(history) = &history {
            history.start(&entry.root);
        }
        let history = history.as_ref().map(Arc::downgrade);
        let (env, space) = (self.meaning_env(), entry.clone());
        let sink: watch::ChangeSink = Arc::new(move |paths: Vec<String>, rescan| {
            if let Some(history) = history.as_ref().and_then(std::sync::Weak::upgrade) {
                history.changed(paths.clone(), rescan);
            }
            // A Space that searches all its notes by meaning embeds the pieces of the pages that changed (a build
            // does nothing when the switch is off or the module is not installed).
            let work = if rescan { page_meaning::Work::All } else { page_meaning::Work::Pages(paths.iter().cloned().collect()) };
            page_meaning::request(&env, &space, &vault, work, page_meaning::EDIT_DELAY);
            events(VAULT_CHANGED, json!({ "vault": vault, "paths": paths, "rescan": rescan }))
        });
        *slot = Some(Watcher::start(&entry.root, sink)?);
        Ok(())
    }

    /// The page history of `entry`'s Space, opened at its first use (ADR-0059). None while the window has not written
    /// the Space's `.thoth/config.json` yet (asked again later), or when history is off (no data folder, or it could not
    /// be opened: logged by its code).
    fn history(&self, entry: &VaultEntry) -> Option<Arc<History>> {
        if let Some(history) = entry.history.get() {
            return history.clone();
        }
        let config = match entry.fs.read(".thoth/config.json") {
            Ok(bytes) => Some(bytes),
            Err(e) if e.code == "ENOENT" => return None,
            Err(_) => None,
        };
        let opened = self
            .histories
            .for_root(self.config.data_dir.as_deref(), &entry.root, config.as_deref(), Some(&entry.fs), history::sweep::now_ms())
            .unwrap_or_else(|e| {
                log::warn!("Page history is off for a Private Space ({})", e.code);
                None
            });
        entry.history.get_or_init(|| opened).clone()
    }

    /// Runs `f` with what a backup of `entry`'s Space needs. Backups keep their settings next to the Space's history, so
    /// without a data folder there are none.
    fn with_backup<T>(&self, entry: &VaultEntry, f: impl FnOnce(&backup::Target) -> HostResult<T>) -> HostResult<T> {
        let history = self.history(entry).ok_or_else(|| HostError::new("UNAVAILABLE", "Backups need Thoth's own folder on this computer"))?;
        let space = entry.root.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        f(&backup::Target { dir: &history.dir, fs: &entry.fs, root: &entry.root, data: self.config.data_dir.as_deref(), space: &space, app: &self.version })
    }

    /// `backup.restore` (spec §2.5): the backup, then the folder to put it in, both from the host's own dialogs. The
    /// files go into a new folder made there, never into an open Private Space; the new folder may then be opened (it
    /// joins the picked folders and the recent list, so a new window may open on it). Null: a dialog was cancelled.
    fn restore_backup(&self, entry: &VaultEntry) -> HostResult<Value> {
        let start = self.history(entry).and_then(|h| backup::load(&h.dir).folder).map(PathBuf::from);
        let Some(zip) = self.config.picker.pick_backup(start.as_deref()) else { return Ok(Value::Null) };
        let Some(parent) = self.config.picker.pick_source(true) else { return Ok(Value::Null) };
        let parent = canonicalize_path(&parent).map_err(|e| HostError::io(&e, "open", "the folder"))?;
        if self.state().vaults.values().any(|v| paths::is_within(&parent, &v.root)) {
            return Err(HostError::new("INSIDE", "Choose a folder outside your open Private Spaces"));
        }
        let restored = backup::restore::restore(&zip, &parent, chrono::Local::now().date_naive())?;
        let shown = restored.root.to_string_lossy().into_owned();
        self.state().picked_vaults.insert(restored.root.clone());
        self.remember(&shown);
        let renamed: Vec<Value> = restored.renamed.iter().map(|(from, to)| json!({ "from": from, "to": to })).collect();
        Ok(json!({ "root": shown, "files": restored.files, "renamed": renamed }))
    }

    // ------------------------------------------------------- in-app updates (ADR-0034)

    fn reopen_path(&self) -> Option<PathBuf> {
        self.config.data_dir.as_ref().map(|d| d.join(REOPEN_FILE))
    }

    /// `update.restart`: `reopen` names the Private Space the asking window has open (one the person opened), which the
    /// new version's first window opens again.
    fn update_restart(&self, args: &Value) -> HostResult<Value> {
        let reopen = match args.get("reopen") {
            None | Some(Value::Null) => None,
            Some(Value::String(root)) if self.recent().contains(root) => Some(root.clone()),
            Some(Value::String(_)) => return Err(HostError::not_allowed("Only a Private Space that was opened can be opened again")),
            Some(_) => return Err(HostError::bad_argument("reopen must be a string")),
        };
        let answer = self.updates.restart(bool_arg(args, "evenIfRunning")?, self.agents.running())?;
        if answer["state"] == "restarting"
            && let (Some(root), Some(path)) = (reopen, self.reopen_path())
        {
            // Lost if it cannot be written: the new version then starts on the picker, as any start does.
            let _ = std::fs::write(path, json!({ "root": root }).to_string());
        }
        Ok(answer)
    }

    /// `update.status`; with `reopen`, also the Private Space to open again after an update's restart, once.
    fn update_status(&self, reopen: bool) -> Value {
        let mut status = self.updates.status();
        if reopen {
            let root = self.reopen_path().and_then(|path| {
                let text = std::fs::read_to_string(&path).ok();
                let _ = std::fs::remove_file(&path);
                let root = serde_json::from_str::<Value>(&text?).ok()?.get("root")?.as_str()?.to_owned();
                self.recent().contains(&root).then_some(root)
            });
            status["reopen"] = root.map_or(Value::Null, Value::String);
        }
        status
    }

    // ------------------------------------------------------- recent list

    fn recent_path(&self) -> Option<PathBuf> {
        self.config.data_dir.as_ref().map(|d| d.join("recent-vaults.json"))
    }

    pub fn recent(&self) -> Vec<String> {
        let Some(path) = self.recent_path() else { return Vec::new() };
        let Ok(text) = std::fs::read_to_string(path) else { return Vec::new() };
        let Ok(value) = serde_json::from_str::<Value>(&text) else { return Vec::new() };
        value
            .get("roots")
            .and_then(Value::as_array)
            .map(|a| a.iter().filter_map(|v| v.as_str().map(str::to_owned)).take(MAX_RECENT).collect())
            .unwrap_or_default()
    }

    /// Moves `root` to the front of the persisted recent list (atomic replace).
    fn remember(&self, root: &str) {
        let Some(path) = self.recent_path() else { return };
        let mut roots = self.recent();
        roots.retain(|r| r != root);
        roots.insert(0, root.to_owned());
        roots.truncate(MAX_RECENT);
        let Some(dir) = path.parent() else { return };
        if std::fs::create_dir_all(dir).is_err() {
            return;
        }
        let tmp = dir.join("recent-vaults.json.tmp");
        let body = json!({ "version": 1, "roots": roots }).to_string();
        if std::fs::write(&tmp, body).is_ok() {
            let _ = std::fs::rename(&tmp, &path);
        }
    }

    // ------------------------------------------------------------ sources

    /// A picked import source or PDF joins the allow-list for `source.open`; the page gets its path to open it with.
    fn allow_source(&self, picked: Option<PathBuf>) -> Value {
        let Some(picked) = picked else { return Value::Null };
        let Ok(location) = canonicalize_path(&picked) else { return Value::Null };
        let shown = location.to_string_lossy().into_owned();
        self.state().picked_sources.insert(location);
        Value::String(shown)
    }

    /// The image picker (ADR-0028): `{ image, name, size }` for a picked image file, or null when cancelled. The page
    /// never learns the path; `image.read` with the handle gives the bytes once.
    fn pick_image(&self) -> HostResult<Value> {
        let Some(picked) = self.config.picker.pick_image() else { return Ok(Value::Null) };
        let Ok(path) = canonicalize_path(&picked) else { return Ok(Value::Null) };
        let name = path.file_name().and_then(|n| n.to_str()).map(str::to_owned).ok_or_else(|| HostError::bad_argument("The picked file has no usable name"))?;
        let ext = path.extension().and_then(|e| e.to_str()).map(str::to_ascii_lowercase).unwrap_or_default();
        if !IMAGE_EXTENSIONS.contains(&ext.as_str()) {
            return Err(HostError::new("NOT_AN_IMAGE", "This file is not an image a page can show"));
        }
        let meta = std::fs::metadata(&path).map_err(|e| HostError::io(&e, "stat", &name))?;
        if !meta.is_file() {
            return Err(HostError::new("NOT_A_REGULAR_FILE", format!("Not a regular file: {name}")));
        }
        if meta.len() > MAX_IMAGE_BYTES {
            return Err(HostError::new("TOO_LARGE", "The image is larger than 20 MB"));
        }
        let handle = handles::new_handle("image")?;
        let mut state = self.state();
        // Picks that were never read (a page closed meanwhile) do not pile up.
        if state.picked_images.len() >= MAX_PICKED_IMAGES {
            state.picked_images.clear();
        }
        state.picked_images.insert(handle.clone(), path);
        Ok(json!({ "image": handle, "name": name, "size": meta.len() }))
    }

    /// Downloading a page as Markdown: the person picks where in a "Save as" dialog, and only that file is written (the
    /// webview names no path). `name` is a suggestion; it is cleaned to one `.md` file name. True when saved, false
    /// when cancelled.
    fn save_file(&self, name: &str, data: &[u8]) -> HostResult<bool> {
        if data.len() > vault_fs::MAX_FILE_BYTES {
            return Err(HostError::new("TOO_LARGE", "The file is too large"));
        }
        let Some(path) = self.config.picker.pick_save(&save_name(name)) else { return Ok(false) };
        let shown = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        std::fs::write(&path, data).map_err(|e| HostError::io(&e, "write", &shown))?;
        Ok(true)
    }

    /// Share as image: the person picks a folder and each picture is written there as a new file, `<base> <i>.<ext>`, or
    /// `<base> <i> 2.<ext>` … ` 99` when the name is taken. Nothing is ever replaced, and nothing is written through a
    /// link, the folder itself included. The request bytes are the pictures one after another, cut by `sizes`. A
    /// picture that fails stops the rest; those already saved stay.
    fn save_many(&self, args: &Value, data: &[u8]) -> HostResult<Value> {
        let sizes = args.get("sizes").and_then(Value::as_array).ok_or_else(|| HostError::bad_argument("sizes must be an array"))?;
        let exts = args.get("exts").and_then(Value::as_array).ok_or_else(|| HostError::bad_argument("exts must be an array"))?;
        if sizes.is_empty() || sizes.len() > MAX_SAVE_MANY_FILES || exts.len() != sizes.len() {
            return Err(HostError::bad_argument(format!("1 to {MAX_SAVE_MANY_FILES} sizes, and one ext for each")));
        }
        if data.len() > MAX_SAVE_MANY_BYTES {
            return Err(HostError::new("TOO_LARGE", "The pictures are larger than 50 MB together"));
        }
        let mut files = Vec::with_capacity(sizes.len());
        let mut rest = data;
        for (size, ext) in sizes.iter().zip(exts) {
            let size = size.as_u64().and_then(|n| usize::try_from(n).ok()).filter(|n| *n <= rest.len());
            let size = size.ok_or_else(|| HostError::bad_argument("sizes must add up to the request bytes"))?;
            let ext = ext.as_str().filter(|e| matches!(*e, "png" | "jpg")).ok_or_else(|| HostError::bad_argument("exts must be \"png\" or \"jpg\""))?;
            let (bytes, after) = rest.split_at(size);
            files.push((ext, bytes));
            rest = after;
        }
        if !rest.is_empty() {
            return Err(HostError::bad_argument("sizes must add up to the request bytes"));
        }
        let base = save_name(str_arg(args, "base")?);
        let base = base.strip_suffix(".md").unwrap_or(&base);
        // Under 255 bytes with " 10 99.jpg" added, the longest a name gets; never split a character.
        let mut end = base.len().min(MAX_SAVE_BASE_BYTES);
        while !base.is_char_boundary(end) {
            end -= 1;
        }
        let base = base[..end].trim_end();
        let Some(picked) = self.config.picker.pick_folder() else { return Ok(json!({ "cancelled": true })) };
        // Errors name the folder, never its path: the page never learns where it is.
        let shown = picked.file_name().map_or_else(|| "folder".to_owned(), |n| n.to_string_lossy().into_owned());
        // The parent is resolved, the folder itself is opened without following a link.
        let folder = match (picked.parent(), picked.file_name()) {
            (Some(parent), Some(name)) => canonicalize_path(parent).map_err(|e| HostError::io(&e, "open", &shown))?.join(name),
            _ => picked.clone(),
        };
        let dir = open_root_dir(&folder).map_err(|e| {
            if std::fs::symlink_metadata(&folder).is_ok_and(|m| m.file_type().is_symlink()) {
                HostError::unsafe_path(&shown, "the folder is a symlink")
            } else {
                HostError::new(e.code, format!("{}: could not open '{shown}'", e.code))
            }
        })?;
        let mut saved = Vec::with_capacity(files.len());
        for (i, (ext, bytes)) in files.into_iter().enumerate() {
            for k in 1..=99 {
                let name = if k == 1 { format!("{base} {}.{ext}", i + 1) } else { format!("{base} {} {k}.{ext}", i + 1) };
                #[cfg(unix)]
                let created = vault_fs::create_new_in(&dir, &name, bytes).map_err(|e| HostError::errno(e, "save", &name));
                #[cfg(windows)]
                let created = vault_fs::create_new_in(&dir, &name, bytes).map_err(|e| HostError::win32(e.0, "save", &name));
                match created {
                    Ok(()) => {
                        saved.push(name);
                        break;
                    }
                    Err(e) if e.code == "EEXIST" && k < 99 => {}
                    Err(e) => return Err(e),
                }
            }
        }
        let handle = handles::new_handle("saved")?;
        let mut state = self.state();
        if state.saved_pictures.len() >= MAX_SAVED_PICTURES {
            state.saved_pictures.clear();
        }
        state.saved_pictures.insert(handle.clone(), (folder, saved[0].clone()));
        Ok(json!({ "saved": saved, "folder": handle }))
    }

    /// Shows the first picture of one `file.save_many` in the file manager. By handle: the webview names no path.
    fn reveal_saved(&self, handle: &str) -> HostResult<()> {
        let (folder, name) = self.state().saved_pictures.get(handle).cloned().ok_or_else(|| HostError::bad_handle("folder"))?;
        let picture = folder.join(&name);
        let meta = std::fs::symlink_metadata(&picture).map_err(|e| HostError::io(&e, "show", &name))?;
        if !meta.is_file() {
            return Err(HostError::new("NOT_A_REGULAR_FILE", format!("Not a regular file: {name}")));
        }
        self.config.file_manager.reveal(&folder, Some(&picture))
    }

    /// The bytes of a picked image; the handle is used up.
    fn read_picked_image(&self, handle: &str) -> HostResult<Vec<u8>> {
        let path = self.state().picked_images.remove(handle).ok_or_else(|| HostError::bad_handle("image"))?;
        let shown = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
        let file = std::fs::File::open(&path).map_err(|e| HostError::io(&e, "open", &shown))?;
        let meta = file.metadata().map_err(|e| HostError::io(&e, "stat", &shown))?;
        if !meta.is_file() {
            return Err(HostError::new("NOT_A_REGULAR_FILE", format!("Not a regular file: {shown}")));
        }
        let mut out = Vec::new();
        std::io::Read::read_to_end(&mut std::io::Read::take(file, MAX_IMAGE_BYTES + 1), &mut out).map_err(|e| HostError::io(&e, "read", &shown))?;
        if out.len() as u64 > MAX_IMAGE_BYTES {
            return Err(HostError::new("TOO_LARGE", "The image is larger than 20 MB"));
        }
        Ok(out)
    }

    fn open_source(&self, raw: &str) -> HostResult<Value> {
        let location = canonical(raw)?;
        let allowed = self.state().picked_sources.contains(&location) || self.allow_roots.iter().any(|r| location.starts_with(r));
        if !allowed {
            return Err(HostError::not_allowed(format!("{raw} was not picked by the user")));
        }
        let source = Source::open(&location)?;
        if source.root_kind() == "directory" {
            check_root_policy(&location, self.home.as_deref(), self.config.data_dir.as_deref())?;
        }
        let mut state = self.state();
        if state.sources.len() >= MAX_OPEN_SOURCES {
            return Err(HostError::bad_argument("Too many open import sources"));
        }
        let handle = handles::new_handle("source")?;
        let reply = json!({ "source": handle, "rootKind": source.root_kind(), "label": source.label, "location": source.location.to_string_lossy() });
        state.sources.insert(handle, Arc::new(Mutex::new(source)));
        Ok(reply)
    }

    fn source(&self, handle: &str) -> HostResult<Arc<Mutex<Source>>> {
        self.state().sources.get(handle).cloned().ok_or_else(|| HostError::bad_handle("source"))
    }

    fn add_file(&self, source: &str, file: OpenFile) -> HostResult<String> {
        let mut state = self.state();
        // The source may have been closed while the file was opening.
        if !state.sources.contains_key(source) {
            file.discard();
            return Err(HostError::bad_handle("source"));
        }
        if state.files.values().filter(|f| f.source == source).count() >= source::MAX_OPEN_FILES {
            file.discard();
            return Err(HostError::bad_argument("Too many open files for this source"));
        }
        let handle = handles::new_handle("file")?;
        state.files.insert(handle.clone(), Arc::new(FileEntry { source: source.to_owned(), file: Mutex::new(file) }));
        Ok(handle)
    }

    fn file(&self, handle: &str) -> HostResult<Arc<FileEntry>> {
        let state = self.state();
        let entry = state.files.get(handle).cloned().ok_or_else(|| HostError::bad_handle("file"))?;
        // A file handle is valid only while the source that opened it is open.
        if !state.sources.contains_key(&entry.source) {
            return Err(HostError::bad_handle("file"));
        }
        Ok(entry)
    }

    /// Idempotent, as `RandomAccessFile.close` is.
    fn close_file(&self, handle: &str) -> HostResult<()> {
        if let Some(entry) = self.state().files.remove(handle) {
            discard(entry);
        }
        Ok(())
    }

    /// Releases every file and temp file of the source. Idempotent.
    fn close_source(&self, handle: &str) -> HostResult<()> {
        let (source, files) = {
            let mut state = self.state();
            let source = state.sources.remove(handle);
            let ids: Vec<String> = state.files.iter().filter(|(_, f)| f.source == handle).map(|(id, _)| id.clone()).collect();
            let files: Vec<_> = ids.iter().filter_map(|id| state.files.remove(id)).collect();
            (source, files)
        };
        for entry in files {
            discard(entry);
        }
        // Dropping the source drops its TempDir, which deletes the private directory.
        drop(source);
        Ok(())
    }
}

impl Host {
    /// A window closed (ADR-0019): closes the vaults it opened (and their watchers) and ends the agent runs it started,
    /// deleting their working directories, as quitting does for all of them. Other windows' handles are untouched.
    pub fn release(&self, owner: &str) {
        self.detach(owner).end();
    }

    /// Gives window `owner` a token for one file the system handed over (ADR-0057); only that window can use it.
    pub fn grant_file(&self, owner: &str, path: PathBuf) -> String {
        let token = handles::new_handle("file").unwrap_or_else(|_| format!("file_{}", self.state().opened.len()));
        self.state().opened.insert(token.clone(), opened::Opened { owner: owner.to_owned(), path });
        token
    }

    /// Window `owner` is gone (closed, never on a page reload): the files it was given are given back. Not part of
    /// `release`, which the shell also runs when a page starts loading, the first load included.
    pub fn forget_files(&self, owner: &str) {
        self.state().opened.retain(|_, o| o.owner != owner);
    }

    /// The window that has `path` open on its own, if one does.
    pub fn file_owner(&self, path: &Path) -> Option<String> {
        self.state().opened.values().find(|o| o.path == path).map(|o| o.owner.clone())
    }

    /// "Open its folder as a Private Space" from file window `owner` (ADR-0057): when the folder of the file behind
    /// `token` may be a Private Space (the same rule as a picked folder), it is allowed as if picked; the folder and the
    /// file's name are returned. The window keeps its file until it closes (`forget_files`), so a Space window that
    /// cannot open leaves it working.
    pub fn promote_file(&self, owner: &str, token: &str) -> HostResult<(PathBuf, String)> {
        let path = self.opened_path(owner, &json!({ "token": token }))?;
        let (Some(folder), Some(name)) = (path.parent(), path.file_name()) else { return Err(HostError::internal("An opened file has no folder")) };
        check_root_policy(folder, self.home.as_deref(), self.config.data_dir.as_deref())?;
        self.state().picked_vaults.insert(folder.to_path_buf());
        Ok((folder.to_path_buf(), name.to_string_lossy().into_owned()))
    }

    /// The window that has the Private Space at `root` (canonical) open, `main` first.
    pub fn owner_of_root(&self, root: &str) -> Option<String> {
        let state = self.state();
        let mut owners: Vec<&str> = state.vaults.values().filter(|v| v.root.to_string_lossy() == root).map(|v| v.owner.as_str()).collect();
        owners.sort_unstable();
        owners.iter().find(|o| **o == "main").or(owners.first()).map(|o| (*o).to_owned())
    }

    /// The path behind `args.token`, for the window it was given to only.
    fn opened_path(&self, owner: &str, args: &Value) -> HostResult<PathBuf> {
        let token = str_arg(args, "token")?;
        match self.state().opened.get(token) {
            Some(o) if o.owner == owner => Ok(o.path.clone()),
            _ => Err(HostError::not_allowed("This window was not given that file")),
        }
    }

    /// The quick half of `release`, safe to call on the shell's event loop: `owner`'s vault and run handles stop
    /// working at once (and no longer count for `shared`), so a page that loads next in the same window never loses a
    /// handle it opens after this. `Detached::end` does the slow part (watchers, index connections, processes, folders).
    pub fn detach(&self, owner: &str) -> Detached {
        let vaults = {
            let mut state = self.state();
            let mine: Vec<String> = state.vaults.iter().filter(|(_, v)| v.owner == owner).map(|(h, _)| h.clone()).collect();
            mine.iter().filter_map(|h| state.vaults.remove(h)).collect()
        };
        Detached { vaults, runs: self.agents.detach(owner) }
    }

    /// The shell stopped a restart into an update (ADR-0034): a window could not save its edits, so the app stays open.
    /// The update is ready again in every window, and the Private Space named for the new version is not opened later.
    pub fn restart_stopped(&self) {
        if self.updates.restart_stopped()
            && let Some(path) = self.reopen_path()
        {
            let _ = std::fs::remove_file(path);
        }
    }

    /// "Install updates when you quit" (ADR-0063, O3): the app is quitting after every window wrote its edits. True: the
    /// shell installs the ready update now, quietly, without opening the app again.
    pub fn install_at_quit(&self) -> bool {
        self.updates.install_at_quit()
    }

    /// Closes every vault (stopping watchers) and source (deleting temp files), cancels server sign-ins, and stops
    /// every agent run (deleting its working directory), and stops listening for connected apps (ADR-0021; their
    /// settings are kept for the next start).
    /// The host stays usable.
    pub fn shutdown(&self) {
        self.modules.shutdown();
        self.mcp.stop();
        self.remote.shutdown();
        self.agents.shutdown();
        let (vaults, sources): (Vec<String>, Vec<String>) = {
            let state = self.state();
            (state.vaults.keys().cloned().collect(), state.sources.keys().cloned().collect())
        };
        for handle in vaults {
            let _ = self.close_vault(&handle);
        }
        for handle in sources {
            let _ = self.close_source(&handle);
        }
    }
}

impl Drop for Host {
    fn drop(&mut self) {
        self.shutdown();
    }
}

/// What `Host::detach` took from one window, still to be ended.
#[must_use = "watchers and agent runs go on until `end` is called"]
pub struct Detached {
    vaults: Vec<Arc<VaultEntry>>,
    runs: agent::DetachedRuns,
}

impl Detached {
    /// Stops the watchers, closes the index connections (once no call in flight still uses them) and ends the agent
    /// runs, deleting their folders. Blocks: call it off the event loop.
    pub fn end(self) {
        for entry in self.vaults {
            lock(&entry.watcher).take();
        }
        self.runs.end();
    }
}

fn discard(entry: Arc<FileEntry>) {
    match Arc::try_unwrap(entry) {
        Ok(entry) => entry.file.into_inner().unwrap_or_else(|p| p.into_inner()).discard(),
        // A read is in flight; delete the temp file's name now, the fd closes when the read finishes.
        Err(shared) => {
            if let Some(path) = &lock(&shared.file).temp_path {
                let _ = std::fs::remove_file(path);
            }
        }
    }
}

/// The user's home folder: `HOME`, or `USERPROFILE` on Windows.
#[cfg(not(windows))]
const HOME_VAR: &str = "HOME";
#[cfg(windows)]
const HOME_VAR: &str = "USERPROFILE";

/// Deletes the index an older Thoth kept in `<root>/.thoth/` (ADR-0046), unless another Thoth has it open (an older
/// version on this folder, maybe on another computer: `Sql::in_use`). It is not copied: the index rebuilds from the
/// files. An older Thoth that opens the folder later makes and fills its own again. Best effort: what cannot be
/// deleted now is tried again on the next open.
fn drop_old_index(fs: &VaultFs, root: &Path) {
    let old = root.join(".thoth").join(index_home::FILE);
    // On Windows SQLite would follow a link, so a linked old index is never opened, only removed.
    #[cfg(windows)]
    let (linked, old) = (fs.refuse_linked_index().is_err(), win::paths::for_win32(&old));
    #[cfg(not(windows))]
    let linked = false;
    if !linked && Sql::in_use(&old) {
        return;
    }
    if let Err(e) = fs.remove_old_index() {
        log::warn!("The old index in .thoth/ was not deleted: {}", e.message);
    }
}

/// Opens a canonical root directory. On macOS `O_NOFOLLOW_ANY` refuses a symlink in any component,
/// so a component swapped for a symlink after canonicalization cannot redirect the vault.
#[cfg(unix)]
pub(crate) fn open_root_dir(root: &Path) -> HostResult<std::os::fd::OwnedFd> {
    rustix::fs::openat(rustix::fs::CWD, root, no_symlinks(at::DIR_FLAGS), Mode::empty()).map_err(|e| HostError::errno(e, "open", &root.to_string_lossy()))
}

/// Opens a canonical root directory on Windows: refused if it is a reparse point or if its final path is not
/// `root` (a component swapped for a junction after canonicalization), see `win::open_root`.
#[cfg(windows)]
pub(crate) fn open_root_dir(root: &Path) -> HostResult<std::os::windows::io::OwnedHandle> {
    win::open_root(root)
}

/// Adds "refuse symlinks": every component on macOS (`O_NOFOLLOW_ANY`), the final one elsewhere.
#[cfg(unix)]
pub(crate) fn no_symlinks(flags: OFlags) -> OFlags {
    #[cfg(target_os = "macos")]
    {
        // macOS rejects O_NOFOLLOW together with O_NOFOLLOW_ANY (EINVAL); the latter covers the final component too.
        (flags - OFlags::NOFOLLOW) | OFlags::NOFOLLOW_ANY
    }
    #[cfg(not(target_os = "macos"))]
    {
        flags | OFlags::NOFOLLOW
    }
}

/// The SHA-256 of `bytes` as lowercase hex, the form `@thoth/domain`'s `sha256Hex` writes.
fn hex_digest(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Embeds the memories of `folder` in `entry`'s Space that have no vector, on a thread of its own, one at a time per Space.
fn start_fill(env: &page_meaning::Env, entry: &Arc<VaultEntry>, handle: &str, folder: &str) {
    let Some((key, _)) = env.modules.meaning_thresholds() else { return };
    let Some(index) = meaning::MeaningIndex::open_beside(&entry.index_db, &key) else { return };
    if !lock(&env.meaning.filling).insert(entry.root.clone()) {
        return;
    }
    let (env, entry, handle, folder) = (env.clone(), entry.clone(), handle.to_owned(), folder.to_owned());
    std::thread::spawn(move || {
        let texts = mcp::closed::meaning_texts(&entry.fs, &folder);
        let rows: Vec<(String, String)> = texts.iter().map(|(p, t)| (recall_meaning::row_key(p), t.clone())).collect();
        let mut last = std::time::Instant::now() - std::time::Duration::from_secs(1);
        let mut report = |done: usize, total: usize| {
            if done == total || last.elapsed() >= std::time::Duration::from_millis(250) {
                last = std::time::Instant::now();
                (env.events)(MEANING_FILL_EVENT, json!({ "vault": handle, "done": done, "total": total }));
            }
        };
        let done = env.meaning.searcher.fill_rows(env.modules.embedder(), &index, &rows, &AtomicBool::new(false), &mut report);
        if let Some(code) = done.failed {
            (env.events)(MEANING_FILL_EVENT, json!({ "vault": handle, "done": done.stored, "total": done.total, "failed": code }));
        }
        lock(&env.meaning.filling).remove(&entry.root);
    });
}

/// The module has just been installed: for each open Private Space (once per folder), the memory fill starts at once,
/// and the page build too when the Space searches all its notes.
fn after_install(env: &page_meaning::Env, state: &Mutex<State>, folders: &dyn Fn(&str) -> Option<String>) {
    let spaces: Vec<(String, Arc<VaultEntry>)> = lock(state).vaults.iter().map(|(h, e)| (h.clone(), e.clone())).collect();
    let mut seen = HashSet::new();
    for (handle, entry) in spaces {
        if !seen.insert(entry.root.clone()) {
            continue;
        }
        if let Some(folder) = folders(&entry.root.to_string_lossy()) {
            start_fill(env, &entry, &handle, &folder);
        }
        page_meaning::request(env, &entry, &handle, page_meaning::Work::All, std::time::Duration::ZERO);
    }
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// The absolute path of `raw` in the vault, for the file manager: a vault-relative path (no `..`, no absolute path, no
/// backslash), not in `.thoth/`, that names an existing file or folder. The confined file layer looks it up (`openat`
/// on Unix, the NT layer on Windows), so a symlinked folder on the way or a symlink at the end is refused.
fn revealable(entry: &VaultEntry, raw: &str) -> HostResult<PathBuf> {
    let segments = paths::vault_segments(raw, false)?;
    if segments.first().is_some_and(|first| paths::is_reserved_first_segment(first)) {
        return Err(HostError::not_allowed(format!("{raw} is managed by Thoth and is not shown")));
    }
    match entry.fs.stat(raw)?.get("kind").and_then(Value::as_str) {
        Some("file" | "directory") => Ok(segments.iter().fold(entry.root.clone(), |path, segment| path.join(segment))),
        Some("symlink") => Err(HostError::unsafe_path(raw, "symlink")),
        Some(_) => Err(HostError::not_allowed(format!("{raw} is not a file or folder"))),
        None => Err(HostError::new("ENOENT", format!("ENOENT: no such file or directory, reveal '{raw}'"))),
    }
}

/// A file name for the "Save as" dialog: no folder separators or characters a system refuses, at most 120 characters,
/// ending in `.md`; "Untitled.md" when nothing is left.
fn save_name(name: &str) -> String {
    let cleaned: String = name.chars().map(|c| if c.is_control() || "/\\:*?\"<>|".contains(c) { ' ' } else { c }).collect();
    let stem = cleaned.trim().trim_end_matches(".md").trim().trim_matches('.').trim();
    let stem: String = stem.chars().take(120).collect();
    format!("{}.md", if stem.is_empty() { "Untitled" } else { stem.trim_end() })
}

/// Most paths in one `fs.readMany`, and most bytes it returns (base64 in JSON): a caller sends more in several calls.
const MAX_READ_MANY: usize = 256;
const MAX_READ_MANY_BYTES: usize = 32 * 1024 * 1024;

/// `fs.readMany`: each file as `fs.read` reads it, base64, or null when it cannot be read (gone, a folder, a link). One
/// round trip for many small files (a memory folder's 500 files took 500 calls). Too many bytes is `TOO_LARGE`.
fn read_many(fs: &vault_fs::VaultFs, args: &Value) -> HostResult<Value> {
    use base64::Engine;
    let paths = args.get("paths").and_then(Value::as_array).ok_or_else(|| HostError::bad_argument("paths must be an array"))?;
    if paths.len() > MAX_READ_MANY {
        return Err(HostError::bad_argument(format!("At most {MAX_READ_MANY} paths in one call")));
    }
    let mut total = 0usize;
    let mut out = Vec::with_capacity(paths.len());
    for path in paths {
        let path = path.as_str().ok_or_else(|| HostError::bad_argument("paths must be strings"))?;
        out.push(match fs.read(path) {
            Ok(bytes) => {
                total += bytes.len();
                if total > MAX_READ_MANY_BYTES {
                    return Err(HostError::new("TOO_LARGE", "Too many bytes for one call: read fewer files at once"));
                }
                Value::String(base64::engine::general_purpose::STANDARD.encode(bytes))
            }
            Err(_) => Value::Null,
        });
    }
    Ok(Value::Array(out))
}

/// `by` of `fs.rename` and `vault.trash` (ADR-0059): who is writing, "you" when missing. The kinds only the host can
/// know are refused, and an app's name is cleaned as Connected apps clean it.
fn writer_arg(args: &Value) -> HostResult<Writer> {
    let writer = match args.get("by") {
        None | Some(Value::Null) => return Ok(Writer::You),
        Some(v) => serde_json::from_value::<Writer>(v.clone()).map_err(|_| HostError::bad_argument("by must be a writer"))?,
    };
    match writer {
        Writer::Outside { .. } | Writer::First | Writer::BeforeUndo => Err(HostError::bad_argument("by cannot name a change only the host sees")),
        Writer::App { app, via } => Ok(Writer::App { app: mcp::app_name(&app).ok_or_else(|| HostError::bad_argument("by.app must be a name"))?, via }),
        other => Ok(other),
    }
}

fn str_arg<'a>(args: &'a Value, key: &str) -> HostResult<&'a str> {
    args.get(key).and_then(Value::as_str).ok_or_else(|| HostError::bad_argument(format!("{key} must be a string")))
}

/// Whether a `module.*` call is for meaning search (`module: "meaning"`) rather than OCR (absent or `"ocr"`).
fn modules_meaning(args: &Value) -> HostResult<bool> {
    match args.get("module").and_then(Value::as_str) {
        None | Some("ocr") => Ok(false),
        Some("meaning") => Ok(true),
        _ => Err(HostError::bad_argument("module must be \"ocr\" or \"meaning\"")),
    }
}

fn modules_model(args: &Value) -> HostResult<modules::catalog::ModelId> {
    args.get("model")
        .and_then(Value::as_str)
        .and_then(modules::catalog::ModelId::parse)
        .ok_or_else(|| HostError::bad_argument("model must be \"fast\" or \"second\""))
}

fn bool_arg(args: &Value, key: &str) -> HostResult<bool> {
    match args.get(key) {
        None | Some(Value::Null) => Ok(false),
        Some(Value::Bool(b)) => Ok(*b),
        _ => Err(HostError::bad_argument(format!("{key} must be a boolean"))),
    }
}

/// A non-negative safe integer (≤ 2^53 - 1).
fn u64_arg(args: &Value, key: &str) -> HostResult<u64> {
    args.get(key)
        .and_then(Value::as_u64)
        .filter(|n| *n < (1u64 << 53))
        .ok_or_else(|| HostError::bad_argument(format!("{key} must be a non-negative safe integer")))
}

#[cfg(test)]
mod save_name_tests {
    use super::save_name;

    #[test]
    fn makes_one_md_file_name() {
        assert_eq!(save_name("Plan"), "Plan.md");
        assert_eq!(save_name("Plan.md"), "Plan.md");
        assert_eq!(save_name("../a/b:c*?"), "a b c.md");
        assert_eq!(save_name("  "), "Untitled.md");
        assert_eq!(save_name("..."), "Untitled.md");
        assert_eq!(save_name(&"x".repeat(300)), format!("{}.md", "x".repeat(120)));
    }
}

#[cfg(test)]
mod save_many_tests {
    use super::*;

    /// Answers the folder dialog with `folder` (None: cancelled) and counts how often it was shown.
    struct Folder {
        folder: Mutex<Option<PathBuf>>,
        asked: AtomicUsize,
    }
    impl Picker for Folder {
        fn pick_vault(&self) -> Option<PathBuf> {
            None
        }
        fn pick_source(&self, _: bool) -> Option<PathBuf> {
            None
        }
        fn pick_folder(&self) -> Option<PathBuf> {
            self.asked.fetch_add(1, Ordering::SeqCst);
            self.folder.lock().unwrap().clone()
        }
    }
    struct Nothing;
    impl Browser for Nothing {
        fn open(&self, _: &str) -> HostResult<()> {
            Ok(())
        }
    }
    /// Records what was shown.
    #[derive(Default)]
    struct Shown(Mutex<Vec<(PathBuf, Option<PathBuf>)>>);
    impl FileManager for Shown {
        fn reveal(&self, root: &Path, entry: Option<&Path>) -> HostResult<()> {
            self.0.lock().unwrap().push((root.to_owned(), entry.map(Path::to_owned)));
            Ok(())
        }
    }

    fn saving(folder: Option<PathBuf>) -> (Host, Arc<Folder>) {
        saving_shown(folder, Arc::new(Shown::default()))
    }

    fn saving_shown(folder: Option<PathBuf>, shown: Arc<Shown>) -> (Host, Arc<Folder>) {
        let picker = Arc::new(Folder { folder: Mutex::new(folder), asked: AtomicUsize::new(0) });
        let host = Host::new(HostConfig {
            data_dir: None,
            allow_roots: vec![],
            picker: picker.clone(),
            events: Arc::new(|_, _| {}),
            disable_hardlink: false,
            secrets: Arc::new(MemorySecretStore::default()),
            browser: Arc::new(Nothing),
            file_manager: shown,
            agent_search_dirs: Some(Vec::new()),
            link_preview_loopback: false,
        });
        (host, picker)
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut names: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        names.sort();
        names
    }

    #[test]
    fn save_many_numbers_and_skips_taken_names() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("Plan 1.png"), "old").unwrap();
        let (host, _) = saving(Some(dir.path().to_owned()));
        let args = json!({ "base": "Plan", "sizes": [1, 2], "exts": ["png", "png"] });
        let saved = host.call("file.save_many", &args, Some(b"abb")).unwrap().0;
        assert_eq!(saved["saved"], json!(["Plan 1 2.png", "Plan 2.png"]));
        assert_eq!(std::fs::read(dir.path().join("Plan 1.png")).unwrap(), b"old", "never overwritten");
        assert_eq!(std::fs::read(dir.path().join("Plan 1 2.png")).unwrap(), b"a");
        assert_eq!(std::fs::read(dir.path().join("Plan 2.png")).unwrap(), b"bb");
        // A cancelled dialog writes nothing.
        let (cancelled, _) = saving(None);
        assert_eq!(cancelled.call("file.save_many", &args, Some(b"abb")).unwrap().0, json!({ "cancelled": true }));
        // The sizes must add up to the bytes, and only png and jpg are saved.
        assert_eq!(host.call("file.save_many", &args, Some(b"ab")).unwrap_err().code, "BAD_ARGUMENT");
        let gif = json!({ "base": "Plan", "sizes": [3], "exts": ["gif"] });
        assert_eq!(host.call("file.save_many", &gif, Some(b"abb")).unwrap_err().code, "BAD_ARGUMENT");
        assert_eq!(names(dir.path()), ["Plan 1 2.png", "Plan 1.png", "Plan 2.png"]);
    }

    #[test]
    fn reveal_saved_shows_the_first_picture_of_that_save_only() {
        let (one, two) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let shown = Arc::new(Shown::default());
        let (host, picker) = saving_shown(Some(one.path().to_owned()), shown.clone());
        let args = json!({ "base": "Plan", "sizes": [1, 1], "exts": ["png", "png"] });
        let first = host.call("file.save_many", &args, Some(b"ab")).unwrap().0;
        *picker.folder.lock().unwrap() = Some(two.path().to_owned());
        let second = host.call("file.save_many", &args, Some(b"ab")).unwrap().0;
        // The handle names the save, so another window's later save does not change what this one shows.
        for (reply, dir) in [(&first, one.path()), (&second, two.path())] {
            host.call("file.reveal_saved", &json!({ "folder": reply["folder"] }), None).unwrap();
            let dir = dir.canonicalize().unwrap();
            let (root, entry) = shown.0.lock().unwrap().pop().unwrap();
            assert_eq!(root.canonicalize().unwrap(), dir);
            assert_eq!(entry.unwrap().canonicalize().unwrap(), dir.join("Plan 1.png"));
        }
        // Neither the handle nor an error says where the folder is.
        assert!(!first.to_string().contains(&*one.path().file_name().unwrap().to_string_lossy()), "{first}");
        std::fs::remove_file(one.path().join("Plan 1.png")).unwrap();
        let gone = host.call("file.reveal_saved", &json!({ "folder": first["folder"] }), None).unwrap_err();
        assert!(gone.message.contains("Plan 1.png") && !gone.message.contains(&*one.path().to_string_lossy()), "{gone:?}");
        // A link that took the picture's name is not shown.
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(two.path().join("Plan 1.png"), one.path().join("Plan 1.png")).unwrap();
            let link = host.call("file.reveal_saved", &json!({ "folder": first["folder"] }), None).unwrap_err();
            assert_eq!(link.code, "NOT_A_REGULAR_FILE");
        }
        for made_up in [json!({ "folder": "saved_nope" }), json!({ "folder": one.path() }), json!({})] {
            assert!(host.call("file.reveal_saved", &made_up, None).is_err());
        }
        assert!(shown.0.lock().unwrap().is_empty());
    }

    #[cfg(unix)]
    #[test]
    fn save_many_refuses_a_symlinked_folder() {
        let dir = tempfile::tempdir().unwrap();
        let real = dir.path().join("real");
        std::fs::create_dir(&real).unwrap();
        std::os::unix::fs::symlink(&real, dir.path().join("link")).unwrap();
        let (host, _) = saving(Some(dir.path().join("link")));
        let args = json!({ "base": "Plan", "sizes": [1], "exts": ["jpg"] });
        let refused = host.call("file.save_many", &args, Some(b"a")).unwrap_err();
        assert_eq!(refused.code, "UNSAFE_PATH", "{refused:?}");
        assert!(names(&real).is_empty());
    }

    #[test]
    fn save_many_errors_name_the_folder_only() {
        let dir = tempfile::tempdir().unwrap();
        let args = json!({ "base": "Plan", "sizes": [1], "exts": ["png"] });
        // The page never learns where the folder is: an error names it, not its path.
        for picked in [dir.path().join("gone"), dir.path().join("no").join("gone")] {
            let (host, _) = saving(Some(picked));
            let refused = host.call("file.save_many", &args, Some(b"a")).unwrap_err();
            assert!(refused.message.contains("gone") && !refused.message.contains(&*dir.path().to_string_lossy()), "{refused:?}");
        }
        #[cfg(unix)]
        {
            std::fs::create_dir(dir.path().join("real")).unwrap();
            std::os::unix::fs::symlink(dir.path().join("real"), dir.path().join("link")).unwrap();
            let (host, _) = saving(Some(dir.path().join("link")));
            let refused = host.call("file.save_many", &args, Some(b"a")).unwrap_err();
            assert!(refused.message.contains("link") && !refused.message.contains(&*dir.path().to_string_lossy()), "{refused:?}");
        }
    }

    #[test]
    fn save_many_refuses_over_50_mb() {
        let dir = tempfile::tempdir().unwrap();
        let (host, picker) = saving(Some(dir.path().to_owned()));
        let half = 25 * 1024 * 1024 + 1;
        let args = json!({ "base": "Plan", "sizes": [half, half], "exts": ["png", "png"] });
        let refused = host.call("file.save_many", &args, Some(&vec![0u8; 2 * half])).unwrap_err();
        assert_eq!(refused.code, "TOO_LARGE");
        assert_eq!(picker.asked.load(Ordering::SeqCst), 0, "refused before the dialog");
        assert!(names(dir.path()).is_empty());
    }

    #[test]
    fn save_many_cleans_the_base_name() {
        let dir = tempfile::tempdir().unwrap();
        let (host, _) = saving(Some(dir.path().to_owned()));
        let base = format!("a/b: 🙂{}", "🙂".repeat(200));
        let args = json!({ "base": base, "sizes": [1], "exts": ["png"] });
        let saved = host.call("file.save_many", &args, Some(b"a")).unwrap().0;
        let name = saved["saved"][0].as_str().unwrap().to_owned();
        assert!(name.starts_with("a b  🙂") && name.ends_with("🙂 1.png"), "{name}");
        assert!(name.len() < 255 - " 10 99.jpg".len() + " 1.png".len(), "{} bytes", name.len());
        assert_eq!(names(dir.path()), [name]);
        let untitled = host.call("file.save_many", &json!({ "base": " / ", "sizes": [1], "exts": ["jpg"] }), Some(b"a")).unwrap().0;
        assert_eq!(untitled["saved"], json!(["Untitled 1.jpg"]));
    }
}

#[cfg(test)]
mod history_tests {
    use super::*;
    use history::Via;
    use std::time::{Duration, Instant};

    struct None_;
    impl Picker for None_ {
        fn pick_vault(&self) -> Option<PathBuf> {
            None
        }
        fn pick_source(&self, _: bool) -> Option<PathBuf> {
            None
        }
    }
    impl Browser for None_ {
        fn open(&self, _: &str) -> HostResult<()> {
            Ok(())
        }
    }
    impl FileManager for None_ {
        fn reveal(&self, _: &Path, _: Option<&Path>) -> HostResult<()> {
            Ok(())
        }
        fn trash(&self, _: &Path, entry: &Path) -> HostResult<()> {
            std::fs::remove_file(entry).map_err(|e| HostError::io(&e, "trash", ""))
        }
    }

    struct Space {
        _dirs: (tempfile::TempDir, tempfile::TempDir),
        root: PathBuf,
        host: Host,
        vault: String,
    }

    fn space_with(data: bool) -> Space {
        space_picking(data, Arc::new(None_))
    }

    fn space_picking(data: bool, picker: Arc<dyn Picker>) -> Space {
        let base = tempfile::tempdir().unwrap();
        let data_dir = tempfile::tempdir().unwrap();
        let root = base.path().canonicalize().unwrap().join("Notes");
        std::fs::create_dir_all(root.join(".thoth/tmp")).unwrap();
        std::fs::write(root.join(".thoth/config.json"), r#"{"configVersion":1,"vaultId":"01TEST"}"#).unwrap();
        let host = Host::new(HostConfig {
            data_dir: data.then(|| data_dir.path().to_owned()),
            allow_roots: vec![root.clone()],
            picker,
            events: Arc::new(|_, _| {}),
            disable_hardlink: false,
            secrets: Arc::new(MemorySecretStore::default()),
            browser: Arc::new(None_),
            file_manager: Arc::new(None_),
            agent_search_dirs: Some(Vec::new()),
            link_preview_loopback: false,
        });
        let vault = host.call("vault.open", &json!({ "root": root.to_string_lossy() }), None).unwrap().0["vault"].as_str().unwrap().to_owned();
        Space { _dirs: (base, data_dir), root, host, vault }
    }

    fn space() -> Space {
        space_with(true)
    }

    /// `meaning.*` (Phase 2, plan Task 6): null without the module; with it, the similarities of the memories asked
    /// (embedded on the spot), and a fill in the background that leaves nothing to embed.
    #[cfg(unix)]
    #[test]
    fn meaning_similar_places_the_memories_asked_and_fill_embeds_the_rest() {
        let s = space();
        let data = s._dirs.1.path().to_owned();
        let host = |modules: bool| {
            let h = Host::new(HostConfig {
                data_dir: Some(data.clone()),
                allow_roots: vec![s.root.clone()],
                picker: Arc::new(None_),
                events: Arc::new(|_, _| {}),
                disable_hardlink: false,
                secrets: Arc::new(MemorySecretStore::default()),
                browser: Arc::new(None_),
                file_manager: Arc::new(None_),
                agent_search_dirs: Some(Vec::new()),
                link_preview_loopback: false,
            });
            let h = if modules { h.with_modules(ModuleOptions::new(Some(data.join("modules").join("ocr")), "0.13.0")) } else { h };
            let vault = h.call("vault.open", &json!({ "root": s.root.to_string_lossy() }), None).unwrap().0["vault"].as_str().unwrap().to_owned();
            (h, vault)
        };
        std::fs::create_dir_all(s.root.join("Memory")).unwrap();
        std::fs::write(s.root.join("Memory/fonts.md"), "---\ntitle: Fonts\n---\nHeadings use Inter.\n").unwrap();
        std::fs::write(s.root.join("Memory/release.md"), "Run pnpm release.\n").unwrap();
        let ask = json!({ "query": "which typeface", "paths": ["Memory/fonts.md", "Memory/release.md", "Memory/gone.md"] });

        let (h, vault) = host(true);
        let with = |v: &Value| {
            let mut v = v.clone();
            v["vault"] = json!(vault);
            v
        };
        assert_eq!(h.call("meaning.status", &json!({}), None).unwrap().0, Value::Null, "not installed");
        assert_eq!(h.call("meaning.similar", &with(&ask), None).unwrap().0, Value::Null);
        assert_eq!(h.call("meaning.similar", &with(&json!({ "query": "x", "paths": [1] })), None).unwrap_err().code, "BAD_ARGUMENT");

        crate::recall_meaning::fake::install(&data, crate::recall_meaning::fake::BY_WORD);
        assert_eq!(h.call("meaning.status", &json!({}), None).unwrap().0, json!({ "floor": 0.3, "sure": 0.56, "k": 60.0 }));
        let got = h.call("meaning.similar", &with(&ask), None).unwrap().0;
        assert_eq!(got, json!({ "similar": [["Memory/fonts.md", 1.0], ["Memory/release.md", 0.0]], "notYet": 0 }));

        // A new memory is placed by the fill, off the caller's thread.
        std::fs::write(s.root.join("Memory/type.md"), "Body type is Source Serif, a typeface.\n").unwrap();
        assert_eq!(h.call("meaning.fill", &with(&json!({ "folder": "Memory" })), None).unwrap().0, Value::Null);
        let key = meaning::ModelKey { id: "voyage-4-nano".into(), version: "q4-1".into() };
        let index = meaning::MeaningIndex::open_beside(&h.state().vaults[&vault].index_db, &key).unwrap();
        let row = || (recall_meaning::row_key("Memory/type.md"), recall_meaning::text_hash("Body type is Source Serif, a typeface."));
        let started = std::time::Instant::now();
        while index.get(&[row()]).unwrap().is_empty() && started.elapsed() < std::time::Duration::from_secs(10) {
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
        assert_eq!(index.get(&[row()]).unwrap().len(), 1);
        assert_eq!(h.call("meaning.fill", &with(&json!({ "folder": "../x" })), None).unwrap_err().code, "BAD_ARGUMENT");
        h.modules.embedder().stop();
    }

    /// A host on `s`'s data folder with the modules (OCR's folder) and `events` collected, and the Space open.
    #[cfg(unix)]
    fn meaning_host(s: &Space, events: Arc<Mutex<Vec<(String, Value)>>>) -> (Host, String) {
        let data = s._dirs.1.path().to_owned();
        let h = Host::new(HostConfig {
            data_dir: Some(data.clone()),
            allow_roots: vec![s.root.clone()],
            picker: Arc::new(None_),
            events: Arc::new(move |name, payload| lock(&events).push((name.to_owned(), payload))),
            disable_hardlink: false,
            secrets: Arc::new(MemorySecretStore::default()),
            browser: Arc::new(None_),
            file_manager: Arc::new(None_),
            agent_search_dirs: Some(Vec::new()),
            link_preview_loopback: false,
        })
        .with_modules(ModuleOptions::new(Some(data.join("modules").join("ocr")), "0.13.0"));
        let vault = h.call("vault.open", &json!({ "root": s.root.to_string_lossy() }), None).unwrap().0["vault"].as_str().unwrap().to_owned();
        (h, vault)
    }

    fn wait_until(what: &str, mut done: impl FnMut() -> bool) {
        let started = std::time::Instant::now();
        while !done() {
            assert!(started.elapsed() < std::time::Duration::from_secs(15), "timed out waiting for {what}");
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }

    /// Every page row of the Space's `meaning.sqlite`, sorted.
    #[cfg(unix)]
    fn page_rows(h: &Host, vault: &str) -> Vec<String> {
        let key = meaning::ModelKey { id: "voyage-4-nano".into(), version: "q4-1".into() };
        let index = meaning::MeaningIndex::open_beside(&h.state().vaults[vault].index_db, &key).unwrap();
        let mut keys = index.keys("page:").unwrap();
        keys.sort();
        keys
    }

    fn building(h: &Host) -> bool {
        !lock(&h.meaning.building).is_empty()
    }

    /// Plan Task 7: with the switch on `all`, a page about fonts is found by "typeface", once, with its best piece as the
    /// snippet; a page edit embeds only its changed pieces; a shorter or deleted page loses its rows; switching back to
    /// `memories` deletes every page row; progress is reported.
    #[cfg(unix)]
    #[test]
    fn all_notes_are_searched_by_meaning_when_the_space_says_so() {
        let s = space();
        let data = s._dirs.1.path().to_owned();
        let model = crate::recall_meaning::fake::install(&data, crate::recall_meaning::fake::BY_WORD_LOGGED);
        let events = Arc::new(Mutex::new(Vec::new()));
        let (h, vault) = meaning_host(&s, events.clone());
        let on = |extra: Value| {
            let mut v = extra;
            v["vault"] = json!(vault);
            v
        };
        let design = |intro: &str| format!("# Design\n\n{intro}\n\n## Type\n\nBody type is Source Serif, a typeface.\n");
        std::fs::write(s.root.join("Design.md"), design("Intro words only.")).unwrap();
        std::fs::write(s.root.join("Colors.md"), "# Colors\n\nWarm orange.\n").unwrap();
        let passages = || std::fs::read_to_string(model.join("passages")).unwrap_or_default().lines().map(str::to_owned).collect::<Vec<_>>();
        let ask = on(json!({ "query": "which typeface", "limit": 10 }));

        // The default is memories only: nothing is built and `meaning.pages` has nothing.
        assert_eq!(h.call("meaning.scope.get", &on(json!({})), None).unwrap().0, json!({ "scope": "memories", "building": null }));
        assert_eq!(h.call("meaning.pages", &ask, None).unwrap().0, Value::Null);
        assert_eq!(h.call("meaning.scope.set", &on(json!({ "scope": "everything" })), None).unwrap_err().code, "BAD_ARGUMENT");
        assert_eq!(h.call("meaning.pages", &on(json!({ "query": "x", "limit": 0 })), None).unwrap_err().code, "BAD_ARGUMENT");
        assert!(page_rows(&h, &vault).is_empty());

        // `all`: the first build runs in the background; Design has 2 pieces, Colors 1.
        assert_eq!(h.call("meaning.scope.set", &on(json!({ "scope": "all" })), None).unwrap().0, json!("all"));
        assert_eq!(h.call("meaning.scope.get", &on(json!({})), None).unwrap().0["scope"], json!("all"));
        wait_until("the first build", || page_rows(&h, &vault).len() == 3 && !building(&h));
        assert_eq!(page_rows(&h, &vault), ["page:Colors.md#0", "page:Design.md#0", "page:Design.md#1"]);
        assert_eq!(passages().len(), 3);
        // Each piece is embedded with its page's title.
        assert!(passages().iter().any(|p| p.starts_with("Design\\n## Type\\n\\nBody type is Source Serif")), "{:?}", passages());
        let progress: Vec<Value> = lock(&events).iter().filter(|(n, _)| n == page_meaning::BUILD_EVENT).map(|(_, p)| p.clone()).collect();
        assert_eq!(progress.last().unwrap(), &json!({ "vault": vault, "done": 3, "total": 3 }));

        // Found by meaning: once, with the best piece.
        let got = h.call("meaning.pages", &ask, None).unwrap().0;
        assert_eq!(got["hits"].as_array().unwrap().len(), 1, "{got}");
        assert_eq!(got["hits"][0]["path"], "Design.md");
        assert_eq!(got["hits"][0]["similarity"], 1.0);
        assert_eq!(got["hits"][0]["snippet"], "## Type Body type is Source Serif, a typeface.");
        assert_eq!((got["floor"].clone(), got["sure"].clone(), got["k"].clone()), (json!(0.3), json!(0.56), json!(60.0)));

        // An edit to the first piece embeds that piece alone.
        let space = h.state().vaults[&vault].clone();
        let env = h.meaning_env();
        let changed = |paths: &[&str]| page_meaning::Work::Pages(paths.iter().map(|p| (*p).to_owned()).collect());
        std::fs::write(s.root.join("Design.md"), design("Intro changed.")).unwrap();
        page_meaning::request(&env, &space, &vault, changed(&["Design.md"]), std::time::Duration::ZERO);
        wait_until("the edit", || passages().len() == 4 && !building(&h));
        assert_eq!(passages()[3], "Design\\n# Design\\n\\nIntro changed.");
        // A page that is shorter loses its last piece; one that is gone loses all.
        std::fs::write(s.root.join("Design.md"), "# Design\n\nIntro changed.\n").unwrap();
        std::fs::remove_file(s.root.join("Colors.md")).unwrap();
        page_meaning::request(&env, &space, &vault, changed(&["Design.md", "Colors.md"]), std::time::Duration::ZERO);
        wait_until("the trim", || page_rows(&h, &vault) == ["page:Design.md#0"] && !building(&h));
        assert_eq!(passages().len(), 4, "nothing was embedded again");

        // Back to memories: every page row goes, memory rows stay.
        let key = meaning::ModelKey { id: "voyage-4-nano".into(), version: "q4-1".into() };
        let index = meaning::MeaningIndex::open_beside(&space.index_db, &key).unwrap();
        index.put(&[("memory:Memory/a.md".into(), "h".into(), vec![1.0, 0.0])]).unwrap();
        assert_eq!(h.call("meaning.scope.set", &on(json!({ "scope": "memories" })), None).unwrap().0, json!("memories"));
        assert!(page_rows(&h, &vault).is_empty());
        assert_eq!(index.keys("").unwrap(), ["memory:Memory/a.md"]);
        assert_eq!(h.call("meaning.pages", &ask, None).unwrap().0, Value::Null);
        // The switch is in the index folder, owner-only, not in the notes.
        assert!(!s.root.join(".thoth").join(page_meaning::SCOPE_FILE).exists());
        assert!(space.index_db.parent().unwrap().join(page_meaning::SCOPE_FILE).is_file());
        h.modules.embedder().stop();
    }

    /// thoth-embed made up: a 2,048-number vector for every text (a sine by the text's length), so the scan costs what
    /// the real model's does. Only the query's embedding is made up; the scan, the ranking and the page reads are real.
    #[cfg(unix)]
    const BY_LENGTH_2048: &str = r#"#!/bin/sh
echo $$ >> "$1/pids"
exec awk '{
  s = $0; sub(/^.*"texts":\["/, "", s); sub(/"\]\}[ \t\r]*$/, "", s)
  n = split(s, t, "\",\""); out = "{\"vectors\":["
  for (i = 1; i <= n; i++) {
    seed = length(t[i]); v = "["
    for (k = 1; k <= 2048; k++) v = v (k > 1 ? "," : "") sprintf("%.4f", sin(seed * k + i))
    out = out (i > 1 ? "," : "") v "]"
  }
  print out "]}"; fflush()
}'
"#;

    /// The Cmd+K palette's cost with scope `all` and 5,000 page pieces of 2,048 numbers in `meaning.sqlite`: the host's
    /// `meaning.pages` end to end (the program warm), and the scan alone. Run by hand, once warm:
    /// `cargo test -p thoth-host --release palette_speed -- --ignored --nocapture`. The numbers go in
    /// tests/memory-bench/results/2026-12-07-meaning.md.
    #[cfg(unix)]
    #[test]
    #[ignore = "a measurement, not a check: run by hand"]
    fn palette_speed_with_5000_pieces() {
        const PIECES: usize = 5_000;
        let s = space();
        let data = s._dirs.1.path().to_owned();
        let model = crate::recall_meaning::fake::install(&data, BY_LENGTH_2048);
        // Random vectors are never near a query: a floor under every similarity makes the 20 best pieces come back, so
        // the host also reads their text, as it does for a real question.
        std::fs::write(model.join(crate::recall_meaning::THRESHOLDS_FILE), r#"{"floor":-1.0,"sure":0.56,"k":60}"#).unwrap();
        let (h, vault) = meaning_host(&s, Arc::default());
        let space = h.state().vaults[&vault].clone();
        page_meaning::save_scope(&space.index_db, page_meaning::Scope::All).unwrap();
        let key = meaning::ModelKey { id: "voyage-4-nano".into(), version: "q4-1".into() };
        let index = meaning::MeaningIndex::open_beside(&space.index_db, &key).unwrap();
        // Pseudo-random unit-ish vectors; every page has a file, as the host reads the best pieces' text back.
        let mut seed = 0x2545_F491_4F6C_DD1Du64;
        let mut next = move || {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            (seed >> 40) as f32 / (1u64 << 24) as f32 - 0.5
        };
        let rows: Vec<(String, String, Vec<f32>)> =
            (0..PIECES).map(|n| (format!("page:Pages/p{n}.md#0"), "h".to_owned(), (0..2048).map(|_| next()).collect())).collect();
        for chunk in rows.chunks(500) {
            index.put(chunk).unwrap();
        }
        std::fs::create_dir_all(s.root.join("Pages")).unwrap();
        for n in 0..PIECES {
            std::fs::write(s.root.join(format!("Pages/p{n}.md")), format!("# Page {n}\n\nA short page about topic {n}.\n")).unwrap();
        }
        let p95 = |mut t: Vec<f64>| {
            t.sort_by(f64::total_cmp);
            (t[t.len() / 2], t[(t.len() * 95).div_ceil(100) - 1])
        };
        let ask = |query: String| json!({ "vault": vault, "query": query, "limit": 20 });
        // Warm: the program starts, the files and the index are read once.
        for n in 0..5 {
            assert!(!h.call("meaning.pages", &ask(format!("warm up {n}")), None).unwrap().0.is_null(), "the module answers");
        }
        let mut end_to_end = Vec::new();
        for round in 0..4 {
            for n in 0..30 {
                let query = format!("question {n} {}", "x".repeat(round + n % 7));
                let started = std::time::Instant::now();
                let got = h.call("meaning.pages", &ask(query), None).unwrap().0;
                end_to_end.push(started.elapsed().as_secs_f64() * 1000.0);
                assert_eq!(got["hits"].as_array().map(Vec::len), Some(20));
            }
        }
        let q: Vec<f32> = (0..2048).map(|_| next()).collect();
        let mut scan = Vec::new();
        for _ in 0..60 {
            let started = std::time::Instant::now();
            let found = page_meaning::nearest(&index, &q, -1.0, 20).unwrap();
            scan.push(started.elapsed().as_secs_f64() * 1000.0);
            assert_eq!(found.len(), 20);
        }
        let (e50, e95) = p95(end_to_end);
        let (s50, s95) = p95(scan);
        eprintln!("PALETTE {PIECES} pieces x 2048: meaning.pages p50 {e50:.1} ms, p95 {e95:.1} ms; scan alone p50 {s50:.1} ms, p95 {s95:.1} ms");
        h.modules.embedder().stop();
    }

    /// Head of Development: notes on, off and on again while the first build is still embedding. The second `all` must
    /// not be dropped by the cancel the `memories` set: every page row comes back.
    #[cfg(unix)]
    #[test]
    fn notes_on_off_and_on_again_mid_build_ends_with_every_page_row() {
        // BY_WORD, but each request takes a second, so the build is still running when the switch flips back.
        const SLOW: &str = r#"#!/bin/sh
echo $$ >> "$1/pids"
exec awk '{
  system("sleep 1")
  s = $0; sub(/^.*"texts":\["/, "", s); sub(/"\]\}[ \t\r]*$/, "", s)
  n = split(s, t, "\",\""); out = "{\"vectors\":["
  for (i = 1; i <= n; i++) out = out (i > 1 ? "," : "") (tolower(t[i]) ~ /font|typeface/ ? "[1,0]" : "[0,1]")
  print out "]}"; fflush()
}'
"#;
        let s = space();
        crate::recall_meaning::fake::install(s._dirs.1.path(), SLOW);
        let (h, vault) = meaning_host(&s, Arc::default());
        std::fs::write(s.root.join("Design.md"), "# Design\n\nBody type is a typeface.\n").unwrap();
        std::fs::write(s.root.join("Colors.md"), "# Colors\n\nWarm orange.\n").unwrap();
        let set = |scope: &str| h.call("meaning.scope.set", &json!({ "vault": vault, "scope": scope }), None).unwrap();
        set("all");
        wait_until("the build to start", || building(&h));
        set("memories");
        set("all");
        assert!(building(&h), "the first build is still running");
        wait_until("every build to end", || !building(&h));
        assert_eq!(page_rows(&h, &vault), ["page:Colors.md#0", "page:Design.md#0"]);
        assert_eq!(h.call("meaning.scope.get", &json!({ "vault": vault }), None).unwrap().0["scope"], json!("all"));
        h.modules.embedder().stop();
    }

    /// A window that opens mid-build starts from `meaning.scope.get`'s `building`: the running build's latest numbers, and
    /// null when none runs.
    #[cfg(unix)]
    #[test]
    fn scope_get_reports_the_build_running_now() {
        let s = space();
        let (h, vault) = meaning_host(&s, Arc::default());
        let get = || h.call("meaning.scope.get", &json!({ "vault": vault }), None).unwrap().0;
        assert_eq!(get()["building"], Value::Null);
        let root = h.state().vaults[&vault].root.clone();
        let slot = Arc::new(page_meaning::Slot::default());
        lock(&h.meaning.building).insert(root.clone(), slot.clone());
        assert_eq!(get()["building"], json!({ "done": 0, "total": 0 }), "asked for, not started reading");
        *lock(&slot.progress) = Some((40, 120));
        assert_eq!(get()["building"], json!({ "done": 40, "total": 120 }));
        lock(&h.meaning.building).remove(&root);
        assert_eq!(get()["building"], Value::Null);
    }

    /// `module.*` with `module: "meaning"` is meaning search's card; without it, OCR's. Anything else is refused.
    #[cfg(unix)]
    #[test]
    fn module_commands_pick_ocr_or_meaning() {
        let s = space();
        let (h, _) = meaning_host(&s, Arc::default());
        let ocr = h.call("module.status", &json!({}), None).unwrap().0;
        assert!(ocr["models"].is_array(), "OCR is the default: {ocr}");
        assert_eq!(h.call("module.status", &json!({ "module": "ocr" }), None).unwrap().0, ocr);
        let meaning = h.call("module.status", &json!({ "module": "meaning" }), None).unwrap().0;
        assert!(meaning.get("models").is_none() && meaning.get("offered").is_some(), "{meaning}");
        assert_eq!(h.call("module.status", &json!({ "module": "audio" }), None).unwrap_err().code, "BAD_ARGUMENT");
        assert_eq!(h.call("module.settings", &json!({ "module": "meaning", "autoUpdate": "yes" }), None).unwrap_err().code, "BAD_ARGUMENT");
    }

    /// Without the module, or with one that fails: the switch is kept, nothing is built, and `meaning.pages` is null,
    /// never an error, so `search` answers by words.
    #[cfg(unix)]
    #[test]
    fn page_meaning_without_the_module_or_with_a_broken_one_is_null_not_an_error() {
        let s = space();
        let data = s._dirs.1.path().to_owned();
        let (h, vault) = meaning_host(&s, Arc::default());
        std::fs::write(s.root.join("Design.md"), "# Design\n\nA typeface.\n").unwrap();
        let ask = json!({ "vault": vault, "query": "typeface", "limit": 5 });
        assert_eq!(h.call("meaning.scope.set", &json!({ "vault": vault, "scope": "all" }), None).unwrap().0, json!("all"));
        assert_eq!(h.call("meaning.pages", &ask, None).unwrap().0, Value::Null, "not installed");
        assert_eq!(h.call("meaning.scope.get", &json!({ "vault": vault }), None).unwrap().0["scope"], json!("all"));
        // Installed, but the program exits at once.
        crate::recall_meaning::fake::install(&data, "#!/bin/sh\nexit 1\n");
        h.call("meaning.scope.set", &json!({ "vault": vault, "scope": "memories" }), None).unwrap();
        h.call("meaning.scope.set", &json!({ "vault": vault, "scope": "all" }), None).unwrap();
        wait_until("the build to give up", || !building(&h));
        assert!(page_rows(&h, &vault).is_empty());
        assert_eq!(h.call("meaning.pages", &ask, None).unwrap().0, Value::Null, "the program fails: words only");
    }

    /// Head of Development: a fill or a build that stops on an error sends one last event with its code, so the screen
    /// can drop its progress line at once and say why.
    #[cfg(unix)]
    #[test]
    fn a_failed_fill_and_a_failed_build_each_send_a_final_event_with_the_code() {
        let s = space();
        let data = s._dirs.1.path().to_owned();
        crate::recall_meaning::fake::install(&data, "#!/bin/sh\nexit 1\n");
        let events = Arc::new(Mutex::new(Vec::new()));
        let (h, vault) = meaning_host(&s, events.clone());
        std::fs::create_dir_all(s.root.join("Memory")).unwrap();
        std::fs::write(s.root.join("Memory/fonts.md"), "---\ntitle: Fonts\n---\nHeadings use Inter.\n").unwrap();
        std::fs::write(s.root.join("Design.md"), "# Design\n\nA typeface.\n").unwrap();
        h.mcp.memory_folder("", &s.root.to_string_lossy(), "Memory").unwrap();

        h.meaning_installed();
        wait_until("the fill to end", || lock(&h.meaning.filling).is_empty());
        let named = |name: &str| -> Vec<Value> { lock(&events).iter().filter(|(n, _)| n == name).map(|(_, p)| p.clone()).collect() };
        assert_eq!(named(MEANING_FILL_EVENT).last(), Some(&json!({ "vault": vault, "done": 0, "total": 1, "failed": "MEANING_FAILED" })));

        // A failure puts meaning off for a minute in that Host, so the build is tried in a Host of its own.
        let s = space();
        crate::recall_meaning::fake::install(s._dirs.1.path(), "#!/bin/sh\nexit 1\n");
        std::fs::write(s.root.join("Design.md"), "# Design\n\nA typeface.\n").unwrap();
        let events = Arc::new(Mutex::new(Vec::new()));
        let (h, vault) = meaning_host(&s, events.clone());
        let named = |name: &str| -> Vec<Value> { lock(&events).iter().filter(|(n, _)| n == name).map(|(_, p)| p.clone()).collect() };
        h.call("meaning.scope.set", &json!({ "vault": vault, "scope": "all" }), None).unwrap();
        wait_until("the build to give up", || !building(&h));
        let build = named(MEANING_BUILD_EVENT);
        let last = build.last().expect("a build event");
        assert_eq!(last["failed"], json!("MEANING_FAILED"), "{build:?}");
        assert_eq!(last["vault"], json!(vault));
        h.modules.embedder().stop();
    }

    /// Head of Development: the memory fill starts the moment the module is installed (not at the next window open), and
    /// the page build too when the Space searches all its notes.
    #[cfg(unix)]
    #[test]
    fn the_fill_starts_right_after_install_and_the_page_build_when_the_scope_is_all() {
        let s = space();
        let data = s._dirs.1.path().to_owned();
        crate::recall_meaning::fake::install(&data, crate::recall_meaning::fake::BY_WORD);
        let events = Arc::new(Mutex::new(Vec::new()));
        let (h, vault) = meaning_host(&s, events.clone());
        std::fs::create_dir_all(s.root.join("Memory")).unwrap();
        std::fs::write(s.root.join("Memory/fonts.md"), "---\ntitle: Fonts\n---\nHeadings use Inter.\n").unwrap();
        std::fs::write(s.root.join("Design.md"), "# Design\n\nA typeface.\n").unwrap();
        h.mcp.memory_folder("", &s.root.to_string_lossy(), "Memory").unwrap();
        let key = meaning::ModelKey { id: "voyage-4-nano".into(), version: "q4-1".into() };
        let index = meaning::MeaningIndex::open_beside(&h.state().vaults[&vault].index_db, &key).unwrap();

        h.meaning_installed();
        wait_until("the memory fill", || !index.keys("memory:").unwrap().is_empty());
        wait_until("the fill to end", || lock(&h.meaning.filling).is_empty());
        let fill: Vec<Value> = lock(&events).iter().filter(|(n, _)| n == MEANING_FILL_EVENT).map(|(_, p)| p.clone()).collect();
        assert_eq!(fill.last(), Some(&json!({ "vault": vault, "done": 1, "total": 1 })), "the fill reports its progress");
        assert!(index.keys("page:").unwrap().is_empty(), "the switch is on memories: no page is embedded");

        page_meaning::save_scope(&h.state().vaults[&vault].index_db, page_meaning::Scope::All).unwrap();
        h.meaning_installed();
        wait_until("the page build", || index.keys("page:").unwrap() == ["page:Design.md#0", "page:Memory/fonts.md#0"]);
        h.modules.embedder().stop();
    }

    impl Space {
        fn history(&self) -> Arc<History> {
            let entry = self.host.state().vaults.get(&self.vault).cloned().unwrap();
            self.host.history(&entry).unwrap()
        }
        /// A save as `writeFileAtomic` makes it: a staged file renamed onto the page.
        fn save(&self, path: &str, text: &str, expected: Option<&str>, by: Value) -> HostResult<Reply> {
            std::fs::write(self.root.join(".thoth/tmp/x.tmp"), text).unwrap();
            let mut args = json!({ "vault": self.vault, "from": ".thoth/tmp/x.tmp", "to": path, "by": by });
            match expected {
                Some(old) => args["replaceHash"] = json!(hex_digest(old.as_bytes())),
                None => args["noReplace"] = json!(true),
            }
            self.host.call("fs.rename", &args, None)
        }
        fn versions(&self, path: &str) -> Vec<history::VersionSummary> {
            self.history().store().list(path).unwrap().2
        }
        fn sweep(&self, at_open: bool) -> history::sweep::SweepReport {
            let fs = VaultFs::new(open_root_dir(&self.root).unwrap(), false);
            history::sweep::sweep(&self.history(), &fs, &self.root, at_open, history::sweep::now_ms()).unwrap()
        }
    }

    fn wait_for(what: &str, mut done: impl FnMut() -> bool) {
        let start = Instant::now();
        while !done() {
            assert!(start.elapsed() < Duration::from_secs(10), "timed out waiting for {what}");
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Answers the backup dialog and the folder dialog.
    struct Picks {
        zip: PathBuf,
        parent: Mutex<PathBuf>,
    }
    impl Picker for Picks {
        fn pick_vault(&self) -> Option<PathBuf> {
            None
        }
        fn pick_source(&self, _: bool) -> Option<PathBuf> {
            Some(self.parent.lock().unwrap().clone())
        }
        fn pick_backup(&self, _: Option<&Path>) -> Option<PathBuf> {
            Some(self.zip.clone())
        }
    }

    fn backup_zip(dir: &Path) -> PathBuf {
        use std::io::Write as _;
        let path = dir.join("Notes - Thoth backup.zip");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        // The counts a backup records in its archive comment, which a restore checks.
        zip.set_comment(r#"{"files":1,"bytes":3}"#).unwrap();
        for (name, data) in [("a.md", "# A"), (".thoth/backup.json", r#"{"format":1,"space":"Notes","files":1}"#)] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(data.as_bytes()).unwrap();
        }
        zip.finish().unwrap();
        path
    }

    #[test]
    fn the_restored_root_is_allowed_to_open() {
        let elsewhere = tempfile::tempdir().unwrap();
        // As the folder dialog gives it and the host shows it (on Windows without `\\?\`).
        let parent = canonicalize_path(elsewhere.path()).unwrap();
        let s = space_picking(true, Arc::new(Picks { zip: backup_zip(&parent), parent: Mutex::new(parent.clone()) }));
        let restored = s.host.call("backup.restore", &json!({ "vault": s.vault }), None).unwrap().0;
        let root = restored["root"].as_str().unwrap().to_owned();
        assert!(Path::new(&root).starts_with(&parent) && root.contains("Notes (restored "), "{root}");
        assert_eq!(restored["files"], 1);
        assert_eq!(restored["renamed"], json!([]));
        // Outside the allowed roots, yet it opens, and a new window may open on it (the recent list).
        let opened = s.host.call("vault.open", &json!({ "root": root }), None).unwrap().0;
        assert!(opened["vault"].is_string());
        assert!(s.host.recent().contains(&root));
    }

    #[test]
    fn a_restore_never_goes_into_an_open_space() {
        let elsewhere = tempfile::tempdir().unwrap();
        let picks = Arc::new(Picks { zip: backup_zip(&elsewhere.path().canonicalize().unwrap()), parent: Mutex::new(PathBuf::new()) });
        let s = space_picking(true, picks.clone());
        std::fs::create_dir(s.root.join("sub")).unwrap();
        *picks.parent.lock().unwrap() = s.root.join("sub");
        let refused = s.host.call("backup.restore", &json!({ "vault": s.vault }), None).unwrap_err();
        assert_eq!(refused.code, "INSIDE");
        assert_eq!(std::fs::read_dir(s.root.join("sub")).unwrap().count(), 0);
    }

    #[test]
    fn the_text_a_save_replaces_is_kept_before_the_rename() {
        let s = space();
        s.save("Plan.md", "one", None, Value::Null).unwrap();
        // An outside editor changes the page; Thoth's save of it then stops between the check and the rename (here the
        // rename fails, as a crash there would leave it): the outside text is in history already.
        std::fs::write(s.root.join("Plan.md"), "outside").unwrap();
        let args = json!({ "vault": s.vault, "from": ".thoth/tmp/gone.tmp", "to": "Plan.md", "replaceHash": hex_digest(b"outside"), "by": Value::Null });
        assert!(s.host.call("fs.rename", &args, None).is_err());
        let texts: Vec<Vec<u8>> = s.versions("Plan.md").iter().map(|v| s.history().store().read(v.id).unwrap()).collect();
        assert!(texts.contains(&b"outside".to_vec()), "{texts:?}");
    }

    #[test]
    fn a_cas_rename_records_the_new_text_by_you() {
        let s = space();
        s.save("Plan.md", "one", None, Value::Null).unwrap();
        s.save("Plan.md", "two", Some("one"), Value::Null).unwrap();
        let versions = s.versions("Plan.md");
        assert_eq!(versions.len(), 1, "grouped: the same writer a moment later");
        assert_eq!(s.history().store().read(versions[0].id).unwrap(), b"two");
        assert_eq!(versions[0].by, Writer::You);
    }

    #[test]
    fn a_create_records_a_first_version() {
        let s = space();
        s.save("New.md", "hello", None, json!({ "kind": "import" })).unwrap();
        assert_eq!(s.versions("New.md")[0].by, Writer::Import);
    }

    #[test]
    fn by_app_proposal_is_kept() {
        let s = space();
        s.save("Plan.md", "one", None, Value::Null).unwrap();
        s.save("Plan.md", "two", Some("one"), json!({ "kind": "app", "app": " Codex\u{200B} ", "via": "proposal" })).unwrap();
        assert_eq!(s.versions("Plan.md")[0].by, Writer::App { app: "Codex".into(), via: Via::Proposal });
    }

    #[test]
    fn a_window_cannot_claim_outside() {
        let s = space();
        for by in [
            json!({ "kind": "outside", "closed": false }),
            json!({ "kind": "first" }),
            json!({ "kind": "beforeUndo" }),
            json!({ "kind": "nope" }),
            json!({ "kind": "app", "app": "\u{200B}", "via": "memory" }),
        ] {
            assert_eq!(s.save("Plan.md", "one", None, by).unwrap_err().code, "BAD_ARGUMENT");
        }
        assert!(!s.root.join("Plan.md").exists(), "refused before anything moved");
    }

    #[test]
    fn the_old_text_is_kept_when_thoth_never_saw_it() {
        let s = space();
        std::fs::write(s.root.join("Made elsewhere.md"), "old").unwrap();
        s.save("Made elsewhere.md", "new", Some("old"), Value::Null).unwrap();
        let versions = s.versions("Made elsewhere.md");
        assert_eq!(versions.len(), 2);
        assert_eq!((versions[1].by.clone(), s.history().store().read(versions[1].id).unwrap()), (Writer::First, b"old".to_vec()));
    }

    #[test]
    fn a_page_to_page_rename_moves_history() {
        let s = space();
        s.save("a.md", "one", None, Value::Null).unwrap();
        std::fs::create_dir(s.root.join("d")).unwrap();
        s.host.call("fs.rename", &json!({ "vault": s.vault, "from": "a.md", "to": "d/b.md", "noReplace": true }), None).unwrap();
        assert_eq!(s.versions("d/b.md").len(), 1);
        s.host.call("fs.rename", &json!({ "vault": s.vault, "from": "d", "to": "e", "noReplace": false }), None).unwrap();
        assert_eq!(s.versions("e/b.md").len(), 1);
    }

    #[test]
    fn a_rename_into_thoth_tmp_marks_deleted() {
        let s = space();
        s.save("a.md", "one", None, Value::Null).unwrap();
        s.host.call("fs.rename", &json!({ "vault": s.vault, "from": "a.md", "to": ".thoth/tmp/gone.tmp", "by": { "kind": "transfer" } }), None).unwrap();
        let gone = s.history().store().deleted_pages(10).unwrap();
        assert_eq!((gone[0].path.as_str(), gone[0].deleted_by.clone()), ("a.md", Some(Writer::Transfer)));
    }

    #[test]
    fn vault_trash_marks_deleted() {
        let s = space();
        s.save("a.md", "one", None, Value::Null).unwrap();
        s.host.call("vault.trash", &json!({ "vault": s.vault, "path": "a.md" }), None).unwrap();
        assert_eq!(s.history().store().deleted_pages(10).unwrap()[0].deleted_by, Some(Writer::You));
    }

    #[test]
    fn a_read_only_history_never_fails_the_rename() {
        let s = space();
        s.save("a.md", "one", None, Value::Null).unwrap();
        s.history().break_for_test();
        s.save("a.md", "two", Some("one"), Value::Null).unwrap();
        s.host.call("fs.rename", &json!({ "vault": s.vault, "from": "a.md", "to": "b.md" }), None).unwrap();
        s.host.call("vault.trash", &json!({ "vault": s.vault, "path": "b.md" }), None).unwrap();
        assert!(!s.root.join("b.md").exists());
    }

    #[test]
    fn no_data_folder_keeps_no_history_and_saves_as_before() {
        let s = space_with(false);
        s.save("a.md", "one", None, Value::Null).unwrap();
        let entry = s.host.state().vaults.get(&s.vault).cloned().unwrap();
        assert!(s.host.history(&entry).is_none());
    }

    #[test]
    fn the_watcher_records_an_outside_change() {
        let s = space();
        s.save("a.md", "one", None, Value::Null).unwrap();
        s.host.call("watch.start", &json!({ "vault": s.vault }), None).unwrap();
        // The worker's first sweep has finished when the baseline is set.
        wait_for("the first sweep", || s.history().store().meta("baseline").unwrap().is_some());
        std::fs::write(s.root.join("a.md"), "edited in another app").unwrap();
        wait_for("the outside change", || s.versions("a.md").first().is_some_and(|v| v.by == Writer::Outside { closed: false }));
        std::fs::write(s.root.join("b.md"), "made in another app").unwrap();
        wait_for("the outside create", || s.versions("b.md").len() == 1);
        // A path the watcher reports gone is a delete. (FSEvents may fold a recent file's create and remove into
        // nothing; the next sweep catches those.)
        std::fs::remove_file(s.root.join("a.md")).unwrap();
        let fs = VaultFs::new(open_root_dir(&s.root).unwrap(), false);
        s.history().outside(&fs, "a.md", history::sweep::now_ms()).unwrap();
        assert_eq!(s.history().store().deleted_pages(10).unwrap()[0].deleted_by, Some(Writer::Outside { closed: false }));
    }

    fn page_id(s: &Space, path: &str) -> Option<i64> {
        s.history().store().list(path).unwrap().0
    }

    #[test]
    fn an_outside_rename_keeps_the_history_whatever_order_the_paths_come_in() {
        let s = space();
        let fs = VaultFs::new(open_root_dir(&s.root).unwrap(), false);
        std::fs::write(s.root.join("z.md"), "---\nthoth_id: p1\n---\none").unwrap();
        s.history().outside(&fs, "z.md", history::sweep::now_ms()).unwrap();
        let before = page_id(&s, "z.md").unwrap();
        std::fs::rename(s.root.join("z.md"), s.root.join("a.md")).unwrap();
        // The watcher's batch is sorted: the new path comes first.
        s.history().outside_batch(&fs, &["a.md".into(), "z.md".into()], history::sweep::now_ms());
        assert_eq!(page_id(&s, "a.md"), Some(before));
        assert!(s.history().store().deleted_pages(10).unwrap().is_empty());
        // And when the old path comes in a later batch than the new one.
        std::fs::rename(s.root.join("a.md"), s.root.join("m.md")).unwrap();
        s.history().outside_batch(&fs, &["m.md".into()], history::sweep::now_ms());
        s.history().outside_batch(&fs, &["a.md".into()], history::sweep::now_ms());
        assert_eq!(page_id(&s, "m.md"), Some(before));
        assert!(s.history().store().deleted_pages(10).unwrap().is_empty());
    }

    #[test]
    fn an_outside_folder_rename_moves_its_pages() {
        let s = space();
        let fs = VaultFs::new(open_root_dir(&s.root).unwrap(), false);
        std::fs::create_dir_all(s.root.join("z/sub")).unwrap();
        std::fs::write(s.root.join("z/plain.md"), "no id").unwrap();
        std::fs::write(s.root.join("z/sub/b.md"), "---\nthoth_id: p2\n---\nb").unwrap();
        s.sweep(true);
        let (plain, b) = (page_id(&s, "z/plain.md").unwrap(), page_id(&s, "z/sub/b.md").unwrap());
        std::fs::rename(s.root.join("z"), s.root.join("a")).unwrap();
        // A folder rename is reported as the two folders, the new one first.
        s.history().outside_batch(&fs, &["a".into(), "z".into()], history::sweep::now_ms());
        assert_eq!((page_id(&s, "a/plain.md"), page_id(&s, "a/sub/b.md")), (Some(plain), Some(b)));
        assert!(s.history().store().deleted_pages(10).unwrap().is_empty());
    }

    #[test]
    fn a_new_folder_with_the_same_file_names_takes_only_the_pages_it_proves() {
        let s = space();
        let fs = VaultFs::new(open_root_dir(&s.root).unwrap(), false);
        std::fs::create_dir_all(s.root.join("Old")).unwrap();
        for (name, text) in [("a.md", "the same text"), ("b.md", "old b"), ("c.md", "---\nthoth_id: c1\n---\nold c")] {
            std::fs::write(s.root.join("Old").join(name), text).unwrap();
        }
        s.sweep(true);
        let (a, b, c) = (page_id(&s, "Old/a.md").unwrap(), page_id(&s, "Old/b.md").unwrap(), page_id(&s, "Old/c.md").unwrap());
        // Old is deleted and an unrelated New made with the same names, in one batch.
        std::fs::remove_dir_all(s.root.join("Old")).unwrap();
        std::fs::create_dir_all(s.root.join("New")).unwrap();
        for (name, text) in [("a.md", "the same text"), ("b.md", "another page"), ("c.md", "---\nthoth_id: c1\n---\nedited c")] {
            std::fs::write(s.root.join("New").join(name), text).unwrap();
        }
        s.history().outside_batch(&fs, &["New".into(), "Old".into()], history::sweep::now_ms());
        // The same text and the same thoth_id are proof; the same name alone is not.
        assert_eq!((page_id(&s, "New/a.md"), page_id(&s, "New/c.md")), (Some(a), Some(c)));
        let new_b = page_id(&s, "New/b.md").unwrap();
        assert_ne!(new_b, b);
        assert_eq!(s.history().store().versions(new_b).unwrap().len(), 1);
        let deleted: Vec<String> = s.history().store().deleted_pages(10).unwrap().into_iter().map(|d| d.path).collect();
        assert_eq!(deleted, ["Old/b.md"]);
    }

    #[test]
    fn two_missing_pages_with_one_thoth_id_are_never_picked_between_by_chance() {
        let s = space();
        let fs = VaultFs::new(open_root_dir(&s.root).unwrap(), false);
        for (name, text) in [("d1.md", "one"), ("d2.md", "two")] {
            std::fs::write(s.root.join(name), format!("---\nthoth_id: p9\n---\n{text}")).unwrap();
        }
        s.sweep(true);
        let (d1, d2) = (page_id(&s, "d1.md").unwrap(), page_id(&s, "d2.md").unwrap());
        std::fs::remove_file(s.root.join("d1.md")).unwrap();
        std::fs::remove_file(s.root.join("d2.md")).unwrap();
        // The new paths come before the old ones are reported gone.
        std::fs::write(s.root.join("n.md"), "---\nthoth_id: p9\n---\nunrelated").unwrap();
        s.history().outside_batch(&fs, &["n.md".into()], history::sweep::now_ms());
        let n = page_id(&s, "n.md").unwrap();
        assert!(n != d1 && n != d2);
        std::fs::write(s.root.join("m.md"), "---\nthoth_id: p9\n---\ntwo").unwrap();
        s.history().outside_batch(&fs, &["m.md".into()], history::sweep::now_ms());
        assert_eq!(page_id(&s, "m.md"), Some(d2));
    }

    #[test]
    fn an_outside_folder_rename_does_not_move_a_page_whose_id_and_text_a_live_copy_shares() {
        let s = space();
        let fs = VaultFs::new(open_root_dir(&s.root).unwrap(), false);
        std::fs::create_dir_all(s.root.join("z")).unwrap();
        let text = "---\nthoth_id: p4\n---\nsame";
        std::fs::write(s.root.join("z/a.md"), text).unwrap();
        std::fs::write(s.root.join("copy.md"), text).unwrap();
        s.sweep(true);
        let a = page_id(&s, "z/a.md").unwrap();
        std::fs::rename(s.root.join("z"), s.root.join("y")).unwrap();
        s.history().outside_batch(&fs, &["y".into(), "z".into()], history::sweep::now_ms());
        // The file could be a copy of copy.md: a new history, and z/a.md's stays under Deleted pages.
        assert_ne!(page_id(&s, "y/a.md"), Some(a));
        let deleted: Vec<String> = s.history().store().deleted_pages(10).unwrap().into_iter().map(|d| d.path).collect();
        assert_eq!(deleted, ["z/a.md"]);
    }

    #[test]
    fn a_sweep_after_an_outside_rename_keeps_the_history() {
        let s = space();
        std::fs::write(s.root.join("z.md"), "---\nthoth_id: p3\n---\none").unwrap();
        s.sweep(true);
        let before = page_id(&s, "z.md").unwrap();
        std::fs::rename(s.root.join("z.md"), s.root.join("a.md")).unwrap();
        s.sweep(false);
        assert_eq!(page_id(&s, "a.md"), Some(before));
        assert!(s.history().store().deleted_pages(10).unwrap().is_empty());
    }

    #[test]
    fn the_watcher_ignores_thoths_own_write() {
        let s = space();
        s.host.call("watch.start", &json!({ "vault": s.vault }), None).unwrap();
        wait_for("the first sweep", || s.history().store().meta("baseline").unwrap().is_some());
        s.save("a.md", "one", None, Value::Null).unwrap();
        std::thread::sleep(Duration::from_millis(800));
        assert_eq!(s.versions("a.md").iter().map(|v| v.by.clone()).collect::<Vec<_>>(), vec![Writer::You]);
    }

    #[test]
    fn the_baseline_records_every_page_once() {
        let s = space();
        for i in 0..300 {
            std::fs::write(s.root.join(format!("{i}.md")), format!("page {i}")).unwrap();
        }
        std::fs::create_dir_all(s.root.join(".obsidian")).unwrap();
        std::fs::write(s.root.join(".obsidian/x.md"), "settings").unwrap();
        std::fs::write(s.root.join("photo.png"), "not a page").unwrap();
        let report = s.sweep(true);
        assert_eq!((report.read, report.recorded), (300, 300));
        assert_eq!(s.versions("7.md")[0].by, Writer::First);
        assert!(s.history().progress().is_none());
        assert_eq!(s.sweep(true), history::sweep::SweepReport::default());
    }

    #[test]
    fn the_sweep_reads_only_changed_files() {
        let s = space();
        for i in 0..20 {
            std::fs::write(s.root.join(format!("{i}.md")), format!("page {i}")).unwrap();
        }
        s.sweep(true);
        std::fs::write(s.root.join("3.md"), "changed while closed, and longer").unwrap();
        let report = s.sweep(true);
        assert_eq!((report.read, report.recorded), (1, 1));
        // A save through Thoth notes what it wrote, so the next sweep does not read it again.
        s.save("4.md", "saved in Thoth", Some("page 4"), Value::Null).unwrap();
        assert_eq!(s.sweep(true).read, 0);
    }

    #[test]
    fn the_sweep_labels_closed() {
        let s = space();
        std::fs::write(s.root.join("a.md"), "one").unwrap();
        std::fs::write(s.root.join("b.md"), "one").unwrap();
        s.sweep(true);
        std::fs::write(s.root.join("a.md"), "two, longer").unwrap();
        std::fs::remove_file(s.root.join("b.md")).unwrap();
        let report = s.sweep(true);
        assert_eq!(report.deleted, 1);
        assert_eq!(s.versions("a.md")[0].by, Writer::Outside { closed: true });
        assert_eq!(s.history().store().deleted_pages(10).unwrap()[0].deleted_by, Some(Writer::Outside { closed: true }));
    }

    #[test]
    fn a_rescan_runs_the_sweep() {
        let s = space();
        s.host.call("watch.start", &json!({ "vault": s.vault }), None).unwrap();
        wait_for("the first sweep", || s.history().store().meta("baseline").unwrap().is_some());
        std::fs::write(s.root.join("late.md"), "arrived").unwrap();
        s.history().changed(Vec::new(), true);
        wait_for("the rescan", || s.versions("late.md").first().is_some_and(|v| v.by == Writer::Outside { closed: false }));
    }

    /// The save budget (spec, Performance): history adds at most 5 ms at p95 to a 20 KB page's save.
    #[test]
    #[ignore = "timing; run by hand: cargo test -p thoth-host history_tests -- --ignored a_save_adds_under_5_ms"]
    fn a_save_adds_under_5_ms() {
        let p95 = |s: &Space| {
            let page: String = "lorem ipsum dolor sit amet ".repeat(760);
            s.save("p.md", &page, None, Value::Null).unwrap();
            let mut last = page;
            let mut times = Vec::new();
            for i in 0..200 {
                let next = format!("{i} {last}");
                let start = Instant::now();
                s.save("p.md", &next[..20_000.min(next.len())], Some(&last), Value::Null).unwrap();
                times.push(start.elapsed());
                last = next[..20_000.min(next.len())].to_owned();
            }
            times.sort();
            times[189]
        };
        let (with, without) = (p95(&space()), p95(&space_with(false)));
        eprintln!("p95 save: {with:?} with history, {without:?} without");
        assert!(with.saturating_sub(without) < Duration::from_millis(5));
    }
}
