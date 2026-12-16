//! `thoth`: Thoth from the terminal (ADR-0064), for people and for scripts and agents that have a shell but no MCP.
//!
//! It is a thin client over what `thoth-mcp` already does, with no rule of its own: each command is one tool call sent
//! as the app `Thoth CLI` over the same user-only socket (`relay`), so the running app checks it as it checks any
//! connected app (Allow or Deny, the shared Private Spaces, proposals for every page change, the memory switches and
//! limits, the request log). With Thoth closed, only what the user ticked for that (`thoth_host::mcp::closed`) answers.
//! It never reads or writes a note itself, has no `--yes`, and no edit, delete or forget.
//!
//! Exit codes: 0 ok, 1 error, 2 Thoth not running or Connected apps off, 3 this app is denied, 4 saved as a proposal
//! that waits for the user's review.
use serde_json::{Map, Value, json};
use std::io::{IsTerminal, Read, Write};
use std::path::{Path, PathBuf};
use thoth_host::mcp::{CLI_APP as APP, MAX_REQUEST};
use thoth_mcp::relay::{self, Failure};

/// The most text read from stdin or a file (the MCP side's message limit); the app takes pages of up to 1 MB.
const MAX_INPUT: u64 = MAX_REQUEST as u64;
const WAITING: &str = "Waiting for your review in Thoth";

const OK: i32 = 0;
const ERROR: i32 = 1;
const NOT_RUNNING: i32 = 2;
const DENIED: i32 = 3;
const PROPOSED: i32 = 4;

/// One command: its name, the flags it takes (`true`: with a value), and its help.
struct Spec {
    name: &'static str,
    flags: &'static [(&'static str, bool)],
    usage: &'static str,
    about: &'static str,
}

const COMMANDS: &[Spec] = &[
    Spec {
        name: "status",
        flags: &[],
        usage: "thoth status",
        about: "Whether Thoth answers, its Connected apps switches and the modules installed. Works with Thoth closed.",
    },
    Spec { name: "search", flags: &[("--limit", true)], usage: "thoth search <words> [--limit N]", about: "Search the shared Private Spaces." },
    Spec { name: "read", flags: &[], usage: "thoth read <path | id>", about: "Print one page's Markdown, by its path (Projects/Plan.md) or its id." },
    Spec { name: "ls", flags: &[("--limit", true)], usage: "thoth ls [folder] [--limit N]", about: "List the pages, or the pages in one folder." },
    Spec {
        name: "tasks",
        flags: &[("--due", true), ("--folder", true), ("--limit", true)],
        usage: "thoth tasks [--due overdue|today|upcoming|none] [--folder F] [--limit N]",
        about: "List the open tasks, overdue first.",
    },
    Spec {
        name: "new",
        flags: &[("--file", true)],
        usage: "thoth new <path> [--file F]   (or pipe the text in)",
        about: "Propose a new page. Nothing is written until you apply it in Thoth.",
    },
    Spec {
        name: "append",
        flags: &[("--today", false), ("--heading", true)],
        usage: "thoth append (<path> | --today) [--heading H] [text]   (or pipe the text in)",
        about: "Propose text to add to a page, or to today's daily note. Nothing is written until you apply it in Thoth.",
    },
    Spec {
        name: "recall",
        flags: &[("--project", true), ("--kind", true), ("--limit", true)],
        usage: "thoth recall [words] [--project P] [--kind K] [--limit N]",
        about: "The memories that fit, from your memory folder.",
    },
    Spec {
        name: "remember",
        flags: &[("--kind", true), ("--topic", true), ("--tag", true)],
        usage: "thoth remember <text> --kind K [--topic T] [--tag X]...   (or pipe the text in)",
        about: "Save a memory, as your Connected apps switches allow (or propose it for review). Kinds: profile, preference, work, people, reference, note.",
    },
    Spec {
        name: "memories",
        flags: &[("--kind", true), ("--limit", true)],
        usage: "thoth memories [--kind K] [--limit N]",
        about: "List your memories, newest first.",
    },
    Spec { name: "open", flags: &[], usage: "thoth open <file.md>", about: "Open a Markdown file in Thoth, as Open With does." },
];

const GLOBAL_HELP: &str = "Options for every command:
  --json          print the answer as JSON
  --space NAME    use one shared Private Space
  --help          help for a command

Exit codes: 0 ok, 1 error, 2 Thoth is not running or Connected apps is off, 3 Thoth CLI is denied, 4 waits for your review in Thoth.";

#[derive(Debug, PartialEq)]
struct Cli {
    json: bool,
    space: Option<String>,
    socket: Option<PathBuf>,
    command: Command,
}

#[derive(Debug, PartialEq)]
enum Command {
    Help(Option<&'static str>),
    Version,
    Status,
    Tool { tool: &'static str, arguments: Map<String, Value>, body: Body, proposes: bool },
    Open(PathBuf),
}

/// Where a command's text comes from, read before the call.
#[derive(Debug, PartialEq)]
enum Body {
    None,
    /// Piped in, into this argument; `required` when there must be some.
    Stdin {
        key: &'static str,
        required: bool,
    },
    File {
        key: &'static str,
        path: PathBuf,
    },
}

fn spec(name: &str) -> Option<&'static Spec> {
    COMMANDS.iter().find(|s| s.name == name)
}

/// The arguments after `thoth`, read by hand as `thoth-mcp` reads its own (no parser crate).
fn parse(args: &[String]) -> Result<Cli, String> {
    let (mut json, mut space, mut socket, mut help, mut version) = (false, None, None, false, false);
    let mut command: Option<&'static Spec> = None;
    let mut positional: Vec<String> = Vec::new();
    let mut flags: Vec<(&'static str, Option<String>)> = Vec::new();
    let mut words = args.iter();
    let mut only_words = false;
    while let Some(arg) = words.next() {
        let is_flag = !only_words && arg.starts_with('-') && arg != "-";
        if !is_flag {
            match command {
                None => command = Some(spec(arg).ok_or_else(|| format!("unknown command {arg:?}"))?),
                Some(_) => positional.push(arg.clone()),
            }
            continue;
        }
        if arg == "--" {
            only_words = true;
            continue;
        }
        let (name, inline) = match arg.split_once('=') {
            Some((name, value)) => (name, Some(value.to_owned())),
            None => (arg.as_str(), None),
        };
        let mut value = |name: &str| inline.clone().or_else(|| words.next().cloned()).ok_or_else(|| format!("{name} needs a value"));
        match name {
            "--json" | "--help" | "-h" | "--version" | "-V" if inline.is_some() => return Err(format!("{name} takes no value")),
            "--json" => json = true,
            "--help" | "-h" => help = true,
            "--version" | "-V" => version = true,
            "--space" => space = Some(value(name)?),
            "--socket" => socket = Some(PathBuf::from(value(name)?)),
            _ => {
                let known = command.and_then(|c| c.flags.iter().find(|(f, _)| *f == name));
                let Some((flag, takes)) = known else {
                    return Err(match command {
                        Some(c) => format!("{} has no option {name}", c.name),
                        None => format!("unknown option {name}"),
                    });
                };
                if !takes && inline.is_some() {
                    return Err(format!("{name} takes no value"));
                }
                flags.push((flag, if *takes { Some(value(name)?) } else { None }));
            }
        }
    }
    let command = match (help, version, command) {
        (true, _, c) => Command::Help(c.map(|c| c.name)),
        (false, true, _) => Command::Version,
        (false, false, None) => Command::Help(None),
        (false, false, Some(c)) => build(c, positional, &flags)?,
    };
    let mut cli = Cli { json, space, socket, command };
    if let (Command::Tool { arguments, .. }, Some(space)) = (&mut cli.command, &cli.space) {
        arguments.insert("space".into(), json!(space));
    }
    Ok(cli)
}

fn one<'a>(flags: &'a [(&'static str, Option<String>)], name: &str) -> Option<&'a str> {
    flags.iter().rev().find(|(f, _)| *f == name).and_then(|(_, v)| v.as_deref())
}

fn limit(flags: &[(&'static str, Option<String>)], arguments: &mut Map<String, Value>) -> Result<(), String> {
    if let Some(text) = one(flags, "--limit") {
        let n: u64 = text.parse().ok().filter(|n| *n > 0).ok_or_else(|| format!("--limit must be a whole number above 0, not {text:?}"))?;
        arguments.insert("limit".into(), json!(n));
    }
    Ok(())
}

/// A page's stable id (`thoth_id`, a UUID) rather than its path.
fn looks_like_id(text: &str) -> bool {
    let parts: Vec<&str> = text.split('-').collect();
    parts.iter().map(|p| p.len()).eq([8, 4, 4, 4, 12]) && parts.iter().all(|p| p.chars().all(|c| c.is_ascii_hexdigit()))
}

fn build(spec: &'static Spec, words: Vec<String>, flags: &[(&'static str, Option<String>)]) -> Result<Command, String> {
    let mut arguments = Map::new();
    let mut put = |key: &str, value: Value| {
        arguments.insert(key.into(), value);
    };
    let count = |range: std::ops::RangeInclusive<usize>, what: &str| {
        if range.contains(&words.len()) { Ok(()) } else { Err(format!("{} needs {what}: {}", spec.name, spec.usage)) }
    };
    let (tool, body, proposes) = match spec.name {
        "status" => {
            count(0..=0, "nothing else")?;
            return Ok(Command::Status);
        }
        "open" => {
            count(1..=1, "one file")?;
            return Ok(Command::Open(PathBuf::from(&words[0])));
        }
        "search" => {
            count(1..=usize::MAX, "the words to look for")?;
            put("query", json!(words.join(" ")));
            ("search", Body::None, false)
        }
        "read" => {
            count(1..=1, "one page")?;
            put(if looks_like_id(&words[0]) { "id" } else { "path" }, json!(words[0]));
            ("read_page", Body::None, false)
        }
        "ls" => {
            count(0..=1, "at most one folder")?;
            if let Some(folder) = words.first() {
                put("folder", json!(folder));
            }
            ("list_pages", Body::None, false)
        }
        "tasks" => {
            count(0..=0, "no words")?;
            // As given: the host checks them.
            for (flag, key) in [("--due", "due"), ("--folder", "folder")] {
                if let Some(v) = one(flags, flag) {
                    put(key, json!(v));
                }
            }
            ("list_tasks", Body::None, false)
        }
        "new" => {
            count(1..=1, "the new page's path")?;
            put("path", json!(words[0]));
            let body = match one(flags, "--file") {
                Some(file) => Body::File { key: "markdown", path: PathBuf::from(file) },
                None => Body::Stdin { key: "markdown", required: false },
            };
            ("propose_create_page", body, true)
        }
        "append" => {
            let today = flags.iter().any(|(f, _)| *f == "--today");
            let text = if today {
                put("today", json!(true));
                &words[..]
            } else {
                count(1..=usize::MAX, "a page, or --today")?;
                put("path", json!(words[0]));
                &words[1..]
            };
            if let Some(heading) = one(flags, "--heading") {
                put("heading", json!(heading));
            }
            if text.is_empty() {
                ("propose_append", Body::Stdin { key: "markdown", required: true }, true)
            } else {
                put("markdown", json!(text.join(" ")));
                ("propose_append", Body::None, true)
            }
        }
        "recall" => {
            if !words.is_empty() {
                put("query", json!(words.join(" ")));
            }
            for (flag, key) in [("--project", "project"), ("--kind", "kind")] {
                if let Some(v) = one(flags, flag) {
                    put(key, json!(v));
                }
            }
            ("recall", Body::None, false)
        }
        "remember" => {
            let kind = one(flags, "--kind").ok_or_else(|| format!("remember needs --kind: {}", spec.usage))?;
            put("kind", json!(kind));
            if let Some(topic) = one(flags, "--topic") {
                put("topic", json!(topic));
            }
            let tags: Vec<&str> = flags.iter().filter(|(f, _)| *f == "--tag").filter_map(|(_, v)| v.as_deref()).collect();
            if !tags.is_empty() {
                put("tags", json!(tags));
            }
            if words.is_empty() {
                ("remember", Body::Stdin { key: "text", required: true }, true)
            } else {
                put("text", json!(words.join(" ")));
                ("remember", Body::None, true)
            }
        }
        "memories" => {
            count(0..=0, "no words")?;
            if let Some(kind) = one(flags, "--kind") {
                put("kind", json!(kind));
            }
            ("list_memories", Body::None, false)
        }
        _ => unreachable!("every command in COMMANDS is built"),
    };
    limit(flags, &mut arguments)?;
    Ok(Command::Tool { tool, arguments, body, proposes })
}

/// What a call's outcome means for the shell.
fn exit_code(outcome: &Result<Value, Failure>, proposes: bool) -> i32 {
    match outcome {
        Ok(answer) if proposes && answer.pointer("/structured/status").and_then(Value::as_str) == Some("pending") => PROPOSED,
        Ok(_) => OK,
        Err(f) if f.not_running || f.code.as_deref() == Some("NOT_RUNNING") => NOT_RUNNING,
        Err(f) if f.code.as_deref() == Some("DENIED") => DENIED,
        Err(_) => ERROR,
    }
}

/// Up to `MAX_INPUT` bytes of UTF-8 text.
fn read_text(input: impl Read, what: &str) -> Result<String, String> {
    let mut bytes = Vec::new();
    input.take(MAX_INPUT + 1).read_to_end(&mut bytes).map_err(|_| format!("{what} could not be read"))?;
    if bytes.len() as u64 > MAX_INPUT {
        return Err(format!("{what} is over the {MAX_INPUT}-byte request limit (including JSON and line ending)"));
    }
    String::from_utf8(bytes).map_err(|_| format!("{what} is not UTF-8 text"))
}

fn fill(body: Body, arguments: &mut Map<String, Value>) -> Result<(), String> {
    let (key, text) = match body {
        Body::None => return Ok(()),
        Body::File { key, path } => {
            let file = std::fs::File::open(&path).map_err(|_| format!("{} could not be opened", path.display()))?;
            (key, read_text(file, &path.display().to_string())?)
        }
        Body::Stdin { key, required } => {
            let stdin = std::io::stdin();
            if stdin.is_terminal() {
                if required {
                    return Err("give the text, or pipe it in".into());
                }
                (key, String::new())
            } else {
                (key, read_text(stdin.lock(), "The text piped in")?)
            }
        }
    };
    arguments.insert(key.into(), json!(text));
    Ok(())
}

/// The way to the app: the socket given, or its usual one.
fn socket(cli: &Cli) -> Option<PathBuf> {
    cli.socket.clone().or_else(relay::default_socket)
}

/// One tool call, as `thoth-mcp` makes it: to the running app, else to closed mode where the user allowed it.
fn call(socket: Option<&Path>, tool: &str, arguments: &Value) -> Result<Value, Failure> {
    match relay::call(socket, Some(APP), tool, arguments) {
        Err(failure) if failure.not_running => relay::closed_for_cli(socket, Some(APP), tool, arguments).unwrap_or(Err(failure)),
        other => other,
    }
}

/// Text for a terminal: control characters (which could move the cursor or change the title) shown as `�`.
fn safe(text: &str, terminal: bool) -> String {
    if !terminal {
        return text.to_owned();
    }
    text.chars().map(|c| if c.is_control() && c != '\n' && c != '\t' { '\u{FFFD}' } else { c }).collect()
}

fn print(out: &mut impl Write, text: &str) {
    let text = safe(text, std::io::stdout().is_terminal());
    let _ = if text.ends_with('\n') { write!(out, "{text}") } else { writeln!(out, "{text}") };
}

fn fail(json: bool, code: &str, message: &str) {
    eprintln!("thoth: {}", safe(message, std::io::stderr().is_terminal()));
    if json {
        println!("{}", json!({ "error": { "code": code, "message": message } }));
    }
}

fn run(cli: Cli) -> i32 {
    let socket = socket(&cli);
    match cli.command {
        Command::Help(None) => {
            let mut text = String::from("thoth: use Thoth from the terminal.\n\nCommands:\n");
            for s in COMMANDS {
                text.push_str(&format!("  {:<10}{}\n", s.name, s.about));
            }
            println!("{text}\n{GLOBAL_HELP}\n\nThoth asks you once whether to let \"Thoth CLI\" read your notes.");
            OK
        }
        Command::Help(Some(name)) => {
            let s = spec(name).expect("a known command");
            println!("usage: {}\n\n{}\n\n{GLOBAL_HELP}", s.usage, s.about);
            OK
        }
        Command::Version => {
            println!("thoth {}", env!("CARGO_PKG_VERSION"));
            OK
        }
        Command::Status => status(socket.as_deref(), cli.json),
        Command::Open(file) => open(&file, socket.as_deref(), cli.json),
        Command::Tool { tool, mut arguments, body, proposes } => {
            if let Err(message) = fill(body, &mut arguments) {
                fail(cli.json, "BAD_ARGUMENT", &message);
                return ERROR;
            }
            let outcome = call(socket.as_deref(), tool, &Value::Object(arguments));
            let code = exit_code(&outcome, proposes);
            let mut out = std::io::stdout().lock();
            match &outcome {
                Ok(answer) if cli.json => {
                    let structured = answer.get("structured").filter(|s| !s.is_null()).cloned();
                    let shown = structured.unwrap_or_else(|| json!({ "text": answer.get("text") }));
                    let _ = writeln!(out, "{}", serde_json::to_string_pretty(&shown).unwrap_or_default());
                }
                Ok(answer) => print(&mut out, answer.get("text").and_then(Value::as_str).unwrap_or_default()),
                Err(failure) => {
                    let name = failure.code.as_deref().unwrap_or(if failure.not_running { "NOT_RUNNING" } else { "ERROR" });
                    fail(cli.json, name, &failure.message);
                }
            }
            if code == PROPOSED {
                if cli.json {
                    eprintln!("{WAITING}");
                } else {
                    let _ = writeln!(out, "{WAITING}");
                }
            }
            code
        }
    }
}

/// `thoth status`, with Thoth open or closed: the socket, the saved switches and the modules' `state.json`, never a
/// Private Space.
fn status(socket: Option<&Path>, json: bool) -> i32 {
    use thoth_host::modules::{catalog::ModelId, store};
    let running = relay::running(socket);
    let dir = socket.and_then(Path::parent);
    let switches = dir.map(|d| thoth_host::mcp::switches(d, APP)).unwrap_or_else(|| json!({}));
    let on = |key: &str| switches.get(key).and_then(Value::as_bool).unwrap_or(false);
    let modules = dir.and_then(Path::parent).map(|data| data.join("modules").join("ocr"));
    let active = |dest: store::Dest| modules.as_deref().is_some_and(|m| store::active_in(m, dest).is_some());
    let ocr = active(store::Dest::Runtime) && (active(store::Dest::Model(ModelId::Fast)) || active(store::Dest::Model(ModelId::Second)));
    let meaning = active(store::Dest::Runtime) && active(store::Dest::Embed) && active(store::Dest::Meaning);
    let cli = match switches.get("allowed").and_then(Value::as_bool) {
        Some(true) => "allowed",
        Some(false) => "denied",
        None => "not asked yet",
    };
    let answer = json!({
        "running": running, "connectedApps": on("enabled"), "closedMode": on("closed"), "memoriesWithoutAsking": switches.get("memories").and_then(Value::as_bool).unwrap_or(true),
        "thothCli": cli, "ocr": ocr, "meaningSearch": meaning,
    });
    if json {
        println!("{}", serde_json::to_string_pretty(&answer).unwrap_or_default());
        return OK;
    }
    let yes = |b: bool, y: &'static str, n: &'static str| if b { y } else { n };
    println!(
        "Thoth: {}\nConnected apps: {}\nWhile Thoth is closed: {}\nThoth CLI: {cli}\nText in images (OCR): {}\nMeaning search: {}",
        yes(running, "answering", "not answering (closed, or Connected apps is off)"),
        yes(on("enabled"), "on", "off"),
        yes(on("enabled") && on("closed"), "agents may use the memory folder", "nothing answers"),
        yes(ocr, "installed", "not installed"),
        yes(meaning, "installed", "not installed"),
    );
    OK
}

/// `thoth open`: the file handed to Thoth as Open With hands it (ADR-0057), which checks it again.
fn open(file: &Path, socket: Option<&Path>, json: bool) -> i32 {
    let Some(real) = thoth_host::opened::check_opened(file) else {
        fail(json, "BAD_ARGUMENT", &format!("{} is not a Markdown file Thoth can open (.md or .markdown, at most 16 MB)", file.display()));
        return ERROR;
    };
    match launch(&real, socket) {
        Ok(()) => {
            if json {
                println!("{}", json!({ "opened": true }));
            }
            OK
        }
        Err(message) => {
            fail(json, "NOT_FOUND", &message);
            ERROR
        }
    }
}

#[cfg(target_os = "macos")]
fn launch(file: &Path, _: Option<&Path>) -> Result<(), String> {
    let done = std::process::Command::new("/usr/bin/open")
        .args(["-b", "com.thothnotes.desktop"])
        .arg(file)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .status();
    match done {
        Ok(s) if s.success() => Ok(()),
        _ => Err("Thoth could not be started: is it installed?".into()),
    }
}

/// Windows and Linux: the app's program with the file as its argument; a running Thoth gets it (single instance).
#[cfg(not(target_os = "macos"))]
fn launch(file: &Path, socket: Option<&Path>) -> Result<(), String> {
    let name = if cfg!(windows) { "thoth-desktop.exe" } else { "thoth-desktop" };
    let beside = std::env::current_exe().ok().and_then(|e| e.canonicalize().ok()).and_then(|e| e.parent().map(|d| d.join(name)));
    // A copy in ~/.local/bin (the AppImage) finds the app in the record the Settings switch wrote.
    let recorded = || socket.and_then(Path::parent).and_then(thoth_host::mcp::terminal::recorded_app);
    let program = beside.filter(|p| p.is_file()).or_else(recorded).ok_or("Thoth was not found next to this thoth: open the file from Thoth")?;
    std::process::Command::new(program)
        .arg(file)
        .stdin(std::process::Stdio::null())
        .stdout(std::process::Stdio::null())
        .stderr(std::process::Stdio::null())
        .spawn()
        .map(drop)
        .map_err(|_| "Thoth could not be started".into())
}

fn parse_error(message: &str, terminal: bool) -> String {
    format!("thoth: {}\nRun thoth --help for the commands.", safe(message, terminal))
}

fn main() {
    let mut args = Vec::new();
    for arg in std::env::args_os().skip(1) {
        match arg.into_string() {
            Ok(a) => args.push(a),
            Err(_) => {
                eprintln!("thoth: every argument must be UTF-8 text");
                std::process::exit(ERROR);
            }
        }
    }
    let code = match parse(&args) {
        Ok(cli) => run(cli),
        Err(message) => {
            eprintln!("{}", parse_error(&message, std::io::stderr().is_terminal()));
            ERROR
        }
    };
    // A closed-mode recall may have started thoth-embed (meaning search): it goes with this process.
    thoth_host::mcp::closed::stop_meaning();
    std::process::exit(code);
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cli(line: &str) -> Result<Cli, String> {
        parse(&line.split_whitespace().map(str::to_owned).collect::<Vec<_>>())
    }

    fn tool(line: &str) -> (&'static str, Value, Body, bool) {
        match cli(line).unwrap().command {
            Command::Tool { tool, arguments, body, proposes } => (tool, Value::Object(arguments), body, proposes),
            other => panic!("{line}: {other:?}"),
        }
    }

    #[test]
    fn each_command_is_one_tool_call_with_its_arguments() {
        assert_eq!(tool("search plan for may --limit 3"), ("search", json!({ "query": "plan for may", "limit": 3 }), Body::None, false));
        assert_eq!(tool("read Projects/Plan.md").1, json!({ "path": "Projects/Plan.md" }));
        assert_eq!(tool("read 0192f3c4-5d6e-7f80-9a1b-2c3d4e5f6a7b").1, json!({ "id": "0192f3c4-5d6e-7f80-9a1b-2c3d4e5f6a7b" }));
        assert_eq!(tool("ls"), ("list_pages", json!({}), Body::None, false));
        assert_eq!(tool("ls Projects --limit=20").1, json!({ "folder": "Projects", "limit": 20 }));
        assert_eq!(
            tool("new Ideas/One.md"),
            ("propose_create_page", json!({ "path": "Ideas/One.md" }), Body::Stdin { key: "markdown", required: false }, true)
        );
        assert_eq!(tool("new Ideas/One.md --file note.md").2, Body::File { key: "markdown", path: PathBuf::from("note.md") });
        assert_eq!(tool("append --today called the bank"), ("propose_append", json!({ "today": true, "markdown": "called the bank" }), Body::None, true));
        assert_eq!(tool("append Log.md --heading Done").1, json!({ "path": "Log.md", "heading": "Done" }));
        assert_eq!(tool("append Log.md --heading Done").2, Body::Stdin { key: "markdown", required: true });
        assert_eq!(tool("recall release --project thoth --kind work").1, json!({ "query": "release", "project": "thoth", "kind": "work" }));
        assert_eq!(tool("recall").1, json!({}));
        assert_eq!(
            tool("remember blockers first --kind preference --tag a --tag b --topic triage"),
            ("remember", json!({ "kind": "preference", "topic": "triage", "tags": ["a", "b"], "text": "blockers first" }), Body::None, true)
        );
        assert_eq!(tool("remember --kind note").2, Body::Stdin { key: "text", required: true });
        assert_eq!(tool("memories --kind work --limit 5"), ("list_memories", json!({ "kind": "work", "limit": 5 }), Body::None, false));
        assert_eq!(
            tool("tasks --due today --folder Projects --limit 5"),
            ("list_tasks", json!({ "due": "today", "folder": "Projects", "limit": 5 }), Body::None, false)
        );
        assert_eq!(tool("tasks"), ("list_tasks", json!({}), Body::None, false));
    }

    #[test]
    fn global_flags_go_anywhere_and_space_reaches_the_call() {
        let c = cli("--json search x --space Work").unwrap();
        assert!(c.json);
        assert_eq!(c.space.as_deref(), Some("Work"));
        assert!(matches!(c.command, Command::Tool { ref arguments, .. } if arguments["space"] == "Work"));
        assert_eq!(cli("--socket /tmp/s status").unwrap().socket, Some(PathBuf::from("/tmp/s")));
        assert_eq!(cli("status").unwrap().command, Command::Status);
        assert_eq!(cli("open a.md").unwrap().command, Command::Open(PathBuf::from("a.md")));
        // After --, a word that starts with - is text.
        assert_eq!(tool("append --today -- --not-a-flag").1, json!({ "today": true, "markdown": "--not-a-flag" }));
    }

    #[test]
    fn help_and_version() {
        assert_eq!(cli("").unwrap().command, Command::Help(None));
        assert_eq!(cli("--help").unwrap().command, Command::Help(None));
        assert_eq!(cli("append --help").unwrap().command, Command::Help(Some("append")));
        assert_eq!(cli("search -h").unwrap().command, Command::Help(Some("search")));
        assert_eq!(cli("--version").unwrap().command, Command::Version);
    }

    #[test]
    fn mistakes_are_said_and_nothing_bypasses_review() {
        for (line, said) in [
            ("frobnicate", "unknown command"),
            ("search", "needs the words"),
            ("read a b", "needs one page"),
            ("ls a b", "at most one folder"),
            ("new", "needs the new page's path"),
            ("append", "a page, or --today"),
            ("remember hi", "needs --kind"),
            ("search x --limit 0", "--limit must be"),
            ("search x --limit many", "--limit must be"),
            ("search x --space", "--space needs a value"),
            ("read x --limit 3", "read has no option --limit"),
            ("--limit 3 search x", "unknown option --limit"),
            ("append --today=yes x", "--today takes no value"),
            ("--json=1 status", "--json takes no value"),
            // v1 has no way around the user's review, and nothing that edits, deletes or forgets.
            ("new A.md --yes", "new has no option --yes"),
            ("append --today x --apply", "append has no option --apply"),
            ("tasks extra", "thoth tasks [--due"),
            ("edit A.md", "unknown command"),
            ("delete A.md", "unknown command"),
            ("forget m", "unknown command"),
        ] {
            let error = cli(line).unwrap_err();
            assert!(error.contains(said), "{line}: {error}");
        }
    }

    #[test]
    fn outcomes_map_to_exit_codes() {
        let ok = |structured: Value| Ok(json!({ "text": "t", "structured": structured }));
        let failed = |code: Option<&str>, not_running: bool| -> Result<Value, Failure> {
            Err(Failure { message: "m".into(), not_running, code: code.map(str::to_owned) })
        };
        assert_eq!(exit_code(&ok(json!({ "results": [] })), false), OK);
        assert_eq!(exit_code(&ok(json!({ "status": "pending", "id": "p1" })), true), PROPOSED);
        // A memory saved at once is done; only a proposal waits.
        assert_eq!(exit_code(&ok(json!({ "status": "saved" })), true), OK);
        assert_eq!(exit_code(&ok(json!({ "status": "pending" })), false), OK);
        assert_eq!(exit_code(&failed(None, true), false), NOT_RUNNING);
        assert_eq!(exit_code(&failed(Some("NOT_RUNNING"), false), false), NOT_RUNNING);
        assert_eq!(exit_code(&failed(Some("DENIED"), false), true), DENIED);
        assert_eq!(exit_code(&failed(Some("LOOKS_LIKE_SECRET"), false), true), ERROR);
        assert_eq!(exit_code(&failed(None, false), false), ERROR);
    }

    #[test]
    fn piped_text_stops_at_the_request_limit_and_must_be_utf8() {
        assert_eq!(read_text(&b"hello"[..], "x").unwrap(), "hello");
        let big = vec![b'a'; MAX_INPUT as usize + 1];
        assert!(read_text(&big[..], "The text").unwrap_err().contains(&format!("{MAX_INPUT}-byte request limit")));
        assert!(read_text(&[0xff, 0xfe][..], "x").unwrap_err().contains("UTF-8"));
    }

    #[test]
    fn parser_errors_filter_terminal_control_characters() {
        let message = parse(&["--bad\u{1b}option".into()]).unwrap_err();
        let rendered = parse_error(&message, true);
        assert!(!rendered.contains('\u{1b}'));
        assert!(rendered.contains("bad\u{fffd}option"));
        assert!(rendered.ends_with("Run thoth --help for the commands."));
    }

    #[test]
    fn control_characters_never_reach_a_terminal() {
        assert_eq!(safe("a\u{1b}]0;title\u{7}b\nc\td", true), "a\u{FFFD}]0;title\u{FFFD}b\nc\td");
        assert_eq!(safe("a\u{1b}b", false), "a\u{1b}b");
    }
}
