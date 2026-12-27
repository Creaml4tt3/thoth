//! Generates `allow-<command>` permissions for the contract commands so the
//! capability file can grant exactly these (and nothing else) to the webview.

/// `thoth_host::COMMANDS` with `.` replaced by `_`, then the shell's own commands (both checked by unit tests in src/lib.rs).
#[rustfmt::skip] // grouped by family, one family per line
pub const TAURI_COMMANDS: &[&str] = &[
    "vault_pick", "vault_recent", "vault_inspect", "vault_open", "vault_close", "vault_reveal", "vault_shared", "vault_trash",
    "fs_stat", "fs_read", "fs_readMany", "fs_list", "fs_scan", "fs_mkdirp", "fs_write", "fs_rename", "fs_remove",
    "sql_exec", "sql_run", "sql_batch", "sql_all", "sql_get",
    "watch_start", "watch_stop",
    "source_pick", "source_open", "source_list", "source_file_open", "source_file_read", "source_file_close",
    "source_temp_create", "source_temp_write", "source_close",
    "image_pick", "image_read",
    "file_save", "file_save_many", "file_reveal_saved",
    // A Markdown file the system handed to a file window (ADR-0057): granted to `file-*` windows only (capabilities/file.json).
    "opened_stat", "opened_read", "opened_write", "opened_copy",
    "server_list", "server_add", "server_remove", "server_signIn", "server_signInCancel", "server_useToken", "server_signOut",
    "api_call",
    "agent_detect", "agent_run_create", "agent_fs_stat", "agent_fs_read", "agent_fs_list", "agent_fs_mkdirp", "agent_fs_write",
    "agent_start", "agent_events", "agent_cancel", "agent_run_dispose", "agent_sweep",
    "agent_history_write", "agent_history_read", "agent_history_list", "agent_history_delete",
    // Link previews (ADR-0020): the host fetches and opens web links; the webview has no http or opener plugin.
    "link_preview", "link_preview_clear", "link_open",
    // The update notice (ADR-0022): the host asks `latest.json`; the webview gets a verdict and no network.
    "update_check", "update_settings",
    // In-app updates (ADR-0034): the host downloads, checks and installs through the updater plugin's Rust API; the
    // webview gets these four commands and progress events, and no plugin permission.
    "update_install", "update_cancel", "update_status", "update_restart",
    // The OCR module (ADR-0055): the host downloads, checks and runs it; the webview gets these commands and progress
    // events. `ocr_read` carries the image or PDF bytes to the host, which gives them to the program on stdin only.
    "module_status", "module_install", "module_cancel", "module_remove", "module_restore", "module_settings", "ocr_read", "ocr_cancel",
    // Meaning search in recall (Phase 2): the host embeds memory text with its own thoth-embed; the webview gets
    // similarities, never the program or the vectors.
    "meaning_status", "meaning_similar", "meaning_fill",
    // Meaning search over all notes: the per-Space switch and the pages closest in meaning.
    "meaning_scope_get", "meaning_scope_set", "meaning_pages",
    // Connected apps (ADR-0021): the settings, the Allow or Deny, a window's answer and the log; thoth-mcp's socket is
    // the host's own.
    "mcp_settings", "mcp_configure", "mcp_decide", "mcp_forget", "mcp_answer", "mcp_log",
    // Proposed changes (ADR-0048): the per-app switch, the proposals, and a window's report after it applied one.
    "mcp_mayPropose", "mcp_proposals", "mcp_proposal", "mcp_settle",
    // Agents' memory (ADR-0052): the per-app "Save memories without asking", a window's choice of memory folder, and the
    // history of memory writes in the Private Spaces it has open (for Undo), and the links of its skills into the home
    // folder's skills folders (the host makes them; the webview has no fs permission).
    "mcp_mayRemember", "mcp_memoryFolder", "mcp_memoryHistory", "mcp_skillLinks",
    // Setting up an app (ADR-0052 rule 10): the host adds thoth-mcp to that app's own MCP settings, or takes it out, and says what each
    // app already has (read only, never a file's contents).
    "mcp_install", "mcp_disconnect", "mcp_setupStatus", "mcp_revealSetup",
    // The name agents use for this window's Private Space, for the import prompt (read only).
    "mcp_spaceLabel",
    // "Use Thoth from the terminal" (ADR-0064): the host puts `thoth` on the user's PATH and says what it changed.
    "mcp_terminal",
    // Problem reports (ADR-0040): the webview reports its uncaught errors to the host's local log and reads the redacted
    // log back; no log plugin permission.
    "diag_report", "diag_collect", "diag_settings",
    // Page history (ADR-0059): the window reads a Private Space's earlier versions; only the host writes them.
    "history_list", "history_read", "history_deleted", "history_status", "history_clear",
    // Backups (ADR-0059): the host picks the folder in its own dialog, writes and checks the ZIP, and rotates old ones.
    "backup_status", "backup_choose", "backup_stop", "backup_resume", "backup_run", "backup_reveal", "backup_restore",
    // The shell's own commands (src/lib.rs `SHELL_COMMANDS`): Thoth's windows on a Private Space (ADR-0019).
    "window_open", "window_close", "window_language",
    // A file window opens its file's folder as a Private Space (ADR-0057); granted to file-* windows only.
    "file_promote",
    // Export as PDF (0.19.0): a page window opens the hidden export window; only export-* windows print.
    "export_open", "export_print",
];

/// An address from the environment, for the app's build (ADR-0022): `https`, or empty (no update notice); never a
/// line break, which could add a build directive. A debug build may read `latest.json` from `http://127.0.0.1:…`, for a
/// local test of in-app updates (ADR-0034); a release build never.
fn address(name: &str) {
    println!("cargo:rerun-if-env-changed={name}");
    let Ok(value) = std::env::var(name) else { return };
    let debug = std::env::var("PROFILE").as_deref() == Ok("debug");
    let local = debug && name == "THOTH_UPDATE_URL" && value.starts_with("http://127.0.0.1:");
    assert!(
        value.is_empty() || ((value.starts_with("https://") || local) && !value.chars().any(|c| c.is_control() || c.is_whitespace())),
        "{name} must be empty or an https address"
    );
    println!("cargo:rustc-env={name}={value}");
}

fn main() {
    // A self-built copy may read `latest.json` from its own address (or none: empty) and send "Download" to its own page.
    address("THOTH_UPDATE_URL");
    address("THOTH_DOWNLOADS_PAGE_URL");
    let manifest = tauri_build::AppManifest::new().commands(TAURI_COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest)).expect("tauri build script failed");
}
