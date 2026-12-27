//! Thoth desktop shell (ADR-0008, option (a)). The TypeScript domain runs in
//! the webview; this crate only exposes `thoth_host::Host::call` as Tauri
//! commands. The webview is untrusted: it reaches the host only through the
//! contract commands granted in `capabilities/main.json`, Tauri checks that
//! ACL before this handler runs, and every argument is validated by the host.
//!
//! Each contract command `a.b` is the Tauri command `a_b`. Requests with bytes
//! (`fs.write`, `source.temp.write`) send them as the raw IPC body with the JSON
//! arguments percent-encoded in the `x-thoth-args` header; byte results
//! (`fs.read`, `source.file.read`) return a raw body. Host events are emitted
//! as `vault:changed` (Tauri event names cannot contain `.`).
//!
//! Agent Hub (ADR-0007): the host finds and runs the user's AI CLI with an argument list its policy accepts, in a
//! private folder under the app data directory; the webview gets no shell or process permission.
//!
//! Windows (ADR-0019): besides the host's commands the shell has two of its own, `window_open` and `window_close`,
//! for Thoth's own windows on a Private Space (labels `space-…`, always the app's own page). Each host call is made
//! as the window that asked (`Host::call_as`), and a closed or reloaded window's vaults and agent runs end with it
//! (`Host::detach` on the event loop, `Detached::end` on a blocking thread). The close button (and Quit on macOS) asks
//! the page to write its edits first (`thoth:close-requested`); a page that could not save stays open, Quit closes the
//! windows only once all of them have saved, and a page that does not answer in a few seconds is closed only if the
//! person says so.
//!
//! Workspace servers: the host is the HTTP client. Refresh tokens and personal access tokens go to the OS
//! keychain (`KeychainStore`), sign-in opens the system browser from the host (`SystemBrowser`), and the
//! webview gets no http, opener or shell permission.
mod dock_quit;

use serde_json::Value;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;
use tauri::ipc::{Invoke, InvokeBody, InvokeError, InvokeResponseBody};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use thoth_host::install::{Failure, Fetched, InstallTiming, Installer, NoInstaller};
use thoth_host::updates::{UpdateOptions, Version};
use thoth_host::{
    Browser, FileManager, Host, HostConfig, HostError, HostResult, KEYCHAIN_SERVICE, LEGACY_KEYCHAIN_SERVICE, MovingSecretStore, Picker, SecretStore,
};

/// Where the update notice reads `latest.json` and where "Download" goes (ADR-0022). Fixed when the app is built:
/// `build.rs` reads `THOTH_UPDATE_URL` and `THOTH_DOWNLOADS_PAGE_URL` for a self-built copy; an empty address turns the
/// notice off. Nothing at run time, not the webview and not a flag, can change them.
const UPDATE_URL: &str = match option_env!("THOTH_UPDATE_URL") {
    Some(url) => url,
    None => thoth_host::updates::DEFAULT_URL,
};
const DOWNLOADS_PAGE_URL: &str = match option_env!("THOTH_DOWNLOADS_PAGE_URL") {
    Some(url) => url,
    None => thoth_host::updates::DEFAULT_DOWNLOADS_PAGE,
};

/// A local test of in-app updates (ADR-0034, docs/deploy/release.md): a debug build whose `THOTH_UPDATE_URL` is
/// `http://127.0.0.1:…` may read `latest.json` and the update from there. Never in a release build: build.rs refuses an
/// `http` address unless the profile is debug, and the updater refuses `http` in a release build too.
const LOCAL_UPDATE_TEST: bool = cfg!(debug_assertions) && starts_with(UPDATE_URL, "http://127.0.0.1:");

const fn starts_with(text: &str, prefix: &str) -> bool {
    let (text, prefix) = (text.as_bytes(), prefix.as_bytes());
    if text.len() < prefix.len() {
        return false;
    }
    let mut i = 0;
    while i < prefix.len() {
        if text[i] != prefix[i] {
            return false;
        }
        i += 1;
    }
    true
}

/// Whether this copy of the app can replace itself (ADR-0034), from how it was bundled (Tauri marks the binary when it
/// bundles it), where it runs from and, on Linux, whether it runs as an AppImage. A .deb (or .rpm) install would need
/// root and a password prompt from the updater, so it keeps the notice; so does a build that is not bundled.
fn updates_in_app(bundle: Option<tauri::utils::config::BundleType>, exe: &std::path::Path, appimage: bool, os: &str) -> bool {
    use tauri::utils::config::BundleType;
    match (os, bundle) {
        // On macOS Tauri reports `App` for anything; the app must be in its bundle, and not run by macOS from a
        // read-only copy (App Translocation, a Thoth.app opened where it was downloaded).
        ("macos", Some(BundleType::App)) => {
            let path = exe.to_string_lossy();
            path.contains(".app/Contents/MacOS/") && !path.contains("/AppTranslocation/")
        }
        ("windows", Some(BundleType::Nsis | BundleType::Msi)) => true,
        ("linux", Some(BundleType::AppImage)) => appimage,
        _ => false,
    }
}

/// "Install updates when you quit" (ADR-0063, O3): where a ready update can go in place as Thoth quits, asking nothing
/// and not opening Thoth again. macOS and the AppImage put the verified download in place at exit. Windows' NSIS
/// installer is per user and runs in passive mode (a progress bar, no question), without restarting Thoth. The MSI
/// installs per machine and asks for administrator rights (UAC), so it keeps "Restart now" only.
fn installs_on_quit(bundle: Option<tauri::utils::config::BundleType>, os: &str) -> bool {
    use tauri::utils::config::BundleType;
    matches!((os, bundle), ("macos", Some(BundleType::App)) | ("linux", Some(BundleType::AppImage)) | ("windows", Some(BundleType::Nsis)))
}

/// The update file must come from where `latest.json` is: the same scheme, host and port, no credentials.
fn same_origin(url: &tauri::Url, endpoint: &tauri::Url) -> bool {
    url.scheme() == endpoint.scheme()
        && url.host_str() == endpoint.host_str()
        && url.port_or_known_default() == endpoint.port_or_known_default()
        && url.username().is_empty()
        && url.password().is_none()
}

/// What the popup says about an updater error (the error itself is not shown: it could echo a server).
fn failure_of(error: &tauri_plugin_updater::Error) -> Failure {
    use tauri_plugin_updater::Error as E;
    match error {
        E::Reqwest(_) | E::Network(_) => Failure::Offline,
        E::Minisign(_) | E::Base64(_) | E::SignatureUtf8(_) | E::SignedVersionMismatch { .. } | E::MissingSignedVersion => Failure::Verify,
        E::Io(e) if e.kind() == std::io::ErrorKind::StorageFull => Failure::Disk,
        _ => Failure::Failed,
    }
}

/// In-app updates through the Tauri updater plugin's Rust API (ADR-0034). The webview never reaches the plugin: the
/// host's `update.*` commands call this. It reads the same `latest.json` as the notice, with no proxy, no redirect and
/// https only; it takes the update file only from that address's origin; the plugin checks the signature against the
/// public key in tauri.conf.json before anything is installed.
struct PluginInstaller {
    app: AppHandle,
    endpoint: tauri::Url,
    /// A verified download waiting to be installed at restart or quit.
    pending: Mutex<Option<(tauri_plugin_updater::Update, Vec<u8>)>>,
}

impl PluginInstaller {
    fn updater(&self) -> Result<tauri_plugin_updater::Updater, Failure> {
        use tauri_plugin_updater::UpdaterExt;
        self.app
            .updater_builder()
            .endpoints(vec![self.endpoint.clone()])
            .map_err(|_| Failure::Failed)?
            .no_proxy()
            // The notice's rule (ADR-0022): newer, and never a pre-release to a stable build.
            .version_comparator(|current, release| {
                let (Some(current), Some(latest)) = (Version::parse(&current.to_string()), Version::parse(&release.version.to_string())) else { return false };
                thoth_host::updates::is_offered(&current, &latest)
            })
            .configure_client(|client| {
                client
                    .https_only(!LOCAL_UPDATE_TEST)
                    .redirect(reqwest::redirect::Policy::none())
                    .connect_timeout(Duration::from_secs(10))
                    .read_timeout(Duration::from_secs(30))
            })
            .build()
            .map_err(|e| failure_of(&e))
    }

    /// At restart, install any verified update still waiting, then open Thoth again.
    fn finish(&self, app: &AppHandle) {
        if let Some((update, bytes)) = locked(&self.pending).take() {
            // On Windows the plugin exits the process once the installer starts.
            let _ = update.install(bytes);
        }
        tauri::process::restart(&app.env());
    }

    /// Install the verified download after every window has saved and closed, without relaunching.
    /// A failure is reported on the next start (`thoth_host::updates::QUIT_FILE`).
    fn finish_on_quit(&self) {
        if let Some((update, bytes)) = locked(&self.pending).take() {
            // On Windows the plugin exits the process once the installer starts.
            if update.restart_after_install(false).install(bytes).is_err() {
                log::warn!("the update did not start installing at quit");
            }
        }
    }
}

impl Installer for PluginInstaller {
    fn supported(&self) -> bool {
        let exe = std::env::current_exe().unwrap_or_default();
        #[cfg(target_os = "linux")]
        let appimage = self.app.env().appimage.is_some();
        #[cfg(not(target_os = "linux"))]
        let appimage = false;
        updates_in_app(tauri::utils::platform::bundle_type(), &exe, appimage, std::env::consts::OS)
    }

    fn installs_on_quit(&self) -> bool {
        self.supported() && installs_on_quit(tauri::utils::platform::bundle_type(), std::env::consts::OS)
    }

    fn fetch(&self, timing: InstallTiming, progress: &mut dyn FnMut(u64, Option<u64>), cancel: &AtomicBool) -> Result<Fetched, Failure> {
        // A previous download may have finished just as it was cancelled.
        locked(&self.pending).take();
        let updater = self.updater()?;
        let endpoint = self.endpoint.clone();
        let (tx, rx) = std::sync::mpsc::channel::<(usize, Option<u64>)>();
        let task = tauri::async_runtime::spawn(async move {
            let update = updater.check().await.map_err(|e| failure_of(&e))?.ok_or(Failure::Failed)?;
            if !same_origin(&update.download_url, &endpoint) {
                return Err(Failure::Verify);
            }
            // The plugin checks the signature once the whole file is in, before it returns it.
            let bytes = update
                .download(
                    move |chunk, total| {
                        let _ = tx.send((chunk, total));
                    },
                    || (),
                )
                .await
                .map_err(|e| failure_of(&e))?;
            Ok((update, bytes))
        });
        let mut received = 0u64;
        loop {
            if cancel.load(Ordering::SeqCst) {
                task.abort();
                return Err(Failure::Cancelled);
            }
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok((chunk, total)) => {
                    received += chunk as u64;
                    progress(received, total);
                }
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            }
        }
        let (update, bytes) = tauri::async_runtime::block_on(task).map_err(|_| Failure::Failed)??;
        let version = update.version.clone();
        if cfg!(windows) || timing == InstallTiming::OnQuit {
            *locked(&self.pending) = Some((update, bytes));
            return Ok(Fetched { version, installed: false });
        }
        update.install(&bytes).map_err(|e| failure_of(&e))?;
        Ok(Fetched { version, installed: true })
    }

    fn restart(&self) -> HostResult<()> {
        // As Quit: every window writes its edits and closes; the app then exits, and `finish` runs (RunEvent::Exit).
        RESTARTING.store(true, Ordering::SeqCst);
        let app = self.app.clone();
        self.app.run_on_main_thread(move || quit(&app)).map_err(|_| HostError::internal("The app could not restart"))
    }
}

pub const ARGS_HEADER: &str = "x-thoth-args";
pub const VAULT_CHANGED_EVENT: &str = "vault:changed";
/// Connected apps (ADR-0021): an app's request for the window that holds its Private Space, and the apps waiting for
/// Allow or Deny (the host's `mcp.request` and `mcp.pending`).
pub const MCP_REQUEST_EVENT: &str = "thoth:mcp-request";
pub const MCP_PENDING_EVENT: &str = "thoth:mcp-pending";
/// Proposed changes from connected apps were added or settled (the host's `mcp.proposals`, ADR-0048).
pub const MCP_PROPOSALS_EVENT: &str = "thoth:mcp-proposals";
/// An app saved, changed or forgot a memory without review (the host's `mcp.memories`, ADR-0052).
pub const MCP_MEMORIES_EVENT: &str = "thoth:mcp-memories";
/// In-app updates (ADR-0034): the host's `update.progress`, to every window.
pub const UPDATE_PROGRESS_EVENT: &str = "thoth:update-progress";
/// The OCR module (ADR-0055): the host's `module.progress` (downloads) and `ocr.progress` (pages read), to every window.
pub const MODULE_PROGRESS_EVENT: &str = "thoth:module-progress";
pub const OCR_PROGRESS_EVENT: &str = "thoth:ocr-progress";
/// Meaning search over all notes: the host's `meaning.build.progress` (`{ vault, done, total }`), to every window.
pub const MEANING_BUILD_EVENT: &str = "thoth:meaning-build-progress";
/// The memory fill's progress (`{ vault, done, total }`) and the meaning search card's status (`module.meaning.progress`).
pub const MEANING_FILL_EVENT: &str = "thoth:meaning-fill-progress";
pub const MEANING_MODULE_EVENT: &str = "thoth:meaning-module-progress";

/// The window event a host event is sent as, for every event that goes to all windows unchanged. Anything not listed
/// is a vault change (Tauri event names cannot contain `.`).
fn broadcast_event(event: &str) -> &'static str {
    match event {
        thoth_host::mcp::PENDING_EVENT => MCP_PENDING_EVENT,
        thoth_host::mcp::PROPOSALS_EVENT => MCP_PROPOSALS_EVENT,
        thoth_host::mcp::MEMORIES_EVENT => MCP_MEMORIES_EVENT,
        thoth_host::install::PROGRESS_EVENT => UPDATE_PROGRESS_EVENT,
        thoth_host::modules::PROGRESS_EVENT => MODULE_PROGRESS_EVENT,
        thoth_host::modules::OCR_PROGRESS_EVENT => OCR_PROGRESS_EVENT,
        thoth_host::modules::MEANING_PROGRESS_EVENT => MEANING_MODULE_EVENT,
        thoth_host::MEANING_BUILD_EVENT => MEANING_BUILD_EVENT,
        thoth_host::MEANING_FILL_EVENT => MEANING_FILL_EVENT,
        _ => VAULT_CHANGED_EVENT,
    }
}

/// Native dialogs, shown by the host so that only paths the user chose enter the allow-list.
struct DialogPicker {
    app: AppHandle,
}

impl Picker for DialogPicker {
    fn pick_vault(&self) -> Option<PathBuf> {
        self.app.dialog().file().set_title("Open a Thoth vault folder").blocking_pick_folder()?.into_path().ok()
    }

    fn pick_source(&self, directory: bool) -> Option<PathBuf> {
        let dialog = self.app.dialog().file().set_title("Choose an import source");
        let picked = if directory { dialog.blocking_pick_folder() } else { dialog.add_filter("Export archive", &["zip"]).blocking_pick_file() };
        picked?.into_path().ok()
    }

    fn pick_pdf(&self) -> Option<PathBuf> {
        self.app.dialog().file().set_title("Make a page from a PDF").add_filter("PDF", &["pdf"]).blocking_pick_file()?.into_path().ok()
    }

    fn pick_image(&self) -> Option<PathBuf> {
        self.app.dialog().file().set_title("Add an image").add_filter("Images", thoth_host::IMAGE_EXTENSIONS).blocking_pick_file()?.into_path().ok()
    }

    fn pick_save(&self, name: &str) -> Option<PathBuf> {
        self.app.dialog().file().set_title("Download as Markdown").set_file_name(name).add_filter("Markdown", &["md"]).blocking_save_file()?.into_path().ok()
    }

    fn pick_backup(&self, start: Option<&Path>) -> Option<PathBuf> {
        let dialog = self.app.dialog().file().set_title("Restore from a Thoth backup").add_filter("Thoth backup", &["zip"]);
        let dialog = match start {
            Some(folder) => dialog.set_directory(folder),
            None => dialog,
        };
        dialog.blocking_pick_file()?.into_path().ok()
    }

    fn pick_folder(&self) -> Option<PathBuf> {
        self.app.dialog().file().set_title("Save the pictures in a folder").blocking_pick_folder()?.into_path().ok()
    }
}

/// Workspace-server secrets in the OS keychain (macOS Keychain, Windows Credential Manager, Linux keyutils),
/// service = the bundle identifier (`KEYCHAIN_SERVICE`), account = the server's handle. Errors never include the
/// secret. The app reads through `MovingSecretStore`, which moves a secret kept under the old identifier
/// (`LEGACY_KEYCHAIN_SERVICE`, ADR-0031) the first time it is read.
struct KeychainStore {
    service: &'static str,
}

impl KeychainStore {
    fn current() -> Self {
        Self { service: KEYCHAIN_SERVICE }
    }

    fn legacy() -> Self {
        Self { service: LEGACY_KEYCHAIN_SERVICE }
    }

    fn entry(&self, server: &str) -> HostResult<keyring::Entry> {
        keyring::Entry::new(self.service, server).map_err(|_| HostError::internal("The system keychain is not available"))
    }
}

impl SecretStore for KeychainStore {
    fn get(&self, server: &str) -> HostResult<Option<String>> {
        match self.entry(server)?.get_password() {
            Ok(secret) => Ok(Some(secret)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => Err(HostError::internal("Could not read from the system keychain")),
        }
    }

    fn set(&self, server: &str, secret: &str) -> HostResult<()> {
        self.entry(server)?.set_password(secret).map_err(|_| HostError::internal("Could not write to the system keychain"))
    }

    fn delete(&self, server: &str) -> HostResult<()> {
        match self.entry(server)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => Err(HostError::internal("Could not delete from the system keychain")),
        }
    }
}

/// Opens sign-in pages in the system browser, from the host: the webview has no opener permission.
/// Only `http(s)` URLs, passed as one argument (no shell).
struct SystemBrowser;

impl Browser for SystemBrowser {
    fn open(&self, url: &str) -> HostResult<()> {
        if !(url.starts_with("https://") || url.starts_with("http://")) || url.chars().any(char::is_control) {
            return Err(HostError::bad_argument("Only web addresses can be opened"));
        }
        #[cfg(target_os = "macos")]
        let mut command = std::process::Command::new("/usr/bin/open");
        #[cfg(target_os = "windows")]
        let mut command = {
            // `rundll32 url.dll,FileProtocolHandler <url>` opens the default browser without `cmd /c start`,
            // whose parser would treat `&` in the query as a command separator. By absolute path, so no
            // `rundll32.exe` next to the app or on PATH is picked instead.
            let mut c = std::process::Command::new(windows_tool(r"System32\rundll32.exe"));
            c.arg("url.dll,FileProtocolHandler");
            c
        };
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let mut command = std::process::Command::new("xdg-open");
        command.arg(url).stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        let mut child = command.spawn().map_err(|_| HostError::internal("Could not open the web browser"))?;
        // Reap the launcher in the background; the browser outlives it.
        std::thread::spawn(move || child.wait());
        Ok(())
    }
}

/// Shows a vault folder in Finder, File Explorer or the Linux file manager, or an entry in it selected. The host
/// passes only the canonical root of an open vault, and an entry it has checked under that root (`vault.reveal`); the
/// path goes to the launcher as one argument (no shell). The same for the folder a page's pictures were saved in
/// (`file.reveal_saved`), which the person picked, and for the settings file of an app Thoth sets up (`mcp.revealSetup`). An absolute path starts with `/` or a drive letter, so the
/// launcher cannot read it as an option.
///
/// An entry: macOS `open -R` (Finder, selected); Windows `explorer.exe /select,"<path>"`; Linux opens the folder that
/// holds it, as selecting is not portable.
struct SystemFileManager;

impl SystemFileManager {
    fn command(root: &std::path::Path, entry: Option<&std::path::Path>) -> HostResult<std::process::Command> {
        let shown = entry.unwrap_or(root);
        let plain = |p: &std::path::Path| p.is_absolute() && !p.as_os_str().to_string_lossy().chars().any(char::is_control);
        if !plain(root) || !plain(shown) || !shown.starts_with(root) {
            return Err(HostError::bad_argument("Only an open Private Space folder, or something in it, can be shown"));
        }
        #[cfg(target_os = "macos")]
        let command = {
            let mut command = std::process::Command::new("/usr/bin/open");
            if entry.is_some() {
                command.arg("-R");
            }
            command.arg(shown);
            command
        };
        #[cfg(target_os = "windows")]
        let command = {
            let mut command = std::process::Command::new(windows_tool("explorer.exe"));
            match entry {
                // As written, not re-quoted: Explorer reads `/select,"<path>"` and nothing else reliably. A Windows
                // path cannot hold `"`, and control characters were refused above.
                Some(path) => {
                    use std::os::windows::process::CommandExt;
                    let mut select = std::ffi::OsString::from("/select,\"");
                    select.push(path);
                    select.push("\"");
                    command.raw_arg(select);
                }
                None => {
                    command.arg(root);
                }
            }
            command
        };
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        let command = {
            let mut command = std::process::Command::new("xdg-open");
            // A folder opens as itself; a file, by the folder it is in (the file manager cannot be told to select it).
            let folder = match entry {
                Some(path) if !path.is_dir() => path.parent().unwrap_or(root),
                _ => shown,
            };
            command.arg(folder);
            command
        };
        Ok(command)
    }
}

/// A program in the Windows folder (`%SystemRoot%`, normally `C:\Windows`), by absolute path.
#[cfg(target_os = "windows")]
fn windows_tool(relative: &str) -> PathBuf {
    let root = std::env::var_os("SystemRoot").map(PathBuf::from).filter(|p| p.is_absolute()).unwrap_or_else(|| PathBuf::from(r"C:\Windows"));
    root.join(relative)
}

impl FileManager for SystemFileManager {
    fn reveal(&self, root: &std::path::Path, entry: Option<&std::path::Path>) -> HostResult<()> {
        let mut command = Self::command(root, entry)?;
        command.stdin(std::process::Stdio::null()).stdout(std::process::Stdio::null()).stderr(std::process::Stdio::null());
        let mut child = command.spawn().map_err(|_| HostError::internal("Could not open the file manager"))?;
        std::thread::spawn(move || child.wait());
        Ok(())
    }

    fn trash(&self, root: &std::path::Path, entry: &std::path::Path) -> HostResult<()> {
        if entry == root || !entry.is_absolute() || !entry.starts_with(root) {
            return Err(HostError::bad_argument("Only something inside an open Private Space can be deleted"));
        }
        trash::delete(entry).map_err(|e| HostError::internal(format!("Could not move it to the Trash: {e}")))
    }
}

/// Decodes `%XX` escapes (the header carries `encodeURIComponent(JSON.stringify(args))`).
fn percent_decode(input: &str) -> Option<String> {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// Splits an IPC request into (args, request bytes).
fn request_parts(body: &InvokeBody, header: Option<&str>) -> Result<(Value, Option<Vec<u8>>), HostError> {
    match body {
        InvokeBody::Json(value) => Ok((value.get("args").cloned().unwrap_or(Value::Null), None)),
        InvokeBody::Raw(bytes) => {
            let header = header.ok_or_else(|| HostError::bad_argument(format!("Raw requests need the {ARGS_HEADER} header")))?;
            let text = percent_decode(header).ok_or_else(|| HostError::bad_argument("Malformed arguments header"))?;
            let args = serde_json::from_str(&text).map_err(|_| HostError::bad_argument("Arguments header is not JSON"))?;
            Ok((args, Some(bytes.clone())))
        }
    }
}

fn contract_name(tauri_command: &str) -> Option<&'static str> {
    thoth_host::COMMANDS.iter().copied().find(|c| c.replace('.', "_") == tauri_command)
}

/// The shell's own commands (not the host's): Thoth's windows on a Private Space (ADR-0019), and the window
/// that prints a page (Export as PDF, 0.19.0).
pub const SHELL_COMMANDS: &[&str] = &["window_open", "window_close", "window_language", "file_promote", "export_open", "export_print"];
/// Sent to the other windows when the user closes one (never while the app quits): they forget it, so it does not come back.
pub const WINDOW_CLOSED_EVENT: &str = "thoth:window-closed";
/// The longest tab list a new window starts with (30 tabs of long paths fit many times over).
const MAX_LAUNCH_TABS: usize = 64 * 1024;
/// The most windows the app has open at once (each has its own index connection and watcher in the host).
const MAX_WINDOWS: usize = 8;
/// Sent to a window whose close button (or Quit) was used: it writes its edits, then closes itself with
/// `window_close` and `evenIfLast` (ADR-0019).
pub const CLOSE_REQUESTED_EVENT: &str = "thoth:close-requested";
/// How long a window has to answer `CLOSE_REQUESTED_EVENT` before the person is asked whether to close it anyway (a
/// hung page may have edits that are not saved).
const CLOSE_ANSWER_TIMEOUT: Duration = Duration::from_secs(4);

/// Is `label` one of the windows the app opens (`space-` and 1 to 32 lowercase letters or digits)? The capability
/// grants Thoth's commands to `main` and `space-*`; nothing else can be made through `window_open`.
fn is_window_label(label: &str) -> bool {
    has_id(label, "space-")
}

/// `label` is `prefix` and 1 to 32 lowercase letters or digits.
fn has_id(label: &str, prefix: &str) -> bool {
    label.strip_prefix(prefix).is_some_and(|id| (1..=32).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()))
}

/// Is `label` a window on one Markdown file the system handed over (`file-` and 1 to 32 lowercase letters or digits,
/// ADR-0057)? Only the shell makes these (`open_paths`); `capabilities/file.json` grants them the `opened.*` commands only.
fn is_file_window_label(label: &str) -> bool {
    has_id(label, "file-")
}

/// Is `label` the window that prints one page (`export-` and 1 to 32 lowercase letters or digits; Export as PDF)?
/// Only `export_open` makes these; `capabilities/export.json` grants them events, `export_print` and `window_close` only.
fn is_export_window_label(label: &str) -> bool {
    has_id(label, "export-")
}

/// `window_close` without `evenIfLast` (Cmd/Ctrl+W, or an export window done printing): does `caller` close, with the
/// windows `open`? An export window always does (alone, its going ends the app as the last window's would). Any other
/// window closes only when another page window stays: an export window does not count, or Cmd/Ctrl+W on the last tab
/// would leave only a print preview.
fn closes_without_asking<'a>(caller: &str, open: impl IntoIterator<Item = &'a str>) -> bool {
    is_export_window_label(caller) || open.into_iter().any(|label| label != caller && !is_export_window_label(label))
}
/// Does the shell ask `label` to write its edits before it closes (its close button, a Quit)? Not an export window: it
/// holds nothing, and off macOS its page sits in `window.print()`, which blocks it until the dialog closes, so it could
/// not answer. It closes at once (`export_done`).
fn asks_to_close(label: &str) -> bool {
    !is_export_window_label(label)
}
/// Sent to the window that opened an export window (`print.ts`): `{ window, error }`.
pub const EXPORT_DONE_EVENT: &str = "thoth:export-done";
/// Each open export window and the window it reports to, kept from `export_open` (never read back from the page).
static EXPORT_OPENERS: Mutex<BTreeMap<String, String>> = Mutex::new(BTreeMap::new());
/// The opener of export window `label`, once: whoever tells it first (closing, a Quit, or the window going) is the only one.
fn take_export_opener(label: &str) -> Option<String> {
    locked(&EXPORT_OPENERS).remove(label)
}
/// An export window goes without being asked: its opener hears it is done (as when the page reports itself), so its
/// export stops waiting. Also when it is destroyed, Quit or not, so an opener never waits on a window that is gone.
fn export_done<R: tauri::Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(opener) = take_export_opener(label) {
        let _ = app.emit_to(opener.as_str(), EXPORT_DONE_EVENT, serde_json::json!({ "window": label, "error": null }));
    }
}
/// Is `url` the app's own page, where an export window stays (a link in the page never opens there)? `tauri://localhost`
/// (macOS, Linux), `http(s)://tauri.localhost` (Windows), or the dev server `dev` while developing.
fn is_app_url(url: &tauri::Url, dev: Option<&tauri::Url>) -> bool {
    let host = url.host_str();
    (url.scheme() == "tauri" && host == Some("localhost"))
        || (matches!(url.scheme(), "http" | "https") && host == Some("tauri.localhost"))
        || dev.is_some_and(|dev| dev.origin() == url.origin())
}
/// macOS: how long the print sheet has to appear on the export window (a cold print system may look for printers
/// first), and how long it must stay gone (the print panel hands over to the "Save as PDF" sheet) before the window may
/// close.
#[cfg(target_os = "macos")]
const PRINT_SHEET_APPEARS: Duration = Duration::from_secs(30);
#[cfg(target_os = "macos")]
const PRINT_SHEET_GONE: Duration = Duration::from_secs(1);

/// `export_open`'s own checks, after `refuse_while_quitting`: only a page window (main or Space, the ones with the export
/// menu) starts an export, within the app's window cap.
fn may_open_export(caller: &str, open: usize) -> HostResult<()> {
    if caller != "main" && !is_window_label(caller) {
        return Err(HostError::not_allowed("Only a page window exports"));
    }
    if open >= MAX_WINDOWS {
        return Err(HostError::not_allowed(format!("Thoth opens at most {MAX_WINDOWS} windows: close one first")));
    }
    Ok(())
}

/// The window that prints one page, shown (it is the print preview: WebView2 draws its print dialog inside the page,
/// and a macOS print sheet needs a window on screen): the app's own `export.html`, told its label and the window to say
/// it is ready to (the opener). `title` names it, which the print dialog offers as the PDF's name.
fn export_window<R: tauri::Runtime>(app: &AppHandle<R>, label: &str, opener: &str, title: &str) -> tauri::Result<tauri::WebviewWindow<R>> {
    let title: String = title.chars().filter(|c| !c.is_control()).take(200).collect();
    let page = format!("export.html?window={label}&opener={}", query_escape(opener));
    let dev = if tauri::is_dev() { app.config().build.dev_url.clone() } else { None };
    WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .on_navigation(move |url| is_app_url(url, dev.as_ref()))
        .title(if title.trim().is_empty() { "Thoth".to_owned() } else { title })
        // About A4's proportions; the print layout sets the page itself.
        .inner_size(820.0, 1060.0)
        .min_inner_size(480.0, 480.0)
        .center()
        .resizable(true)
        .disable_drag_drop_handler()
        .build()
}

/// `export_print`, for an export window only: on macOS the shell prints the window's webview (WKWebView has no
/// `window.print()`) and answers "native" once the print sheet has gone, so the page never closes its window under the
/// print; elsewhere it answers "web" and the page calls `window.print()`, which returns when the dialog closes.
fn export_print<R: tauri::Runtime>(app: AppHandle<R>, caller: String, resolver: tauri::ipc::InvokeResolver<R>) {
    if !is_export_window_label(&caller) {
        return resolver.reject(HostError::not_allowed("Only an export window prints"));
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        resolver.respond(Ok(InvokeResponseBody::Json("\"web\"".to_owned())));
    }
    #[cfg(target_os = "macos")]
    std::thread::spawn(move || {
        let printed = main_thread(&app, {
            let (app, caller) = (app.clone(), caller.clone());
            move || app.get_webview_window(&caller).map(|w| w.print())
        });
        if let Some(Some(Err(e))) = printed {
            return resolver.reject(HostError::internal(format!("The page could not be printed: {e}")));
        }
        let tick = Duration::from_millis(250);
        let (mut waited, mut gone, mut seen) = (Duration::ZERO, Duration::ZERO, false);
        loop {
            std::thread::sleep(tick);
            waited += tick;
            let sheet = main_thread(&app, {
                let (app, caller) = (app.clone(), caller.clone());
                move || app.get_webview_window(&caller).map(|w| has_sheet(&w))
            });
            match sheet.flatten() {
                None => break, // the window went (closed, or a Quit)
                Some(true) => (seen, gone) = (true, Duration::ZERO),
                Some(false) => gone += tick,
            }
            if (seen && gone >= PRINT_SHEET_GONE) || (!seen && waited >= PRINT_SHEET_APPEARS) {
                break;
            }
        }
        resolver.respond(Ok(InvokeResponseBody::Json("\"native\"".to_owned())));
    });
}

/// macOS: runs `f` on the main thread and waits for its result (None when the main thread could not be reached).
#[cfg(target_os = "macos")]
fn main_thread<R: tauri::Runtime, T: Send + 'static>(app: &AppHandle<R>, f: impl FnOnce() -> T + Send + 'static) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::channel();
    app.run_on_main_thread(move || {
        let _ = tx.send(f());
    })
    .ok()?;
    rx.recv().ok()
}

/// macOS: does the window show a sheet (the print panel, or its "Save as PDF" panel)? Main thread only.
#[cfg(target_os = "macos")]
fn has_sheet<R: tauri::Runtime>(window: &tauri::WebviewWindow<R>) -> bool {
    let Ok(ns) = window.ns_window() else { return false };
    // SAFETY: Tauri's pointer to the live window's NSWindow, read on the main thread (`main_thread`).
    unsafe { (*ns.cast::<objc2_app_kit::NSWindow>()).attachedSheet().is_some() }
}

/// Sent to the window that has a Private Space open, to open one of its pages as a tab (ADR-0057): `{ root, page }`.
pub const OPEN_PAGE_EVENT: &str = "thoth:open-page";

/// What to do with one Markdown file the system handed over (ADR-0057).
#[derive(Debug, PartialEq)]
enum Open {
    /// Its Private Space is open in `window`: a tab there.
    Tab { window: String, root: String, page: String },
    /// Its Private Space is known but no window has it: a new window on it, with this page.
    NewSpace { root: String, page: String },
    /// Already open on its own in this window.
    Focus(String),
    /// Anywhere else: a new file window.
    NewFile(PathBuf),
}

/// Decides, for files already checked (`opened::check_opened`), where each opens. `recent` are the Private Spaces Thoth
/// opened before; `space_window` and `file_window` say which window has a Space or a file open now. Files that would need
/// a window past `MAX_WINDOWS` (with `windows` open now) are left out; the same file twice opens once.
fn plan_opens(
    paths: &[PathBuf],
    recent: &[String],
    space_window: impl Fn(&str) -> Option<String>,
    file_window: impl Fn(&Path) -> Option<String>,
    windows: usize,
) -> Vec<Open> {
    let mut plan: Vec<Open> = Vec::new();
    let mut windows = windows;
    let mut seen: BTreeSet<&Path> = BTreeSet::new();
    for path in paths {
        if !seen.insert(path) {
            continue;
        }
        let open = match thoth_host::opened::route(path, recent) {
            thoth_host::opened::Route::Space { root, page } => match space_window(&root) {
                Some(window) => Open::Tab { window, root, page },
                None => Open::NewSpace { root, page },
            },
            thoth_host::opened::Route::Loose(file) => match file_window(&file) {
                Some(window) => Open::Focus(window),
                None => Open::NewFile(file),
            },
        };
        if matches!(open, Open::NewSpace { .. } | Open::NewFile(_)) {
            if windows >= MAX_WINDOWS {
                continue;
            }
            windows += 1;
        }
        plan.push(open);
    }
    plan
}

/// Files the system handed over before the app could open them (macOS sends them before the first window exists).
/// Holds them until `ready`; after that nothing waits.
#[derive(Default)]
struct OpenQueue(Mutex<(bool, Vec<PathBuf>)>);

impl OpenQueue {
    /// Keeps `paths` while the app is not ready and says so (true); once ready, false: the caller opens them now.
    fn push(&self, paths: Vec<PathBuf>) -> bool {
        let mut state = locked(&self.0);
        if state.0 {
            return false;
        }
        state.1.extend(paths);
        true
    }

    /// The app is ready: what waited, once.
    fn ready(&self) -> Vec<PathBuf> {
        let mut state = locked(&self.0);
        state.0 = true;
        std::mem::take(&mut state.1)
    }
}

/// Percent-encodes everything but the unreserved characters, for a query value.
fn query_escape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    for b in value.bytes() {
        if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

/// A window `window_open` may make: its label, the app page it loads (with what it shows in the query) and where.
#[derive(Debug, PartialEq)]
struct NewWindow {
    label: String,
    page: String,
    at: Option<(f64, f64)>,
}

/// Checks a `window_open` request: a `space-` label, a Private Space the user opened (one of the host's recent
/// folders, which the host would open anyway), a bounded tab list and, if given, a finite screen point. The page is
/// always the app's own `index.html`; nothing in the request can name another address.
fn new_window(args: &Value, recent: &[String], open: usize) -> HostResult<NewWindow> {
    if open >= MAX_WINDOWS {
        return Err(HostError::not_allowed(format!("Thoth opens at most {MAX_WINDOWS} windows: close one first")));
    }
    let text = |key: &str| args.get(key).and_then(Value::as_str).ok_or_else(|| HostError::bad_argument(format!("{key} must be a string")));
    let label = text("id")?;
    if !is_window_label(label) {
        return Err(HostError::bad_argument("A window id is space- and lowercase letters or digits"));
    }
    let root = text("root")?;
    if !recent.iter().any(|r| r == root) {
        return Err(HostError::not_allowed("A new window opens only on a Private Space that was opened"));
    }
    let tabs = text("tabs")?;
    if tabs.len() > MAX_LAUNCH_TABS {
        return Err(HostError::bad_argument("Too many tabs for a new window"));
    }
    let at = match args.get("at") {
        None | Some(Value::Null) => None,
        Some(point) => {
            let (x, y) = (point.get("x").and_then(Value::as_f64), point.get("y").and_then(Value::as_f64));
            match (x, y) {
                (Some(x), Some(y)) if x.is_finite() && y.is_finite() => Some((x, y)),
                _ => return Err(HostError::bad_argument("at must be a point")),
            }
        }
    };
    let page = format!("index.html?window={label}&root={}&tabs={}", query_escape(root), query_escape(tabs));
    Ok(NewWindow { label: label.to_owned(), page, at })
}

/// Makes one of Thoth's windows on the app's own page `page`, focused, near `at` when given: the Space windows of
/// `window_open` and the windows `open_paths` makes for files the system handed over.
/// `overlay`: the title bar is drawn over the page, as in the main window (a Space window); a window on one file keeps
/// the native one (ADR-0063, macOS only).
fn build_window<R: tauri::Runtime>(
    app: &AppHandle<R>,
    label: &str,
    page: String,
    at: Option<(f64, f64)>,
    overlay: bool,
) -> tauri::Result<tauri::WebviewWindow<R>> {
    let mut builder = WebviewWindowBuilder::new(app, label, WebviewUrl::App(page.into()))
        .title("Thoth")
        .inner_size(1200.0, 800.0)
        .min_inner_size(720.0, 480.0)
        // Files dropped from the system arrive as the page's own drop events (images, ADR-0028), not as paths.
        .disable_drag_drop_handler()
        // Cmd/Ctrl + - = 0 zoom the page (WCAG 1.4.4), as in the main window (tauri.conf.json).
        .zoom_hotkeys_enabled(true)
        .focused(true);
    // The same translucent sidebar as the main window (tauri.macos.conf.json; ADR-0053 amendment).
    #[cfg(target_os = "macos")]
    {
        use tauri::utils::config::WindowEffectsConfig;
        use tauri::window::{Effect, EffectState};
        builder = builder.transparent(true).effects(WindowEffectsConfig {
            effects: vec![Effect::Sidebar],
            state: Some(EffectState::FollowsWindowActiveState),
            ..Default::default()
        });
        // The window buttons on the sidebar ground, on the one 16px left edge and centred on the 44px top bar
        // (tauri.macos.conf.json for the main window). The page marks its empty bar space as the drag region.
        if overlay {
            builder = builder.title_bar_style(tauri::TitleBarStyle::Overlay).hidden_title(true).traffic_light_position(tauri::LogicalPosition::new(16.0, 24.0));
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = overlay;
    // The tab was let go here: the new window's tab bar starts under the pointer.
    if let Some((x, y)) = at {
        builder = builder.position((x - 140.0).max(0.0), (y - 20.0).max(0.0));
    }
    builder.build()
}

/// A new window on the Private Space at `root`, opening its page `page` as a tab.
fn space_window<R: tauri::Runtime>(app: &AppHandle<R>, root: &str, page: &str) -> tauri::Result<()> {
    let label = new_label("space-");
    build_window(app, &label, format!("index.html?window={label}&root={}&page={}", query_escape(root), query_escape(page)), None, true).map(|_| ())
}

/// A new window id after `prefix`: 16 random lowercase hex digits.
fn new_label(prefix: &str) -> String {
    let mut bytes = [0u8; 8];
    let _ = getrandom::fill(&mut bytes);
    format!("{prefix}{}", bytes.iter().map(|b| format!("{b:02x}")).collect::<String>())
}

/// Files the system handed over before the app could open them (`OPENED.ready()` in `setup`).
static OPENED: OnceLock<OpenQueue> = OnceLock::new();

/// Opens Markdown files the system handed over (Open With, a Dock drop, a second launch; ADR-0057): each one is
/// checked, then opens as a tab of its Private Space or in a window of its own. Never logs a path, only counts.
fn open_paths<R: tauri::Runtime>(app: &AppHandle<R>, paths: Vec<PathBuf>) {
    let queue = OPENED.get_or_init(OpenQueue::default);
    if paths.is_empty() || queue.push(paths.clone()) {
        return;
    }
    let quitting = locked(&CLOSING).quitting();
    if opens_wait(quitting, EXITING.load(Ordering::SeqCst)) {
        locked(&DEFERRED).extend(paths);
        return;
    }
    let Some(host) = HOST.get().cloned() else { return };
    let checked: Vec<PathBuf> = paths.iter().filter_map(|p| thoth_host::opened::check_opened(p)).collect();
    let refused = paths.len() - checked.len();
    if refused > 0 {
        log::info!(target: "shell", "{refused} opened file(s) refused (not a Markdown file Thoth opens)");
    }
    let plan = plan_opens(&checked, &host.recent(), |root| host.owner_of_root(root), |file| host.file_owner(file), app.webview_windows().len());
    let skipped = checked.len() - plan.len();
    if skipped > 0 {
        log::info!(target: "shell", "{skipped} opened file(s) skipped: too many windows");
    }
    for open in plan {
        let focus = |label: &str| {
            if let Some(w) = app.get_webview_window(label) {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        };
        let made = match open {
            Open::Tab { window, root, page } => {
                // Pages listen for any target, so every window hears it: the payload names the one that acts.
                let _ = app.emit_to(window.as_str(), OPEN_PAGE_EVENT, serde_json::json!({ "window": window, "root": root, "page": page }));
                focus(&window);
                Ok(())
            }
            Open::Focus(window) => {
                focus(&window);
                Ok(())
            }
            Open::NewSpace { root, page } => space_window(app, &root, &page),
            Open::NewFile(path) => {
                let label = new_label("file-");
                let token = host.grant_file(&label, path);
                let page = format!("index.html?window={label}&file={}", query_escape(&token));
                build_window(app, &label, page, None, false).map(|_| ()).inspect_err(|_| host.forget_files(&label))
            }
        };
        if let Err(e) = made {
            log::warn!(target: "shell", "an opened file's window could not be made: {e}");
        }
    }
}

/// During a Quit a new window would outlive it: opened files wait until the Quit stops. On macOS `exiting` also covers
/// the moment after a Quit's last answer while its windows are being destroyed (a new one would hold a Dock Quit's reply).
fn opens_wait(quitting: bool, exiting: bool) -> bool {
    quitting || (cfg!(target_os = "macos") && exiting)
}

/// `window_open` and `window_close`, for the window that asked.
fn handle_shell(host: &'static OnceLock<Arc<Host>>, invoke: Invoke) -> bool {
    let webview = invoke.message.webview();
    let app = webview.app_handle().clone();
    let caller = webview.label().to_owned();
    let command = invoke.message.command().to_owned();
    // Answered when the print is over, not in one step on the main thread.
    if command == "export_print" {
        export_print(app, caller, invoke.resolver);
        return true;
    }
    let args = request_parts(invoke.message.payload(), None).map(|(args, _)| args);
    let (resolver, main) = (invoke.resolver, app.clone());
    let run = move || -> Result<InvokeResponseBody, InvokeError> {
        let args = args.map_err(InvokeError::from)?;
        match command.as_str() {
            "window_open" => {
                refuse_while_quitting()?;
                let host = host.get().cloned().ok_or_else(|| InvokeError::from(HostError::internal("Host is not ready")))?;
                let window = new_window(&args, &host.recent(), app.webview_windows().len()).map_err(InvokeError::from)?;
                if app.get_webview_window(&window.label).is_some() {
                    return Err(InvokeError::from(HostError::bad_argument("That window is open already")));
                }
                build_window(&app, &window.label, window.page, window.at, true)
                    .map_err(|e| InvokeError::from(HostError::internal(format!("The window could not be opened: {e}"))))?;
                Ok(InvokeResponseBody::Json("null".to_owned()))
            }
            "window_close" => {
                // Cmd/Ctrl+W: the last window stays (it gets an empty tab); closing it would quit the app. The answer to
                // its close button or Quit (`evenIfLast`, with the request's number) counts only for that request of
                // this window: `saved` (the default) closes it, or during a Quit once every window has saved;
                // `saved: false` keeps it open and stops a Quit. `discard`: the person chose to close it and lose
                // what could not be saved. True when the window closes (or waits to, in a Quit).
                let flag = |name: &str, default: bool| match args.get(name) {
                    None | Some(Value::Null) => Ok(default),
                    Some(Value::Bool(b)) => Ok(*b),
                    Some(_) => Err(InvokeError::from(HostError::bad_argument(format!("{name} must be a boolean")))),
                };
                let (even_if_last, saved, discard) = (flag("evenIfLast", false)?, flag("saved", true)?, flag("discard", false)?);
                let closes = if discard {
                    locked(&CLOSING).discard();
                    destroy(&app, &caller);
                    true
                } else if even_if_last {
                    let request =
                        args.get("request").and_then(Value::as_u64).ok_or_else(|| InvokeError::from(HostError::bad_argument("request must be a number")))?;
                    let answer = locked(&CLOSING).answer(&caller, request, saved);
                    let closes = matches!(&answer, Answer::Close(_) | Answer::Wait | Answer::QuitDone(_));
                    settle(&app, &caller, answer);
                    closes
                } else {
                    let closes = closes_without_asking(&caller, app.webview_windows().keys().map(String::as_str));
                    if closes && let Some(window) = app.get_webview_window(&caller) {
                        if !saved {
                            locked(&CLOSING).discard();
                        }
                        window.destroy().map_err(|e| InvokeError::from(HostError::internal(format!("The window could not be closed: {e}"))))?;
                    }
                    closes
                };
                Ok(InvokeResponseBody::Json(closes.to_string()))
            }
            // The page's language, for the shell's question if the page stops answering.
            "window_language" => {
                let lang = args
                    .get("lang")
                    .and_then(Value::as_str)
                    .and_then(Lang::parse)
                    .ok_or_else(|| InvokeError::from(HostError::bad_argument("lang must be en or th")))?;
                locked(&LANGUAGES).insert(caller.clone(), lang);
                Ok(InvokeResponseBody::Json("null".to_owned()))
            }
            // A file window's "Open its folder as a Private Space" (ADR-0057): the folder is allowed as if picked (when it
            // may be a Private Space), a Space window opens on it with this file's tab, and the file window closes.
            "file_promote" => {
                let host = host.get().cloned().ok_or_else(|| InvokeError::from(HostError::internal("Host is not ready")))?;
                if !is_file_window_label(&caller) {
                    return Err(InvokeError::from(HostError::not_allowed("Only a file window opens its folder")));
                }
                refuse_while_quitting()?;
                let token = args.get("token").and_then(Value::as_str).ok_or_else(|| InvokeError::from(HostError::bad_argument("token must be a string")))?;
                let (folder, name) = host.promote_file(&caller, token).map_err(InvokeError::from)?;
                // The file window closes only once the Space window is there; it gives its file back as it goes.
                space_window(&app, &folder.to_string_lossy(), &name)
                    .map_err(|e| InvokeError::from(HostError::internal(format!("The window could not be opened: {e}"))))?;
                if let Some(window) = app.get_webview_window(&caller) {
                    let _ = window.destroy();
                }
                Ok(InvokeResponseBody::Json("null".to_owned()))
            }
            // Export as PDF: a window on `export.html`, which the caller then hands the page (`print.ts`). Its label.
            "export_open" => {
                refuse_while_quitting()?;
                may_open_export(&caller, app.webview_windows().len()).map_err(InvokeError::from)?;
                let title = args.get("title").and_then(Value::as_str).unwrap_or_default();
                let label = new_label("export-");
                locked(&EXPORT_OPENERS).insert(label.clone(), caller.clone());
                export_window(&app, &label, &caller, title).map_err(|e| {
                    take_export_opener(&label);
                    InvokeError::from(HostError::internal(format!("The window could not be opened: {e}")))
                })?;
                Ok(InvokeResponseBody::Json(Value::from(label).to_string()))
            }
            _ => Err(InvokeError::from(HostError::bad_argument("Unknown shell command"))),
        }
    };
    // Sent from a task: on macOS it runs on the main thread after this IPC callback returns, never inside it.
    tauri::async_runtime::spawn(async move { on_main(&main, move || resolver.respond(run())) });
    true
}

fn handle(host: &'static OnceLock<Arc<Host>>, invoke: Invoke) -> bool {
    if SHELL_COMMANDS.contains(&invoke.message.command()) {
        return handle_shell(host, invoke);
    }
    let Some(command) = contract_name(invoke.message.command()) else { return false };
    // Vaults a window opens and agent runs it starts are its own: they end when it closes.
    let owner = invoke.message.webview().label().to_owned();
    let Some(host) = host.get().cloned() else {
        invoke.resolver.reject(HostError::internal("Host is not ready"));
        return true;
    };
    let header = invoke.message.headers().get(ARGS_HEADER).and_then(|v| v.to_str().ok()).map(str::to_owned);
    let parts = request_parts(invoke.message.payload(), header.as_deref());
    invoke.resolver.respond_async_serialized(async move {
        let (args, bytes) = parts.map_err(InvokeError::from)?;
        // Host calls block (disk, SQLite, native dialogs); keep them off the async runtime and main thread.
        let reply = tauri::async_runtime::spawn_blocking(move || host.call_as(&owner, command, &args, bytes.as_deref()))
            .await
            .map_err(|_| InvokeError::from(HostError::internal("Host call panicked")))?;
        match reply {
            Ok((_, Some(bytes))) => Ok(InvokeResponseBody::Raw(bytes)),
            Ok((value, None)) => Ok(InvokeResponseBody::Json(value.to_string())),
            Err(error) => {
                // The code only: a message can hold a name or a path.
                log::warn!(target: "host", "{command} failed: {}", error.code);
                Err(InvokeError::from(error))
            }
        }
    });
    true
}

/// The id of the macOS menu's own Quit item.
#[cfg(target_os = "macos")]
const QUIT_MENU_ID: &str = "thoth-quit";

/// The macOS menu bar: Tauri's default menu without "Close Window", whose Cmd+W would close the app window before
/// the page sees the key. Cmd+W closes a tab (ADR-0016 rule 5); the window's red button still closes the window, once
/// its page has written its edits. Quit is the app's own item for the same reason (ADR-0019).
#[cfg(target_os = "macos")]
fn app_menu<R: tauri::Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    use tauri::menu::{AboutMetadata, Menu, MenuItem, PredefinedMenuItem, Submenu};
    let name = app.package_info().name.clone();
    let app_menu = Submenu::with_items(
        app,
        &name,
        true,
        &[
            &PredefinedMenuItem::about(app, None, Some(AboutMetadata::default()))?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::services(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            // Not the predefined Quit, which ends the app at once: this one lets every window write its edits first.
            &MenuItem::with_id(app, QUIT_MENU_ID, format!("Quit {name}"), true, Some("CmdOrCtrl+Q"))?,
        ],
    )?;
    // Edit keeps the system clipboard and undo keys working in the webview, as in the default menu.
    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
        ],
    )?;
    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
            &PredefinedMenuItem::separator(app)?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;
    Menu::with_items(app, &[&app_menu, &edit, &window])
}

static HOST: OnceLock<Arc<Host>> = OnceLock::new();
/// Set once the app is quitting: windows destroyed then are not "closed by the user" (they come back next time).
static EXITING: AtomicBool = AtomicBool::new(false);
/// Windows asked to close (their close button, or Quit) that have not answered yet, and a Quit waiting for them.
static CLOSING: Mutex<Closing> = Mutex::new(Closing::new());
/// Set by "Restart now" (ADR-0034): when the app exits, it starts the new version (`PluginInstaller::finish`).
static RESTARTING: AtomicBool = AtomicBool::new(false);
/// Set when the app is asked to exit with no window left: every window wrote its edits and closed (Quit, or the last
/// window's close button; on macOS also a Dock Quit or logout, through `dock_quit`). Not set by an exit that skips the
/// windows (Windows shutting down, or macOS when the Dock Quit hook is not installed), so those never install at quit.
static SAVED_EXIT: AtomicBool = AtomicBool::new(false);
static INSTALLER: OnceLock<Arc<PluginInstaller>> = OnceLock::new();
/// Releases still ending in the background: the app waits for them before it exits, so no agent run outlives it.
static RELEASING: Mutex<Vec<tauri::async_runtime::JoinHandle<()>>> = Mutex::new(Vec::new());

fn locked<T>(mutex: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Ends what the window `label` held (ADR-0019): its handles stop working now, on the event loop; the watchers, index
/// connections, agent processes and run folders end on a blocking thread, then `then` runs.
fn release_in_background(label: &str, then: impl FnOnce() + Send + 'static) {
    let detached = HOST.get().map(|host| host.detach(label));
    let task = tauri::async_runtime::spawn_blocking(move || {
        if let Some(detached) = detached {
            detached.end();
        }
        then();
    });
    locked(&RELEASING).push(task);
}

/// What the shell does with a window's answer to a close request (ADR-0019). `(label, request)` pairs name a request.
#[derive(Debug, PartialEq)]
enum Answer {
    /// The window was not asked this request (another window's, or an older one), or answered it already: nothing happens.
    NotAsked,
    /// It saved: destroy it.
    Close(String),
    /// A Quit waits for the other windows to save.
    Wait,
    /// Its edits could not be saved (or the person kept it open): it stays open, and its request is given up.
    Stay(u64),
    /// Its edits could not be saved during a Quit: every window stays open, and every request of the Quit is given up
    /// (the windows that saved, and the ones still saving), the answering window's too. True when a Dock Quit joined
    /// this Quit: it is answered NO (taken where the Quit stops, so a later Dock Quit is not).
    QuitStopped(Vec<(String, u64)>, bool),
    /// Every window asked by the Quit saved: these close once the shell finds no window the Quit did not ask
    /// (`Closing::end_quit`); otherwise it asks those (`Closing::rejoin`). Until then the Quit is still going.
    QuitDone(Vec<(String, u64)>),
}

/// The windows asked to close, each with its request's number (the page sends it back with its answer, so a late answer
/// to an older request, or a timer of one, never acts on a newer one), and during a Quit (or a restart into an update,
/// ADR-0034) the windows that saved, with their requests, waiting for the others. No window closes for a Quit until every
/// window has saved. A window whose page reloads is asked again: what it saved before counts no more.
#[derive(Debug)]
struct Closing {
    asked: BTreeMap<String, u64>,
    quit: Option<BTreeMap<String, u64>>,
    /// Windows asked again because their page reloaded: the request goes out once the new page has loaded.
    reloading: BTreeSet<String>,
    asks: u64,
    /// The user chose to lose an unsaved window, or asked to close one anyway during the current Quit.
    unsaved_close: bool,
    forced: BTreeSet<String>,
    /// The Quit ended (`end_quit`): every open window saved for it and is being destroyed; the app is ending.
    done: bool,
    /// macOS: a Dock Quit or logout waits for AppKit's one reply (`dock_quit`), given when the Quit ends or stops.
    terminate_pending: bool,
    /// False once the system asked the app to end (a Dock Quit, logout, restart or shutdown): those save but never
    /// install. Only Thoth's own Quit installs (ADR-0063).
    install: bool,
}

impl Default for Closing {
    fn default() -> Self {
        Self::new()
    }
}

impl Closing {
    const fn new() -> Self {
        Self {
            asked: BTreeMap::new(),
            quit: None,
            reloading: BTreeSet::new(),
            asks: 0,
            unsaved_close: false,
            forced: BTreeSet::new(),
            done: false,
            terminate_pending: false,
            install: true,
        }
    }

    fn next(&mut self, label: &str) -> u64 {
        self.asks += 1;
        self.asked.insert(label.to_owned(), self.asks);
        self.asks
    }

    /// The close button asks the window: its request's number, or None when it was asked already and has not answered.
    fn ask(&mut self, label: &str) -> Option<u64> {
        if self.asked.contains_key(label) { None } else { Some(self.next(label)) }
    }

    /// A Quit asks every window in `labels` at once, before any answer can count: the requests to send (a window asked
    /// already keeps its request). None while a Quit is going, or done and closing its windows: it is that Quit.
    fn start_quit(&mut self, labels: &[String]) -> Option<Vec<(String, u64)>> {
        if self.quit.is_some() || self.done {
            return None;
        }
        self.quit = Some(BTreeMap::new());
        let mut sent = Vec::new();
        for label in labels {
            if !self.asked.contains_key(label) {
                sent.push((label.clone(), self.next(label)));
            }
        }
        Some(sent)
    }

    fn quitting(&self) -> bool {
        self.quit.is_some()
    }

    /// Is `label` still to answer request `n`?
    fn waiting(&self, label: &str, n: u64) -> bool {
        self.asked.get(label) == Some(&n)
    }

    fn answer(&mut self, label: &str, request: u64, saved: bool) -> Answer {
        // A window that saved for a Quit and then unlocked itself (no close came) takes its answer back: what it holds
        // now may not be saved, so the Quit stops rather than close it.
        let withdrawn = !saved && self.quit.as_ref().is_some_and(|ready| ready.get(label) == Some(&request));
        if withdrawn {
            self.quit.as_mut().map(|ready| ready.remove(label));
        } else if self.waiting(label, request) {
            self.asked.remove(label);
        } else {
            return Answer::NotAsked;
        }
        match (&mut self.quit, saved) {
            (None, true) => Answer::Close(label.to_owned()),
            (None, false) => Answer::Stay(request),
            (Some(ready), true) => {
                ready.insert(label.to_owned(), request);
                self.finish_quit().map_or(Answer::Wait, Answer::QuitDone)
            }
            (Some(ready), false) => {
                // Every request of this Quit is given up: the windows still saving answer nothing any more.
                let mut given_up: Vec<(String, u64)> = std::mem::take(ready).into_iter().chain(std::mem::take(&mut self.asked)).collect();
                given_up.push((label.to_owned(), request));
                self.quit = None;
                self.reloading.clear();
                self.forced.clear();
                let pending = self.take_pending();
                // A NO ends the Dock Quit: its "no install" does not outlive it, so a later Cmd+Q installs.
                self.install |= pending;
                Answer::QuitStopped(given_up, pending)
            }
        }
    }

    fn close_timeout(&mut self, label: &str, request: u64, close: bool) -> Answer {
        if close && self.waiting(label, request) {
            if self.quitting() {
                self.forced.insert(label.to_owned());
            } else {
                self.discard();
            }
        }
        self.answer(label, request, close)
    }

    fn discard(&mut self) {
        self.unsaved_close = true;
    }

    fn saved_exit(&self) -> bool {
        !self.unsaved_close && self.forced.is_empty()
    }

    /// The window was destroyed. During a Quit it no longer holds the others up: the Quit's windows, if it is done.
    fn gone(&mut self, label: &str) -> Option<Vec<(String, u64)>> {
        let forced = self.forced.remove(label);
        let unanswered = self.asked.remove(label).is_some();
        if forced || unanswered {
            self.discard();
        }
        self.reloading.remove(label);
        self.quit.as_mut()?.remove(label);
        self.finish_quit()
    }

    /// The window's page started loading again: an answer it gave, or a request it had, belonged to the old page. It is
    /// asked again (`after_reload`) once the new page has loaded. The new request when it was part of a close: its
    /// timer starts now, so a page that never finishes loading cannot hold a Quit forever.
    fn reloaded(&mut self, label: &str) -> Option<u64> {
        let saved = self.quit.as_mut().is_some_and(|ready| ready.remove(label).is_some());
        if !saved && !self.asked.contains_key(label) {
            return None;
        }
        self.forced.remove(label);
        self.reloading.insert(label.to_owned());
        Some(self.next(label))
    }

    /// The new page of a window asked again (`reloaded`) has loaded: the request to send it.
    fn after_reload(&mut self, label: &str) -> Option<u64> {
        if !self.reloading.remove(label) {
            return None;
        }
        self.asked.get(label).copied()
    }

    /// The Quit was done, but `extra` windows it never asked are open (one opened meanwhile): it goes on, with what
    /// was saved, and asks those. The requests to send (none when it stopped meanwhile).
    fn rejoin(&mut self, extra: &[String]) -> Vec<(String, u64)> {
        if self.quit.is_none() {
            return Vec::new();
        }
        let mut sent = Vec::new();
        for label in extra {
            if !self.asked.contains_key(label) {
                sent.push((label.clone(), self.next(label)));
            }
        }
        sent
    }

    /// Every window asked has saved: the windows of `QuitDone`. The Quit goes on until `end_quit` or `rejoin`.
    fn finish_quit(&self) -> Option<Vec<(String, u64)>> {
        if !self.asked.is_empty() {
            return None;
        }
        self.quit.as_ref().map(|ready| ready.iter().map(|(label, n)| (label.clone(), *n)).collect())
    }

    /// The shell found no window the done Quit did not ask: it ends (`done`), and these windows close. None when it
    /// stopped meanwhile, or a window must save again (its page reloaded).
    fn end_quit(&mut self) -> Option<Vec<(String, u64)>> {
        if !self.asked.is_empty() {
            return None;
        }
        let ready = self.quit.take()?;
        self.done = true;
        Some(ready.into_iter().collect())
    }

    /// macOS asks whether the app may end (a Dock Quit, logout, restart or shutdown) with `windows` open. Decided here,
    /// under the lock where a Quit ends and stops (`should_terminate`). Never an install: a logout that follows a pending
    /// Dock Quit is not asked again by AppKit, so the quit event's reason cannot tell them apart.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    fn terminate(&mut self, windows: usize) -> Terminate {
        self.install = false;
        let decision = should_terminate(windows, self.done, self.quitting(), self.terminate_pending);
        if decision != Terminate::Now {
            self.terminate_pending = true;
        }
        decision
    }

    /// Whether a Dock Quit waits for its reply; it is answered at most once, so this takes it.
    fn take_pending(&mut self) -> bool {
        std::mem::take(&mut self.terminate_pending)
    }

    fn install_allowed(&self) -> bool {
        self.install
    }
}

/// The language a window's page last reported (`window_language`), for the shell's own question about it: a page that
/// does not answer cannot say it then.
#[derive(Clone, Copy, Debug, PartialEq)]
enum Lang {
    En,
    Th,
}

impl Lang {
    fn parse(code: &str) -> Option<Self> {
        match code {
            "en" => Some(Self::En),
            "th" => Some(Self::Th),
            _ => None,
        }
    }
}

static LANGUAGES: Mutex<BTreeMap<String, Lang>> = Mutex::new(BTreeMap::new());

/// The question about a window that does not answer a close request.
struct NotAnswering {
    message: String,
    keep: String,
    close: String,
    cancel: String,
}

fn not_answering(lang: Lang, title: &str) -> NotAnswering {
    let (message, keep, close, cancel) = match lang {
        Lang::En => (
            format!(
                "“{title}” is not answering. It may have edits that are not saved yet. Keep it open to save or copy them, or close it anyway and lose them."
            ),
            "Keep open",
            "Close anyway",
            "Cancel",
        ),
        Lang::Th => {
            (format!("“{title}” ไม่ตอบสนอง อาจมีการแก้ไขที่ยังไม่ได้บันทึก เปิดไว้ต่อเพื่อบันทึกหรือคัดลอกข้อความก่อน หรือปิดเลยแล้วการแก้ไขนั้นจะหายไป"), "เปิดไว้ต่อ", "ปิดเลย", "ยกเลิก")
        }
    };
    NotAnswering { message, keep: keep.to_owned(), close: close.to_owned(), cancel: cancel.to_owned() }
}

/// Only a click on "Close anyway" closes: Return (the first button, Keep open), Esc and closing the question keep it.
fn closes_anyway(result: &tauri_plugin_dialog::MessageDialogResult, words: &NotAnswering) -> bool {
    matches!(result, tauri_plugin_dialog::MessageDialogResult::Custom(label) if *label == words.close)
}

/// An exit asked for with windows open (by the system, or a plugin) goes through Quit, so they save first.
fn prevents_exit(windows: usize) -> bool {
    windows > 0
}

/// AppKit's answer to "may the app end?" (Dock Quit, logout): at once, or after every window has saved.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Terminate {
    Now,
    /// Answer later, and start Thoth's Quit: every window saves, then the reply goes.
    Later,
    /// Answer later; a Quit already going (or a pending Dock Quit) replies when it ends. Nothing new starts.
    Join,
}

/// `done`: Thoth's Quit or Restart has every window saved, and they are going (`Closing::done`). `quitting`: it still
/// waits for windows to save (`Closing::quitting`). `pending`: a Dock Quit is waiting already. Thoth's own exits never
/// send `terminate:` (tao exits with `stop:`), so the only Now with windows open is after a Quit is done.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn should_terminate(windows: usize, done: bool, quitting: bool, pending: bool) -> Terminate {
    if windows == 0 {
        Terminate::Now
    } else if pending || quitting {
        Terminate::Join
    } else if done {
        Terminate::Now
    } else {
        Terminate::Later
    }
}

/// How a pending Dock Quit's Quit settled.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum QuitOutcome {
    Saved,
    ClosedAnyway,
    Stopped,
}

/// What AppKit hears when a pending Dock Quit settles: Some(true) = YES, Some(false) = NO, None = not pending.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn terminate_reply(pending: bool, outcome: QuitOutcome) -> Option<bool> {
    pending.then_some(outcome != QuitOutcome::Stopped)
}

/// Sent to the windows that saved for a Quit that stopped (another window could not save): they unlock and go on.
pub const CLOSE_CANCELLED_EVENT: &str = "thoth:close-cancelled";

/// Files the system asked to open during a Quit: opened once it stops (a Quit that ends drops them, as the app goes).
static DEFERRED: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

/// Brings the window `label` to the front.
fn show_window<R: tauri::Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.unminimize();
        let _ = window.set_focus();
    }
}

/// macOS: runs `f` on the main thread, where every step of a Quit runs (the hook, window events, page loads, the
/// Run events), one at a time: no window opens, and no answer counts, half-way through another step, and a Dock Quit's
/// reply goes in the same step as the Quit ends or stops (ADR-0019). Elsewhere it runs here, as in 0.18.0.
fn on_main<R: tauri::Runtime>(app: &AppHandle<R>, f: impl FnOnce() + Send + 'static) {
    #[cfg(target_os = "macos")]
    if app.run_on_main_thread(f).is_err() {
        log::warn!(target: "shell", "a window step could not reach the main thread");
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        f();
    }
}

fn destroy<R: tauri::Runtime>(app: &AppHandle<R>, label: &str) {
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.destroy();
    }
}

/// Tells the window that the shell gave up its close request `request`: it unlocks.
fn give_up<R: tauri::Runtime>(app: &AppHandle<R>, label: &str, request: u64) {
    let _ = app.emit_to(label, CLOSE_CANCELLED_EVENT, serde_json::json!({ "window": label, "request": request }));
}

/// Acts on a window's answer (`Closing::answer`). Every request given up is told to its window, so it unlocks. A stopped
/// Quit is no longer one: the app stays, a restart into an update is ready again, and the window that needs attention
/// comes to the front (its page says what was not saved). Not under the `CLOSING` lock: destroying a window runs the
/// Destroyed handler, which takes it.
fn settle<R: tauri::Runtime>(app: &AppHandle<R>, label: &str, answer: Answer) {
    #[cfg(target_os = "macos")]
    debug_assert!(objc2::MainThreadMarker::new().is_some(), "a Quit settles on the main thread");
    match answer {
        Answer::NotAsked | Answer::Wait => {}
        Answer::Close(label) => destroy(app, &label),
        Answer::Stay(request) => {
            give_up(app, label, request);
            show_window(app, label);
        }
        Answer::QuitStopped(given_up, pending) => {
            EXITING.store(false, Ordering::SeqCst);
            // A Dock Quit, logout or shutdown that joined this Quit is cancelled (never pending off macOS).
            #[cfg(target_os = "macos")]
            dock_quit::reply(app, pending, QuitOutcome::Stopped);
            #[cfg(not(target_os = "macos"))]
            let _ = pending;
            if RESTARTING.swap(false, Ordering::SeqCst)
                && let Some(host) = HOST.get()
            {
                host.restart_stopped();
            }
            for (window, request) in given_up {
                give_up(app, &window, request);
            }
            show_window(app, label);
            let deferred = std::mem::take(&mut *locked(&DEFERRED));
            if !deferred.is_empty() {
                open_paths(app, deferred);
            }
        }
        Answer::QuitDone(ready) => {
            let (extra, exports): (Vec<String>, Vec<String>) =
                app.webview_windows().keys().filter(|l| !ready.iter().any(|(r, _)| r == *l)).cloned().partition(|label| asks_to_close(label));
            close_exports(app, &exports);
            if extra.is_empty() {
                let ended = locked(&CLOSING).end_quit();
                for (label, _) in ended.into_iter().flatten() {
                    destroy(app, &label);
                }
            } else {
                let sent = locked(&CLOSING).rejoin(&extra);
                for (label, request) in sent {
                    send_close_request(app, &label, request);
                }
            }
        }
    }
}

/// Asks the window `label` to write its edits and close itself (its close button).
fn ask_to_close<R: tauri::Runtime>(app: &AppHandle<R>, label: &str) {
    let ask = locked(&CLOSING).ask(label);
    if let Some(request) = ask {
        send_close_request(app, label, request);
    }
}

/// Sends `CLOSE_REQUESTED_EVENT` with the window and the request's number (a page's listener hears events sent to every
/// window), answered by `window_close` with `evenIfLast` and that number. A page that does not answer within
/// `CLOSE_ANSWER_TIMEOUT` (hung, or still saving) is not closed without asking: the person chooses to keep it open
/// (the default; it stops a Quit) or, with a click, to close it anyway.
fn send_close_request<R: tauri::Runtime>(app: &AppHandle<R>, label: &str, request: u64) {
    emit_close_request(app, label, request);
    time_close_request(app, label, request);
}

fn emit_close_request<R: tauri::Runtime>(app: &AppHandle<R>, label: &str, request: u64) {
    let _ = app.emit_to(label, CLOSE_REQUESTED_EVENT, serde_json::json!({ "window": label, "request": request }));
}

/// After `CLOSE_ANSWER_TIMEOUT`, asks the person about a window still to answer `request`.
fn time_close_request<R: tauri::Runtime>(app: &AppHandle<R>, label: &str, request: u64) {
    let (app, label) = (app.clone(), label.to_owned());
    std::thread::spawn(move || {
        std::thread::sleep(CLOSE_ANSWER_TIMEOUT);
        let unanswered = locked(&CLOSING).waiting(&label, request);
        let Some(window) = app.get_webview_window(&label).filter(|_| unanswered) else { return };
        let title = window.title().ok().filter(|t| !t.trim().is_empty()).unwrap_or_else(|| "Thoth".to_owned());
        let lang = locked(&LANGUAGES).get(&label).copied().unwrap_or(Lang::En);
        let words = not_answering(lang, &title);
        let result = app
            .dialog()
            .message(words.message.clone())
            .title("Thoth")
            .kind(tauri_plugin_dialog::MessageDialogKind::Warning)
            .buttons(tauri_plugin_dialog::MessageDialogButtons::YesNoCancelCustom(words.keep.clone(), words.close.clone(), words.cancel.clone()))
            .parent(&window)
            .blocking_show_with_result();
        let close = closes_anyway(&result, &words);
        let main = app.clone();
        on_main(&main, move || {
            // It answered while the question was up: that answer counted, and `answer` says so.
            let answer = locked(&CLOSING).close_timeout(&label, request, close);
            settle(&app, &label, answer);
        });
    });
}

/// Quit (Cmd+Q on macOS, an exit the system asks for), and a restart into an update (ADR-0034): every window is asked at
/// once to write its edits, as with its close button, and the windows close only once every one of them has; the app
/// exits when the last one has gone. A window that could not save stays, and so do the others (the Quit stops). A
/// second Quit while one is going is that one. The windows open now are not forgotten: they come back with the Space.
fn quit<R: tauri::Runtime>(app: &AppHandle<R>) {
    let (labels, exports): (Vec<String>, Vec<String>) = app.webview_windows().keys().cloned().partition(|label| asks_to_close(label));
    if labels.is_empty() {
        EXITING.store(true, Ordering::SeqCst);
        if exports.is_empty() {
            return app.exit(0);
        }
        // The app ends when the last of them has gone.
        return close_exports(app, &exports);
    }
    let sent = locked(&CLOSING).start_quit(&labels);
    let Some(sent) = sent else { return };
    EXITING.store(true, Ordering::SeqCst);
    close_exports(app, &exports);
    for (label, request) in sent {
        send_close_request(app, &label, request);
    }
}

/// Export windows are never asked (`asks_to_close`): they close at once, their openers told.
fn close_exports<R: tauri::Runtime>(app: &AppHandle<R>, labels: &[String]) {
    for label in labels {
        export_done(app, label);
        destroy(app, label);
    }
}

/// While a Quit is going, no new window opens (it would outlive the Quit): `window_open`, `file_promote` and
/// `export_open` refuse. On macOS also once it ended, while its windows go (a new one would hold a Dock Quit's reply).
fn refuse_while_quitting() -> Result<(), InvokeError> {
    quit_refusal(&locked(&CLOSING)).map_err(InvokeError::from)
}

fn quit_refusal(closing: &Closing) -> HostResult<()> {
    if opens_wait(closing.quitting(), closing.done) {
        return Err(HostError::not_allowed("Thoth is closing"));
    }
    Ok(())
}

/// Moves the app data folder of the old identifier to this one's, once (ADR-0031). The same folder Tauri's
/// `app_data_dir` gives (`dirs::data_dir()` joined with the identifier; this app sets no directory override). A failed
/// move is not fatal: the app starts with a new folder and the old one stays on disk.
fn move_legacy_data_dir(identifier: &str) {
    if let Some(data) = dirs::data_dir() {
        let _ = thoth_host::data_dir::move_legacy(&data.join(thoth_host::data_dir::LEGACY_IDENTIFIER), &data.join(identifier));
    }
}

/// One line of `thoth.log`, after its time: every record, Thoth's and other crates', is redacted on the way in.
fn log_line(level: log::Level, target: &str, message: &str) -> String {
    format!("{level} {target}: {}", thoth_host::diagnostics::redact(message))
}

/// Panics go to the log too (the formatter redacts any path in the message), then to the previous hook. Call once.
fn install_panic_hook() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let payload = info.payload();
        let payload = payload.downcast_ref::<&str>().copied().or_else(|| payload.downcast_ref::<String>().map(String::as_str)).unwrap_or("non-string payload");
        // Forward slashes on every OS, so a Windows location reads (and is kept by `redact`) like the others.
        let at = info.location().map_or_else(|| "unknown location".to_owned(), |l| format!("{}:{}:{}", l.file().replace('\\', "/"), l.line(), l.column()));
        // The location first: `redact` takes a path to the line's end, so one in the payload would swallow it.
        log::error!(target: "panic", "at {at}: {payload}");
        previous(info);
    }));
}

/// The local log (ADR-0040): one small rotating `thoth.log` in the OS log folder, UTC, Info and up (other crates Warn).
/// Used from the host only: the plugin is never registered, so the webview has no `log` command (and no `log:` permission).
fn attach_log(app: &AppHandle) -> bool {
    use tauri_plugin_log::{RotationStrategy, Target, TargetKind, TimezoneStrategy};
    let mut builder = tauri_plugin_log::Builder::new()
        .clear_targets()
        .target(Target::new(TargetKind::LogDir { file_name: Some("thoth".into()) }))
        .max_file_size(1_000_000)
        .rotation_strategy(RotationStrategy::KeepSome(2))
        .level(log::LevelFilter::Info)
        // Settings can turn the log off: every record is dropped while it is.
        .filter(|_| thoth_host::diagnostics::log_enabled())
        // Replaces the plugin's default format, so the time (UTC) is written here.
        .format(|out, message, record| {
            let now = TimezoneStrategy::UseUtc.get_now();
            out.finish(format_args!(
                "[{}-{:02}-{:02}][{:02}:{:02}:{:02}] {}",
                now.year(),
                u8::from(now.month()),
                now.day(),
                now.hour(),
                now.minute(),
                now.second(),
                log_line(record.level(), record.target(), &message.to_string())
            ))
        });
    // fern matches a target or its `::` modules only: `tauri` does not cover `tauri_runtime_wry`.
    for noisy in ["tao", "wry", "reqwest", "hyper", "hyper_util", "rustls", "tauri", "tauri_runtime_wry", "tauri_plugin_updater"] {
        builder = builder.level_for(noisy, log::LevelFilter::Warn);
    }
    // `split`, not `.plugin(builder.build())`: a log that can't be opened must never stop the app from starting.
    match builder.split(app) {
        Ok((_plugin, max_level, logger)) => tauri_plugin_log::attach_logger(max_level, logger).is_ok(),
        Err(_) => false,
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
/// Starts the app. `files`: the Markdown files this launch was asked to open (Windows and Linux pass them as arguments,
/// read by `main.rs`; macOS sends `RunEvent::Opened`). They are only ever opened as files (ADR-0057), never read as settings.
pub fn run(files: Vec<PathBuf>) {
    OPENED.get_or_init(OpenQueue::default).push(files);
    let context = tauri::generate_context!();
    // Before the builder: the config's window (and on Linux its webview folder, the data folder) is made before `setup`.
    move_legacy_data_dir(&context.config().identifier);
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.menu(app_menu).on_menu_event(|app, event| {
        if event.id() == QUIT_MENU_ID {
            quit(app);
        }
    });
    // Windows and Linux: Open With on a Markdown file while Thoth runs starts a second copy, which hands its arguments
    // here and exits (ADR-0057). Registered first, as the plugin asks. macOS sends `RunEvent::Opened` instead.
    #[cfg(not(target_os = "macos"))]
    let builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
        open_paths(app, argv.iter().skip(1).map(PathBuf::from).collect());
    }));
    builder
        .plugin(tauri_plugin_dialog::init())
        // System notifications (ADR-0018): the webview may only check and ask for the permission and show one.
        .plugin(tauri_plugin_notification::init())
        // In-app updates (ADR-0034): used from the host through its Rust API; the webview is granted none of it.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            // The person's choice first, so a log turned off gets no line, not even this start.
            thoth_host::diagnostics::load_switch(app.path().app_data_dir().ok().as_deref());
            // Without a log (folder not writable), the app starts all the same.
            attach_log(app.handle());
            install_panic_hook();
            log::info!("start {} {} {}", app.package_info().version, std::env::consts::OS, std::env::consts::ARCH);
            // In-app updates read the same address as the notice; a build without one has neither.
            let installer: Arc<dyn Installer> = match tauri::Url::parse(UPDATE_URL) {
                Ok(endpoint) => {
                    let plugin = Arc::new(PluginInstaller { app: app.handle().clone(), endpoint, pending: Mutex::new(None) });
                    let _ = INSTALLER.set(plugin.clone());
                    plugin
                }
                Err(_) => Arc::new(NoInstaller),
            };
            let handle = app.handle().clone();
            let emitter = handle.clone();
            let host = Host::new(HostConfig {
                data_dir: app.path().app_data_dir().ok(),
                allow_roots: Vec::new(),
                picker: Arc::new(DialogPicker { app: handle }),
                events: Arc::new(move |event, payload| {
                    let _ = match event {
                        // Each window also checks `owner` itself: a listener in any window hears every event.
                        thoth_host::mcp::REQUEST_EVENT => match payload.get("owner").and_then(Value::as_str).map(str::to_owned) {
                            Some(owner) => emitter.emit_to(owner.as_str(), MCP_REQUEST_EVENT, payload),
                            None => Ok(()),
                        },
                        other => emitter.emit(broadcast_event(other), payload),
                    };
                }),
                disable_hardlink: false,
                secrets: Arc::new(MovingSecretStore::new(Arc::new(KeychainStore::current()), Arc::new(KeychainStore::legacy()))),
                browser: Arc::new(SystemBrowser),
                file_manager: Arc::new(SystemFileManager),
                // Agent CLIs are found on PATH and in the usual install folders, never in a folder the webview names.
                agent_search_dirs: None,
                // Link previews connect to public addresses only (ADR-0020); the loopback switch is for tests.
                link_preview_loopback: false,
            })
            .with_updates(UpdateOptions {
                downloads_page: DOWNLOADS_PAGE_URL.to_owned(),
                allow_loopback: LOCAL_UPDATE_TEST,
                installer,
                ..UpdateOptions::new(app.package_info().version.to_string(), UPDATE_URL)
            })
            .with_log_dir(app.path().app_log_dir().ok());
            let _ = HOST.set(Arc::new(host));
            Ok(())
        })
        .invoke_handler(|invoke| handle(&HOST, invoke))
        // A page that loads anew (a reload) is a new session of the same window: what the old page held ends with it,
        // as when the window is destroyed (ADR-0019). Otherwise its agent runs would go on with nobody to review them,
        // and its handles would stay open until the window closes. On the first load the window holds nothing yet.
        .on_page_load(|webview, payload| {
            if payload.event() == tauri::webview::PageLoadEvent::Started {
                release_in_background(webview.label(), || ());
                // A close request, or a Quit answer, belonged to the old page: the new one is asked again once loaded,
                // and timed from now.
                let request = locked(&CLOSING).reloaded(webview.label());
                if let Some(request) = request {
                    time_close_request(webview.app_handle(), webview.label(), request);
                }
            } else {
                let request = locked(&CLOSING).after_reload(webview.label());
                if let Some(request) = request {
                    emit_close_request(webview.app_handle(), webview.label(), request);
                }
            }
        })
        .on_window_event(|window, event| match event {
            // The close button: the page writes its edits first (ADR-0019), then closes itself.
            tauri::WindowEvent::CloseRequested { api, .. } => {
                if asks_to_close(window.label()) {
                    api.prevent_close();
                    ask_to_close(window.app_handle(), window.label());
                } else {
                    export_done(window.app_handle(), window.label());
                }
            }
            tauri::WindowEvent::Destroyed => {
                let label = window.label().to_owned();
                locked(&LANGUAGES).remove(&label);
                if is_export_window_label(&label) {
                    export_done(window.app_handle(), &label);
                }
                // During a Quit, a window that went no longer holds the others up.
                let done = locked(&CLOSING).gone(&label);
                if let Some(labels) = done {
                    settle(window.app_handle(), &label, Answer::QuitDone(labels));
                }
                // A file window's file is given back only now: a page load keeps it (ADR-0057).
                if let Some(host) = HOST.get() {
                    host.forget_files(&label);
                }
                // Its vaults (watchers, index connections) close and its agent runs end, as all of them do at quit; then
                // the other windows hear of it (and may now be alone on their Private Space).
                let app = window.app_handle().clone();
                let by_user = !EXITING.load(Ordering::SeqCst);
                let closed = label.clone();
                release_in_background(&label, move || {
                    if by_user {
                        let _ = app.emit(WINDOW_CLOSED_EVENT, closed);
                    }
                });
            }
            _ => {}
        })
        .build(context)
        .expect("failed to build the Thoth app")
        .run(|app, event| {
            // The main window exists from here on: files handed over before it open now (ADR-0057).
            if let tauri::RunEvent::Ready = event {
                let waiting = OPENED.get_or_init(OpenQueue::default).ready();
                open_paths(app, waiting);
                // macOS: a Dock Quit, logout or shutdown saves the windows first. If tao changed, the app quits as in 0.18.0.
                #[cfg(target_os = "macos")]
                if let Err(reason) = dock_quit::install(app.clone()) {
                    log::warn!("dock-quit hook not installed: {reason}");
                }
            }
            // macOS: Open With, a Dock drop or a double-click on a Markdown file, at start or while running.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                open_paths(app, urls.iter().filter(|u| u.scheme() == "file").filter_map(|u| u.to_file_path().ok()).collect());
            }
            // An exit asked for with windows open (the system's, a plugin's) goes through Quit: the windows save first.
            // The end of a Quit (the last window gone) exits. macOS's Dock Quit and logging out reach `dock_quit`'s hook
            // instead, which runs the same Quit and is answered here (ADR-0019).
            if let tauri::RunEvent::ExitRequested { api, .. } = &event {
                if prevents_exit(app.webview_windows().len()) {
                    api.prevent_exit();
                    quit(app);
                } else {
                    EXITING.store(true, Ordering::SeqCst);
                    SAVED_EXIT.store(locked(&CLOSING).saved_exit(), Ordering::SeqCst);
                    // A Dock Quit waiting on this Quit: AppKit ends the app once it has its reply (then RunEvent::Exit).
                    #[cfg(target_os = "macos")]
                    {
                        let pending = locked(&CLOSING).take_pending();
                        if dock_quit::reply(app, pending, if SAVED_EXIT.load(Ordering::SeqCst) { QuitOutcome::Saved } else { QuitOutcome::ClosedAnyway }) {
                            api.prevent_exit();
                        }
                    }
                }
            }
            if let tauri::RunEvent::Exit = event {
                EXITING.store(true, Ordering::SeqCst);
                // Windows' releases still ending finish first, then every watcher, import temp file and agent run left.
                for task in std::mem::take(&mut *locked(&RELEASING)) {
                    let _ = tauri::async_runtime::block_on(task);
                }
                if let Some(host) = HOST.get() {
                    host.shutdown();
                }
                // "Restart now" (ADR-0034): the windows have written their edits and closed, the runs have ended. A
                // Dock Quit, logout, restart or shutdown that joined it neither installs nor reopens Thoth: the update
                // stays waiting.
                if RESTARTING.load(Ordering::SeqCst)
                    && locked(&CLOSING).install_allowed()
                    && let Some(installer) = INSTALLER.get()
                {
                    installer.finish(app);
                }
                // "Install updates when you quit" (ADR-0063, O3), only after an exit the windows saved for. Checked in
                // tao 0.37: Cmd+Q is Thoth's own Quit item, so it saves and reaches ExitRequested and then Exit. macOS's
                // Dock Quit and logging out save through `dock_quit`'s hook but never install (`Closing::install_allowed`).
                // Windows' shutdown (WM_ENDSESSION) reaches Exit without the windows saving and leaves SAVED_EXIT unset,
                // so it leaves the verified download uninstalled.
                if !RESTARTING.load(Ordering::SeqCst)
                    && SAVED_EXIT.load(Ordering::SeqCst)
                    && locked(&CLOSING).saved_exit()
                    && locked(&CLOSING).install_allowed()
                    && let (Some(host), Some(installer)) = (HOST.get(), INSTALLER.get())
                    && host.install_at_quit()
                {
                    installer.finish_on_quit();
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_saved_closes_allow_an_update_at_exit() {
        let mut closing = Closing::new();
        let request = closing.ask("main").unwrap();
        assert_eq!(closing.answer("main", request, true), Answer::Close("main".into()));
        assert!(closing.saved_exit());
        assert_eq!(closing.close_timeout("main", request, true), Answer::NotAsked);
        assert!(closing.saved_exit());

        let requests = closing.start_quit(&["main".into(), "extra".into()]).unwrap();
        assert_eq!(closing.close_timeout("main", requests[0].1, true), Answer::Wait);
        assert!(matches!(closing.answer("extra", requests[1].1, true), Answer::QuitDone(_)));
        assert!(!closing.saved_exit());
        closing.gone("main");
        assert!(!closing.saved_exit());

        let mut cancelled = Closing::new();
        let requests = cancelled.start_quit(&["main".into(), "extra".into()]).unwrap();
        assert_eq!(cancelled.close_timeout("main", requests[0].1, true), Answer::Wait);
        assert!(matches!(cancelled.answer("extra", requests[1].1, false), Answer::QuitStopped(_, false)));
        assert!(cancelled.saved_exit());
        cancelled.discard();
        assert!(!cancelled.saved_exit());
    }

    #[test]
    fn the_page_and_the_shell_name_the_open_page_event_alike() {
        assert!(include_str!("../../../../packages/platform/src/tauri.ts").contains(&format!("OPEN_PAGE_EVENT = \"{OPEN_PAGE_EVENT}\"")));
    }

    #[test]
    fn module_and_meaning_events_each_have_their_own_route() {
        // `module.meaning.progress` used to fall into the default arm and reach the windows as `vault:changed`.
        assert_eq!(broadcast_event(thoth_host::modules::PROGRESS_EVENT), MODULE_PROGRESS_EVENT);
        assert_eq!(broadcast_event(thoth_host::modules::OCR_PROGRESS_EVENT), OCR_PROGRESS_EVENT);
        assert_eq!(broadcast_event(thoth_host::modules::MEANING_PROGRESS_EVENT), MEANING_MODULE_EVENT);
        assert_eq!(broadcast_event(thoth_host::MEANING_BUILD_EVENT), MEANING_BUILD_EVENT);
        assert_eq!(broadcast_event(thoth_host::MEANING_FILL_EVENT), MEANING_FILL_EVENT);
        assert_eq!(broadcast_event("vault.changed"), VAULT_CHANGED_EVENT);
        let routed = [MODULE_PROGRESS_EVENT, OCR_PROGRESS_EVENT, MEANING_MODULE_EVENT, MEANING_BUILD_EVENT, MEANING_FILL_EVENT];
        assert!(routed.iter().all(|e| *e != VAULT_CHANGED_EVENT));
    }

    #[test]
    fn the_page_and_the_shell_name_the_meaning_events_alike() {
        let page = include_str!("../../../../packages/platform/src/tauri.ts");
        for (name, event) in
            [("MEANING_BUILD_EVENT", MEANING_BUILD_EVENT), ("MEANING_FILL_EVENT", MEANING_FILL_EVENT), ("MEANING_MODULE_EVENT", MEANING_MODULE_EVENT)]
        {
            assert!(page.contains(&format!("{name} = \"{event}\"")), "{name}");
        }
    }

    #[test]
    fn file_window_label_rules() {
        assert!(is_file_window_label("file-abc123"));
        for bad in ["file-", "file-ABC", "files-a", "space-a", &format!("file-{}", "a".repeat(33))] {
            assert!(!is_file_window_label(bad), "{bad}");
        }
        assert!(!is_window_label("file-abc"), "window_open never makes a file window");
    }

    #[test]
    fn export_window_label_rules() {
        assert!(is_export_window_label("export-0123456789abcdef"));
        assert!(is_export_window_label(&new_label("export-")));
        for bad in ["export-", "export-ABC", "exports-a", "space-a", "file-a", "main", "export-a.b", &format!("export-{}", "a".repeat(33))] {
            assert!(!is_export_window_label(bad), "{bad}");
        }
        assert!(!is_window_label("export-abc") && !is_file_window_label("export-abc"), "an export window gets no Space or file command");
    }

    #[test]
    fn export_open_refuses_during_a_quit_and_from_other_windows() {
        let mut closing = Closing::default();
        assert!(quit_refusal(&closing).is_ok());
        closing.start_quit(&labels(&["main", "space-a"])).unwrap();
        assert_eq!(quit_refusal(&closing).unwrap_err().code, "NOT_ALLOWED", "no export window opens during a Quit");

        assert!(may_open_export("main", 1).is_ok());
        assert!(may_open_export("space-ab12", MAX_WINDOWS - 1).is_ok());
        for caller in ["file-abc", "export-abc", "other"] {
            assert_eq!(may_open_export(caller, 1).unwrap_err().code, "NOT_ALLOWED", "{caller}");
        }
        assert_eq!(may_open_export("main", MAX_WINDOWS).unwrap_err().code, "NOT_ALLOWED");
    }

    #[test]
    fn an_export_window_never_keeps_a_window_open_nor_is_kept_open() {
        // Cmd/Ctrl+W on main's last tab while a page prints: main stays (it gets an empty tab).
        assert!(!closes_without_asking("main", ["main", "export-ab12"]));
        assert!(closes_without_asking("main", ["main", "space-a", "export-ab12"]));
        assert!(!closes_without_asking("space-a", ["space-a"]));
        // The export window closes itself when it is done, alone or not.
        assert!(closes_without_asking("export-ab12", ["export-ab12"]));
        assert!(closes_without_asking("export-ab12", ["main", "export-ab12"]));
    }

    #[test]
    fn an_export_window_is_never_asked_to_close() {
        // Off macOS its page sits in `window.print()` and could not answer: its close button and a Quit close it at once.
        for label in ["main", "space-ab12", "file-ab12"] {
            assert!(asks_to_close(label), "{label}");
        }
        assert!(!asks_to_close("export-ab12"));
        // Its opener, kept by `export_open`, hears it is done once, however the window went.
        locked(&EXPORT_OPENERS).insert("export-ab12".into(), "space-cd34".into());
        assert_eq!(take_export_opener("export-ab12").as_deref(), Some("space-cd34"));
        assert_eq!(take_export_opener("export-ab12"), None);
        assert!(include_str!("../../src/features/export/print.ts").contains(&format!("EXPORT_DONE_EVENT = \"{EXPORT_DONE_EVENT}\"")));
    }

    #[test]
    fn an_export_window_stays_on_the_app_s_own_page() {
        let url = |s: &str| tauri::Url::parse(s).unwrap();
        let dev = url("http://localhost:1420");
        for own in ["tauri://localhost/export.html?window=export-a", "http://tauri.localhost/export.html", "https://tauri.localhost/export.html"] {
            assert!(is_app_url(&url(own), None), "{own}");
        }
        assert!(is_app_url(&url("http://localhost:1420/export.html?window=export-a"), Some(&dev)));
        for away in ["https://example.com/", "http://localhost:1420/export.html", "tauri://evil/x", "http://tauri.localhost.example.com/", "file:///etc/passwd"]
        {
            assert!(!is_app_url(&url(away), None), "{away}");
        }
        assert!(!is_app_url(&url("http://localhost:1421/"), Some(&dev)));
    }

    #[test]
    fn export_capability_is_least_privilege() {
        let export: Value = serde_json::from_str(include_str!("../capabilities/export.json")).unwrap();
        assert_eq!(export["windows"], json!(["export-*"]));
        let granted: BTreeSet<&str> = export["permissions"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        let allowed = ["core:event:allow-listen", "core:event:allow-unlisten", "core:event:allow-emit-to", "allow-export-print", "allow-window-close"];
        assert_eq!(granted, BTreeSet::from(allowed));
        assert!(!include_str!("../capabilities/main.json").contains("allow-export-print"));
        assert!(!include_str!("../capabilities/file.json").contains("allow-export-"));
    }

    #[test]
    fn file_capability_is_least_privilege() {
        let file: Value = serde_json::from_str(include_str!("../capabilities/file.json")).unwrap();
        assert_eq!(file["windows"], json!(["file-*"]));
        let allowed = [
            "core:event:allow-listen",
            "core:event:allow-unlisten",
            "core:webview:allow-set-webview-zoom",
            "core:window:allow-set-theme",
            "allow-opened-stat",
            "allow-opened-read",
            "allow-opened-write",
            "allow-opened-copy",
            "allow-window-close",
            "allow-window-language",
            "allow-file-promote",
        ];
        let granted: BTreeSet<&str> = file["permissions"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        assert_eq!(granted, BTreeSet::from(allowed));
        assert!(!include_str!("../capabilities/main.json").contains("allow-opened-"));
        assert!(!include_str!("../capabilities/main.json").contains("allow-file-promote"));
    }

    #[test]
    fn the_app_turns_on_every_capability_file() {
        // A capability file the config does not list grants nothing: a file window then cannot read its file (ADR-0057).
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let listed: BTreeSet<&str> = conf["app"]["security"]["capabilities"].as_array().unwrap().iter().filter_map(Value::as_str).collect();
        let files: BTreeSet<String> = std::fs::read_dir(concat!(env!("CARGO_MANIFEST_DIR"), "/capabilities"))
            .unwrap()
            .filter_map(|e| e.unwrap().path().file_stem().map(|s| s.to_string_lossy().into_owned()))
            .collect();
        assert_eq!(listed, files.iter().map(String::as_str).collect());
    }

    #[test]
    fn file_associations_offer_md_without_owning_it() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let assoc = &conf["bundle"]["fileAssociations"][0];
        assert_eq!(assoc["ext"], json!(["md", "markdown"]));
        assert_eq!(assoc["role"], "Editor");
        assert_eq!(assoc["rank"], "Alternate");
    }

    fn opens(paths: &[&str], recent: &[&str], open_roots: &[(&str, &str)], open_files: &[(&str, &str)], windows: usize) -> Vec<Open> {
        let paths: Vec<PathBuf> = paths.iter().map(PathBuf::from).collect();
        let recent: Vec<String> = recent.iter().map(|r| (*r).to_owned()).collect();
        plan_opens(
            &paths,
            &recent,
            |root| open_roots.iter().find(|(r, _)| *r == root).map(|(_, w)| (*w).to_owned()),
            |file| open_files.iter().find(|(f, _)| Path::new(f) == file).map(|(_, w)| (*w).to_owned()),
            windows,
        )
    }

    #[test]
    fn opened_files_route_to_their_space_or_their_own_window() {
        assert_eq!(
            opens(&["/n/a.md", "/n/sub/b.md", "/d/c.md"], &["/n"], &[("/n", "space-x")], &[], 1),
            vec![
                Open::Tab { window: "space-x".into(), root: "/n".into(), page: "a.md".into() },
                Open::Tab { window: "space-x".into(), root: "/n".into(), page: "sub/b.md".into() },
                Open::NewFile(PathBuf::from("/d/c.md")),
            ]
        );
        // A known Space no window has open gets a new window on it.
        assert_eq!(opens(&["/n/a.md"], &["/n"], &[], &[], 1), vec![Open::NewSpace { root: "/n".into(), page: "a.md".into() }]);
    }

    #[test]
    fn same_loose_file_focuses_its_window() {
        assert_eq!(opens(&["/d/c.md"], &[], &[], &[("/d/c.md", "file-q")], 2), vec![Open::Focus("file-q".into())]);
        // Twice in one batch: one window.
        assert_eq!(opens(&["/d/c.md", "/d/c.md"], &[], &[], &[], 1), vec![Open::NewFile(PathBuf::from("/d/c.md"))]);
    }

    #[test]
    fn opened_files_never_go_past_the_window_limit() {
        assert_eq!(opens(&["/d/a.md", "/d/b.md"], &[], &[], &[], MAX_WINDOWS - 1), vec![Open::NewFile(PathBuf::from("/d/a.md"))]);
        // A tab in an open window needs no new window.
        assert_eq!(opens(&["/n/a.md"], &["/n"], &[("/n", "main")], &[], MAX_WINDOWS).len(), 1);
    }

    #[test]
    fn opened_before_ready_is_queued_then_opened() {
        let queue = OpenQueue::default();
        assert!(queue.push(vec![PathBuf::from("/d/a.md")]), "not ready: kept");
        assert_eq!(queue.ready(), vec![PathBuf::from("/d/a.md")]);
        assert_eq!(queue.ready(), Vec::<PathBuf>::new(), "taken once");
        assert!(!queue.push(vec![PathBuf::from("/d/b.md")]), "ready: opened at once, not kept");
    }

    #[test]
    fn every_contract_command_has_a_tauri_command_and_permission() {
        let build = include_str!("../build.rs");
        let capability = include_str!("../capabilities/main.json");
        let file_window = include_str!("../capabilities/file.json");
        for command in thoth_host::COMMANDS {
            let tauri = command.replace('.', "_");
            assert_eq!(contract_name(&tauri), Some(*command));
            assert!(build.contains(&format!("\"{tauri}\"")), "{tauri} missing from build.rs");
            let permission = format!("\"allow-{}\"", tauri.replace('_', "-"));
            // An opened file's commands belong to file windows only (ADR-0057); every other command to Space windows only.
            if command.starts_with("opened.") {
                assert!(file_window.contains(&permission) && !capability.contains(&permission), "{tauri} must be granted to file windows only");
            } else {
                assert!(capability.contains(&permission) && !file_window.contains(&permission), "{tauri} must be granted to Space windows only");
            }
        }
        assert_eq!(contract_name("plugin:fs|read"), None);
    }

    #[test]
    fn the_shell_commands_have_a_permission_and_are_not_host_commands() {
        let build = include_str!("../build.rs");
        let capability = include_str!("../capabilities/main.json");
        let file_window = include_str!("../capabilities/file.json");
        let export_window = include_str!("../capabilities/export.json");
        for command in SHELL_COMMANDS {
            assert!(build.contains(&format!("\"{command}\"")), "{command} missing from build.rs");
            let permission = format!("\"allow-{}\"", command.replace('_', "-"));
            // `file_promote` is a file window's (ADR-0057), `export_print` an export window's; the others are Space windows'.
            let files = [capability, file_window, export_window];
            let mine = match *command {
                "file_promote" => 1,
                "export_print" => 2,
                _ => 0,
            };
            // Every window closes itself; file windows also tell the shell their language.
            let shared: &[usize] = match *command {
                "window_close" => &[1, 2],
                "window_language" => &[1],
                _ => &[],
            };
            for (i, file) in files.iter().enumerate() {
                assert_eq!(file.contains(&permission), i == mine || shared.contains(&i), "{command} granted to the wrong windows");
            }
            assert_eq!(contract_name(command), None, "{command} must not reach the host");
        }
    }

    fn labels(names: &[&str]) -> Vec<String> {
        names.iter().map(|n| (*n).to_owned()).collect()
    }

    /// Starts a Quit of `names`, and the request each window was sent.
    fn quit_of(closing: &mut Closing, names: &[&str]) -> BTreeMap<String, u64> {
        closing.start_quit(&labels(names)).unwrap().into_iter().collect()
    }

    fn pairs(list: &[(&str, u64)]) -> Vec<(String, u64)> {
        list.iter().map(|(l, n)| ((*l).to_owned(), *n)).collect()
    }

    #[test]
    fn only_the_window_asked_to_close_closes_when_it_answers_that_request() {
        let mut closing = Closing::default();
        // Another window heard the same request and answered it: nothing closes.
        assert_eq!(closing.answer("space-b", 1, true), Answer::NotAsked);
        // The close button asked this window: a successful save closes it at once.
        let ask = closing.ask("main").unwrap();
        assert!(closing.ask("main").is_none(), "asked already");
        assert_eq!(closing.answer("main", ask + 1, true), Answer::NotAsked, "an answer to another request");
        assert_eq!(closing.answer("main", ask, true), Answer::Close("main".into()));
        assert_eq!(closing.answer("main", ask, true), Answer::NotAsked, "answered already");
    }

    #[test]
    fn a_late_answer_never_closes_a_newer_request() {
        let mut closing = Closing::default();
        let first = closing.ask("main").unwrap();
        // Not answering: the person kept it open (its request is given up), typed on, and closed it again.
        assert_eq!(closing.answer("main", first, false), Answer::Stay(first));
        let second = closing.ask("main").unwrap();
        // The first request's save ends late, with an older snapshot: it does not answer the second.
        assert_eq!(closing.answer("main", first, true), Answer::NotAsked);
        assert!(closing.waiting("main", second));
        assert_eq!(closing.answer("main", second, true), Answer::Close("main".into()));
    }

    #[test]
    fn a_window_whose_save_failed_stays_open_and_its_request_is_given_up() {
        let mut closing = Closing::default();
        let ask = closing.ask("main").unwrap();
        assert_eq!(closing.answer("main", ask, false), Answer::Stay(ask));
        assert!(!closing.waiting("main", ask));
    }

    #[test]
    fn quit_closes_windows_only_once_every_window_saved() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main", "space-b", "space-c"]);
        assert_eq!(closing.answer("space-b", asks["space-b"], true), Answer::Wait);
        assert_eq!(closing.answer("main", asks["main"], true), Answer::Wait);
        let done = pairs(&[("main", asks["main"]), ("space-b", asks["space-b"]), ("space-c", asks["space-c"])]);
        assert_eq!(closing.answer("space-c", asks["space-c"], true), Answer::QuitDone(done.clone()));
        assert!(closing.quitting(), "until the shell has looked for windows the Quit did not ask");
        assert_eq!(closing.end_quit(), Some(done));
        assert!(!closing.quitting());
    }

    #[test]
    fn quit_registers_every_window_before_any_answer_counts() {
        let mut closing = Closing::default();
        // The close button asked main; Quit starts before it answers.
        let main = closing.ask("main").unwrap();
        let asks = quit_of(&mut closing, &["main", "space-b"]);
        assert!(!asks.contains_key("main"), "main keeps the request it has");
        // main's save ends: space-b is still to answer, so nothing closes yet; then space-b fails.
        assert_eq!(closing.answer("main", main, true), Answer::Wait);
        assert_eq!(closing.answer("space-b", asks["space-b"], false), Answer::QuitStopped(pairs(&[("main", main), ("space-b", asks["space-b"])]), false));
    }

    #[test]
    fn a_second_quit_while_one_is_going_asks_nobody_again() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main"]);
        assert!(closing.start_quit(&labels(&["main", "space-b"])).is_none());
        assert_eq!(closing.answer("main", asks["main"], true), Answer::QuitDone(pairs(&[("main", asks["main"])])));
    }

    #[test]
    fn a_stopped_quit_gives_up_every_request_the_saved_and_the_still_saving() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main", "space-b", "space-c"]);
        assert_eq!(closing.answer("main", asks["main"], true), Answer::Wait);
        // space-c is still saving when space-b fails: it is told too, so it unlocks.
        assert_eq!(
            closing.answer("space-b", asks["space-b"], false),
            Answer::QuitStopped(pairs(&[("main", asks["main"]), ("space-c", asks["space-c"]), ("space-b", asks["space-b"])]), false)
        );
        assert!(!closing.quitting());
        // The window still saving answers later: the quit is over, so it stays, and its timer does nothing.
        assert!(!closing.waiting("space-c", asks["space-c"]));
        assert_eq!(closing.answer("space-c", asks["space-c"], true), Answer::NotAsked);
        // A new Quit asks every window again.
        assert!(closing.start_quit(&labels(&["main"])).is_some());
    }

    #[test]
    fn a_window_that_saved_for_a_quit_and_unlocked_itself_stops_the_quit() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main", "space-b"]);
        assert_eq!(closing.answer("main", asks["main"], true), Answer::Wait);
        // space-b does not answer; main unlocks itself and takes its answer back: nothing it holds is closed.
        assert_eq!(closing.answer("main", asks["main"], false), Answer::QuitStopped(pairs(&[("space-b", asks["space-b"]), ("main", asks["main"])]), false));
        assert!(!closing.quitting());
        assert_eq!(closing.answer("space-b", asks["space-b"], true), Answer::NotAsked);
    }

    #[test]
    fn a_window_whose_page_reloads_during_a_quit_is_asked_again() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main", "space-b"]);
        assert_eq!(closing.answer("main", asks["main"], true), Answer::Wait);
        // main reloads: what it saved belonged to the old page, so the Quit cannot end without it.
        let again = closing.reloaded("main").unwrap();
        assert_ne!(again, asks["main"]);
        // Its timer starts now (the caller's): a page that never finishes loading still gets the not-answering question.
        assert!(closing.waiting("main", again));
        assert_eq!(closing.answer("space-b", asks["space-b"], true), Answer::Wait);
        assert_eq!(closing.after_reload("main"), Some(again));
        assert_eq!(closing.after_reload("main"), None, "sent once");
        assert_eq!(closing.answer("main", asks["main"], true), Answer::NotAsked, "the old page's answer");
        assert_eq!(closing.answer("main", again, true), Answer::QuitDone(pairs(&[("main", again), ("space-b", asks["space-b"])])));
        // A page that loads with no close going is nothing to ask.
        assert_eq!(closing.reloaded("space-new"), None);
        assert_eq!(closing.after_reload("space-new"), None);
    }

    #[test]
    fn a_window_that_opened_during_a_quit_is_asked_before_the_quit_ends() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main"]);
        assert!(matches!(closing.answer("main", asks["main"], true), Answer::QuitDone(_)));
        // At the end, a window the quit did not ask is there (Open With, a tab torn off): it is asked first.
        let late: BTreeMap<String, u64> = closing.rejoin(&labels(&["space-new"])).into_iter().collect();
        assert!(closing.quitting());
        assert_eq!(closing.terminate(2), Terminate::Join, "not done: space-new has not saved");
        assert_eq!(
            closing.answer("space-new", late["space-new"], false),
            Answer::QuitStopped(pairs(&[("main", asks["main"]), ("space-new", late["space-new"])]), true),
            "the Dock Quit that joined is answered NO"
        );
    }

    #[test]
    fn a_window_gone_during_a_quit_no_longer_holds_it_up() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main", "space-b"]);
        assert_eq!(closing.answer("main", asks["main"], true), Answer::Wait);
        assert_eq!(closing.gone("space-b"), Some(pairs(&[("main", asks["main"])])));
        // Outside a quit a window that goes just leaves.
        let mut closing = Closing::default();
        let ask = closing.ask("main").unwrap();
        assert_eq!(closing.gone("main"), None);
        assert_eq!(closing.answer("main", ask, true), Answer::NotAsked);
    }

    #[test]
    fn a_cmd_q_while_a_done_quits_windows_close_asks_nobody_again() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main", "space-b"]);
        assert_eq!(closing.answer("main", asks["main"], true), Answer::Wait);
        assert!(matches!(closing.answer("space-b", asks["space-b"], true), Answer::QuitDone(_)));
        assert!(closing.end_quit().is_some());
        // The windows are being destroyed: a Cmd+Q now is that Quit, so nothing is asked that could go unanswered.
        assert_eq!(closing.start_quit(&labels(&["main", "space-b"])), None);
        assert_eq!(closing.gone("main"), None);
        assert_eq!(closing.gone("space-b"), None);
        assert!(closing.saved_exit(), "every window saved: a waiting update may install");
        assert_eq!(closing.terminate(1), Terminate::Now, "a Dock Quit now: the windows saved");
    }

    #[test]
    fn a_quits_last_answer_is_not_done_before_the_shell_has_looked_for_other_windows() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main"]);
        assert!(matches!(closing.answer("main", asks["main"], true), Answer::QuitDone(_)));
        // `settle` has not yet looked for a window the Quit never asked: a Dock Quit joins it, and so does a Cmd+Q.
        assert_eq!(closing.terminate(2), Terminate::Join);
        assert_eq!(closing.start_quit(&labels(&["main", "space-new"])), None);
        // space-new is open: the Quit goes on and asks it, still not done.
        let late: BTreeMap<String, u64> = closing.rejoin(&labels(&["space-new"])).into_iter().collect();
        assert_eq!(closing.terminate(2), Terminate::Join);
        let done = pairs(&[("main", asks["main"]), ("space-new", late["space-new"])]);
        assert_eq!(closing.answer("space-new", late["space-new"], true), Answer::QuitDone(done.clone()));
        // No other window: the Quit ends and its windows go; a Cmd+Q is that Quit. The waiting Dock Quit is answered
        // when the last one has gone (ExitRequested); a new one now is answered at once.
        assert_eq!(closing.end_quit(), Some(done));
        assert_eq!(closing.end_quit(), None, "ended once");
        assert_eq!(closing.terminate(2), Terminate::Join, "still waiting for its reply");
        assert!(closing.take_pending());
        assert_eq!(closing.terminate(2), Terminate::Now);
        assert_eq!(closing.start_quit(&labels(&["main", "space-new"])), None);
    }

    #[test]
    fn a_dock_quit_right_after_a_stopped_quit_saves_first() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main", "space-b"]);
        assert_eq!(closing.answer("main", asks["main"], true), Answer::Wait);
        assert!(matches!(closing.answer("space-b", asks["space-b"], false), Answer::QuitStopped(_, false)));
        // Before the shell has acted on the stop (`settle`): the windows hold edits not saved, so never "now".
        assert_eq!(closing.terminate(2), Terminate::Later);
    }

    #[test]
    fn a_stop_answers_only_the_dock_quit_that_joined_it() {
        let mut closing = Closing::default();
        let asks = quit_of(&mut closing, &["main"]); // Cmd+Q
        assert_eq!(closing.terminate(1), Terminate::Join); // a logout joins it
        assert!(!closing.install_allowed());
        assert!(matches!(closing.answer("main", asks["main"], false), Answer::QuitStopped(_, true)), "its NO cancels the logout");
        assert!(closing.install_allowed(), "a cancelled system quit's no-install ends with it");
        // A Dock Quit after the stop is its own Quit: the stop took nothing of it, and it is answered once.
        assert_eq!(closing.terminate(1), Terminate::Later);
        assert!(closing.take_pending());
        assert!(!closing.take_pending());
    }

    #[test]
    fn a_system_quit_never_installs_but_a_stopped_one_lets_a_later_quit_install() {
        let mut closing = Closing::default();
        assert!(closing.install_allowed(), "Thoth's own Quit installs");
        // A Dock Quit (an Apple quit event with no reason) saves, but does not install.
        assert_eq!(closing.terminate(2), Terminate::Later);
        assert!(!closing.install_allowed());
        let asks = quit_of(&mut closing, &["main"]); // the Quit it started
        assert!(matches!(closing.answer("main", asks["main"], false), Answer::QuitStopped(_, true)));
        assert!(closing.install_allowed(), "after its NO, a Cmd+Q installs again");
        assert_eq!(closing.terminate(0), Terminate::Now);
        assert!(!closing.install_allowed(), "with no window open the app ends at once, still without installing");
    }

    #[test]
    fn a_timer_from_an_earlier_ask_does_not_act_on_a_later_one() {
        let mut closing = Closing::default();
        let first = closing.ask("main").unwrap();
        assert_eq!(closing.answer("main", first, false), Answer::Stay(first));
        let second = closing.ask("main").unwrap();
        assert!(!closing.waiting("main", first));
        assert!(closing.waiting("main", second));
    }

    #[test]
    fn the_not_answering_question_keeps_the_window_unless_close_anyway_is_clicked() {
        use tauri_plugin_dialog::MessageDialogResult as R;
        for lang in [Lang::En, Lang::Th] {
            let words = not_answering(lang, "Plan");
            assert!(words.message.contains("“Plan”"));
            assert!(closes_anyway(&R::Custom(words.close.clone()), &words));
            // Return (the first button), Esc, the window's close box, anything else: it stays open.
            for kept in [R::Custom(words.keep.clone()), R::Custom(words.cancel.clone()), R::Cancel, R::Ok, R::Yes, R::No] {
                assert!(!closes_anyway(&kept, &words), "{kept:?}");
            }
        }
        assert_eq!(not_answering(Lang::Th, "Plan").keep, "เปิดไว้ต่อ");
        assert_eq!(Lang::parse("th"), Some(Lang::Th));
        assert_eq!(Lang::parse("fr"), None);
    }

    // should_terminate(windows, done, quitting, pending)
    #[test]
    fn terminate_now_when_no_window() {
        assert_eq!(should_terminate(0, false, false, false), Terminate::Now);
        assert_eq!(should_terminate(0, true, true, true), Terminate::Now);
    }

    #[test]
    fn a_dock_quit_during_thoths_own_quit_or_restart_waits_for_it() {
        // Cmd+Q or Restart is still waiting for the windows to save: answer later, the running Quit replies.
        assert_eq!(should_terminate(2, false, true, false), Terminate::Join);
    }

    #[test]
    fn terminate_now_once_thoths_quit_is_done() {
        // QuitDone: every window saved and is being destroyed.
        assert_eq!(should_terminate(2, true, false, false), Terminate::Now);
    }

    #[test]
    fn terminate_later_with_windows() {
        assert_eq!(should_terminate(2, false, false, false), Terminate::Later);
    }

    #[test]
    fn a_second_ask_while_pending_joins_the_first() {
        assert_eq!(should_terminate(2, false, false, true), Terminate::Join); // its Quit not started yet
        assert_eq!(should_terminate(2, false, true, true), Terminate::Join);
        assert_eq!(should_terminate(2, true, false, true), Terminate::Join); // its Quit done: ExitRequested replies
    }

    #[test]
    fn reply_yes_only_when_saved_or_closed_anyway() {
        assert_eq!(terminate_reply(true, QuitOutcome::Saved), Some(true));
        assert_eq!(terminate_reply(true, QuitOutcome::ClosedAnyway), Some(true));
        assert_eq!(terminate_reply(true, QuitOutcome::Stopped), Some(false)); // "Keep open", or a window couldn't save
        assert_eq!(terminate_reply(false, QuitOutcome::Saved), None);
    }

    #[test]
    fn a_cmd_q_during_a_pending_dock_quit_is_the_same_quit() {
        let mut closing = Closing::default();
        assert_eq!(closing.terminate(1), Terminate::Later); // the Dock Quit: AppKit waits
        let asks = quit_of(&mut closing, &["main"]); // the Quit it queued
        assert!(closing.start_quit(&labels(&["main"])).is_none()); // Cmd+Q joins it
        let Answer::QuitDone(done) = closing.answer("main", asks["main"], true) else { panic!("the one Quit settles") };
        assert_eq!(done, pairs(&[("main", asks["main"])]));
        assert!(closing.take_pending(), "the saved Quit answers the waiting Dock Quit");
        assert!(!closing.take_pending(), "and only once");
    }

    #[test]
    fn opened_files_wait_during_a_quit_and_on_macos_while_its_windows_go() {
        assert!(opens_wait(true, true));
        assert!(!opens_wait(false, false));
        // After a Quit's last answer (EXITING, no longer quitting): Windows and Linux open them as in 0.18.0.
        assert_eq!(opens_wait(false, true), cfg!(target_os = "macos"));
    }

    #[test]
    fn an_exit_the_system_asks_for_with_windows_open_goes_through_quit() {
        assert!(prevents_exit(1));
        assert!(prevents_exit(3));
        // The last window has gone (the end of a quit): the app exits.
        assert!(!prevents_exit(0));
    }

    #[test]
    fn the_capability_covers_the_main_window_and_thoths_own_windows_only() {
        let capability: Value = serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        let windows: Vec<&str> = capability["windows"].as_array().unwrap().iter().map(|w| w.as_str().unwrap()).collect();
        assert_eq!(windows, ["main", "space-*"]);
        assert!(capability.get("webviews").is_none());
        // Every label `window_open` can make is one the capability names, and nothing else is.
        for label in ["space-a", "space-0123456789abcdef", &format!("space-{}", "z".repeat(32))] {
            assert!(is_window_label(label), "{label}");
        }
        for label in ["main", "space-", "space-A", "space-a.b", "space-../main", "spaces-a", "space-a b", &format!("space-{}", "z".repeat(33)), ""] {
            assert!(!is_window_label(label), "{label:?}");
        }
    }

    #[test]
    fn window_open_makes_only_thoths_own_windows_on_an_opened_private_space() {
        let recent = vec!["/Users/a/Notes & more".to_owned()];
        let ok = json!({ "id": "space-ab12", "root": "/Users/a/Notes & more", "tabs": "{\"v\":1,\"active\":0,\"tabs\":[{\"k\":\"page\",\"path\":\"A#b?c.md\"}]}", "at": { "x": 900.5, "y": 400.0 } });
        let window = new_window(&ok, &recent, 1).unwrap();
        assert_eq!(window.label, "space-ab12");
        assert_eq!(window.at, Some((900.5, 400.0)));
        // Always the app's own page; what it shows travels escaped, so nothing in it adds to or ends the query.
        assert!(window.page.starts_with("index.html?window=space-ab12&root=%2FUsers%2Fa%2FNotes%20%26%20more&tabs=%7B"));
        assert_eq!(window.page.matches('?').count(), 1);
        assert_eq!(window.page.matches('&').count(), 2);
        assert!(!window.page.contains('#'));
        assert_eq!(new_window(&json!({ "id": "space-ab12", "root": "/Users/a/Notes & more", "tabs": "x" }), &recent, 1).unwrap().at, None);

        let refused = |args: Value| new_window(&args, &recent, 1).unwrap_err().code;
        assert_eq!(refused(json!({ "id": "main", "root": "/Users/a/Notes & more", "tabs": "x" })), "BAD_ARGUMENT");
        assert_eq!(refused(json!({ "id": "space-x", "root": "/Users/a/Other", "tabs": "x" })), "NOT_ALLOWED");
        assert_eq!(refused(json!({ "id": "space-x", "root": "/Users/a/Notes & more", "tabs": "x".repeat(MAX_LAUNCH_TABS + 1) })), "BAD_ARGUMENT");
        assert_eq!(refused(json!({ "id": "space-x", "root": "/Users/a/Notes & more", "tabs": "x", "at": { "x": "1", "y": 2 } })), "BAD_ARGUMENT");
        assert_eq!(refused(json!({ "id": "space-x", "root": "/Users/a/Notes & more" })), "BAD_ARGUMENT");
        // An address in the request is not used: the page is the app's own whatever else is sent.
        let elsewhere =
            new_window(&json!({ "id": "space-x", "url": "https://example.org/", "root": "/Users/a/Notes & more", "tabs": "x" }), &recent, 1).unwrap();
        assert!(elsewhere.page.starts_with("index.html?window=space-x&") && !elsewhere.page.contains("example.org"));
    }

    #[test]
    fn window_open_stops_at_a_bounded_number_of_windows() {
        let recent = vec!["/Notes".to_owned()];
        let args = json!({ "id": "space-x", "root": "/Notes", "tabs": "x" });
        assert!(new_window(&args, &recent, MAX_WINDOWS - 1).is_ok());
        let refused = new_window(&args, &recent, MAX_WINDOWS).unwrap_err();
        assert_eq!(refused.code, "NOT_ALLOWED");
        assert!(refused.message.contains(&MAX_WINDOWS.to_string()), "{}", refused.message);
    }

    #[test]
    fn capability_grants_nothing_but_thoth_commands_and_events() {
        let capability: Value = serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        // System notifications (ADR-0018): check and ask for the permission, and show one. Nothing else of the
        // plugin (no listeners, channels, pending or active lists, no `notification:default`).
        const NOTIFICATION: [&str; 3] = ["notification:allow-is-permission-granted", "notification:allow-request-permission", "notification:allow-notify"];
        let mut granted = Vec::new();
        for permission in capability["permissions"].as_array().unwrap() {
            let p = permission.as_str().unwrap();
            assert!(
                p.starts_with("allow-")
                    || p == "core:event:allow-listen"
                    || p == "core:event:allow-unlisten"
                    // Export as PDF hands the page to its export window: an event to one window, not to every one.
                    || p == "core:event:allow-emit-to"
                    // The zoom keys (zoomHotkeysEnabled): set the webview's own zoom, nothing else of core:webview.
                    || p == "core:webview:allow-set-webview-zoom"
                    // The window's light or dark appearance, so the macOS sidebar material follows Thoth's theme
                    // (ADR-0053): nothing else of core:window.
                    || p == "core:window:allow-set-theme"
                    // The macOS overlay title bar (ADR-0063): the empty top bar moves the window and a double click
                    // zooms it (Tauri's data-tauri-drag-region script); nothing else of core:window.
                    || p == "core:window:allow-start-dragging"
                    || p == "core:window:allow-internal-toggle-maximize"
                    || NOTIFICATION.contains(&p),
                "unexpected permission {p}"
            );
            if p.starts_with("notification:") {
                granted.push(p);
            }
        }
        assert_eq!(granted, NOTIFICATION);
        assert!(capability.get("remote").is_none());
        let text = include_str!("../capabilities/main.json");
        // core:window: only set-theme and the overlay title bar's drag and zoom, each once (the loop above refuses any other).
        assert_eq!(text.matches("core:window:").count(), 3, "capability grants core:window: beyond set-theme, start-dragging and internal-toggle-maximize");
        for plugin in ["http:", "opener:", "shell:", "fs:", "notification:default", "core:webview:default", "core:webview:allow-create"] {
            assert!(!text.contains(plugin), "capability must not grant {plugin}");
        }
    }

    #[test]
    fn capability_grants_exactly_the_host_and_shell_commands() {
        // Nothing beyond the contract: link previews (ADR-0020) add `link.preview`, `link.preview.clear` and `link.open`
        // and no plugin (no http, no opener).
        let capability: Value = serde_json::from_str(include_str!("../capabilities/main.json")).unwrap();
        let granted: BTreeSet<String> =
            capability["permissions"].as_array().unwrap().iter().filter_map(Value::as_str).filter(|p| p.starts_with("allow-")).map(str::to_owned).collect();
        let expected: BTreeSet<String> = thoth_host::COMMANDS
            .iter()
            .filter(|c| !c.starts_with("opened."))
            .map(|c| c.replace('.', "_"))
            .chain(SHELL_COMMANDS.iter().filter(|c| !matches!(**c, "file_promote" | "export_print")).map(|c| (*c).to_owned()))
            .map(|c| format!("allow-{}", c.replace('_', "-")))
            .collect();
        assert_eq!(granted, expected);
        for link in ["allow-link-preview", "allow-link-preview-clear", "allow-link-open"] {
            assert!(granted.contains(link), "{link}");
        }
        // The update notice (ADR-0022) adds `update.check` and `update.settings`; in-app updates (ADR-0034) add
        // `update.install`, `update.cancel`, `update.status` and `update.restart`, the host's own commands. The updater
        // plugin is the shell's, through its Rust API: none of its permissions is granted to the webview.
        let updates: BTreeSet<&str> = granted.iter().map(String::as_str).filter(|p| p.contains("update")).collect();
        assert_eq!(
            updates,
            BTreeSet::from([
                "allow-update-check",
                "allow-update-settings",
                "allow-update-install",
                "allow-update-cancel",
                "allow-update-status",
                "allow-update-restart"
            ])
        );
        let text = include_str!("../capabilities/main.json");
        assert!(!text.contains("updater"), "no updater plugin permission");
        assert!(include_str!("../Cargo.toml").contains("tauri-plugin-updater"));
        // Connected apps (ADR-0021, ADR-0048, ADR-0052, ADR-0064) add exactly their eighteen commands and no plugin: the socket, the
        // proposals and the memory history are the host's.
        let mcp: BTreeSet<&str> = granted.iter().map(String::as_str).filter(|p| p.starts_with("allow-mcp-")).collect();
        assert_eq!(
            mcp,
            BTreeSet::from([
                "allow-mcp-settings",
                "allow-mcp-configure",
                "allow-mcp-decide",
                "allow-mcp-forget",
                "allow-mcp-answer",
                "allow-mcp-log",
                "allow-mcp-mayPropose",
                "allow-mcp-proposals",
                "allow-mcp-proposal",
                "allow-mcp-settle",
                "allow-mcp-mayRemember",
                "allow-mcp-memoryFolder",
                "allow-mcp-memoryHistory",
                "allow-mcp-skillLinks",
                "allow-mcp-install",
                "allow-mcp-disconnect",
                "allow-mcp-setupStatus",
                "allow-mcp-revealSetup",
                "allow-mcp-spaceLabel",
                "allow-mcp-terminal"
            ])
        );
    }

    #[test]
    fn the_update_notice_looks_where_the_build_says_and_only_over_https() {
        // Compiled in (build.rs reads THOTH_UPDATE_URL for a self-built copy); empty turns the notice off.
        for address in [UPDATE_URL, DOWNLOADS_PAGE_URL] {
            assert!(address.is_empty() || address.starts_with("https://") || LOCAL_UPDATE_TEST, "{address}");
        }
        if option_env!("THOTH_UPDATE_URL").is_none() {
            assert_eq!(UPDATE_URL, "https://download.thothnotes.com/latest.json");
        }
        // Nothing at run time changes it: no flag, no environment variable, no argument from the webview.
        let source = include_str!("lib.rs");
        let code = source.split("#[cfg(test)]").next().unwrap();
        assert!(!code.contains("var(\"THOTH") && !code.contains("var_os(\"THOTH") && !code.contains("env::args"));
        assert!(include_str!("../build.rs").contains("\"update_check\", \"update_settings\""));
    }

    #[test]
    fn in_app_updates_only_where_the_bundle_can_replace_itself() {
        use tauri::utils::config::BundleType;
        let app = std::path::Path::new("/Applications/Thoth.app/Contents/MacOS/thoth-desktop");
        let elsewhere = std::path::Path::new("/Users/a/thoth/target/release/thoth-desktop");
        // macOS: the app in its bundle; not a build from the source tree, not a copy macOS runs from a read-only place.
        assert!(updates_in_app(Some(BundleType::App), app, false, "macos"));
        assert!(!updates_in_app(Some(BundleType::App), elsewhere, false, "macos"));
        assert!(!updates_in_app(
            Some(BundleType::App),
            std::path::Path::new("/private/var/folders/x/AppTranslocation/1/d/Thoth.app/Contents/MacOS/thoth-desktop"),
            false,
            "macos"
        ));
        // Windows: whichever installer put it there updates it (NSIS by NSIS, MSI by the MSI).
        assert!(updates_in_app(Some(BundleType::Nsis), elsewhere, false, "windows"));
        assert!(updates_in_app(Some(BundleType::Msi), elsewhere, false, "windows"));
        // Linux: the AppImage replaces itself; a .deb would need root and a password prompt, so it keeps the notice.
        assert!(updates_in_app(Some(BundleType::AppImage), elsewhere, true, "linux"));
        assert!(!updates_in_app(Some(BundleType::AppImage), elsewhere, false, "linux"));
        assert!(!updates_in_app(Some(BundleType::Deb), elsewhere, false, "linux"));
        assert!(!updates_in_app(Some(BundleType::Rpm), elsewhere, false, "linux"));
        // Not bundled (cargo run, tauri dev): never.
        assert!(!updates_in_app(None, app, false, "macos"));
        assert!(!updates_in_app(None, elsewhere, false, "windows"));
    }

    #[test]
    fn install_on_quit_only_where_the_update_goes_in_place_without_asking() {
        use tauri::utils::config::BundleType;
        // Already in place after the download: the quit has nothing to ask.
        assert!(installs_on_quit(Some(BundleType::App), "macos"));
        assert!(installs_on_quit(Some(BundleType::AppImage), "linux"));
        // The per-user NSIS installer, passive: yes. The per-machine MSI asks for administrator rights: no.
        assert!(installs_on_quit(Some(BundleType::Nsis), "windows"));
        assert!(!installs_on_quit(Some(BundleType::Msi), "windows"));
        // No in-app updates at all there.
        assert!(!installs_on_quit(Some(BundleType::Deb), "linux"));
        assert!(!installs_on_quit(Some(BundleType::Rpm), "linux"));
        assert!(!installs_on_quit(None, "macos"));
    }

    #[test]
    fn the_update_file_comes_from_where_latest_json_is_over_https() {
        let endpoint = tauri::Url::parse("https://download.thothnotes.com/latest.json").unwrap();
        let ok = |u: &str| same_origin(&tauri::Url::parse(u).unwrap(), &endpoint);
        assert!(ok("https://download.thothnotes.com/v0.2.3/Thoth_0.2.3_universal.app.tar.gz"));
        for bad in [
            "http://download.thothnotes.com/v0.2.3/x",
            "https://download.thothnotes.com.evil.example/x",
            "https://evil.example/x",
            "https://download.thothnotes.com:8443/x",
            "https://user@download.thothnotes.com/x",
        ] {
            assert!(!ok(bad), "{bad}");
        }
    }

    #[test]
    fn updater_errors_are_told_apart_for_the_popup() {
        use tauri_plugin_updater::Error as E;
        assert_eq!(failure_of(&E::Network("down".into())), Failure::Offline);
        assert_eq!(failure_of(&E::SignatureUtf8("x".into())), Failure::Verify);
        assert_eq!(failure_of(&E::SignedVersionMismatch { signed: "0.2.2".into(), announced: "0.2.3".into() }), Failure::Verify);
        assert_eq!(failure_of(&E::MissingSignedVersion), Failure::Verify);
        assert_eq!(failure_of(&E::Io(std::io::Error::from(std::io::ErrorKind::StorageFull))), Failure::Disk);
        assert_eq!(failure_of(&E::Io(std::io::Error::from(std::io::ErrorKind::PermissionDenied))), Failure::Failed);
        assert_eq!(failure_of(&E::TargetsNotFound(vec!["linux-x86_64-deb".into()])), Failure::Failed);
        assert_eq!(failure_of(&E::InvalidUpdaterFormat), Failure::Failed);
    }

    #[test]
    fn the_updater_is_configured_safely() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        // Updater files are built (and signed: the build fails without the private key) with every release.
        assert_eq!(conf["bundle"]["createUpdaterArtifacts"], true);
        let updater = &conf["plugins"]["updater"];
        // The public key the app checks every update with. The placeholder is replaced with the real key before the
        // first release that has it; the release workflow refuses to build a tag with the placeholder.
        let pubkey = updater["pubkey"].as_str().unwrap();
        assert!(pubkey == "THOTH_UPDATER_PUBKEY_PLACEHOLDER" || pubkey.len() > 40, "{pubkey}");
        assert_eq!(updater["endpoints"], json!(["https://download.thothnotes.com/latest.json"]));
        assert_eq!(updater["windows"]["installMode"], "passive");
        let text = include_str!("../tauri.conf.json");
        for dangerous in ["dangerousInsecureTransportProtocol", "dangerousAcceptInvalidCerts", "dangerousAcceptInvalidHostnames", "allowDowngrades"] {
            assert!(!text.contains(dangerous), "{dangerous}");
        }
        // The shell's updater uses the address compiled in, which is https in a release build (build.rs refuses http
        // unless the profile is debug, and the updater itself refuses http in a release build).
        assert!(include_str!("../build.rs").contains("PROFILE"));
        // Both values come from build.rs's environment, so they are constants here on purpose.
        #[allow(clippy::const_is_empty, clippy::assertions_on_constants)]
        if !cfg!(debug_assertions) {
            assert!(UPDATE_URL.is_empty() || UPDATE_URL.starts_with("https://"));
            assert!(!LOCAL_UPDATE_TEST);
        }
        assert_eq!(LOCAL_UPDATE_TEST, cfg!(debug_assertions) && UPDATE_URL.starts_with("http://127.0.0.1:"));
    }

    #[test]
    fn system_browser_opens_only_web_addresses() {
        // Refusals only: nothing here may launch a browser.
        for bad in ["file:///etc/passwd", "javascript:alert(1)", "-a Calculator", "x-apple.systempreferences:", "https://x.example.org/\nrm", ""] {
            assert_eq!(SystemBrowser.open(bad).unwrap_err().code, "BAD_ARGUMENT", "{bad:?}");
        }
    }

    #[test]
    fn file_manager_gets_the_folder_as_one_argument() {
        // Builds the command only: nothing here may launch a file manager.
        for bad in ["relative/folder", "/tmp/a\nb"] {
            assert_eq!(SystemFileManager::command(std::path::Path::new(bad), None).unwrap_err().code, "BAD_ARGUMENT", "{bad:?}");
        }
        #[cfg(not(windows))]
        let root = std::path::Path::new("/tmp/-a Calculator; rm -rf ~");
        #[cfg(windows)]
        let root = std::path::Path::new(r"C:\tmp\-a Calculator & del x");
        let command = SystemFileManager::command(root, None).unwrap();
        assert_eq!(command.get_args().collect::<Vec<_>>(), vec![root.as_os_str()]);
        #[cfg(target_os = "macos")]
        assert_eq!(command.get_program(), "/usr/bin/open");
        #[cfg(target_os = "windows")]
        assert!(std::path::Path::new(command.get_program()).is_absolute());

        // An entry must be inside the root, absolute and plain; nothing else is built.
        let outside = std::path::Path::new(if cfg!(windows) { r"C:\elsewhere\x.md" } else { "/elsewhere/x.md" });
        assert_eq!(SystemFileManager::command(root, Some(outside)).unwrap_err().code, "BAD_ARGUMENT");
        assert_eq!(SystemFileManager::command(root, Some(&root.join("a\nb.md"))).unwrap_err().code, "BAD_ARGUMENT");
        // macOS selects it in Finder; Linux opens the folder that holds a file (nothing on disk here, so: its parent).
        let entry = root.join("Notes").join("Plan.md");
        let command = SystemFileManager::command(root, Some(&entry)).unwrap();
        #[cfg(target_os = "macos")]
        assert_eq!(command.get_args().collect::<Vec<_>>(), vec![std::ffi::OsStr::new("-R"), entry.as_os_str()]);
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        assert_eq!(command.get_args().collect::<Vec<_>>(), vec![root.join("Notes").as_os_str()]);
        #[cfg(target_os = "windows")]
        let _ = command;
    }

    #[test]
    fn csp_is_strict() {
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let csp = conf["app"]["security"]["csp"].as_str().unwrap();
        assert!(csp.starts_with("default-src 'self'"));
        assert!(!csp.contains("http://") || csp.contains("http://ipc.localhost"));
        assert!(!csp.contains("https:") && !csp.contains("*") && !csp.contains("unsafe-eval"));
        let script = csp.split(';').find(|d| d.trim().starts_with("script-src")).unwrap();
        assert_eq!(script.trim(), "script-src 'self'");
    }

    #[test]
    fn the_identifier_names_the_keychain_service_and_the_old_one_is_still_read() {
        // ADR-0031: the keychain service is the bundle identifier; secrets under the old one are moved on first read.
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["identifier"], "com.thothnotes.desktop");
        assert_eq!(conf["identifier"], KEYCHAIN_SERVICE);
        assert_eq!(thoth_host::LEGACY_KEYCHAIN_SERVICE, thoth_host::data_dir::LEGACY_IDENTIFIER);
        assert_eq!(KeychainStore::current().service, KEYCHAIN_SERVICE);
        assert_eq!(KeychainStore::legacy().service, "io.github.creaml4tt3.thoth");
    }

    #[test]
    fn windows_installers_keep_the_values_0_2_0_was_built_with() {
        // ADR-0031: the MSI upgrade code was derived from the product name (`Thoth.exe.app.x64`, UUID v5 in the DNS
        // namespace), and the publisher from the identifier's second part (`github`), which names the registry key
        // where both installers remember the install folder. Pinned, so 0.2.1 upgrades 0.2.0 in place.
        let conf: Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["productName"], "Thoth");
        assert_eq!(conf["bundle"]["windows"]["wix"]["upgradeCode"], "86c59b04-326e-5a3d-a791-dc519a7a35af");
        assert_eq!(conf["bundle"]["publisher"], "github");
    }

    #[test]
    fn the_old_data_folder_is_moved_before_the_app_opens_anything() {
        // The move runs in `run` before the builder: Tauri makes the config's windows (and on Linux the webview's
        // folder, which is the data folder) before `setup`, and the host opens the folder in `setup`.
        let source = include_str!("lib.rs");
        let code = source.split("#[cfg(test)]").next().unwrap();
        let run = &code[code.find("pub fn run(").unwrap()..];
        let moved = run.find("move_legacy_data_dir(").unwrap();
        assert!(moved < run.find("tauri::Builder::default()").unwrap());
        assert!(run.contains(".build(context)"));
    }

    #[test]
    fn log_line_redacts() {
        assert_eq!(log_line(log::Level::Error, "webview", "at /Users/a/x.md"), "ERROR webview: at <path>");
    }

    /// Records every log record as the file would get it. `log::set_logger` works once per process: set up once here.
    struct TestLogger(Mutex<Vec<(log::Level, String)>>);
    impl log::Log for TestLogger {
        fn enabled(&self, _: &log::Metadata) -> bool {
            true
        }
        fn log(&self, record: &log::Record) {
            let line = log_line(record.level(), record.target(), &record.args().to_string());
            locked(&self.0).push((record.level(), line));
        }
        fn flush(&self) {}
    }
    static TEST_LOGGER: TestLogger = TestLogger(Mutex::new(Vec::new()));

    #[test]
    fn panic_hook_logs_location_not_payload_paths() {
        static INIT: std::sync::Once = std::sync::Once::new();
        static PREVIOUS_RAN: AtomicBool = AtomicBool::new(false);
        INIT.call_once(|| {
            log::set_logger(&TEST_LOGGER).unwrap();
            log::set_max_level(log::LevelFilter::Info);
        });
        // The hook is global for the process: keep the original and put it back at the end.
        let original = std::panic::take_hook();
        std::panic::set_hook(Box::new(|_| PREVIOUS_RAN.store(true, Ordering::SeqCst)));
        install_panic_hook();
        let line = line!() + 1;
        let result = std::panic::catch_unwind(|| panic!("bad /Users/a/x.md"));
        drop(std::panic::take_hook());
        std::panic::set_hook(original);

        assert!(result.is_err());
        assert!(PREVIOUS_RAN.load(Ordering::SeqCst));
        let records: Vec<_> = locked(&TEST_LOGGER.0).iter().filter(|(_, l)| l.contains(&format!("src/lib.rs:{line}:"))).cloned().collect();
        assert_eq!(records.len(), 1, "{records:?}");
        let (level, logged) = &records[0];
        assert_eq!(*level, log::Level::Error);
        assert!(logged.starts_with(&format!("ERROR panic: at apps/desktop/src-tauri/src/lib.rs:{line}:")), "{logged}");
        assert!(logged.ends_with(": bad <path>"), "{logged}");
        assert!(!logged.contains("/Users"), "{logged}");
    }

    #[test]
    fn decodes_args_header() {
        let (args, bytes) = request_parts(&InvokeBody::Raw(vec![1, 2]), Some("%7B%22path%22%3A%22%E0%B8%81.md%22%7D")).unwrap();
        assert_eq!(args["path"], "ก.md");
        assert_eq!(bytes, Some(vec![1, 2]));
        assert!(request_parts(&InvokeBody::Raw(vec![]), None).is_err());
    }
}
