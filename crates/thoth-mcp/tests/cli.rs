//! `thoth` (ADR-0064) as a script runs it: each command one request to the app's socket as "Thoth CLI", and every
//! outcome its exit code. The running app is played by a socket that records what it is sent (as in `stdio.rs`); with
//! no socket, closed mode answers from the memory folder only when the user's settings say so.
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex};

struct Ran {
    code: i32,
    stdout: String,
    stderr: String,
}

/// `thoth --socket <socket> <args>`, with `input` on stdin, in a temporary home (never the real one).
fn thoth(socket: &Path, args: &[&str], input: Option<&str>) -> Ran {
    let home = tempfile::tempdir().unwrap();
    let mut child = Command::new(env!("CARGO_BIN_EXE_thoth"))
        .arg("--socket")
        .arg(socket)
        .args(args)
        .env("HOME", home.path())
        .env("USERPROFILE", home.path())
        .stdin(if input.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .unwrap();
    if let Some(text) = input {
        child.stdin.take().unwrap().write_all(text.as_bytes()).unwrap();
    }
    let out = child.wait_with_output().unwrap();
    Ran { code: out.status.code().unwrap(), stdout: String::from_utf8(out.stdout).unwrap(), stderr: String::from_utf8(out.stderr).unwrap() }
}

/// A temporary folder: under `/tmp` on Unix, where a socket path stays short enough. Only this user may enter it.
fn temp() -> tempfile::TempDir {
    let base = if cfg!(unix) { PathBuf::from("/tmp") } else { std::env::temp_dir() };
    let dir = tempfile::Builder::new().prefix("cli").tempdir_in(base).unwrap();
    #[cfg(unix)]
    std::fs::set_permissions(dir.path(), <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o700)).unwrap();
    dir
}

struct App {
    socket: PathBuf,
    dir: tempfile::TempDir,
    seen: Arc<Mutex<Vec<Value>>>,
}

/// The running app at `<dir>/thoth.sock`, answering each request with `reply(request)`.
fn app(reply: impl Fn(&Value) -> Value + Send + 'static) -> App {
    let dir = temp();
    let socket = dir.path().join("thoth.sock");
    let seen = Arc::new(Mutex::new(Vec::new()));
    let recorded = seen.clone();
    let answer = move |line: &str| -> String {
        let request: Value = serde_json::from_str(line).unwrap();
        recorded.lock().unwrap().push(request.clone());
        format!("{}\n", reply(&request))
    };
    #[cfg(unix)]
    {
        let listener = std::os::unix::net::UnixListener::bind(&socket).unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { return };
                let mut line = String::new();
                if BufReader::new(&stream).read_line(&mut line).unwrap_or(0) == 0 {
                    continue;
                }
                let _ = (&stream).write_all(answer(&line).as_bytes());
            }
        });
    }
    #[cfg(windows)]
    {
        use thoth_host::mcp::pipe;
        let mut listener = pipe::PipeListener::bind(&socket).unwrap();
        std::thread::spawn(move || {
            while let Ok(Some(stream)) = listener.accept() {
                let mut line = String::new();
                if BufReader::new(&stream).read_line(&mut line).unwrap_or(0) == 0 {
                    continue;
                }
                let _ = (&stream).write_all(answer(&line).as_bytes());
                pipe::linger(&stream, std::time::Instant::now() + pipe::LINGER);
            }
        });
    }
    App { socket, dir, seen }
}

fn settings(dir: &Path, value: Value) {
    let file = dir.join("settings.json");
    std::fs::write(&file, value.to_string()).unwrap();
    #[cfg(unix)]
    std::fs::set_permissions(&file, <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o600)).unwrap();
}

#[test]
fn a_read_is_one_request_as_thoth_cli_and_json_prints_the_structured_answer() {
    let app = app(|_| json!({ "ok": true, "result": { "text": "1 page found", "structured": { "results": [{ "space": "Notes", "path": "Plan.md" }] } } }));
    let ran = thoth(&app.socket, &["search", "plan", "--limit", "2", "--json", "--space", "Notes"], None);
    assert_eq!(ran.code, 0, "{}", ran.stderr);
    let printed: Value = serde_json::from_str(&ran.stdout).unwrap();
    assert_eq!(printed, json!({ "results": [{ "space": "Notes", "path": "Plan.md" }] }));
    let seen = app.seen.lock().unwrap();
    assert_eq!(*seen, vec![json!({ "v": 1, "app": "Thoth CLI", "tool": "search", "arguments": { "query": "plan", "limit": 2, "space": "Notes" } })]);
    drop(seen);
    // Without --json: the text answer.
    let ran = thoth(&app.socket, &["read", "Plan.md"], None);
    assert_eq!((ran.code, ran.stdout.as_str()), (0, "1 page found\n"));
}

#[test]
fn a_new_page_from_stdin_waits_for_review_with_exit_4() {
    let app = app(
        |_| json!({ "ok": true, "result": { "text": "Proposed as p1 (pending).", "structured": { "id": "p1", "status": "pending", "path": "Ideas/One.md" } } }),
    );
    let ran = thoth(&app.socket, &["new", "Ideas/One.md"], Some("# One\n\nแผนงาน\n"));
    assert_eq!(ran.code, 4, "{}", ran.stderr);
    assert!(ran.stdout.contains("Proposed as p1") && ran.stdout.contains("Waiting for your review in Thoth"), "{}", ran.stdout);
    assert_eq!(app.seen.lock().unwrap()[0]["arguments"], json!({ "path": "Ideas/One.md", "markdown": "# One\n\nแผนงาน\n" }));
    // With --json, stdout stays JSON and the line goes to stderr.
    let ran = thoth(&app.socket, &["append", "--today", "called", "the", "bank", "--json"], None);
    assert_eq!(ran.code, 4);
    assert_eq!(serde_json::from_str::<Value>(&ran.stdout).unwrap()["status"], "pending");
    assert!(ran.stderr.contains("Waiting for your review in Thoth"));
}

#[test]
fn a_denied_app_exits_3_and_is_never_asked_again() {
    let app = app(
        |_| json!({ "ok": false, "error": { "code": "DENIED", "message": "Thoth CLI may not read your notes: allow it in Thoth, under Settings → Connected apps" } }),
    );
    let ran = thoth(&app.socket, &["recall", "--json"], None);
    assert_eq!(ran.code, 3);
    assert!(ran.stderr.contains("may not read your notes"), "{}", ran.stderr);
    assert_eq!(serde_json::from_str::<Value>(&ran.stdout).unwrap()["error"]["code"], "DENIED");
    assert_eq!(app.seen.lock().unwrap().len(), 1);
    // Any other refusal is an error (1), shown as the app said it.
    let app = self::app(|_| json!({ "ok": false, "error": { "code": "LOOKS_LIKE_SECRET", "message": "That looks like a secret: it was not saved" } }));
    let ran = thoth(&app.socket, &["remember", "x", "--kind", "note"], None);
    assert_eq!(ran.code, 1);
    assert!(ran.stderr.contains("looks like a secret"));
}

#[test]
fn thoth_not_running_exits_2_and_says_what_to_do() {
    let dir = temp();
    let ran = thoth(&dir.path().join("thoth.sock"), &["search", "x"], None);
    assert_eq!(ran.code, 2);
    assert!(ran.stderr.contains("Open Thoth and switch on Connected apps"), "{}", ran.stderr);
    assert!(ran.stdout.is_empty());
}

#[test]
fn status_works_with_thoth_closed_and_names_no_space() {
    let dir = temp();
    let data = dir.path();
    let mcp = data.join("mcp");
    std::fs::create_dir_all(&mcp).unwrap();
    settings(
        &mcp,
        json!({ "enabled": true, "closed": true, "spaces": ["/Users/someone/Secret Space"], "apps": [{ "name": "Thoth CLI", "allowed": true, "decidedAt": "2026-12-10T00:00:00Z" }] }),
    );
    std::fs::create_dir_all(data.join("modules/ocr")).unwrap();
    std::fs::write(data.join("modules/ocr/state.json"), json!({ "active": { "runtime": "1.22.0", "fast": "1" } }).to_string()).unwrap();
    let socket = mcp.join("thoth.sock");
    let ran = thoth(&socket, &["status"], None);
    assert_eq!(ran.code, 0, "{}", ran.stderr);
    for said in [
        "Thoth: not answering",
        "Connected apps: on",
        "agents may use the memory folder",
        "Thoth CLI: allowed",
        "(OCR): installed",
        "Meaning search: not installed",
    ] {
        assert!(ran.stdout.contains(said), "{said}: {}", ran.stdout);
    }
    assert!(!ran.stdout.contains("Secret"));
    let ran = thoth(&socket, &["status", "--json"], None);
    let printed: Value = serde_json::from_str(&ran.stdout).unwrap();
    assert_eq!(
        printed,
        json!({ "running": false, "connectedApps": true, "closedMode": true, "memoriesWithoutAsking": true, "thothCli": "allowed", "ocr": true, "meaningSearch": false })
    );
    // With the app answering: running.
    let app = app(|_| Value::Null);
    let ran = thoth(&app.socket, &["status", "--json"], None);
    assert_eq!(serde_json::from_str::<Value>(&ran.stdout).unwrap()["running"], true);
    assert!(app.seen.lock().unwrap().is_empty(), "a status sends no request");
    let _ = &app.dir;
}

/// ADR-0052 rule 9, as for any app: with Thoth closed, memories answer only for an allowed app and only when the user
/// ticked "while Thoth is closed"; page changes need Thoth open (exit 2).
#[test]
fn with_thoth_closed_memories_follow_the_users_switches() {
    let dir = temp();
    let root = thoth_host::paths::canonicalize_path(dir.path()).unwrap().join("Notes");
    std::fs::create_dir_all(root.join("Memory")).unwrap();
    std::fs::write(root.join("Memory/tea.md"), "---\nkind: preference\n---\nLikes tea.\n").unwrap();
    let base = json!({ "enabled": true, "closed": true, "spaces": [root], "memoryFolders": { root.to_string_lossy(): "Memory" } });
    let with_app = |allowed: bool| {
        let mut s = base.clone();
        s["apps"] = json!([{ "name": "Thoth CLI", "allowed": allowed, "decidedAt": "2026-12-10T00:00:00Z" }]);
        s
    };
    let socket = dir.path().join("thoth.sock");
    settings(dir.path(), with_app(true));
    let ran = thoth(&socket, &["recall", "--json"], None);
    assert_eq!(ran.code, 0, "{}", ran.stderr);
    assert_eq!(serde_json::from_str::<Value>(&ran.stdout).unwrap()["memories"][0]["text"], "Likes tea.");
    let ran = thoth(&socket, &["new", "A.md"], None);
    assert_eq!(ran.code, 2);
    assert!(ran.stderr.contains("needs it open"), "{}", ran.stderr);
    settings(dir.path(), with_app(false));
    assert_eq!(thoth(&socket, &["recall"], None).code, 3);
    settings(dir.path(), json!({ "enabled": true, "closed": false }));
    assert_eq!(thoth(&socket, &["recall"], None).code, 2);
}

#[test]
fn the_cli_cannot_discover_team_memory_in_closed_mode() {
    let dir = temp();
    settings(
        dir.path(),
        json!({
            "enabled": true, "closed": true,
            "apps": [{ "name": "Thoth CLI", "allowed": true, "decidedAt": "2026-12-10T00:00:00Z" }],
            "workspaces": [{ "server": "srv_1", "workspace": "ws_1", "name": "Studio" }]
        }),
    );
    let socket = dir.path().join("thoth.sock");
    let hidden = thoth(&socket, &["recall", "--space", "Studio", "--json"], None);
    let unknown = thoth(&socket, &["recall", "--space", "Unknown", "--json"], None);
    assert_eq!(hidden.code, 1);
    assert_eq!(hidden.stdout, unknown.stdout);
    assert!(!hidden.stdout.contains("Studio"));
    assert_eq!(serde_json::from_str::<Value>(&hidden.stdout).unwrap()["error"]["code"], "NO_SPACE");
}

#[test]
fn only_the_canonical_socket_can_enter_closed_mode() {
    let app = app(|_| unreachable!("the alternate socket may not send a request to the canonical one"));
    settings(
        app.dir.path(),
        json!({ "enabled": true, "closed": true, "apps": [
        { "name": "Thoth CLI", "allowed": false, "decidedAt": "2026-12-10T00:00:00Z" }
    ] }),
    );
    let ran = thoth(&app.dir.path().join("alternate.sock"), &["recall"], None);
    assert_eq!(ran.code, 2);
    let dir = temp();
    settings(
        dir.path(),
        json!({ "enabled": true, "closed": true, "apps": [
        { "name": "Thoth CLI", "allowed": false, "decidedAt": "2026-12-10T00:00:00Z" }
    ] }),
    );
    assert_eq!(thoth(&dir.path().join("alternate.sock"), &["recall"], None).code, 2);
}

#[test]
fn oversized_wire_requests_are_refused_before_sending_and_answers_are_not_printed() {
    let app = app(|_| json!({ "ok": true, "result": { "text": "x".repeat(thoth_host::mcp::MAX_RESPONSE), "structured": null } }));
    let path = app.dir.path().join("body.md");
    std::fs::write(&path, "\n".repeat(thoth_host::mcp::MAX_REQUEST / 2)).unwrap();
    let ran = thoth(&app.socket, &["new", "A.md", "--file", path.to_str().unwrap()], None);
    assert_eq!(ran.code, 1);
    assert!(ran.stderr.contains("2162688 bytes"));
    assert!(app.seen.lock().unwrap().is_empty());
    let ran = thoth(&app.socket, &["recall", "--json"], None);
    assert_eq!(ran.code, 1);
    assert!(ran.stderr.contains("1048576 bytes"));
    let error: Value = serde_json::from_str(&ran.stdout).unwrap();
    assert_eq!(error, json!({ "error": { "code": "ERROR", "message": "Thoth's answer exceeds the limit of 1048576 bytes" } }));
    let plain = thoth(&app.socket, &["recall"], None);
    assert_eq!(plain.code, 1);
    assert!(plain.stdout.is_empty());
}

/// The program as cargo built it, with `thoth-mcp` beside it: no terminal, so only the plan is printed. Thoth is closed.
#[test]
fn connect_without_a_terminal_changes_nothing_and_sends_nothing() {
    let dir = temp();
    let home = dir.path();
    std::fs::create_dir(home.join(".cursor")).unwrap();
    let run = |args: &[&str]| {
        let out = Command::new(env!("CARGO_BIN_EXE_thoth"))
            .args(args)
            .env("HOME", home)
            .env("USERPROFILE", home)
            .env("APPDATA", home.join("AppData"))
            .env_remove("XDG_DATA_HOME")
            .stdin(Stdio::null())
            .output()
            .unwrap();
        (out.status.code().unwrap(), String::from_utf8(out.stdout).unwrap(), String::from_utf8(out.stderr).unwrap())
    };
    let (code, said, err) = run(&["connect"]);
    assert_eq!(code, 0, "{err}");
    assert!(said.contains("Cursor") && said.contains("not set up"), "{said}");
    let (code, said, _) = run(&["connect", "cursor"]);
    assert_eq!(code, 1);
    assert!(said.contains("mcp.json") && said.contains("Nothing was changed"), "{said}");
    assert_eq!(run(&["connect", "vscode"]).0, 1);
    assert_eq!(std::fs::read_dir(home.join(".cursor")).unwrap().count(), 0);
    // A copy with no `thoth-mcp` beside it (the AppImage's) cannot name one that stays: Thoth's own screen can.
    let alone = home.join(if cfg!(windows) { "thoth.exe" } else { "thoth" });
    std::fs::copy(env!("CARGO_BIN_EXE_thoth"), &alone).unwrap();
    let out = Command::new(&alone).arg("connect").env("HOME", home).env("USERPROFILE", home).stdin(Stdio::null()).output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    assert!(String::from_utf8(out.stderr).unwrap().contains("Settings"), "says where to do it instead");
}

#[test]
fn bad_input_is_an_error_before_any_request() {
    let app = app(|_| json!({ "ok": true, "result": { "text": "", "structured": null } }));
    let ran = thoth(&app.socket, &["new", "A.md", "--yes"], None);
    assert_eq!(ran.code, 1);
    assert!(ran.stderr.contains("new has no option --yes"));
    let ran = thoth(&app.socket, &["open", "not-markdown.txt"], None);
    assert_eq!(ran.code, 1);
    assert!(app.seen.lock().unwrap().is_empty());
    let ran = thoth(&app.socket, &["--help"], None);
    assert_eq!(ran.code, 0);
    assert!(ran.stdout.contains("Exit codes"));
}
