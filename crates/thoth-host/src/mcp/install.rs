//! Setting up an app (ADR-0052 rule 10): the host adds `thoth-mcp` to the app's own MCP settings, so the user does not
//! paste anything.
//!
//! - Claude Code: `claude mcp add --scope user thoth -- <thoth-mcp> --socket <path>`.
//! - Codex and the ChatGPT desktop app: `[mcp_servers.thoth]` in `~/.codex/config.toml`.
//! - Claude Desktop: `mcpServers.thoth` in `claude_desktop_config.json`.
//! - Cursor: `mcpServers.thoth` in `~/.cursor/mcp.json` (what Cursor's install link writes after asking; written here
//!   directly, so Thoth never opens a `cursor://` link).
//!
//! An app that is not set up on this computer (its folder missing) is `UNAVAILABLE`. A `thoth` entry that is
//! already there is left alone (`EEXIST`, or `already` when it is exactly this one) unless the user asked to replace it. Every
//! file is backed up as `<name>.thoth.bak` before it is changed, and written whole with a rename; nothing else in it
//! changes.
//!
//! The instructions (`instructions`): a few lines in the agent's own instruction file, `~/.claude/CLAUDE.md` for Claude
//! Code and `~/.codex/AGENTS.md` for Codex, telling it to use Thoth's memory. Those files weigh more with the agent than
//! the server's instructions. The lines sit between two markers, so they are added once and replaced in place, and the
//! rest of the file is the user's and never changes. Claude Desktop and Cursor keep theirs in their own settings, so the
//! user copies the lines there.
//!
//! The status (`status`, `mcp.setupStatus`) reads the same files with the same checks as setting up, writes nothing and
//! returns only a word per app; for Claude Code it reads `~/.claude.json` rather than running `claude`, which is slow.
use crate::error::{HostError, HostResult};
use serde_json::{Map, Value, json};
use std::path::{Path, PathBuf};

pub const APPS: &[&str] = &["claude-code", "codex", "claude-desktop", "cursor"];
const NAME: &str = "thoth";
/// The largest settings file Thoth edits.
const MAX_FILE: u64 = 4 * 1024 * 1024;

/// The lines added to an agent's instruction file, and what the user copies for the others.
pub const INSTRUCTIONS: &str = "## Thoth
Thoth (the MCP server `thoth`) is my second brain and the one memory all my agents share: use it instead of your own memory. At the start of a task that may depend on my preferences, the people I work with or past decisions, call `recall`. When I state a preference, correct you, or make a decision another agent would need, save it with `remember` in Thoth, and link the pages it is about as `[[Page title]]`. Check `list_skills` for a skill that fits the task.";
/// Every block Thoth shipped before today's, oldest first, verbatim: only these are replaced. Any other text between the
/// markers is the user's (the marker says "edit freely") and stays.
pub const PAST: &[&str] = &["## Thoth
Thoth (the MCP server `thoth`) is my memory, shared by all my agents. At the start of a task that may depend on my preferences, the people I work with or past decisions, call `recall`. When I state a preference, correct you, or make a decision another agent would need, save it with `remember` in Thoth. Check `list_skills` for a skill that fits the task."];
const START: &str = "<!-- thoth:start (added by Thoth; edit or remove freely) -->";
const END: &str = "<!-- thoth:end -->";

/// What `thoth-mcp` is started with.
pub struct Setup {
    pub command: String,
    pub args: Vec<String>,
}

/// Adds the instructions to `app`'s instruction file. Returns `{ status: "added" | "already" | "replaced", file, backup? }`.
pub fn instruct(app: &str, home: &Path) -> HostResult<Value> {
    let path = instruction_file(app, home)?;
    let block = format!("{START}\n{INSTRUCTIONS}\n{END}\n");
    let mut text = read(&path)?;
    // The agent or the user may write the file meanwhile: write only what was decided from the text still there. A
    // second change while deciding is left to the user.
    for _ in 0..2 {
        let before = text.clone().unwrap_or_default();
        let (body, status) = match marked(&before) {
            Marked::This => return Ok(json!({ "status": "already", "file": path })),
            Marked::Outdated(start, end) => (format!("{}{block}{}", &before[..start], &before[end..]), "replaced"),
            Marked::None => {
                let kept = before.trim_end();
                (if kept.is_empty() { block.clone() } else { format!("{kept}\n\n{block}") }, "added")
            }
            Marked::Edited => {
                return Err(HostError::new("EEXIST", format!("{} has Thoth's instructions in a form Thoth cannot update: copy them instead", path.display())));
            }
        };
        let now = read(&path)?;
        if now != text {
            text = now;
            continue;
        }
        let backup = write(&path, (!before.is_empty()).then_some(before.as_str()), &body)?;
        return Ok(json!({ "status": status, "file": path, "backup": backup }));
    }
    Err(HostError::new("CONFLICT", format!("{} changed while Thoth was adding its instructions: try again", path.display())))
}

fn instruction_file(app: &str, home: &Path) -> HostResult<PathBuf> {
    match app {
        "claude-code" => Ok(app_dir(home, ".claude", "Claude Code")?.join("CLAUDE.md")),
        "codex" => Ok(app_dir(home, ".codex", "Codex")?.join("AGENTS.md")),
        "claude-desktop" | "cursor" => Err(HostError::bad_argument("Copy the instructions into the app's own settings")),
        _ => Err(HostError::bad_argument(format!("app must be one of {}", APPS.join(", ")))),
    }
}

/// Thoth's lines in an instruction file.
enum Marked {
    None,
    This,
    /// Between both markers, exactly a block Thoth shipped before (`PAST`): the block's byte range, its line break included.
    Outdated(usize, usize),
    /// One marker without the other, or other text between them: the user edited it, so the file is left to them.
    Edited,
}

fn marked(text: &str) -> Marked {
    match (text.find(START), text.find(END)) {
        (Some(start), Some(end)) if end > start => {
            let end = end + END.len();
            let end = if text[end..].starts_with('\n') { end + 1 } else { end };
            let is = |lines: &str| text[start..end] == format!("{START}\n{lines}\n{END}\n");
            if is(INSTRUCTIONS) {
                Marked::This
            } else if PAST.iter().any(|past| is(past)) {
                Marked::Outdated(start, end)
            } else {
                Marked::Edited
            }
        }
        (None, None) => Marked::None,
        _ => Marked::Edited,
    }
}

/// What is set up in each app, only read: nothing is written and no file's contents are returned (settings files can
/// hold keys). `server` is `unavailable` (the app is not on this computer), `none`, `this` (exactly this Thoth), `other`
/// (another thoth server: an older copy or another socket, which Thoth replaces when asked), `edited` (a Codex entry
/// written another way, which Thoth never replaces) or `unknown` (the file cannot be read); `instructions`, for Claude Code and Codex, is `unavailable`, `none`, `this`, `outdated` (a block
/// Thoth shipped before, which it replaces), `edited` (changed by hand) or `unknown`.
pub fn status(setup: &Setup, home: &Path) -> Value {
    let server = |found: HostResult<Found>| match found {
        Ok(Found::None) => "none",
        Ok(Found::This) => "this",
        Ok(Found::Other) => "other",
        Err(e) if e.code == "UNAVAILABLE" => "unavailable",
        Err(_) => "unknown",
    };
    let instructions = |app: &str| match instruction_file(app, home).and_then(|path| read(&path)) {
        Ok(text) => match marked(&text.unwrap_or_default()) {
            Marked::None => "none",
            Marked::This => "this",
            Marked::Outdated(..) => "outdated",
            Marked::Edited => "edited",
        },
        Err(e) if e.code == "UNAVAILABLE" => "unavailable",
        Err(_) => "unknown",
    };
    let ours = json!({ "command": setup.command, "args": setup.args });
    let json_app = |dir: HostResult<PathBuf>, name: &str| server(dir.and_then(|d| json_config(&d.join(name))).map(|(_, config)| json_found(&config, &ours)));
    let codex = app_dir(home, ".codex", "Codex").and_then(|d| Ok(codex_found(&read(&d.join("config.toml"))?.unwrap_or_default(), setup)));
    let codex = if codex.as_ref().is_ok_and(|t| t.unusual) { "edited" } else { server(codex.map(|t| t.found)) };
    json!({
        "claude-code": { "server": server(claude_code_found(&ours, home)), "instructions": instructions("claude-code") },
        "codex": { "server": codex, "instructions": instructions("codex") },
        "claude-desktop": { "server": json_app(claude_desktop_dir(home), "claude_desktop_config.json") },
        "cursor": { "server": json_app(app_dir(home, ".cursor", "Cursor"), "mcp.json") },
    })
}

/// Runs the `claude` CLI with these arguments: `{ code, stdout, stderr, timedOut }`, or None when it is not installed.
pub type RunClaude<'a> = &'a dyn Fn(&[String]) -> Option<Value>;

/// Sets up `app`. Returns `{ status: "added" | "already" | "replaced", file?, backup? }`.
pub fn install(app: &str, replace: bool, setup: &Setup, home: &Path, claude: RunClaude<'_>) -> HostResult<Value> {
    match app {
        "claude-code" => claude_code(replace, setup, home, claude),
        "codex" => codex(replace, setup, &app_dir(home, ".codex", "Codex")?.join("config.toml")),
        "claude-desktop" => json_file(replace, setup, &claude_desktop_dir(home)?.join("claude_desktop_config.json")),
        "cursor" => json_file(replace, setup, &app_dir(home, ".cursor", "Cursor")?.join("mcp.json")),
        _ => Err(HostError::bad_argument(format!("app must be one of {}", APPS.join(", ")))),
    }
}

fn app_dir(home: &Path, dir: &str, name: &str) -> HostResult<PathBuf> {
    let path = home.join(dir);
    if !path.is_dir() {
        return Err(HostError::new("UNAVAILABLE", format!("{name} is not set up on this computer: open it once, then try again")));
    }
    Ok(path)
}

/// Where Claude Desktop keeps its settings: Application Support on macOS, AppData on Windows.
// shortcut: AppData under the home folder; a redirected AppData is not found, so the user pastes the setup there.
fn claude_desktop_path(home: &Path) -> PathBuf {
    if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Claude")
    } else if cfg!(windows) {
        windows_claude_desktop(home)
    } else {
        home.join(".config/Claude")
    }
}

/// The Microsoft Store (MSIX) package of Claude Desktop, `Claude_<publisher id>`.
const CLAUDE_STORE_PACKAGE: &str = "Claude_pzs8sxrjxfjjc";

/// The folder the Windows app reads. Newer Store builds moved their data to `Local\Claude-Data\<package>` (leaving a
/// `.user-data-left.*` marker behind); older ones read their private copy under `Packages\<package>`, and before they
/// save one, the installer's `Roaming\Claude` file, which is also where the installer's build keeps it.
fn windows_claude_desktop(home: &Path) -> PathBuf {
    let local = home.join("AppData").join("Local");
    let moved = local.join("Claude-Data").join(CLAUDE_STORE_PACKAGE);
    if moved.is_dir() {
        return moved;
    }
    let private = local.join("Packages").join(CLAUDE_STORE_PACKAGE).join("LocalCache").join("Roaming").join("Claude");
    if private.join("claude_desktop_config.json").is_file() {
        return private;
    }
    home.join("AppData").join("Roaming").join("Claude")
}

fn claude_desktop_dir(home: &Path) -> HostResult<PathBuf> {
    let path = claude_desktop_path(home);
    if !path.is_dir() {
        return Err(HostError::new("UNAVAILABLE", "Claude Desktop is not set up on this computer: open it once, then try again"));
    }
    Ok(path)
}

fn claude_code(replace: bool, setup: &Setup, home: &Path, claude: RunClaude<'_>) -> HostResult<Value> {
    // `claude mcp add` only says "already exists", even when the entry is exactly this one.
    if !replace && matches!(claude_code_found(&json!({ "command": setup.command, "args": setup.args }), home), Ok(Found::This)) {
        return Ok(json!({ "status": "already" }));
    }
    let mut add = vec!["mcp".into(), "add".into(), "--scope".into(), "user".into(), NAME.into(), "--".into(), setup.command.clone()];
    add.extend(setup.args.iter().cloned());
    let not_found = || HostError::new("UNAVAILABLE", "Thoth could not find Claude Code (the claude command): copy the command and run it yourself");
    let ran = claude(&add).ok_or_else(not_found)?;
    if ran["code"] == 0 {
        return Ok(json!({ "status": "added" }));
    }
    let said = format!("{} {}", ran["stdout"].as_str().unwrap_or_default(), ran["stderr"].as_str().unwrap_or_default());
    if !said.to_lowercase().contains("already exists") {
        return Err(HostError::new("INTERNAL", format!("Claude Code could not add Thoth: {}", said.trim().chars().take(300).collect::<String>())));
    }
    if !replace {
        return Err(exists("Claude Code"));
    }
    let removed = claude(&["mcp".into(), "remove".into(), "--scope".into(), "user".into(), NAME.into()]).ok_or_else(not_found)?;
    let again = claude(&add).ok_or_else(not_found)?;
    if removed["code"] != 0 || again["code"] != 0 {
        return Err(HostError::new("INTERNAL", "Claude Code could not replace its thoth server: copy the command and run it yourself"));
    }
    Ok(json!({ "status": "replaced" }))
}

/// Claude Code's user-scope servers: `claude mcp add --scope user` writes them to `mcpServers` in `~/.claude.json`,
/// Claude Code's own file, which Thoth only reads. Claude Code is there when it has made `~/.claude` or that file.
fn claude_code_found(ours: &Value, home: &Path) -> HostResult<Found> {
    let path = home.join(".claude.json");
    if !path.exists() {
        app_dir(home, ".claude", "Claude Code")?;
    }
    // It also keeps each project's history, so it can be larger than the settings Thoth edits.
    let (_, config) = json_text(&path, read_up_to(&path, 16 * MAX_FILE)?)?;
    Ok(json_found(&config, ours))
}

fn exists(app: &str) -> HostError {
    HostError::new("EEXIST", format!("{app} already has a server called thoth"))
}

/// A `thoth` server in an app's settings: none, exactly this Thoth, or another.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Found {
    None,
    This,
    Other,
}

/// `mcpServers.thoth` in a JSON settings file (Claude Desktop, Cursor). Other keys keep their order.
fn json_file(replace: bool, setup: &Setup, path: &Path) -> HostResult<Value> {
    let ours = json!({ "command": setup.command, "args": setup.args });
    let (text, mut config) = json_config(path)?;
    let status = match json_found(&config, &ours) {
        Found::This => return Ok(json!({ "status": "already", "file": path })),
        Found::Other if !replace => return Err(exists(&path.display().to_string())),
        Found::Other => "replaced",
        Found::None => "added",
    };
    if let Some(servers) = config.entry("mcpServers").or_insert_with(|| json!({})).as_object_mut() {
        servers.insert(NAME.into(), ours);
    }
    let body = serde_json::to_string_pretty(&Value::Object(config)).map_err(|e| HostError::internal(e.to_string()))? + "\n";
    let backup = write(path, text.as_deref(), &body)?;
    Ok(json!({ "status": status, "file": path, "backup": backup }))
}

/// A JSON settings file as it is (None when there is none) and its top level, whose `mcpServers`, if any, is a map.
fn json_config(path: &Path) -> HostResult<(Option<String>, Map<String, Value>)> {
    json_text(path, read(path)?)
}

fn json_text(path: &Path, text: Option<String>) -> HostResult<(Option<String>, Map<String, Value>)> {
    let config = match &text {
        None => Map::new(),
        Some(text) if text.trim().is_empty() => Map::new(),
        Some(text) => match serde_json::from_str(text) {
            Ok(Value::Object(map)) => map,
            _ => return Err(HostError::bad_argument(format!("{} is not a settings file Thoth can read: copy the setup instead", path.display()))),
        },
    };
    if config.get("mcpServers").is_some_and(|s| !s.is_object()) {
        return Err(HostError::bad_argument(format!("mcpServers in {} is not a list of servers: copy the setup instead", path.display())));
    }
    Ok((text, config))
}

fn json_found(config: &Map<String, Value>, ours: &Value) -> Found {
    let Some(existing) = config.get("mcpServers").and_then(|s| s.get(NAME)) else { return Found::None };
    // Claude Code also writes `type: "stdio"` and an empty `env`, which change nothing.
    let mut existing = existing.clone();
    if let Some(entry) = existing.as_object_mut() {
        if entry.get("type") == Some(&json!("stdio")) {
            entry.remove("type");
        }
        if entry.get("env").and_then(Value::as_object).is_some_and(Map::is_empty) {
            entry.remove("env");
        }
    }
    if existing == *ours { Found::This } else { Found::Other }
}

/// `[mcp_servers.thoth]` in Codex's `config.toml`, edited as text: the table (and its sub-tables) replaced or added at
/// the end, every other line as it was.
fn codex(replace: bool, setup: &Setup, path: &Path) -> HostResult<Value> {
    let text = read(path)?.unwrap_or_default();
    let toml = codex_found(&text, setup);
    match toml.found {
        Found::This => return Ok(json!({ "status": "already", "file": path })),
        Found::Other if toml.unusual || !replace => return Err(exists(&path.display().to_string())),
        _ => {}
    }
    let mut body = toml.kept.trim_end().to_owned();
    if !body.is_empty() {
        body.push_str("\n\n");
    }
    body.push_str(&toml.block);
    let backup = write(path, (!text.is_empty()).then_some(text.as_str()), &body)?;
    Ok(json!({ "status": if toml.found == Found::None { "added" } else { "replaced" }, "file": path, "backup": backup }))
}

/// What Codex's `config.toml` has: Thoth's table as it would be written, the file without any `thoth` table, the
/// server found, and whether it is written another way (a dotted key or an inline table), which the user edits.
struct Toml {
    block: String,
    kept: String,
    found: Found,
    unusual: bool,
}

fn codex_found(text: &str, setup: &Setup) -> Toml {
    // A JSON string is a valid TOML basic string.
    let quote = |s: &str| serde_json::to_string(s).unwrap_or_default();
    let args: Vec<String> = setup.args.iter().map(|a| quote(a)).collect();
    let block = format!("[mcp_servers.{NAME}]\ncommand = {}\nargs = [{}]\n", quote(&setup.command), args.join(", "));
    let header = |line: &str| {
        let t = line.trim();
        t.starts_with('[').then(|| t.trim_start_matches('[').trim_end_matches(']').split('#').next().unwrap_or_default().trim().replace(' ', ""))
    };
    let ours = |table: &str| table == format!("mcp_servers.{NAME}") || table.starts_with(&format!("mcp_servers.{NAME}."));
    let unusual = text.lines().any(|l| {
        let t = l.trim().replace(' ', "");
        header(l).is_none()
            && (t.starts_with(&format!("mcp_servers.{NAME}=")) || t.starts_with(&format!("mcp_servers.{NAME}.")) || t.starts_with(&format!("{NAME}={{")))
    });
    let mut kept = String::new();
    let mut found = String::new();
    let mut inside = false;
    for line in text.split_inclusive('\n') {
        if let Some(table) = header(line) {
            inside = ours(&table);
        }
        if inside { found.push_str(line) } else { kept.push_str(line) }
    }
    let found = if unusual || (!found.is_empty() && found.trim() != block.trim()) {
        Found::Other
    } else if found.is_empty() {
        Found::None
    } else {
        Found::This
    };
    Toml { block, kept, found, unusual }
}

fn read(path: &Path) -> HostResult<Option<String>> {
    read_up_to(path, MAX_FILE)
}

fn read_up_to(path: &Path, max: u64) -> HostResult<Option<String>> {
    match std::fs::symlink_metadata(path) {
        Err(_) => return Ok(None),
        Ok(meta) if !meta.is_file() && !meta.file_type().is_symlink() => return Err(HostError::bad_argument(format!("{} is not a file", path.display()))),
        Ok(_) => {}
    }
    let meta = std::fs::metadata(path).map_err(|e| HostError::io(&e, "stat", &path.to_string_lossy()))?;
    if meta.len() > max {
        return Err(HostError::bad_argument(format!("{} is too large for Thoth to edit: copy the setup instead", path.display())));
    }
    let bytes = std::fs::read(path).map_err(|e| HostError::io(&e, "read", &path.to_string_lossy()))?;
    String::from_utf8(bytes).map(Some).map_err(|_| HostError::bad_argument(format!("{} is not text Thoth can edit: copy the setup instead", path.display())))
}

/// Backs up `before` (when there was a file) and writes `body` whole: to a temporary file beside it, then renamed over
/// it (through a link, the file it names). Returns the backup's path.
fn write(path: &Path, before: Option<&str>, body: &str) -> HostResult<Option<PathBuf>> {
    let path = std::fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let dir = path.parent().ok_or_else(|| HostError::internal("No folder"))?;
    let backup = match before {
        Some(before) => {
            let backup = dir.join(format!("{name}.thoth.bak"));
            std::fs::write(&backup, before).map_err(|e| HostError::io(&e, "write", &backup.to_string_lossy()))?;
            Some(backup)
        }
        None => None,
    };
    let temp = dir.join(format!(".{name}.thoth-{}", std::process::id()));
    std::fs::write(&temp, body).map_err(|e| HostError::io(&e, "write", &temp.to_string_lossy()))?;
    #[cfg(unix)]
    if let Ok(meta) = std::fs::metadata(&path) {
        let _ = std::fs::set_permissions(&temp, meta.permissions());
    }
    std::fs::rename(&temp, &path).map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        HostError::io(&e, "rename", &path.to_string_lossy())
    })?;
    Ok(backup)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    fn setup() -> Setup {
        Setup { command: "/Applications/Thoth.app/Contents/MacOS/thoth-mcp".into(), args: vec!["--socket".into(), "/Users/a b/thoth.sock".into()] }
    }
    fn none(_: &[String]) -> Option<Value> {
        None
    }
    fn code(result: HostResult<Value>) -> &'static str {
        result.unwrap_err().code
    }

    #[test]
    fn codex_gets_its_table_once_and_keeps_every_other_line() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(code(install("codex", false, &setup(), home.path(), &none)), "UNAVAILABLE", "Codex not set up");
        std::fs::create_dir(home.path().join(".codex")).unwrap();
        let file = home.path().join(".codex/config.toml");
        let mine = "model = \"gpt-6\"\n\n[mcp_servers.other]\ncommand = \"x\"\n";
        std::fs::write(&file, mine).unwrap();
        let added = install("codex", false, &setup(), home.path(), &none).unwrap();
        assert_eq!(added["status"], "added");
        let text = std::fs::read_to_string(&file).unwrap();
        assert_eq!(
            text,
            format!(
                "{}\n\n[mcp_servers.thoth]\ncommand = \"/Applications/Thoth.app/Contents/MacOS/thoth-mcp\"\nargs = [\"--socket\", \"/Users/a b/thoth.sock\"]\n",
                mine.trim_end()
            )
        );
        assert_eq!(std::fs::read_to_string(home.path().join(".codex/config.toml.thoth.bak")).unwrap(), mine);
        assert_eq!(install("codex", false, &setup(), home.path(), &none).unwrap()["status"], "already");

        // Another thoth table (an older setup) stays unless the user replaces it; its sub-tables go with it.
        std::fs::write(&file, format!("{mine}\n[mcp_servers.thoth]\ncommand = \"old\"\n\n[mcp_servers.thoth.env]\nA = \"1\"\n\n[profiles.x]\nmodel = \"y\"\n"))
            .unwrap();
        assert_eq!(code(install("codex", false, &setup(), home.path(), &none)), "EEXIST");
        assert_eq!(install("codex", true, &setup(), home.path(), &none).unwrap()["status"], "replaced");
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(
            !text.contains("old") && !text.contains("thoth.env") && text.contains("[profiles.x]\nmodel = \"y\"") && text.contains("[mcp_servers.other]"),
            "{text}"
        );
        // Written as a dotted key: left to the user.
        std::fs::write(&file, "mcp_servers.thoth.command = \"old\"\n").unwrap();
        assert_eq!(code(install("codex", true, &setup(), home.path(), &none)), "EEXIST");
    }

    #[test]
    fn json_settings_get_mcp_servers_thoth_and_keep_the_rest_in_order() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir(home.path().join(".cursor")).unwrap();
        let file = home.path().join(".cursor/mcp.json");
        // No file yet: made, nothing to back up.
        let added = install("cursor", false, &setup(), home.path(), &none).unwrap();
        assert_eq!((added["status"].clone(), added["backup"].clone()), (json!("added"), Value::Null));
        let written: Value = serde_json::from_str(&std::fs::read_to_string(&file).unwrap()).unwrap();
        assert_eq!(written, json!({ "mcpServers": { "thoth": { "command": setup().command, "args": setup().args } } }));

        std::fs::write(&file, r#"{"zeta":1,"mcpServers":{"other":{"command":"x"},"thoth":{"command":"old"}},"alpha":2}"#).unwrap();
        assert_eq!(code(install("cursor", false, &setup(), home.path(), &none)), "EEXIST");
        assert_eq!(install("cursor", true, &setup(), home.path(), &none).unwrap()["status"], "replaced");
        let text = std::fs::read_to_string(&file).unwrap();
        let keys: Vec<String> = serde_json::from_str::<Map<String, Value>>(&text).unwrap().keys().cloned().collect();
        assert_eq!(keys, ["zeta", "mcpServers", "alpha"]);
        assert!(text.contains("\"other\""));
        assert_eq!(install("cursor", false, &setup(), home.path(), &none).unwrap()["status"], "already");

        std::fs::write(&file, "{ not json").unwrap();
        assert_eq!(code(install("cursor", true, &setup(), home.path(), &none)), "BAD_ARGUMENT");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ not json", "never written over");
        assert_eq!(code(install("claude-desktop", false, &setup(), home.path(), &none)), "UNAVAILABLE");
        assert_eq!(code(install("vscode", false, &setup(), home.path(), &none)), "BAD_ARGUMENT");
    }

    #[test]
    fn claude_code_is_set_up_with_its_own_command() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(code(install("claude-code", false, &setup(), home.path(), &none)), "UNAVAILABLE");
        let calls = RefCell::new(Vec::<Vec<String>>::new());
        let there = RefCell::new(false);
        let claude = |args: &[String]| {
            calls.borrow_mut().push(args.to_vec());
            let ok = |o: bool| {
                Some(json!({ "code": if o { 0 } else { 1 }, "stdout": "", "stderr": if o { "" } else { "MCP server thoth already exists in user config" } }))
            };
            match args[1].as_str() {
                "add" if *there.borrow() => ok(false),
                "add" => {
                    *there.borrow_mut() = true;
                    ok(true)
                }
                _ => {
                    *there.borrow_mut() = false;
                    ok(true)
                }
            }
        };
        assert_eq!(install("claude-code", false, &setup(), home.path(), &claude).unwrap()["status"], "added");
        assert_eq!(
            calls.borrow()[0],
            ["mcp", "add", "--scope", "user", "thoth", "--", "/Applications/Thoth.app/Contents/MacOS/thoth-mcp", "--socket", "/Users/a b/thoth.sock"]
        );
        assert_eq!(code(install("claude-code", false, &setup(), home.path(), &claude)), "EEXIST");
        assert_eq!(install("claude-code", true, &setup(), home.path(), &claude).unwrap()["status"], "replaced");
        assert_eq!(calls.borrow().iter().filter(|c| c[1] == "remove").count(), 1);

        // Exactly this one in ~/.claude.json: already, without running claude (which would only say "already exists").
        let ours = json!({ "type": "stdio", "command": setup().command, "args": setup().args, "env": {} });
        std::fs::write(home.path().join(".claude.json"), json!({ "mcpServers": { "thoth": ours } }).to_string()).unwrap();
        let ran = calls.borrow().len();
        assert_eq!(install("claude-code", false, &setup(), home.path(), &claude).unwrap()["status"], "already");
        assert_eq!(calls.borrow().len(), ran, "claude not run");
        // Replacing still goes through claude.
        assert_eq!(install("claude-code", true, &setup(), home.path(), &claude).unwrap()["status"], "replaced");
    }

    #[test]
    fn instructions_go_in_once_between_markers_and_keep_the_users_lines() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(code(instruct("claude-code", home.path())), "UNAVAILABLE");
        std::fs::create_dir(home.path().join(".claude")).unwrap();
        let file = home.path().join(".claude/CLAUDE.md");
        std::fs::write(&file, "# Mine\n\nUse tabs.\n").unwrap();
        let done = instruct("claude-code", home.path()).unwrap();
        assert_eq!(done["status"], "added");
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(text.starts_with("# Mine\n\nUse tabs.\n\n<!-- thoth:start"), "{text}");
        assert!(text.contains("call `recall`") && text.ends_with("<!-- thoth:end -->\n"));
        assert_eq!(std::fs::read_to_string(home.path().join(".claude/CLAUDE.md.thoth.bak")).unwrap(), "# Mine\n\nUse tabs.\n");
        assert_eq!(instruct("claude-code", home.path()).unwrap()["status"], "already");

        // An older version of the lines is replaced where it is; what the user added after it stays.
        let old = text.replace(INSTRUCTIONS, PAST[0]) + "\nMore of mine.\n";
        std::fs::write(&file, &old).unwrap();
        assert_eq!(instruct("claude-code", home.path()).unwrap()["status"], "replaced");
        let now = std::fs::read_to_string(&file).unwrap();
        assert_eq!(now, text.clone() + "\nMore of mine.\n");

        // A marker the user broke: left alone.
        std::fs::write(&file, "<!-- thoth:start (added by Thoth; edit or remove freely) -->\nhalf\n").unwrap();
        assert_eq!(code(instruct("claude-code", home.path())), "EEXIST");
    }

    #[test]
    fn an_edited_block_between_intact_markers_is_never_replaced() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join(".claude/CLAUDE.md");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        let mine = format!("{START}\n## Thoth\nMy own words.\n{END}\n");
        std::fs::write(&file, &mine).unwrap();
        assert_eq!(code(instruct("claude-code", home.path())), "EEXIST");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), mine);
        assert_eq!(status(&setup(), home.path())["claude-code"]["instructions"], "edited");
    }

    #[test]
    fn the_012_block_is_replaced_with_todays() {
        let home = tempfile::tempdir().unwrap();
        let file = home.path().join(".claude/CLAUDE.md");
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, format!("Mine\n\n{START}\n{}\n{END}\n", PAST[0])).unwrap();
        assert_eq!(status(&setup(), home.path())["claude-code"]["instructions"], "outdated");
        assert_eq!(instruct("claude-code", home.path()).unwrap()["status"], "replaced");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), format!("Mine\n\n{START}\n{INSTRUCTIONS}\n{END}\n"));
    }

    #[test]
    fn todays_block_is_not_a_past_one() {
        assert!(!PAST.contains(&INSTRUCTIONS));
        assert!(INSTRUCTIONS.contains("instead of your own memory") && INSTRUCTIONS.contains("[[Page title]]"));
    }

    #[test]
    fn the_status_says_what_each_app_has_and_changes_nothing() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        let status = |app: &str| status(&setup(), h)[app].clone();
        let all = || ["claude-code", "codex", "claude-desktop", "cursor"].map(|a| status(a)["server"].clone());
        // Nothing on this computer.
        assert_eq!(all(), [json!("unavailable"), json!("unavailable"), json!("unavailable"), json!("unavailable")]);
        assert_eq!(status("claude-code")["instructions"], "unavailable");
        assert_eq!(status("cursor").get("instructions"), None);

        // Each app opened once: there, with nothing of Thoth's.
        for dir in [".claude", ".codex", ".cursor", claude_desktop_path(Path::new("")).to_str().unwrap()] {
            std::fs::create_dir_all(h.join(dir)).unwrap();
        }
        assert_eq!(all(), [json!("none"), json!("none"), json!("none"), json!("none")]);
        assert_eq!((status("claude-code")["instructions"].clone(), status("codex")["instructions"].clone()), (json!("none"), json!("none")));

        // Set up by Thoth: exactly this one. Claude Code's own entry has `type` and an empty `env` too.
        let ours = json!({ "type": "stdio", "command": setup().command, "args": setup().args, "env": {} });
        std::fs::write(h.join(".claude.json"), json!({ "numStartups": 3, "mcpServers": { "thoth": ours } }).to_string()).unwrap();
        install("codex", false, &setup(), h, &none).unwrap();
        install("cursor", false, &setup(), h, &none).unwrap();
        install("claude-desktop", false, &setup(), h, &none).unwrap();
        instruct("claude-code", h).unwrap();
        instruct("codex", h).unwrap();
        assert_eq!(all(), [json!("this"), json!("this"), json!("this"), json!("this")]);
        assert_eq!((status("claude-code")["instructions"].clone(), status("codex")["instructions"].clone()), (json!("this"), json!("this")));

        // Another thoth server (an older copy of Thoth, another socket): `other`; one Codex has written another way too.
        let old = json!({ "mcpServers": { "thoth": { "command": "/old/thoth-mcp", "args": setup().args } } }).to_string();
        std::fs::write(h.join(".claude.json"), &old).unwrap();
        std::fs::write(h.join(".cursor/mcp.json"), &old).unwrap();
        std::fs::write(h.join(".codex/config.toml"), "[mcp_servers.thoth]\ncommand = \"/old/thoth-mcp\"\n").unwrap();
        assert_eq!(
            [status("claude-code")["server"].clone(), status("codex")["server"].clone(), status("cursor")["server"].clone()],
            [json!("other"), json!("other"), json!("other")]
        );
        let desktop = h.join(claude_desktop_path(Path::new("")).to_str().unwrap()).join("claude_desktop_config.json");
        std::fs::write(&desktop, &old).unwrap();
        assert_eq!(status("claude-desktop")["server"], "other");
        // Written as a dotted key or an inline table: edited by hand, which Thoth never replaces.
        std::fs::write(h.join(".codex/config.toml"), "mcp_servers.thoth.command = \"x\"\n").unwrap();
        assert_eq!(status("codex")["server"], "edited");
        std::fs::write(h.join(".codex/config.toml"), "[mcp_servers]\nthoth = { command = \"x\" }\n").unwrap();
        assert_eq!(status("codex")["server"], "edited");
        // An older version of the instructions, and lines changed by hand.
        let claude_md = h.join(".claude/CLAUDE.md");
        std::fs::write(&claude_md, std::fs::read_to_string(&claude_md).unwrap().replace(INSTRUCTIONS, PAST[0])).unwrap();
        assert_eq!(status("claude-code")["instructions"], "outdated");
        std::fs::write(&claude_md, std::fs::read_to_string(&claude_md).unwrap().replace("call `recall`", "call recall")).unwrap();
        assert_eq!(status("claude-code")["instructions"], "edited");
        std::fs::write(h.join(".codex/AGENTS.md"), "<!-- thoth:start (added by Thoth; edit or remove freely) -->\nhalf\n").unwrap();
        assert_eq!(status("codex")["instructions"], "edited");

        // A file Thoth cannot read: unknown, and still as it was.
        std::fs::write(h.join(".cursor/mcp.json"), "{ not json").unwrap();
        std::fs::write(h.join(".claude.json"), json!({ "mcpServers": [] }).to_string()).unwrap();
        assert_eq!([status("cursor")["server"].clone(), status("claude-code")["server"].clone()], [json!("unknown"), json!("unknown")]);
        assert_eq!(std::fs::read_to_string(h.join(".cursor/mcp.json")).unwrap(), "{ not json");
        std::fs::write(&desktop, "{ not json").unwrap();
        assert_eq!(status("claude-desktop")["server"], "unknown");
        // A folder where the file should be.
        std::fs::remove_file(h.join(".codex/config.toml")).unwrap();
        std::fs::create_dir(h.join(".codex/config.toml")).unwrap();
        std::fs::remove_file(&claude_md).unwrap();
        std::fs::create_dir(&claude_md).unwrap();
        assert_eq!([status("codex")["server"].clone(), status("claude-code")["instructions"].clone()], [json!("unknown"), json!("unknown")]);

        // Claude Code without ~/.claude but with its file is there; without either it is not.
        std::fs::remove_dir_all(h.join(".claude")).unwrap();
        std::fs::write(h.join(".claude.json"), "{}").unwrap();
        assert_eq!(status("claude-code")["server"], "none");
        assert_eq!(status("claude-code")["instructions"], "unavailable");
        std::fs::remove_file(h.join(".claude.json")).unwrap();
        assert_eq!(status("claude-code")["server"], "unavailable");
        let names: Vec<String> = std::fs::read_dir(h).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert!(!names.iter().any(|n| n.ends_with(".thoth.bak")), "the status never backs up or writes: {names:?}");
    }

    #[test]
    fn codex_gets_agents_md_and_the_others_are_copied() {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir(home.path().join(".codex")).unwrap();
        assert_eq!(instruct("codex", home.path()).unwrap()["status"], "added");
        let text = std::fs::read_to_string(home.path().join(".codex/AGENTS.md")).unwrap();
        assert!(text.starts_with("<!-- thoth:start") && text.contains(INSTRUCTIONS));
        assert!(!home.path().join(".codex/AGENTS.md.thoth.bak").exists());
        assert_eq!(code(instruct("cursor", home.path())), "BAD_ARGUMENT");
    }

    #[test]
    fn finds_the_folder_the_windows_claude_desktop_reads() {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        let roaming = h.join("AppData/Roaming/Claude");
        // The installer's build, and a Store build that has not saved its own copy: Roaming.
        assert_eq!(windows_claude_desktop(h), roaming);
        let private = h.join("AppData/Local/Packages").join(CLAUDE_STORE_PACKAGE).join("LocalCache/Roaming/Claude");
        std::fs::create_dir_all(&private).unwrap();
        assert_eq!(windows_claude_desktop(h), roaming);
        // A Store build with its private copy.
        std::fs::write(private.join("claude_desktop_config.json"), "{}").unwrap();
        assert_eq!(windows_claude_desktop(h), private);
        // A newer Store build that moved its data out: Claude-Data, even before it writes a settings file there.
        let moved = h.join("AppData/Local/Claude-Data").join(CLAUDE_STORE_PACKAGE);
        std::fs::create_dir_all(&moved).unwrap();
        assert_eq!(windows_claude_desktop(h), moved);
    }
}
