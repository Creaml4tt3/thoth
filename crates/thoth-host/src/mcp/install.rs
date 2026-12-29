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
//! already there is left alone (`EEXIST`, or `already` when it is exactly this one) unless the user asked to replace it
//! and it is just what another copy of Thoth writes: one the user made or changed is never replaced. Every file is backed
//! up as `<name>.thoth.bak` before it is changed, and written whole with a rename; nothing else in it changes.
//!
//! The instructions (`instructions`): a few lines in the agent's own instruction file, `~/.claude/CLAUDE.md` for Claude
//! Code and `~/.codex/AGENTS.md` for Codex, telling it to use Thoth's memory. Those files weigh more with the agent than
//! the server's instructions. The lines sit between two markers, so they are added once and replaced in place, and the
//! rest of the file is the user's and never changes. Claude Desktop and Cursor keep theirs in their own settings, so the
//! user copies the lines there.
//!
//! Disconnect (`remove`) takes both out again, only when they are still as Thoth wrote them. Nothing is remembered about what
//! was written: when adding Thoth to the backup gives exactly the file there now, the backup is the file to put back.
//!
//! The status (`status`, `mcp.setupStatus`) reads the same files with the same checks as setting up, writes nothing and
//! returns only a word per app; for Claude Code it reads `~/.claude.json` rather than running `claude`, which is slow.
use crate::error::{HostError, HostResult};
use crate::handles::new_handle;
use crate::paths::canonicalize_path;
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

/// What to do with a settings file: leave it (and why), or write this instead.
enum Edit {
    Keep(&'static str),
    Write(&'static str, String),
}

#[cfg(test)]
thread_local! {
    /// What another app does between Thoth's read of a settings file and its write.
    static MEANWHILE: std::cell::RefCell<Option<Box<dyn FnMut()>>> = const { std::cell::RefCell::new(None) };
}

/// Changes a settings file as `decide` says from the text in it (None: no file). The app or the user may write the file
/// meanwhile: Thoth writes only what was decided from the text still there. A second change while deciding is left to the
/// user. Returns what was done and the backup made.
fn edit(path: &Path, decide: impl Fn(Option<&str>) -> HostResult<Edit>) -> HostResult<(&'static str, Option<PathBuf>)> {
    let mut text = read(path)?;
    for _ in 0..2 {
        let (status, body) = match decide(text.as_deref())? {
            Edit::Keep(status) => return Ok((status, None)),
            Edit::Write(status, body) => (status, body),
        };
        #[cfg(test)]
        MEANWHILE.with_borrow_mut(|other| {
            if let Some(other) = other {
                other();
            }
        });
        let now = read(path)?;
        if now != text {
            text = now;
            continue;
        }
        return Ok((status, write(path, text.as_deref(), &body)?));
    }
    Err(HostError::new("CONFLICT", format!("{} changed while Thoth was writing it: try again", path.display())))
}

/// Adds the instructions to `app`'s instruction file. Returns `{ status: "added" | "already" | "replaced", file, backup? }`.
pub fn instruct(app: &str, home: &Path) -> HostResult<Value> {
    let path = instruction_file(app, home)?;
    let block = format!("{START}\n{INSTRUCTIONS}\n{END}\n");
    let (status, backup) = edit(&path, |text| {
        let before = text.unwrap_or_default();
        Ok(match marked(before) {
            Marked::This(..) => Edit::Keep("already"),
            Marked::Outdated(start, end) => Edit::Write("replaced", format!("{}{block}{}", &before[..start], &before[end..])),
            Marked::None => Edit::Write("added", appended(before, &block)),
            Marked::Edited => {
                return Err(HostError::new("EEXIST", format!("{} has Thoth's instructions in a form Thoth cannot update: copy them instead", path.display())));
            }
        })
    })?;
    Ok(json!({ "status": status, "file": path, "backup": backup }))
}

/// `block` after `text`, a blank line between them.
fn appended(text: &str, block: &str) -> String {
    let kept = text.trim_end();
    if kept.is_empty() { block.to_owned() } else { format!("{kept}\n\n{block}") }
}

fn instruction_file(app: &str, home: &Path) -> HostResult<PathBuf> {
    match app {
        "claude-code" => Ok(app_dir(home, ".claude", "Claude Code")?.join("CLAUDE.md")),
        "codex" => Ok(app_dir(home, ".codex", "Codex")?.join("AGENTS.md")),
        "claude-desktop" | "cursor" => Err(HostError::bad_argument("Copy the instructions into the app's own settings")),
        _ => Err(unknown_app()),
    }
}

/// The settings file Thoth writes `app`'s entry to (`install`).
fn settings_file(app: &str, home: &Path) -> HostResult<PathBuf> {
    match app {
        "codex" => Ok(app_dir(home, ".codex", "Codex")?.join("config.toml")),
        "claude-desktop" => Ok(claude_desktop_dir(home)?.join("claude_desktop_config.json")),
        "cursor" => Ok(app_dir(home, ".cursor", "Cursor")?.join("mcp.json")),
        _ => Err(unknown_app()),
    }
}

fn unknown_app() -> HostError {
    HostError::bad_argument(format!("app must be one of {}", APPS.join(", ")))
}

/// The names `app` gives when it connects (MCP `clientInfo.name`), only as seen in a real connection.
pub fn names(app: &str) -> &'static [&'static str] {
    match app {
        "claude-code" => &["claude-code"],
        "codex" => &["codex-mcp-client"],
        _ => &[],
    }
}

/// What setting up `app` writes, said before it does: `{ path, what: "server" | "instructions" | "skills", backup }`,
/// `backup` when there is a file to back up first. Empty when the app is not on this computer.
fn files(app: &str, home: &Path) -> Vec<Value> {
    let file = |path: PathBuf, what: &str, backup: bool| json!({ "path": path, "what": what, "backup": backup && path.is_file() });
    let mut files = Vec::new();
    if app == "claude-code" {
        if !home.join(".claude.json").exists() && !home.join(".claude").is_dir() {
            return files;
        }
        // Claude Code writes its own file, when Thoth runs its command.
        files.push(file(home.join(".claude.json"), "server", false));
    } else if let Ok(path) = settings_file(app, home) {
        files.push(file(path, "server", true));
    }
    if let Ok(path) = instruction_file(app, home) {
        files.push(file(path, "instructions", true));
        files.extend(super::skills::targets(home).into_iter().map(|folder| file(folder, "skills", false)));
    }
    files
}

/// The file of one part (`server`, `instructions`) of `app`, as `files` names it.
pub fn file(app: &str, what: &str, home: &Path) -> Option<PathBuf> {
    files(app, home).into_iter().find(|f| f["what"] == what && what != "skills").and_then(|f| f["path"].as_str().map(PathBuf::from))
}

/// Thoth's lines in an instruction file.
enum Marked {
    None,
    /// Exactly today's block: its byte range, its line break included.
    This(usize, usize),
    /// Between both markers, exactly a block Thoth shipped before (`PAST`): its byte range.
    Outdated(usize, usize),
    /// One marker without the other, or other text between them: the user edited it, so the file is left to them.
    Edited,
}

fn marked(text: &str) -> Marked {
    match (text.find(START), text.find(END)) {
        (Some(start), Some(end)) if end > start => {
            let end = end + END.len();
            let end = if text[end..].starts_with('\n') { end + 1 } else { end };
            let is = |lines: &str| text[start..end].trim_end() == format!("{START}\n{lines}\n{END}");
            if is(INSTRUCTIONS) {
                Marked::This(start, end)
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
/// (what an older copy of Thoth, or one with another socket, wrote: replaced when asked), `edited` (made or changed by the
/// user, which Thoth never replaces) or `unknown` (the file cannot be read); `instructions`, for Claude Code and Codex, is `unavailable`, `none`, `this`, `outdated` (a block
/// Thoth shipped before, which it replaces), `edited` (changed by hand) or `unknown`. `files` is what setting up
/// writes (`files`), and `names` the names the app gives when it connects.
pub fn status(setup: &Setup, home: &Path) -> Value {
    let server = |found: HostResult<Found>| match found {
        Ok(Found::None) => "none",
        Ok(Found::This) => "this",
        Ok(Found::Other) => "other",
        Ok(Found::Edited) => "edited",
        Err(e) if e.code == "UNAVAILABLE" => "unavailable",
        Err(_) => "unknown",
    };
    let instructions = |app: &str| match instruction_file(app, home).and_then(|path| read(&path)) {
        Ok(text) => match marked(&text.unwrap_or_default()) {
            Marked::None => "none",
            Marked::This(..) => "this",
            Marked::Outdated(..) => "outdated",
            Marked::Edited => "edited",
        },
        Err(e) if e.code == "UNAVAILABLE" => "unavailable",
        Err(_) => "unknown",
    };
    let ours = json!({ "command": setup.command, "args": setup.args });
    let json_app =
        |app: &str| server(settings_file(app, home).and_then(|path| json_config(&path, read(&path)?.as_deref())).map(|config| json_found(&config, &ours)));
    let codex = settings_file("codex", home).and_then(|path| Ok(codex_found(&read(&path)?.unwrap_or_default(), setup)?.found));
    let mut all = json!({
        "claude-code": { "server": server(claude_code_found(&ours, home)), "instructions": instructions("claude-code") },
        "codex": { "server": server(codex), "instructions": instructions("codex") },
        "claude-desktop": { "server": json_app("claude-desktop") },
        "cursor": { "server": json_app("cursor") },
    });
    for app in APPS {
        all[app]["files"] = json!(files(app, home));
        all[app]["names"] = json!(names(app));
    }
    all
}

/// Runs the `claude` CLI with these arguments: `{ code, stdout, stderr, timedOut }`, or None when it is not installed.
pub type RunClaude<'a> = &'a dyn Fn(&[String]) -> Option<Value>;

/// Sets up `app`. Returns `{ status: "added" | "already" | "replaced", file?, backup? }`.
pub fn install(app: &str, replace: bool, setup: &Setup, home: &Path, claude: RunClaude<'_>) -> HostResult<Value> {
    match app {
        "claude-code" => claude_code(replace, setup, home, claude),
        "codex" => codex(replace, setup, &settings_file(app, home)?),
        _ => json_file(replace, setup, &settings_file(app, home)?),
    }
}

/// Takes this Thoth out of `app` again: its entry, and the instructions when nobody changed them. The two parts are
/// separate: one that fails leaves the other done, and the call can be repeated. Returns `{ server, instructions, files }`:
/// each part is `restored` (the file is exactly what it was before Thoth), `removed` (only Thoth's lines went), `absent`,
/// `edited` or `other` (as in `status`; left alone), or `{ error }`; `instructions` only for the apps that have them.
/// `files` (`{ path, what, backup }`) names each file changed or left with something of Thoth's. No file is deleted.
pub fn remove(app: &str, setup: &Setup, home: &Path, claude: RunClaude<'_>) -> HostResult<Value> {
    let mut report = json!({});
    let mut files = Vec::new();
    let mut part = |what: &str, path: HostResult<PathBuf>, done: HostResult<(&'static str, Option<PathBuf>)>| {
        let (said, backup) = match done {
            Ok((status, backup)) => (json!(status), backup),
            // Not on this computer (any more).
            Err(e) if e.code == "UNAVAILABLE" && path.is_err() => (json!("absent"), None),
            Err(e) => (json!({ "error": e }), None),
        };
        if let Ok(path) = path
            && said != "absent"
        {
            files.push(json!({ "path": path, "what": what, "backup": backup }));
        }
        report[what] = said;
    };
    match app {
        "claude-code" => {
            let path = home.join(".claude.json");
            part("server", if path.exists() { Ok(path) } else { app_dir(home, ".claude", "Claude Code") }, claude_code_out(setup, home, claude));
        }
        "codex" => {
            let path = settings_file(app, home);
            part("server", path.clone(), path.and_then(|path| codex_out(setup, &path)));
        }
        _ => {
            let path = settings_file(app, home);
            if path.as_ref().is_err_and(|e| e.code == "BAD_ARGUMENT") {
                return Err(unknown_app());
            }
            part("server", path.clone(), path.and_then(|path| json_out(setup, &path)));
        }
    }
    if matches!(app, "claude-code" | "codex") {
        let path = instruction_file(app, home);
        part("instructions", path.clone(), path.and_then(|path| instructions_out(&path)));
    }
    report["files"] = json!(files);
    Ok(report)
}

/// The text to put back when Thoth's part goes: the backup's, when it is from before Thoth and adding Thoth to it
/// (`with_thoth`, None when it already has a `thoth`) gives exactly the text there now; else the text without that part.
fn without(path: &Path, now: &str, with_thoth: impl Fn(&str) -> Option<String>, taken_out: String) -> Edit {
    let path = canonicalize_path(path).unwrap_or_else(|_| path.to_path_buf());
    match read(&backup_of(&path)) {
        Ok(Some(before)) if with_thoth(&before).as_deref() == Some(now) => Edit::Write("restored", before),
        _ => Edit::Write("removed", taken_out),
    }
}

/// `head` and `tail` joined where Thoth's lines were between them, with the blank line it had added.
fn joined(head: &str, tail: &str) -> String {
    let (head, tail) = (head.trim_end(), tail.trim_start_matches(['\r', '\n']));
    match (head.is_empty(), tail.trim().is_empty()) {
        (true, true) => String::new(),
        (true, false) => tail.to_owned(),
        (false, true) => format!("{head}\n"),
        (false, false) => format!("{head}\n\n{tail}"),
    }
}

fn instructions_out(path: &Path) -> HostResult<(&'static str, Option<PathBuf>)> {
    edit(path, |text| {
        let text = text.unwrap_or_default();
        let (Marked::This(start, end) | Marked::Outdated(start, end)) = marked(text) else {
            return Ok(Edit::Keep(if matches!(marked(text), Marked::None) { "absent" } else { "edited" }));
        };
        let with_thoth = |before: &str| matches!(marked(before), Marked::None).then(|| appended(before, &text[start..end]));
        Ok(without(path, text, with_thoth, joined(&text[..start], &text[end..])))
    })
}

fn codex_out(setup: &Setup, path: &Path) -> HostResult<(&'static str, Option<PathBuf>)> {
    edit(path, |text| {
        let text = text.unwrap_or_default();
        let toml = codex_found(text, setup)?;
        match toml.found {
            Found::None => return Ok(Edit::Keep("absent")),
            Found::Other => return Ok(Edit::Keep("other")),
            Found::Edited => return Ok(Edit::Keep("edited")),
            Found::This => {}
        }
        let with_thoth = |before: &str| {
            let before = codex_found(before, setup).ok()?;
            (before.found == Found::None).then(|| appended(&before.kept, &before.block))
        };
        let taken_out = codex_checked(text, joined(&toml.kept[..toml.at], &toml.kept[toml.at..]), None)?;
        Ok(without(path, text, with_thoth, taken_out))
    })
}

fn json_out(setup: &Setup, path: &Path) -> HostResult<(&'static str, Option<PathBuf>)> {
    let ours = json!({ "command": setup.command, "args": setup.args });
    edit(path, |text| {
        let mut config = json_config(path, text)?;
        match json_found(&config, &ours) {
            Found::None => return Ok(Edit::Keep("absent")),
            Found::Other => return Ok(Edit::Keep("other")),
            Found::Edited => return Ok(Edit::Keep("edited")),
            Found::This => {}
        }
        // `shift_remove`: the other servers and keys keep their order.
        if let Some(servers) = config.get_mut("mcpServers").and_then(Value::as_object_mut) {
            servers.shift_remove(NAME);
            if servers.is_empty() {
                config.shift_remove("mcpServers");
            }
        }
        let with_thoth = |before: &str| {
            let config = json_config(path, Some(before)).ok().filter(|config| json_found(config, &ours) == Found::None)?;
            json_with(config, &ours).ok()
        };
        Ok(without(path, text.unwrap_or_default(), with_thoth, json_body(config)?))
    })
}

fn claude_code_out(setup: &Setup, home: &Path, claude: RunClaude<'_>) -> HostResult<(&'static str, Option<PathBuf>)> {
    match claude_code_found(&json!({ "command": setup.command, "args": setup.args }), home)? {
        Found::None => return Ok(("absent", None)),
        Found::Other => return Ok(("other", None)),
        Found::Edited => return Ok(("edited", None)),
        Found::This => {}
    }
    let ran = claude(&["mcp".into(), "remove".into(), "--scope".into(), "user".into(), NAME.into()]);
    let ran = ran.ok_or_else(|| {
        HostError::new("UNAVAILABLE", format!("Thoth could not find Claude Code (the claude command): run claude mcp remove --scope user {NAME} yourself"))
    })?;
    if ran["code"] != 0 {
        return Err(HostError::new("INTERNAL", format!("Claude Code could not remove Thoth: run claude mcp remove --scope user {NAME} yourself")));
    }
    Ok(("removed", None))
}

fn no_claude() -> HostError {
    HostError::new("UNAVAILABLE", "Thoth could not find Claude Code (the claude command): copy the command and run it yourself")
}

/// The start of what the `claude` command printed. Never shown to anyone: it can hold a key from its settings.
fn claude_said(ran: &Value) -> String {
    let said = format!("{} {}", ran["stdout"].as_str().unwrap_or_default(), ran["stderr"].as_str().unwrap_or_default());
    said.trim().chars().take(300).collect()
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
    // Set up to run through an organization's gateway ("third-party" mode), Claude Desktop keeps to a folder of its own
    // and never reads the usual one. It remembers the mode in that folder's file, which is what it reads itself at start.
    let gateway = if cfg!(target_os = "macos") {
        home.join("Library/Application Support/Claude-3p")
    } else if cfg!(windows) {
        home.join("AppData").join("Local").join("Claude-3p")
    } else {
        home.join(".config/Claude-3p")
    };
    let mode = std::fs::read(gateway.join("claude_desktop_config.json")).ok().and_then(|raw| serde_json::from_slice::<Value>(&raw).ok());
    if mode.is_some_and(|settings| settings["deploymentMode"] == "3p") {
        return gateway;
    }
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
    // `claude mcp add` only says "already exists", whatever the entry is.
    let found = claude_code_found(&json!({ "command": setup.command, "args": setup.args }), home);
    if !replace && matches!(found, Ok(Found::This)) {
        return Ok(json!({ "status": "already" }));
    }
    if matches!(found, Ok(Found::Edited)) {
        return Err(exists("Claude Code"));
    }
    let mut add = vec!["mcp".into(), "add".into(), "--scope".into(), "user".into(), NAME.into(), "--".into(), setup.command.clone()];
    add.extend(setup.args.iter().cloned());
    let ran = claude(&add).ok_or_else(no_claude)?;
    if ran["code"] == 0 {
        return Ok(json!({ "status": "added" }));
    }
    if !claude_said(&ran).to_lowercase().contains("already exists") {
        return Err(HostError::new("INTERNAL", "Claude Code could not add Thoth: copy the command and run it yourself"));
    }
    // Not seen in its file (kept elsewhere, or unreadable): it may be the user's own.
    if !replace || !matches!(found, Ok(Found::This | Found::Other)) {
        return Err(exists("Claude Code"));
    }
    let removed = claude(&["mcp".into(), "remove".into(), "--scope".into(), "user".into(), NAME.into()]).ok_or_else(no_claude)?;
    let again = claude(&add).ok_or_else(no_claude)?;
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
    Ok(json_found(&json_config(&path, read_up_to(&path, 16 * MAX_FILE)?.as_deref())?, ours))
}

fn exists(app: &str) -> HostError {
    HostError::new("EEXIST", format!("{app} already has a server called thoth"))
}

/// A `thoth` server in an app's settings: none, exactly this Thoth, one another copy of Thoth wrote, or one the user made
/// or changed.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Found {
    None,
    This,
    Other,
    Edited,
}

/// Whether a server is just what a copy of Thoth writes, wherever that copy and its socket are.
fn by_thoth(command: &str, args: &[String]) -> bool {
    matches!(command.rsplit(['/', '\\']).next(), Some("thoth-mcp" | "thoth-mcp.exe")) && matches!(args, [flag, _] if flag == "--socket")
}

/// `mcpServers.thoth` in a JSON settings file (Claude Desktop, Cursor). Other keys keep their order.
fn json_file(replace: bool, setup: &Setup, path: &Path) -> HostResult<Value> {
    let ours = json!({ "command": setup.command, "args": setup.args });
    let (status, backup) = edit(path, |text| {
        let config = json_config(path, text)?;
        let status = match json_found(&config, &ours) {
            Found::This => return Ok(Edit::Keep("already")),
            Found::Edited => return Err(exists(&path.display().to_string())),
            Found::Other if !replace => return Err(exists(&path.display().to_string())),
            Found::Other => "replaced",
            Found::None => "added",
        };
        Ok(Edit::Write(status, json_with(config, &ours)?))
    })?;
    Ok(json!({ "status": status, "file": path, "backup": backup }))
}

fn json_with(mut config: Map<String, Value>, ours: &Value) -> HostResult<String> {
    if let Some(servers) = config.entry("mcpServers").or_insert_with(|| json!({})).as_object_mut() {
        servers.insert(NAME.into(), ours.clone());
    }
    json_body(config)
}

fn json_body(config: Map<String, Value>) -> HostResult<String> {
    Ok(serde_json::to_string_pretty(&Value::Object(config)).map_err(|e| HostError::internal(e.to_string()))? + "\n")
}

/// The top level of a JSON settings file, whose `mcpServers`, if any, is a map. No file, or an empty one, is an empty map.
fn json_config(path: &Path, text: Option<&str>) -> HostResult<Map<String, Value>> {
    let config = match text {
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
    Ok(config)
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
    if existing == *ours {
        return Found::This;
    }
    // Any other key is the user's.
    let entry: Option<(String, Vec<String>)> = existing.as_object().filter(|entry| entry.len() == 2).and_then(|entry| {
        let part = |key: &str| entry.get(key).cloned();
        Some((serde_json::from_value(part("command")?).ok()?, serde_json::from_value(part("args")?).ok()?))
    });
    if entry.is_some_and(|(command, args)| by_thoth(&command, &args)) { Found::Other } else { Found::Edited }
}

/// `[mcp_servers.thoth]` in Codex's `config.toml`, edited as text: the table (and its sub-tables) replaced or added at
/// the end, every other line as it was.
fn codex(replace: bool, setup: &Setup, path: &Path) -> HostResult<Value> {
    let (status, backup) = edit(path, |text| {
        let toml = codex_found(text.unwrap_or_default(), setup)?;
        let status = match toml.found {
            Found::This => return Ok(Edit::Keep("already")),
            Found::Edited => return Err(exists(&path.display().to_string())),
            Found::Other if !replace => return Err(exists(&path.display().to_string())),
            Found::Other => "replaced",
            Found::None => "added",
        };
        Ok(Edit::Write(status, codex_checked(text.unwrap_or_default(), appended(&toml.kept, &toml.block), Some(setup))?))
    })?;
    Ok(json!({ "status": status, "file": path, "backup": backup }))
}

/// What Codex's `config.toml` has: Thoth's table as it would be written, the file without any `thoth` table and where
/// in it the first one was, and the server found.
struct Toml {
    block: String,
    kept: String,
    at: usize,
    found: Found,
}

fn codex_block(command: &str, args: &[String]) -> String {
    // A JSON string is a valid TOML basic string.
    let quote = |s: &str| serde_json::to_string(s).unwrap_or_default();
    let args: Vec<String> = args.iter().map(|a| quote(a)).collect();
    format!("[mcp_servers.{NAME}]\ncommand = {}\nargs = [{}]\n", quote(command), args.join(", "))
}

/// Codex's settings as they mean, and the `thoth` server in them, taken out.
fn codex_parsed(text: &str) -> HostResult<(toml::Value, Option<toml::Value>)> {
    // The parser's own message quotes the file, which can hold keys.
    let mut all: toml::Table =
        toml::from_str(text).map_err(|_| HostError::bad_argument("Codex's config.toml is not one Thoth can read: copy the setup instead"))?;
    let mut thoth = None;
    if let Some(servers) = all.get_mut("mcp_servers").and_then(toml::Value::as_table_mut) {
        thoth = servers.remove(NAME);
        if servers.is_empty() {
            all.remove("mcp_servers");
        }
    }
    Ok((toml::Value::Table(all), thoth))
}

/// Equal, with floats compared by their bits: a `nan` is never equal to itself.
fn same(a: &toml::Value, b: &toml::Value) -> bool {
    use toml::Value::{Array, Float, Table};
    match (a, b) {
        (Float(a), Float(b)) => a.to_bits() == b.to_bits(),
        (Array(a), Array(b)) => a.len() == b.len() && a.iter().zip(b).all(|(a, b)| same(a, b)),
        (Table(a), Table(b)) => a.len() == b.len() && a.iter().all(|(key, a)| b.get(key).is_some_and(|b| same(a, b))),
        _ => a == b,
    }
}

/// `after` when it means the same as `before` but for the `thoth` server, which is just `setup`'s (None: gone). The text
/// is edited line by line, so this is what keeps a form those lines do not expect from being broken or lost.
fn codex_checked(before: &str, after: String, setup: Option<&Setup>) -> HostResult<String> {
    let ours = setup.map(|s| {
        let args = s.args.iter().cloned().map(toml::Value::String).collect();
        toml::Value::Table([("command".into(), toml::Value::String(s.command.clone())), ("args".into(), toml::Value::Array(args))].into_iter().collect())
    });
    let right = matches!((codex_parsed(before), codex_parsed(&after)), (Ok((was, _)), Ok((is, thoth))) if same(&was, &is) && thoth == ours);
    if right { Ok(after) } else { Err(HostError::bad_argument("Codex's config.toml has a form Thoth cannot change safely: change it yourself")) }
}

/// An error when it is not TOML, or adding Thoth's table to it would break it (`mcp_servers = { … }`).
fn codex_found(text: &str, setup: &Setup) -> HostResult<Toml> {
    let block = codex_block(&setup.command, &setup.args);
    let bare = |line: &str| line.trim().replace([' ', '\t', '"', '\''], "");
    let header = |line: &str| {
        let t = bare(line);
        t.starts_with('[').then(|| t.split('#').next().unwrap_or_default().trim_start_matches('[').trim_end_matches(']').to_owned())
    };
    let ours = format!("mcp_servers.{NAME}");
    if codex_parsed(text)?.1.is_none() {
        codex_checked(text, appended(text, &block), Some(setup))?;
        return Ok(Toml { block, kept: text.to_owned(), at: text.len(), found: Found::None });
    }
    let (mut kept, mut table, mut waiting) = (String::new(), String::new(), String::new());
    let (mut at, mut inside, mut approval) = (None, false, false);
    for line in text.split_inclusive('\n') {
        if let Some(name) = header(line) {
            inside = name == ours || name.starts_with(&format!("{ours}."));
            // Codex keeps the tools the user always allows here (`tools.<tool>.approval_mode`): still this Thoth's entry.
            approval = name.starts_with(&format!("{ours}.tools."));
            if inside {
                at.get_or_insert(kept.len());
            }
        } else if inside && (line.trim().is_empty() || line.trim_start().starts_with('#')) {
            // Whose a blank line or a comment is, the next line tells: the next table's, or this one's.
            waiting.push_str(line);
            continue;
        }
        let to = if !inside { &mut kept } else { &mut table };
        if !(inside && approval) {
            to.push_str(&waiting);
            to.push_str(line);
        }
        waiting.clear();
    }
    kept.push_str(&waiting);
    let value = |key: &str| table.lines().find_map(|line| line.strip_prefix(key));
    let another = || {
        let command: String = serde_json::from_str(value("command = ")?).ok()?;
        let args: Vec<String> = serde_json::from_str(value("args = ")?).ok()?;
        (by_thoth(&command, &args) && table.trim() == codex_block(&command, &args).trim()).then_some(Found::Other)
    };
    // Not found as a table of its own: a dotted key or an inline table.
    let found = if at.is_none() {
        Found::Edited
    } else if table.trim() == block.trim() {
        Found::This
    } else {
        another().unwrap_or(Found::Edited)
    };
    Ok(Toml { block, at: at.unwrap_or(kept.len()), kept, found })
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
    if !meta.is_file() {
        return Err(HostError::bad_argument(format!("{} is not a file", path.display())));
    }
    if meta.len() > max {
        return Err(HostError::bad_argument(format!("{} is too large for Thoth to edit: copy the setup instead", path.display())));
    }
    let bytes = std::fs::read(path).map_err(|e| HostError::io(&e, "read", &path.to_string_lossy()))?;
    String::from_utf8(bytes).map(Some).map_err(|_| HostError::bad_argument(format!("{} is not text Thoth can edit: copy the setup instead", path.display())))
}

/// Backs up `before` (when there was a file) and writes `body` whole: to a temporary file beside it, then renamed over
/// it (through a link, the file it names). Both keep the file's permissions. Returns the backup's path.
fn write(path: &Path, before: Option<&str>, body: &str) -> HostResult<Option<PathBuf>> {
    let path = canonicalize_path(path).unwrap_or_else(|_| path.to_path_buf());
    let permissions = std::fs::metadata(&path).ok().map(|m| m.permissions());
    if permissions.as_ref().is_some_and(std::fs::Permissions::readonly) {
        return Err(HostError::bad_argument(format!("{} is read-only: Thoth left it as it is", path.display())));
    }
    let backup = before.map(|_| backup_of(&path));
    if let (Some(before), Some(backup)) = (before, &backup) {
        put(backup, before, permissions.clone())?;
    }
    put(&path, body, permissions)?;
    Ok(backup)
}

fn backup_of(path: &Path) -> PathBuf {
    path.with_file_name(format!("{}.thoth.bak", path.file_name().unwrap_or_default().to_string_lossy()))
}

/// Replaces `path` whole through a temporary file only this user can read (settings can hold keys), which gets
/// `permissions` before it takes the name.
fn put(path: &Path, body: &str, permissions: Option<std::fs::Permissions>) -> HostResult<()> {
    use std::io::Write;
    let temp = path.with_file_name(format!(".{}.{}", path.file_name().unwrap_or_default().to_string_lossy(), new_handle("thoth")?));
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let written = options.open(&temp).and_then(|mut file| {
        file.write_all(body.as_bytes())?;
        if let Some(permissions) = permissions {
            file.set_permissions(permissions)?;
        }
        file.sync_all()
    });
    written.and_then(|()| std::fs::rename(&temp, path)).map_err(|e| {
        let _ = std::fs::remove_file(&temp);
        HostError::io(&e, "write", &path.to_string_lossy())
    })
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
    /// Codex's table as an older copy of Thoth wrote it.
    const OLD_TABLE: &str = "[mcp_servers.thoth]\ncommand = \"/old/thoth-mcp\"\nargs = [\"--socket\", \"/old/thoth.sock\"]\n";

    /// A JSON settings file with an older copy's entry.
    fn old_json() -> Value {
        json!({ "mcpServers": { "thoth": { "command": "/old/thoth-mcp", "args": ["--socket", "/old/thoth.sock"] } } })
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

        // Another thoth table (an older setup) stays unless the user replaces it.
        std::fs::write(&file, format!("{mine}\n{OLD_TABLE}\n[profiles.x]\nmodel = \"y\"\n")).unwrap();
        assert_eq!(code(install("codex", false, &setup(), home.path(), &none)), "EEXIST");
        assert_eq!(install("codex", true, &setup(), home.path(), &none).unwrap()["status"], "replaced");
        let text = std::fs::read_to_string(&file).unwrap();
        assert!(!text.contains("old") && text.contains("[profiles.x]\nmodel = \"y\"") && text.contains("[mcp_servers.other]"), "{text}");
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

        std::fs::write(
            &file,
            r#"{"zeta":1,"mcpServers":{"other":{"command":"x"},"thoth":{"command":"C:\\old\\thoth-mcp.exe","args":["--socket","x"]}},"alpha":2}"#,
        )
        .unwrap();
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
        // Not seen in ~/.claude.json: not known to be Thoth's, so not replaced.
        assert_eq!(code(install("claude-code", true, &setup(), home.path(), &claude)), "EEXIST");
        std::fs::write(home.path().join(".claude.json"), old_json().to_string()).unwrap();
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
        std::fs::write(h.join(".codex/config.toml"), OLD_TABLE).unwrap();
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
        // Forms a `[mcp_servers.thoth]` table after them would break, and one that is not TOML: nothing is written.
        for (text, state) in [
            ("[mcp_servers]\nthoth.command = \"x\"\n", "edited"),
            ("mcp_servers = { other = { command = \"x\" }, thoth = { command = \"x\" } }\n", "edited"),
            ("mcp_servers = { other = { command = \"x\" } }\n", "unknown"),
            ("\"mcp_servers\"\t={}\n[tui]\nx = 1\n", "unknown"),
            ("\"mcp\\u005fservers\" = { other = { command = \"x\" } }\n", "unknown"),
            ("\"mcp\\u005fservers\" = { \"tho\\u0074h\" = { command = \"x\" } }\n", "edited"),
            ("model = \n", "unknown"),
        ] {
            std::fs::write(h.join(".codex/config.toml"), text).unwrap();
            assert_eq!(status("codex")["server"], state, "{text}");
            for replace in [false, true] {
                assert!(install("codex", replace, &setup(), h, &none).is_err(), "{text}");
            }
            let _ = remove("codex", &setup(), h, &none);
            assert_eq!(std::fs::read_to_string(h.join(".codex/config.toml")).unwrap(), text);
        }
        // The same words in another table, or in a text, are not Codex's servers.
        let example =
            "note = \"\"\"\nmcp_servers = {}\n[mcp_servers.thoth.tools.recall]\napproval_mode = 1\n\"\"\"\n\n[profiles.a]\nmcp_servers = {}\nthoth.x = 1\n";
        let file = h.join(".codex/config.toml");
        std::fs::write(&file, example).unwrap();
        assert_eq!(status("codex")["server"], "none");
        assert_eq!(install("codex", false, &setup(), h, &none).unwrap()["status"], "added");
        let added = std::fs::read_to_string(&file).unwrap();
        assert!(added.starts_with(example) && added.ends_with(&codex_block(&setup().command, &setup().args)), "{added}");
        // Its lines there cannot be told from Thoth's, so Disconnect leaves the file rather than lose some of the text.
        let _ = std::fs::remove_file(h.join(".codex/config.toml.thoth.bak"));
        let _ = remove("codex", &setup(), h, &none);
        assert_eq!(std::fs::read_to_string(&file).unwrap(), added);
        // The same for an update of an older copy's entry.
        let older = format!("{example}\n{OLD_TABLE}");
        std::fs::write(&file, &older).unwrap();
        assert!(install("codex", true, &setup(), h, &none).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), older);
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
    fn an_entry_changed_by_hand_is_never_replaced() {
        let home = every_app();
        let h = home.path();
        let ran = std::cell::Cell::new(0);
        let claude = |_: &[String]| {
            ran.set(ran.get() + 1);
            Some(json!({ "code": 0, "stdout": "", "stderr": "" }))
        };
        let args = setup().args;
        for entry in [
            json!({ "command": setup().command, "args": args, "env": { "A": "1" } }),
            json!({ "command": setup().command, "args": args, "disabled": true }),
            json!({ "command": setup().command, "args": [args[0], args[1], "--mine"] }),
            json!({ "command": setup().command }),
            json!({ "command": "/mine/start.sh", "args": args }),
            json!({ "url": "http://localhost:1" }),
            json!("mine"),
        ] {
            let text = json!({ "mcpServers": { "thoth": entry } }).to_string();
            for app in ["cursor", "claude-desktop", "claude-code"] {
                let file = if app == "claude-code" { h.join(".claude.json") } else { settings_file(app, h).unwrap() };
                std::fs::write(&file, &text).unwrap();
                assert_eq!(status(&setup(), h)[app]["server"], "edited", "{app} {entry}");
                assert_eq!(code(install(app, true, &setup(), h, &claude)), "EEXIST", "{app} {entry}");
                assert_eq!(remove(app, &setup(), h, &claude).unwrap()["server"], "edited", "{app} {entry}");
                assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
            }
        }
        assert_eq!(ran.get(), 0, "claude not run");
        let ours = codex_block(&setup().command, &setup().args);
        for text in [
            format!("{ours}enabled = false\n"),
            format!("{ours}\n[mcp_servers.thoth.env]\nA = \"1\"\n"),
            format!("{OLD_TABLE}# mine\nstartup_timeout_sec = 5\n"),
            "[mcp_servers.thoth]\ncommand = \"/mine\"\nargs = []\n".to_owned(),
        ] {
            let file = settings_file("codex", h).unwrap();
            std::fs::write(&file, &text).unwrap();
            assert_eq!(status(&setup(), h)["codex"]["server"], "edited", "{text}");
            assert_eq!(code(install("codex", true, &setup(), h, &none)), "EEXIST", "{text}");
            assert_eq!(undo("codex", h)["server"], "edited", "{text}");
            assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
        }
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

    /// Codex's own lines after "Always allow" for a tool, under Thoth's table.
    const APPROVAL: &str = "\n[mcp_servers.thoth.tools.recall]\napproval_mode = \"approve\"\n";

    fn codex_home() -> (tempfile::TempDir, PathBuf) {
        let home = tempfile::tempdir().unwrap();
        std::fs::create_dir(home.path().join(".codex")).unwrap();
        let file = home.path().join(".codex/config.toml");
        (home, file)
    }

    #[test]
    fn what_codex_or_the_user_writes_around_thoths_table_does_not_make_it_another() {
        let (home, file) = codex_home();
        install("codex", false, &setup(), home.path(), &none).unwrap();
        let ours = std::fs::read_to_string(&file).unwrap();
        for more in [APPROVAL, "\n# Linear\n[mcp_servers.linear]\nurl = \"x\"\n", "\n# a note at the end\n"] {
            std::fs::write(&file, format!("{ours}{more}")).unwrap();
            assert_eq!(status(&setup(), home.path())["codex"]["server"], "this", "{more}");
        }
        // Replacing an older one keeps the comment of the table after it.
        std::fs::write(&file, format!("{OLD_TABLE}\n# Linear\n[mcp_servers.linear]\nurl = \"x\"\n")).unwrap();
        install("codex", true, &setup(), home.path(), &none).unwrap();
        assert!(std::fs::read_to_string(&file).unwrap().contains("# Linear\n[mcp_servers.linear]"));
        // A quoted name is the same table: a second one would make the file invalid.
        std::fs::write(&file, "[mcp_servers.\"thoth\"]\ncommand = \"old\"\n").unwrap();
        assert_eq!(code(install("codex", false, &setup(), home.path(), &none)), "EEXIST");
    }

    #[test]
    fn a_nan_in_codexs_settings_counts_as_unchanged() {
        let (home, file) = codex_home();
        let before = "limit = nan\n";
        std::fs::write(&file, before).unwrap();
        install("codex", false, &setup(), home.path(), &none).unwrap();
        assert!(std::fs::read_to_string(&file).unwrap().starts_with(before));
        remove("codex", &setup(), home.path(), &none).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), before);
        assert!(codex_checked("a = [{ b = nan }]\n", "a = [{ b = nan }]\n".into(), None).is_ok());
        assert!(codex_checked("a = [{ b = nan }]\n", "a = [{ b = -nan }]\n".into(), None).is_err());
    }

    #[test]
    fn an_empty_file_gets_a_backup() {
        let (home, file) = codex_home();
        std::fs::write(&file, "").unwrap();
        std::fs::write(home.path().join(".codex/AGENTS.md"), "").unwrap();
        install("codex", false, &setup(), home.path(), &none).unwrap();
        instruct("codex", home.path()).unwrap();
        for name in ["config.toml", "AGENTS.md"] {
            assert_eq!(std::fs::read_to_string(home.path().join(format!(".codex/{name}.thoth.bak"))).unwrap(), "", "{name}");
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_backup_is_as_private_as_its_file() {
        use std::os::unix::fs::PermissionsExt;
        let (home, file) = codex_home();
        let backup = home.path().join(".codex/config.toml.thoth.bak");
        let mode = |p: &Path| std::fs::metadata(p).unwrap().permissions().mode() & 0o777;
        std::fs::write(&file, "model = \"x\"\n").unwrap();
        std::fs::set_permissions(&file, std::fs::Permissions::from_mode(0o600)).unwrap();
        // An older backup anyone could read does not lend its permissions.
        std::fs::write(&backup, "old").unwrap();
        std::fs::set_permissions(&backup, std::fs::Permissions::from_mode(0o644)).unwrap();
        install("codex", false, &setup(), home.path(), &none).unwrap();
        assert_eq!((mode(&file), mode(&backup)), (0o600, 0o600));
        // Nothing else is left behind.
        assert_eq!(std::fs::read_dir(home.path().join(".codex")).unwrap().count(), 2);
    }

    #[test]
    fn a_read_only_settings_file_is_left_alone() {
        let (home, file) = codex_home();
        std::fs::write(&file, "model = \"x\"\n").unwrap();
        let mut permissions = std::fs::metadata(&file).unwrap().permissions();
        permissions.set_readonly(true);
        std::fs::set_permissions(&file, permissions.clone()).unwrap();
        assert_eq!(code(install("codex", false, &setup(), home.path(), &none)), "BAD_ARGUMENT");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "model = \"x\"\n");
        assert_eq!(std::fs::read_dir(home.path().join(".codex")).unwrap().count(), 1);
        #[cfg(windows)]
        {
            #[allow(clippy::permissions_set_readonly_false)]
            permissions.set_readonly(false);
            std::fs::set_permissions(&file, permissions).unwrap();
        }
    }

    /// A home where every app was opened once.
    fn every_app() -> tempfile::TempDir {
        let home = tempfile::tempdir().unwrap();
        let h = home.path();
        for dir in [h.join(".claude"), h.join(".codex"), h.join(".cursor"), claude_desktop_path(h)] {
            std::fs::create_dir_all(dir).unwrap();
        }
        home
    }
    fn undo(app: &str, home: &Path) -> Value {
        remove(app, &setup(), home, &none).unwrap()
    }
    /// The files Thoth writes itself: the app, the part, the file, and text of the user's own.
    fn written_by_thoth(home: &Path) -> Vec<(&'static str, &'static str, PathBuf, &'static str)> {
        vec![
            ("cursor", "server", settings_file("cursor", home).unwrap(), "{\"b\" :1,\n\t\"mcpServers\":{ \"x\":{\"command\":\"y\"}},  \"a\":[ 2 ]}"),
            ("claude-desktop", "server", settings_file("claude-desktop", home).unwrap(), "{ }"),
            ("codex", "server", settings_file("codex", home).unwrap(), "\n\nmodel =   \"x\"\r\n[mcp_servers.other]\ncommand=\"y\"\n\n\n# end"),
            ("codex", "instructions", instruction_file("codex", home).unwrap(), "\n#  Mine\n\n\n\nUse tabs.  "),
            ("claude-code", "instructions", instruction_file("claude-code", home).unwrap(), "Mine\r\n\r\n"),
        ]
    }
    fn set_up(app: &str, part: &str, home: &Path) {
        if part == "server" { install(app, false, &setup(), home, &none) } else { instruct(app, home) }.unwrap();
    }

    #[test]
    fn disconnect_puts_back_the_exact_file() {
        let home = every_app();
        for (app, part, file, mine) in written_by_thoth(home.path()) {
            for mine in [mine, ""] {
                std::fs::write(&file, mine).unwrap();
                set_up(app, part, home.path());
                let with_thoth = std::fs::read_to_string(&file).unwrap();
                assert_ne!(with_thoth, mine);
                let done = undo(app, home.path());
                assert_eq!(done[part], "restored", "{app} {part}");
                assert_eq!(std::fs::read_to_string(&file).unwrap(), mine, "{app} {part}");
                // The backup now holds the file as it was just before.
                assert_eq!(std::fs::read_to_string(backup_of(&file)).unwrap(), with_thoth);
                let listed = done["files"].as_array().unwrap().iter().find(|f| f["what"] == part).unwrap().clone();
                assert_eq!(listed["path"], json!(file));
                assert!(listed["backup"].as_str().unwrap().ends_with(".thoth.bak"));
                // Again: nothing to do, and nothing written.
                let again = undo(app, home.path());
                assert_eq!((again[part].clone(), again["files"].clone()), (json!("absent"), json!([])));
                assert_eq!(std::fs::read_to_string(backup_of(&file)).unwrap(), with_thoth);
            }
        }
    }

    #[test]
    fn disconnect_leaves_a_file_thoth_made_empty() {
        let home = every_app();
        for (app, part, file, _) in written_by_thoth(home.path()) {
            set_up(app, part, home.path());
            assert_eq!(undo(app, home.path())[part], "removed", "{app} {part}");
            let left = std::fs::read_to_string(&file).unwrap();
            assert_eq!(left, if file.extension().unwrap() == "json" { "{}\n" } else { "" }, "{app} {part}");
        }
        // An app Thoth never set up gets no file.
        let home = every_app();
        for app in APPS {
            assert_eq!(undo(app, home.path())["server"], "absent");
        }
        assert!(!settings_file("codex", home.path()).unwrap().exists());
        // An app that is not on this computer any more has nothing of Thoth's.
        assert_eq!(undo("codex", tempfile::tempdir().unwrap().path()), json!({ "server": "absent", "instructions": "absent", "files": [] }));
        assert_eq!(code(remove("vscode", &setup(), home.path(), &none)), "BAD_ARGUMENT");
    }

    #[test]
    fn disconnect_keeps_later_edits() {
        let home = every_app();
        let h = home.path();
        let cursor = settings_file("cursor", h).unwrap();
        std::fs::write(&cursor, "{\"z\":1,\"a\":2}").unwrap();
        set_up("cursor", "server", h);
        let mut now: Value = serde_json::from_str(&std::fs::read_to_string(&cursor).unwrap()).unwrap();
        now["mcpServers"]["linear"] = json!({ "url": "x" });
        now["mcpServers"]["last"] = json!({ "url": "y" });
        now["new"] = json!(true);
        std::fs::write(&cursor, now.to_string()).unwrap();
        assert_eq!(undo("cursor", h)["server"], "removed");
        let left: Map<String, Value> = serde_json::from_str(&std::fs::read_to_string(&cursor).unwrap()).unwrap();
        assert_eq!(left.keys().collect::<Vec<_>>(), ["z", "a", "mcpServers", "new"], "in the order they were");
        assert_eq!(left["mcpServers"].as_object().unwrap().keys().collect::<Vec<_>>(), ["linear", "last"]);

        // Codex: a table after Thoth's with its comment, and Codex's own approval, which goes with the entry.
        let config = settings_file("codex", h).unwrap();
        std::fs::write(&config, "model = \"x\"\n").unwrap();
        set_up("codex", "server", h);
        let ours = std::fs::read_to_string(&config).unwrap();
        std::fs::write(&config, format!("{ours}{APPROVAL}\n# Linear\n[mcp_servers.linear]\nurl = \"x\"\n")).unwrap();
        assert_eq!(undo("codex", h)["server"], "removed");
        assert_eq!(std::fs::read_to_string(&config).unwrap(), "model = \"x\"\n\n# Linear\n[mcp_servers.linear]\nurl = \"x\"\n");

        // Instructions: lines before and after; also a block an older Thoth wrote.
        for app in ["claude-code", "codex"] {
            let file = instruction_file(app, h).unwrap();
            std::fs::write(&file, "Mine\n").unwrap();
            set_up(app, "instructions", h);
            let text = std::fs::read_to_string(&file).unwrap();
            for text in [text.clone(), text.replace(INSTRUCTIONS, PAST[0])] {
                std::fs::write(&file, format!("First.\n{text}\nMore of mine.\n")).unwrap();
                assert_eq!(undo(app, h)["instructions"], "removed");
                assert_eq!(std::fs::read_to_string(&file).unwrap(), "First.\nMine\n\nMore of mine.\n");
            }
        }
    }

    #[test]
    fn disconnect_leaves_edited_and_other_entries() {
        let home = every_app();
        let h = home.path();
        let old = old_json().to_string();
        let agents = format!("{START}\n## Thoth\nMy own words.\n{END}\n");
        for (app, part, text, says) in [
            ("cursor", "server", old.as_str(), "other"),
            ("claude-desktop", "server", &old, "other"),
            ("codex", "server", OLD_TABLE, "other"),
            ("codex", "server", "[mcp_servers.thoth]\ncommand = \"/old\"\n", "edited"),
            ("cursor", "server", r#"{"mcpServers":{"thoth":{"command":"/mine"}}}"#, "edited"),
            ("codex", "server", "mcp_servers.thoth.command = \"x\"\n", "edited"),
            ("codex", "instructions", &agents, "edited"),
            ("claude-code", "instructions", &agents, "edited"),
        ] {
            let file = if part == "server" { settings_file(app, h) } else { instruction_file(app, h) }.unwrap();
            std::fs::write(&file, text).unwrap();
            let done = undo(app, h);
            assert_eq!(done[part], says, "{app} {part}");
            // Where they are, for the user to look at.
            assert!(done["files"].as_array().unwrap().contains(&json!({ "path": file, "what": part, "backup": null })), "{done}");
            assert_eq!(std::fs::read_to_string(&file).unwrap(), text);
            assert!(!backup_of(&file).exists());
        }
    }

    #[test]
    fn disconnect_never_restores_an_older_thoth() {
        let home = every_app();
        let h = home.path();
        for (app, old) in [("cursor", json!({ "a": 1, "mcpServers": old_json()["mcpServers"] }).to_string()), ("codex", format!("a = 1\n\n{OLD_TABLE}"))] {
            let file = settings_file(app, h).unwrap();
            std::fs::write(&file, old).unwrap();
            install(app, true, &setup(), h, &none).unwrap();
            assert_eq!(undo(app, h)["server"], "removed");
            let left = std::fs::read_to_string(&file).unwrap();
            assert!(!left.contains("thoth") && left.contains('1'), "{left}");
        }
        let file = instruction_file("claude-code", h).unwrap();
        std::fs::write(&file, format!("Mine\n\n{START}\n{}\n{END}\n", PAST[0])).unwrap();
        instruct("claude-code", h).unwrap();
        assert_eq!(undo("claude-code", h)["instructions"], "removed");
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "Mine\n");
    }

    #[test]
    fn one_part_failing_leaves_the_other_done() {
        let home = every_app();
        let h = home.path();
        set_up("codex", "server", h);
        std::fs::create_dir(h.join(".codex/AGENTS.md")).unwrap();
        let done = undo("codex", h);
        assert_eq!((done["server"].clone(), done["instructions"]["error"]["code"].clone()), (json!("removed"), json!("BAD_ARGUMENT")));
        // And the other way round.
        std::fs::remove_dir(h.join(".codex/AGENTS.md")).unwrap();
        set_up("codex", "instructions", h);
        std::fs::remove_file(h.join(".codex/config.toml")).unwrap();
        std::fs::create_dir(h.join(".codex/config.toml")).unwrap();
        let done = undo("codex", h);
        assert_eq!((done["server"]["error"]["code"].clone(), done["instructions"].clone()), (json!("BAD_ARGUMENT"), json!("removed")));
        // A settings file that is not JSON is said, not changed.
        std::fs::write(h.join(".cursor/mcp.json"), "{ not json").unwrap();
        assert_eq!(undo("cursor", h)["server"]["error"]["code"], "BAD_ARGUMENT");
        assert_eq!(std::fs::read_to_string(h.join(".cursor/mcp.json")).unwrap(), "{ not json");
    }

    #[test]
    fn claude_code_is_removed_by_its_command() {
        let home = every_app();
        let h = home.path();
        let calls = RefCell::new(Vec::<Vec<String>>::new());
        let answer = RefCell::new(json!({ "code": 0, "stdout": "", "stderr": "" }));
        let claude = |args: &[String]| {
            calls.borrow_mut().push(args.to_vec());
            Some(answer.borrow().clone())
        };
        let entry = |command: &str| {
            let thoth = json!({ "type": "stdio", "command": command, "args": setup().args, "env": {} });
            std::fs::write(h.join(".claude.json"), json!({ "mcpServers": { "thoth": thoth } }).to_string()).unwrap();
        };
        let server = |claude: RunClaude<'_>| remove("claude-code", &setup(), h, claude).unwrap()["server"].clone();
        assert_eq!(server(&claude), "absent");
        entry("/old/thoth-mcp");
        assert_eq!(server(&claude), "other");
        assert_eq!(calls.borrow().len(), 0, "claude runs only for this Thoth's entry");
        entry(&setup().command);
        assert_eq!(server(&claude), "removed");
        assert_eq!(*calls.borrow(), [["mcp", "remove", "--scope", "user", "thoth"]]);
        *answer.borrow_mut() = json!({ "code": 1, "stdout": "", "stderr": "no" });
        assert_eq!(server(&claude)["error"]["code"], "INTERNAL");
        let missing = server(&none)["error"].clone();
        assert_eq!(missing["code"], "UNAVAILABLE");
        assert!(missing["message"].as_str().unwrap().contains("claude mcp remove --scope user thoth"), "{missing}");
        assert!(!h.join(".claude.json.thoth.bak").exists(), "Claude Code's own file is only read");
    }

    #[test]
    fn a_file_changed_meanwhile_is_read_again() {
        let home = every_app();
        let h = home.path();
        // What another app adds, in each kind of file, and what it then looks like.
        let add = |file: &Path, n: usize| {
            let text = std::fs::read_to_string(file).unwrap_or_default();
            let text = if file.extension().unwrap() == "json" {
                let mut now: Value = serde_json::from_str(if text.is_empty() { "{}" } else { &text }).unwrap();
                now[format!("new{n}")] = json!(n);
                now.to_string()
            } else {
                format!("new{n} = {n}\n{text}")
            };
            std::fs::write(file, text).unwrap();
        };
        for (app, part, file, _) in written_by_thoth(h) {
            for (step, from) in [("set up", 0), ("disconnect", 3)] {
                let act = || match (step, part) {
                    ("disconnect", _) => remove(app, &setup(), h, &none).map(|done| done[part].clone()),
                    (_, "server") => install(app, false, &setup(), h, &none),
                    _ => instruct(app, h),
                };
                // Changed while Thoth decides, every time: left to the user, with the app's changes in it.
                let (n, changed) = (std::rc::Rc::new(std::cell::Cell::new(0)), file.clone());
                let count = n.clone();
                MEANWHILE.set(Some(Box::new(move || {
                    count.set(count.get() + 1);
                    add(&changed, from + count.get());
                })));
                let code = match act() {
                    Ok(value) => value["error"]["code"].clone(),
                    Err(error) => json!(error.code),
                };
                assert_eq!((code, n.get()), (json!("CONFLICT"), 2), "{app} {part} {step}");
                // Changed once: decided again from the new text.
                let changed = file.clone();
                let mut once = true;
                MEANWHILE.set(Some(Box::new(move || {
                    if std::mem::take(&mut once) {
                        add(&changed, from + 3);
                    }
                })));
                let done = act();
                MEANWHILE.set(None);
                assert!(done.is_ok(), "{app} {part} {step}");
                let text = std::fs::read_to_string(&file).unwrap();
                assert!((1..=from + 3).all(|n| text.contains(&format!("new{n}"))), "{app} {part} {step}: {text}");
                assert_eq!(text.contains("thoth"), step == "set up", "{app} {part} {step}: {text}");
            }
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_linked_settings_file_stays_a_link() {
        let home = every_app();
        let h = home.path();
        std::fs::create_dir(h.join("dotfiles")).unwrap();
        for (i, (app, part, file, mine)) in written_by_thoth(h).into_iter().enumerate() {
            let real = h.join(format!("dotfiles/{i}"));
            std::fs::write(&real, mine).unwrap();
            std::os::unix::fs::symlink(&real, &file).unwrap();
            set_up(app, part, h);
            assert!(std::fs::read_to_string(&real).unwrap().contains("thoth"));
            assert_eq!(undo(app, h)[part], "restored");
            assert_eq!(std::fs::read_to_string(&real).unwrap(), mine);
            assert_eq!(std::fs::read_link(&file).unwrap(), real);
        }
    }

    #[test]
    fn the_files_setting_up_writes_are_named_before_it_does() {
        let home = every_app();
        let h = home.path();
        let named = |app: &str| -> Vec<(PathBuf, String, bool)> {
            let files = status(&setup(), h)[app]["files"].as_array().unwrap().clone();
            files.iter().map(|f| (f["path"].as_str().unwrap().into(), f["what"].as_str().unwrap().to_owned(), f["backup"].as_bool().unwrap())).collect()
        };
        let skills = [(h.join(".agents/skills"), "skills".to_owned(), false), (h.join(".claude/skills"), "skills".to_owned(), false)];
        let row = |path: PathBuf, what: &str, backup: bool| (path, what.to_owned(), backup);
        // No file yet, so nothing to back up. Claude Code writes ~/.claude.json itself.
        std::fs::write(h.join(".claude.json"), "{}").unwrap();
        let mut claude = vec![row(h.join(".claude.json"), "server", false), row(h.join(".claude/CLAUDE.md"), "instructions", false)];
        let mut codex = vec![row(h.join(".codex/config.toml"), "server", false), row(h.join(".codex/AGENTS.md"), "instructions", false)];
        claude.extend(skills.clone());
        codex.extend(skills);
        assert_eq!((named("claude-code"), named("codex")), (claude.clone(), codex.clone()));
        assert_eq!(named("claude-desktop"), [row(claude_desktop_path(h).join("claude_desktop_config.json"), "server", false)]);
        assert_eq!(named("cursor"), [row(h.join(".cursor/mcp.json"), "server", false)]);
        // A file that is there gets one.
        for file in [".claude/CLAUDE.md", ".codex/config.toml", ".codex/AGENTS.md"] {
            std::fs::write(h.join(file), "").unwrap();
        }
        claude[1].2 = true;
        codex[0].2 = true;
        codex[1].2 = true;
        assert_eq!((named("claude-code"), named("codex")), (claude, codex));
        for app in APPS {
            assert_eq!(status(&setup(), tempfile::tempdir().unwrap().path())[app]["files"], json!([]), "{app} is not here");
        }
        // The names each app gives when it connects.
        assert_eq!(status(&setup(), h)["codex"]["names"], json!(["codex-mcp-client"]));
        assert_eq!((names("claude-code"), names("cursor")), (&["claude-code"][..], &[][..]));
    }

    #[test]
    fn a_claude_desktop_that_runs_through_a_gateway_is_set_up_in_the_folder_it_reads() {
        let home = tempfile::tempdir().unwrap();
        let usual = claude_desktop_path(home.path());
        let gateway = match cfg!(windows) {
            true => home.path().join("AppData").join("Local").join("Claude-3p"),
            false => usual.with_file_name("Claude-3p"),
        };
        std::fs::create_dir_all(&usual).unwrap();
        std::fs::create_dir_all(&gateway).unwrap();
        let file = gateway.join("claude_desktop_config.json");
        for back in [r#"{"deploymentMode":"1p"}"#, "{}", "not JSON"] {
            std::fs::write(&file, back).unwrap();
            assert_eq!(claude_desktop_path(home.path()), usual, "{back}");
        }
        std::fs::write(&file, r#"{"deploymentMode":"3p","preferences":{"x":1}}"#).unwrap();
        assert_eq!(claude_desktop_path(home.path()), gateway);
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
