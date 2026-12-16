//! `thoth-mcp` over stdio (ADR-0021), as an MCP client starts it: the 2025-11-25 handshake (`initialize`), the
//! 2026-07-28 per-request metadata (`server/discover`, `_meta`), the tools, and every way a call can fail. The
//! running app is played by a socket that records what it is sent. `tests/mcp/schema.test.ts` checks the same answers
//! against the official MCP JSON schemas.
//! On Windows the app's socket is a named pipe (`thoth_host::mcp::pipe`).
use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

const MODERN: &str = "2026-07-28";

struct Server {
    child: Child,
    stdin: Option<ChildStdin>,
    stdout: BufReader<ChildStdout>,
}

impl Server {
    fn start(socket: &Path) -> Self {
        let mut child = Command::new(env!("CARGO_BIN_EXE_thoth-mcp"))
            .arg("--socket")
            .arg(socket)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        Self { child, stdin: Some(stdin), stdout }
    }

    fn send(&mut self, message: &Value) {
        self.send_line(&message.to_string());
    }

    fn send_line(&mut self, line: &str) {
        let stdin = self.stdin.as_mut().unwrap();
        stdin.write_all(line.as_bytes()).unwrap();
        stdin.write_all(b"\n").unwrap();
        stdin.flush().unwrap();
    }

    fn read(&mut self) -> Value {
        let mut line = String::new();
        self.stdout.read_line(&mut line).unwrap();
        assert!(line.ends_with('\n') && !line[..line.len() - 1].contains('\n'), "one message per line: {line:?}");
        serde_json::from_str(&line).unwrap()
    }

    fn call(&mut self, id: u64, method: &str, params: Value) -> Value {
        self.send(&json!({ "jsonrpc": "2.0", "id": id, "method": method, "params": params }));
        let answer = self.read();
        assert_eq!(answer["jsonrpc"], "2.0");
        assert_eq!(answer["id"], id);
        answer
    }

    /// The 2025-11-25 handshake as `clientInfo.name`.
    fn initialize(&mut self, app: &str) -> Value {
        let answer =
            self.call(0, "initialize", json!({ "protocolVersion": "2025-11-25", "capabilities": {}, "clientInfo": { "name": app, "version": "1.0.0" } }));
        self.send(&json!({ "jsonrpc": "2.0", "method": "notifications/initialized" }));
        answer
    }
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

/// The running app's socket: records each request line and answers with `reply(request)`.
struct App {
    socket: PathBuf,
    _dir: tempfile::TempDir,
    seen: Arc<Mutex<Vec<Value>>>,
}

/// A temporary folder: under `/tmp` on Unix, where a socket path stays short enough.
fn temp() -> tempfile::TempDir {
    let base = if cfg!(unix) { PathBuf::from("/tmp") } else { std::env::temp_dir() };
    tempfile::Builder::new().prefix("mcp").tempdir_in(base).unwrap()
}

fn app(reply: impl Fn(&Value) -> Value + Send + 'static) -> App {
    let dir = temp();
    let socket = dir.path().join("thoth.sock");
    app_at(dir, socket, reply)
}

/// The running app, listening at `socket` (in a data folder that may hold its settings).
fn app_at(dir: tempfile::TempDir, socket: PathBuf, reply: impl Fn(&Value) -> Value + Send + 'static) -> App {
    let seen = Arc::new(Mutex::new(Vec::new()));
    let recorded = seen.clone();
    let answer = move |request: &str| -> Option<String> {
        let request: Value = serde_json::from_str(request).unwrap();
        recorded.lock().unwrap().push(request.clone());
        let answer = reply(&request);
        (!answer.is_null()).then(|| format!("{answer}\n"))
    };
    #[cfg(unix)]
    {
        let listener = std::os::unix::net::UnixListener::bind(&socket).unwrap();
        std::thread::spawn(move || {
            for stream in listener.incoming() {
                let Ok(stream) = stream else { return };
                let mut line = String::new();
                // A connection closed without a request is `thoth-mcp` checking that Thoth runs.
                if BufReader::new(&stream).read_line(&mut line).unwrap_or(0) == 0 {
                    continue;
                }
                if let Some(out) = answer(&line) {
                    let _ = (&stream).write_all(out.as_bytes());
                }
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
                // A connection closed without a request is `thoth-mcp` checking that Thoth runs.
                if BufReader::new(&stream).read_line(&mut line).unwrap_or(0) == 0 {
                    continue;
                }
                if let Some(out) = answer(&line) {
                    let _ = (&stream).write_all(out.as_bytes());
                    pipe::linger(&stream, Instant::now() + pipe::LINGER);
                }
            }
        });
    }
    App { socket, _dir: dir, seen }
}

fn page_answer(_: &Value) -> Value {
    json!({ "ok": true, "result": { "text": "# Plan\n\nแผนงาน\n", "structured": { "space": "Notes", "path": "Plan.md", "id": "p1", "title": "Plan", "attachments": [] } } })
}

/// Tools, and the Space's skills over the Skills extension (SEP-2640), which needs `resources`.
fn capabilities() -> Value {
    json!({ "tools": {}, "resources": {}, "extensions": { "io.modelcontextprotocol/skills": {} } })
}

fn meta(app: &str) -> Value {
    json!({ "io.modelcontextprotocol/protocolVersion": MODERN, "io.modelcontextprotocol/clientInfo": { "name": app, "version": "2.0" }, "io.modelcontextprotocol/clientCapabilities": {} })
}

#[test]
fn the_2025_11_25_handshake_then_the_read_tools_and_the_ones_that_only_propose() {
    let app = app(page_answer);
    let mut server = Server::start(&app.socket);
    let init = server.initialize("claude-ai");
    assert_eq!(init["result"]["protocolVersion"], "2025-11-25");
    assert_eq!(init["result"]["capabilities"], capabilities());
    assert_eq!(init["result"]["serverInfo"]["name"], "thoth");
    assert!(init["result"]["instructions"].as_str().unwrap().contains("read"));
    assert_eq!(server.call(1, "ping", json!({}))["result"], json!({}));

    let tools = server.call(2, "tools/list", json!({}))["result"]["tools"].clone();
    let names: Vec<&str> = tools.as_array().unwrap().iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        [
            "search",
            "list_pages",
            "list_tasks",
            "read_page",
            "backlinks",
            "propose_create_page",
            "propose_edit_page",
            "propose_append",
            "list_proposals",
            "get_proposal",
            "recall",
            "remember",
            "update_memory",
            "forget",
            "list_memories",
            "list_skills",
            "get_skill"
        ]
    );
    for tool in tools.as_array().unwrap() {
        assert_eq!(tool["inputSchema"]["type"], "object");
        // A proposal writes nothing until the user applies it in Thoth (ADR-0048): not read-only, never destructive.
        // Memories are written at once (ADR-0052); changing or forgetting one replaces what was there.
        let name = tool["name"].as_str().unwrap();
        let writes = name.starts_with("propose_") || ["remember", "update_memory", "forget"].contains(&name);
        assert_eq!(tool["annotations"]["readOnlyHint"], !writes, "{tool}");
        assert_eq!(tool["annotations"]["destructiveHint"], name == "update_memory" || name == "forget", "{tool}");
        assert_eq!(tool["annotations"]["openWorldHint"], false);
    }
    assert_eq!(tools[0]["inputSchema"]["required"], json!(["query"]));

    let read = server.call(3, "tools/call", json!({ "name": "read_page", "arguments": { "path": "Plan.md" } }));
    assert_eq!(read["result"]["content"], json!([{ "type": "text", "text": "# Plan\n\nแผนงาน\n" }]));
    assert_eq!(read["result"]["structuredContent"]["path"], "Plan.md");
    assert!(read["result"].get("isError").is_none_or(|e| e == false));
    assert!(read["result"].get("resultType").is_none(), "no 2026-07-28 fields in a 2025-11-25 session");
    // The app hears the name the client gave and the arguments as they were.
    assert_eq!(app.seen.lock().unwrap()[0], json!({ "v": 1, "app": "claude-ai", "tool": "read_page", "arguments": { "path": "Plan.md" } }));
}

#[test]
fn older_handshake_versions_are_kept_and_unknown_ones_get_the_latest() {
    let app = app(page_answer);
    let mut server = Server::start(&app.socket);
    let old = server.call(0, "initialize", json!({ "protocolVersion": "2024-11-05", "capabilities": {}, "clientInfo": { "name": "old", "version": "0" } }));
    assert_eq!(old["result"]["protocolVersion"], "2024-11-05");
    let mut server = Server::start(&app.socket);
    let future = server.call(0, "initialize", json!({ "protocolVersion": "2099-01-01", "capabilities": {}, "clientInfo": { "name": "new", "version": "0" } }));
    assert_eq!(future["result"]["protocolVersion"], "2025-11-25");
}

#[test]
fn the_2026_07_28_requests_carry_their_version_and_client_in_meta() {
    let app = app(page_answer);
    let mut server = Server::start(&app.socket);
    let discover = server.call(1, "server/discover", json!({ "_meta": meta("Cursor") }));
    let result = &discover["result"];
    assert_eq!(result["supportedVersions"], json!([MODERN]));
    assert_eq!(result["resultType"], "complete");
    assert_eq!(result["capabilities"], capabilities());
    assert_eq!(result["_meta"]["io.modelcontextprotocol/serverInfo"]["name"], "thoth");
    assert!(result["ttlMs"].is_u64() && result["cacheScope"] == "public");

    let list = server.call(2, "tools/list", json!({ "_meta": meta("Cursor") }));
    assert_eq!(list["result"]["resultType"], "complete");
    assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 17);
    assert!(list["result"]["ttlMs"].is_u64());

    let call = server.call(3, "tools/call", json!({ "_meta": meta("Cursor"), "name": "search", "arguments": { "query": "แผน" } }));
    assert_eq!(call["result"]["resultType"], "complete");
    assert_eq!(app.seen.lock().unwrap()[0]["app"], "Cursor");

    let wrong = server.call(
        4,
        "tools/list",
        json!({ "_meta": { "io.modelcontextprotocol/protocolVersion": "1900-01-01", "io.modelcontextprotocol/clientCapabilities": {} } }),
    );
    assert_eq!(wrong["error"]["code"], -32022);
    assert_eq!(wrong["error"]["data"], json!({ "supported": [MODERN], "requested": "1900-01-01" }));
}

#[test]
fn a_call_that_fails_is_a_tool_error_the_model_can_read() {
    let app = app(|request: &Value| match request["tool"].as_str() {
        Some("read_page") => json!({ "ok": false, "error": { "code": "NOT_FOUND", "message": "No page Nope.md in Notes" } }),
        _ => {
            json!({ "ok": false, "error": { "code": "DENIED", "message": "claude-ai may not read your notes: allow it in Thoth, under Settings → Connected apps" } })
        }
    });
    let mut server = Server::start(&app.socket);
    server.initialize("claude-ai");
    let missing = server.call(1, "tools/call", json!({ "name": "read_page", "arguments": { "path": "Nope.md" } }));
    assert_eq!(missing["result"]["isError"], true);
    assert_eq!(missing["result"]["content"][0]["text"], "No page Nope.md in Notes");
    let denied = server.call(2, "tools/call", json!({ "name": "search", "arguments": { "query": "x" } }));
    assert_eq!(denied["result"]["isError"], true);
    assert!(denied["result"]["content"][0]["text"].as_str().unwrap().contains("Settings → Connected apps"));
}

#[test]
fn thoth_not_running_or_switched_off_says_what_to_do() {
    let dir = temp();
    let mut server = Server::start(&dir.path().join("thoth.sock"));
    server.initialize("claude-ai");
    let answer = server.call(1, "tools/call", json!({ "name": "search", "arguments": { "query": "x" } }));
    assert_eq!(answer["result"]["isError"], true);
    assert!(answer["result"]["content"][0]["text"].as_str().unwrap().contains("Open Thoth and switch on Connected apps"), "{answer}");

    // A socket that is a link to somewhere else is not used (Windows has no socket file to link to).
    #[cfg(unix)]
    {
        let real = app(page_answer);
        let link = dir.path().join("link.sock");
        std::os::unix::fs::symlink(&real.socket, &link).unwrap();
        let mut server = Server::start(&link);
        server.initialize("claude-ai");
        let answer = server.call(1, "tools/call", json!({ "name": "search", "arguments": { "query": "x" } }));
        assert_eq!(answer["result"]["isError"], true);
        assert!(real.seen.lock().unwrap().is_empty());
    }
}

/// ADR-0052 rule 9: with Thoth closed and the user's "while Thoth is closed" switch on, the memory tools are answered
/// from the memory folder; the others still say to open Thoth. A running app is always asked instead.
#[test]
fn with_thoth_closed_the_memory_tools_answer_when_the_user_lets_them() {
    let dir = temp();
    #[cfg(unix)]
    std::fs::set_permissions(dir.path(), <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o700)).unwrap();
    let root = thoth_host::paths::canonicalize_path(dir.path()).unwrap().join("Notes");
    std::fs::create_dir_all(root.join("Memory")).unwrap();
    std::fs::write(root.join("Memory/tea.md"), "---\nkind: preference\n---\nLikes tea.\n").unwrap();
    let settings = json!({
        "enabled": true, "closed": true, "spaces": [root], "memoryFolders": { root.to_string_lossy(): "Memory" },
        "apps": [{ "name": "claude-ai", "allowed": true, "decidedAt": "2026-11-01T00:00:00Z" }],
    });
    let file = dir.path().join("settings.json");
    std::fs::write(&file, settings.to_string()).unwrap();
    #[cfg(unix)]
    std::fs::set_permissions(&file, <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o600)).unwrap();

    let mut server = Server::start(&dir.path().join("thoth.sock"));
    server.initialize("claude-ai");
    let answer = server.call(1, "tools/call", json!({ "name": "recall", "arguments": {} }));
    assert_eq!(answer["result"]["structuredContent"]["memories"][0]["text"], "Likes tea.", "{answer}");
    let answer = server.call(2, "tools/call", json!({ "name": "remember", "arguments": { "text": "Works in Bangkok", "kind": "profile" } }));
    assert_eq!(answer["result"]["structuredContent"]["path"], "Memory/works-in-bangkok.md", "{answer}");
    assert!(root.join("Memory/works-in-bangkok.md").exists());
    let answer = server.call(3, "tools/call", json!({ "name": "search", "arguments": { "query": "x" } }));
    assert_eq!(answer["result"]["isError"], true);
    assert!(answer["result"]["content"][0]["text"].as_str().unwrap().contains("needs it open"), "{answer}");

    // Off: Thoth is not running, as before.
    std::fs::write(&file, json!({ "enabled": true, "closed": false }).to_string()).unwrap();
    let answer = server.call(4, "tools/call", json!({ "name": "recall", "arguments": {} }));
    assert!(answer["result"]["content"][0]["text"].as_str().unwrap().contains("Open Thoth and switch on Connected apps"), "{answer}");
}

#[test]
fn protocol_errors() {
    let app = app(page_answer);
    let mut server = Server::start(&app.socket);
    // Before the handshake and without per-request metadata, a call has no protocol version.
    assert_eq!(server.call(1, "tools/list", json!({}))["error"]["code"], -32602);
    server.initialize("claude-ai");
    assert_eq!(server.call(2, "tools/call", json!({ "name": "write_page", "arguments": {} }))["error"]["code"], -32602);
    assert_eq!(server.call(3, "tools/call", json!({ "arguments": {} }))["error"]["code"], -32602);
    assert_eq!(server.call(4, "tools/call", json!({ "name": "search", "arguments": [1] }))["error"]["code"], -32602);
    assert_eq!(server.call(5, "resources/list", json!({}))["error"]["code"], -32601);
    assert_eq!(server.call(51, "skills/get", json!({}))["error"]["code"], -32602);
    server.send_line("{not json");
    let parse = server.read();
    assert_eq!(parse["error"]["code"], -32700);
    assert_eq!(parse["id"], Value::Null);
    server.send(&json!({ "jsonrpc": "1.0", "id": 6, "method": "ping" }));
    assert_eq!(server.read()["error"]["code"], -32600);
    // Notifications get no answer; the next request is answered.
    server.send(&json!({ "jsonrpc": "2.0", "method": "notifications/whatever" }));
    assert_eq!(server.call(7, "ping", json!({}))["result"], json!({}));
    assert!(app.seen.lock().unwrap().is_empty(), "nothing reached the app");
}

#[test]
fn a_cancelled_call_gets_no_answer_and_other_requests_go_on_meanwhile() {
    let app = app(|_: &Value| {
        std::thread::sleep(Duration::from_millis(500));
        page_answer(&Value::Null)
    });
    let mut server = Server::start(&app.socket);
    server.initialize("claude-ai");
    server.send(&json!({ "jsonrpc": "2.0", "id": "slow", "method": "tools/call", "params": { "name": "search", "arguments": { "query": "x" } } }));
    // While the app is slow (asking the user, for example), a ping is answered at once.
    assert_eq!(server.call(1, "ping", json!({}))["id"], 1);
    server.send(&json!({ "jsonrpc": "2.0", "method": "notifications/cancelled", "params": { "requestId": "slow", "reason": "user" } }));
    std::thread::sleep(Duration::from_millis(800));
    // The next message on stdout is the answer to this ping, not the cancelled call.
    assert_eq!(server.call(2, "ping", json!({}))["id"], 2);
}

#[test]
fn it_exits_when_its_input_closes() {
    let app = app(page_answer);
    let mut server = Server::start(&app.socket);
    server.initialize("claude-ai");
    server.stdin.take();
    let started = Instant::now();
    loop {
        if server.child.try_wait().unwrap().is_some() {
            break;
        }
        assert!(started.elapsed() < Duration::from_secs(5), "still running after its input closed");
        std::thread::sleep(Duration::from_millis(20));
    }
}

// ------------------------------------------------------------------ skills over the Skills extension (SEP-2640)

/// A file of a Private Space: its path and bytes.
type File<'a> = (&'a str, &'a [u8]);

/// The data folder with its settings, and shared Private Spaces (`<dir>/<parent>/<name>`) with their files.
struct Skills {
    dir: tempfile::TempDir,
    roots: Vec<PathBuf>,
}

impl Skills {
    fn new(spaces: &[(&str, &[File])]) -> Self {
        let dir = temp();
        #[cfg(unix)]
        std::fs::set_permissions(dir.path(), <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o700)).unwrap();
        let base = thoth_host::paths::canonicalize_path(dir.path()).unwrap();
        let mut roots = Vec::new();
        for (i, (name, files)) in spaces.iter().enumerate() {
            let root = base.join(format!("s{i}")).join(name);
            std::fs::create_dir_all(&root).unwrap();
            for (path, bytes) in *files {
                let file = root.join(path);
                std::fs::create_dir_all(file.parent().unwrap()).unwrap();
                std::fs::write(file, bytes).unwrap();
            }
            roots.push(root);
        }
        let skills = Self { dir, roots };
        skills.settings(json!({ "enabled": true, "closed": true }));
        skills
    }

    /// Writes the settings: `fields`, with every Space shared and claude-ai allowed unless `fields` say otherwise.
    fn settings(&self, fields: Value) {
        let mut settings = json!({ "spaces": self.roots, "apps": [{ "name": "claude-ai", "allowed": true, "decidedAt": "2026-11-01T00:00:00Z" }] });
        for (k, v) in fields.as_object().unwrap() {
            settings[k] = v.clone();
        }
        let file = self.dir.path().join("settings.json");
        std::fs::write(&file, settings.to_string()).unwrap();
        #[cfg(unix)]
        std::fs::set_permissions(&file, <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o600)).unwrap();
    }

    fn server(&self) -> Server {
        let mut server = Server::start(&self.dir.path().join("thoth.sock"));
        server.initialize("claude-ai");
        server
    }
}

const SKILL: &[u8] = b"---\nname: release\ndescription: >\n  Cut a release\n  of Thoth\nallowed-tools: [Read, \"Bash(git tag:*)\"]\n---\n# Release\n";
const IMPORT: &str = include_str!("../../../apps/desktop/src/features/connected-apps/thoth-skills/thoth-import-memories.md");

fn names(list: &Value) -> Vec<String> {
    list["result"]["skills"].as_array().unwrap().iter().map(|s| s["frontmatter"]["name"].as_str().unwrap().to_owned()).collect()
}

fn sha256(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    format!("sha256:{}", Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect::<String>())
}

/// The bytes `resources/read` gives for `uri`: its text, or its decoded blob.
fn read_bytes(server: &mut Server, id: u64, uri: &str) -> Vec<u8> {
    use base64::Engine;
    let answer = server.call(id, "resources/read", json!({ "uri": uri }));
    let content = &answer["result"]["contents"][0];
    assert_eq!(content["uri"], uri, "{answer}");
    match content["text"].as_str() {
        Some(text) => text.as_bytes().to_vec(),
        None => base64::engine::general_purpose::STANDARD.decode(content["blob"].as_str().unwrap()).unwrap(),
    }
}

#[test]
fn skills_are_listed_with_digests_that_match_what_is_read() {
    let binary: Vec<u8> = (0..=255u8).cycle().take(4096).collect();
    let big = "a line of a large reference file\n".repeat(80_000);
    assert!(big.len() > 2 * 1024 * 1024);
    let files: &[File] = &[
        ("Skills/release/SKILL.md", SKILL),
        ("Skills/release/checklist.txt", b"1. tag"),
        ("Skills/release/assets/logo.bin", &binary),
        ("Skills/release/references/big.md", big.as_bytes()),
        ("Skills/release/a b.md", "แผน".as_bytes()),
        ("Skills/release/.git/config", b"hidden"),
        ("Skills/thoth-import-memories/SKILL.md", IMPORT.as_bytes()),
        // Left out: a name against the naming rules, a name that differs from the folder, frontmatter not read exactly.
        ("Skills/Release_Notes/SKILL.md", b"---\nname: Release_Notes\ndescription: x\n---\n"),
        ("Skills/other/SKILL.md", b"---\nname: another\ndescription: x\n---\n"),
        ("Skills/dated/SKILL.md", b"---\nname: dated\ndescription: x\nsince: 2026-11-07\n---\n"),
        ("Skills/notes/README.md", b"no SKILL.md"),
    ];
    let skills = Skills::new(&[("Notes", files)]);
    let mut server = skills.server();
    let list = server.call(1, "skills/list", json!({}));
    assert_eq!(list["result"]["resultType"], "complete", "{list}");
    assert!(list["result"].get("ttlMs").is_none(), "no 2026-07-28 fields in a 2025-11-25 session");
    assert_eq!(names(&list), ["release", "thoth-import-memories"]);

    let release = &list["result"]["skills"][0];
    assert_eq!(release["uri"], "skill://release/SKILL.md");
    assert_eq!(release["frontmatter"], json!({ "name": "release", "description": "Cut a release of Thoth\n", "allowed-tools": ["Read", "Bash(git tag:*)"] }));
    let uris: Vec<&str> = release["resources"].as_array().unwrap().iter().map(|r| r["uri"].as_str().unwrap()).collect();
    assert_eq!(
        uris,
        [
            "skill://release/SKILL.md",
            "skill://release/a%20b.md",
            "skill://release/assets/logo.bin",
            "skill://release/checklist.txt",
            "skill://release/references/big.md"
        ]
    );
    for (i, resource) in release["resources"].as_array().unwrap().iter().enumerate() {
        let bytes = read_bytes(&mut server, 10 + i as u64, resource["uri"].as_str().unwrap());
        assert_eq!(resource["size"], bytes.len(), "{resource}");
        assert_eq!(resource["digest"], sha256(&bytes), "{resource}");
    }
    assert_eq!(read_bytes(&mut server, 20, "skill://release/assets/logo.bin"), binary);
    let skill_md = server.call(21, "resources/read", json!({ "uri": "skill://release/SKILL.md" }));
    assert_eq!(skill_md["result"]["contents"][0]["mimeType"], "text/markdown");
    let blob = server.call(22, "resources/read", json!({ "uri": "skill://release/assets/logo.bin" }));
    assert_eq!(blob["result"]["contents"][0]["mimeType"], "application/octet-stream");

    // Thoth's own skill: its frontmatter as YAML reads it, the version a number.
    let import = &list["result"]["skills"][1];
    assert_eq!(import["frontmatter"]["metadata"], json!({ "thoth-version": 1 }));
    assert_eq!(import["frontmatter"]["name"], "thoth-import-memories");
    assert!(import["frontmatter"]["description"].as_str().unwrap().starts_with("Copies what your agents already remember"));
    assert!(import["frontmatter"]["when_to_use"].as_str().unwrap().starts_with("The user says \"import my memories\""));

    let get = server.call(30, "skills/get", json!({ "uri": "skill://release/SKILL.md" }));
    assert_eq!(get["result"], json!({ "resultType": "complete", "skill": release }));
    for (id, uri) in [
        (31, "skill://x/../y"),
        (32, "skill://nope/SKILL.md"),
        (33, "skill://release/checklist.txt"),
        (34, "skill://other/SKILL.md"),
        (35, "skill://release/../thoth-import-memories/SKILL.md"),
    ] {
        assert_eq!(server.call(id, "skills/get", json!({ "uri": uri }))["error"]["code"], -32602, "{uri}");
    }
    for (id, uri) in [
        (40, "skill://x/../y"),
        (41, "skill://release/.git/config"),
        (42, "skill://release/nope.md"),
        (43, "skill://release/%2e%2e/thoth-import-memories/SKILL.md"),
        (44, "skill://release"),
        (45, "file:///etc/passwd"),
        (46, "skill://notes/README.md"),
    ] {
        assert_eq!(server.call(id, "resources/read", json!({ "uri": uri }))["error"]["code"], -32602, "{uri}");
    }

    // 2026-07-28: the listing says how long it may be kept, and that it is this user's.
    let modern = server.call(50, "skills/list", json!({ "_meta": meta("claude-ai") }));
    assert_eq!((modern["result"]["ttlMs"].as_u64(), modern["result"]["cacheScope"].as_str()), (Some(60_000), Some("private")));
    assert_eq!(modern["result"]["skills"], list["result"]["skills"]);
    let read = server.call(51, "resources/read", json!({ "_meta": meta("claude-ai"), "uri": "skill://release/checklist.txt" }));
    assert_eq!(read["result"]["resultType"], "complete");
    assert_eq!(read["result"]["cacheScope"], "private");
}

#[test]
fn skills_only_for_an_allowed_app_from_shared_spaces_while_the_user_lets_it() {
    let skills = Skills::new(&[("Notes", &[("Skills/release/SKILL.md", SKILL)])]);
    let uri = json!({ "uri": "skill://release/SKILL.md" });
    let mut server = skills.server();
    assert_eq!(names(&server.call(1, "skills/list", json!({}))), ["release"]);

    let refused = |server: &mut Server, why: &str| {
        assert_eq!(server.call(2, "skills/list", json!({}))["result"]["skills"], json!([]), "{why}");
        assert_eq!(server.call(3, "skills/get", uri.clone())["error"]["code"], -32602, "{why}");
        assert_eq!(server.call(4, "resources/read", uri.clone())["error"]["code"], -32602, "{why}");
    };
    skills.settings(json!({ "enabled": true, "closed": true, "apps": [{ "name": "claude-ai", "allowed": false, "decidedAt": "2026-11-01T00:00:00Z" }] }));
    refused(&mut server, "denied");
    skills.settings(json!({ "enabled": true, "closed": true, "apps": [] }));
    refused(&mut server, "never asked: no Allow prompt from here");
    skills.settings(json!({ "enabled": true, "closed": true, "spaces": [] }));
    refused(&mut server, "Space not shared");
    skills.settings(json!({ "enabled": true, "closed": false }));
    refused(&mut server, "Thoth closed and closed access off");
    skills.settings(json!({ "enabled": false, "closed": true }));
    refused(&mut server, "Connected apps off");
    // Settings anyone else could have written are not read.
    #[cfg(unix)]
    {
        skills.settings(json!({ "enabled": true, "closed": true }));
        let file = skills.dir.path().join("settings.json");
        std::fs::set_permissions(&file, <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o666)).unwrap();
        refused(&mut server, "settings writable by others");
    }
}

#[cfg(unix)]
#[test]
fn a_link_inside_or_as_a_skill_is_not_served() {
    let outside = temp();
    std::fs::write(outside.path().join("secret.txt"), "secret").unwrap();
    std::fs::create_dir_all(outside.path().join("escape")).unwrap();
    std::fs::write(outside.path().join("escape/SKILL.md"), "---\nname: escape\ndescription: x\n---\n").unwrap();
    let skills = Skills::new(&[("Notes", &[("Skills/release/SKILL.md", SKILL), ("Skills/release/ok.md", b"ok")])]);
    let release = skills.roots[0].join("Skills/release");
    std::os::unix::fs::symlink(outside.path().join("secret.txt"), release.join("secret.txt")).unwrap();
    std::os::unix::fs::symlink(outside.path(), release.join("refs")).unwrap();
    std::os::unix::fs::symlink(outside.path().join("escape"), skills.roots[0].join("Skills/escape")).unwrap();
    let mut server = skills.server();
    let list = server.call(1, "skills/list", json!({}));
    assert_eq!(names(&list), ["release"]);
    let uris: Vec<&str> = list["result"]["skills"][0]["resources"].as_array().unwrap().iter().map(|r| r["uri"].as_str().unwrap()).collect();
    assert_eq!(uris, ["skill://release/SKILL.md", "skill://release/ok.md"]);
    for (id, uri) in [(2, "skill://release/secret.txt"), (3, "skill://release/refs/secret.txt"), (4, "skill://escape/SKILL.md")] {
        assert_eq!(server.call(id, "resources/read", json!({ "uri": uri }))["error"]["code"], -32602, "{uri}");
    }
    assert_eq!(server.call(5, "skills/get", json!({ "uri": "skill://escape/SKILL.md" }))["error"]["code"], -32602);
}

#[test]
fn with_two_spaces_shared_the_uri_names_the_space_and_round_trips() {
    let a: &[File] = &[("Skills/release/SKILL.md", SKILL)];
    let b: &[File] = &[("Skills/draft/SKILL.md", b"---\nname: draft\ndescription: Draft a post\n---\n"), ("Skills/draft/x y.txt", b"x")];
    let skills = Skills::new(&[("Notes", a), ("Notes", b)]);
    let mut server = skills.server();
    let list = server.call(1, "skills/list", json!({}));
    let uris: Vec<&str> = list["result"]["skills"].as_array().unwrap().iter().map(|s| s["uri"].as_str().unwrap()).collect();
    assert_eq!(uris, ["skill://Notes/release/SKILL.md", "skill://Notes%20%282%29/draft/SKILL.md"]);
    let draft = &list["result"]["skills"][1];
    assert_eq!(draft["resources"][1]["uri"], "skill://Notes%20%282%29/draft/x%20y.txt");
    assert_eq!(server.call(2, "skills/get", json!({ "uri": uris[1] }))["result"]["skill"], *draft);
    assert_eq!(read_bytes(&mut server, 3, "skill://Notes%20%282%29/draft/x%20y.txt"), b"x");
    // Without the label, or with the other Space's, there is no such skill.
    assert_eq!(server.call(4, "skills/get", json!({ "uri": "skill://draft/SKILL.md" }))["error"]["code"], -32602);
    assert_eq!(server.call(5, "skills/get", json!({ "uri": "skill://Notes/draft/SKILL.md" }))["error"]["code"], -32602);
}

#[test]
fn at_most_100_skills_and_none_over_the_extensions_limits() {
    let skill_files: Vec<(String, Vec<u8>)> =
        (0..101).map(|i| (format!("Skills/s{i:03}/SKILL.md"), format!("---\nname: s{i:03}\ndescription: Skill {i}\n---\n").into_bytes())).collect();
    let many: Vec<File> = skill_files.iter().map(|(p, b)| (p.as_str(), b.as_slice())).collect();
    let skills = Skills::new(&[("Notes", &many)]);
    let list = skills.server().call(1, "skills/list", json!({}));
    let listed = names(&list);
    assert_eq!((listed.len(), listed.first().map(String::as_str), listed.last().map(String::as_str)), (100, Some("s000"), Some("s099")));

    let mut files: Vec<(String, Vec<u8>)> = vec![
        ("Skills/huge/SKILL.md".into(), b"---\nname: huge\ndescription: x\n---\n".to_vec()),
        ("Skills/heavy/SKILL.md".into(), b"---\nname: heavy\ndescription: x\n---\n".to_vec()),
        ("Skills/heavy/data.bin".into(), vec![0; 16 * 1024 * 1024]),
        ("Skills/fits/SKILL.md".into(), b"---\nname: fits\ndescription: x\n---\n".to_vec()),
        ("Skills/fits/data.bin".into(), vec![0; 16 * 1024 * 1024 - 64]),
    ];
    files.extend((0..512).map(|i| (format!("Skills/huge/f/{i}.md"), b"x".to_vec())));
    let refs: Vec<File> = files.iter().map(|(p, b)| (p.as_str(), b.as_slice())).collect();
    let skills = Skills::new(&[("Notes", &refs)]);
    let mut server = skills.server();
    assert_eq!(names(&server.call(1, "skills/list", json!({}))), ["fits"]);
    assert_eq!(server.call(2, "skills/get", json!({ "uri": "skill://huge/SKILL.md" }))["error"]["code"], -32602);
    assert_eq!(server.call(3, "resources/read", json!({ "uri": "skill://heavy/SKILL.md" }))["error"]["code"], -32602);
}

#[test]
fn the_list_is_the_same_with_thoth_running_or_closed() {
    let skills = Skills::new(&[("Notes", &[("Skills/release/SKILL.md", SKILL), ("Skills/release/checklist.txt", b"1. tag")])]);
    let closed = skills.server().call(1, "skills/list", json!({}));
    assert_eq!(names(&closed), ["release"]);
    // Running: answered the same, from the same files, without asking the app, closed access or not.
    skills.settings(json!({ "enabled": true, "closed": false }));
    let app = app_at(temp(), skills.dir.path().join("thoth.sock"), |_: &Value| Value::Null);
    let mut server = skills.server();
    assert_eq!(server.call(1, "skills/list", json!({})), closed);
    assert_eq!(read_bytes(&mut server, 2, "skill://release/checklist.txt"), b"1. tag");
    assert!(app.seen.lock().unwrap().is_empty(), "nothing was relayed");
}
