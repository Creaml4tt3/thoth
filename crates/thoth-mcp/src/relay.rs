//! The way to the running app: one connection per tool call to its local socket, one JSON line each way
//! (`crates/thoth-host/src/mcp`):
//!
//! Request:  `{"v": 1, "app": <clientInfo.name or null>, "tool", "arguments"}`
//! Answer:   `{"ok": true, "result": {"text", "structured"}}` or `{"ok": false, "error": {"code", "message"}}`
use serde_json::{Value, json};
use std::io::BufRead;
use std::path::{Path, PathBuf};
use thoth_host::mcp::{MAX_REQUEST, MAX_RESPONSE};

/// What the user is told when the app is not there to answer.
pub const NOT_RUNNING: &str =
    "Thoth is not running, or Connected apps is off. Open Thoth and switch on Connected apps (Settings → Connected apps), then try again.";
const SOCKET: &str = "thoth.sock";

/// A call that did not give an answer, in words for the user (and the model).
#[derive(Debug)]
pub struct Failure {
    pub message: String,
    /// Nothing listens at the socket: Thoth is closed, or Connected apps is off.
    pub not_running: bool,
    /// The app's error code (`DENIED`, `NOT_RUNNING`, …), when it sent one: what `thoth` maps to its exit codes.
    pub code: Option<String>,
}

impl Failure {
    pub fn new(message: impl Into<String>) -> Self {
        Self { message: message.into(), not_running: false, code: None }
    }

    fn not_running() -> Self {
        Self { message: NOT_RUNNING.into(), not_running: true, code: None }
    }

    fn coded(message: impl Into<String>, code: Option<&str>) -> Self {
        Self { code: code.map(str::to_owned), ..Self::new(message) }
    }

    pub fn busy() -> Self {
        Self::new("Too many requests at once: try again")
    }
}

/// With Thoth closed, the few tools the user let agents use then (ADR-0052 rule 9), answered from the app data folder
/// that holds `socket`. `None` when the user has not switched that on.
pub fn closed(socket: Option<&Path>, app: Option<&str>, tool: &str, arguments: &Value) -> Option<Result<Value, Failure>> {
    let dir = socket?.parent()?;
    thoth_host::mcp::closed::serve(dir, app, tool, arguments).map(|answer| answer.map_err(|e| Failure::coded(e.message, Some(e.code))))
}

/// An alternate endpoint cannot enter closed mode while the app's own endpoint in the same folder is listening.
pub fn closed_for_cli(socket: Option<&Path>, app: Option<&str>, tool: &str, arguments: &Value) -> Option<Result<Value, Failure>> {
    let canonical = socket?.with_file_name(SOCKET);
    if running(Some(&canonical)) {
        return None;
    }
    closed(socket, app, tool, arguments)
}

/// The app's usual socket, in its app data folder (the same folder Tauri's `app_data_dir` gives the app).
pub fn default_socket() -> Option<PathBuf> {
    const APP: &str = "com.thothnotes.desktop";
    let home = std::env::var_os("HOME").map(PathBuf::from).filter(|h| h.is_absolute());
    let data = if cfg!(target_os = "macos") {
        home.map(|h| h.join("Library").join("Application Support"))
    } else if cfg!(windows) {
        // Roaming AppData, what Tauri's `app_data_dir` gives on Windows.
        std::env::var_os("APPDATA").map(PathBuf::from).filter(|d| d.is_absolute())
    } else {
        std::env::var_os("XDG_DATA_HOME").map(PathBuf::from).filter(|d| d.is_absolute()).or_else(|| home.map(|h| h.join(".local").join("share")))
    };
    data.map(|d| d.join(APP).join("mcp").join(SOCKET))
}

/// Whether the app listens at `socket` now: a connection opened and closed at once, which the app takes as no request.
pub fn running(socket: Option<&Path>) -> bool {
    socket.is_some_and(|s| connect(s).is_ok())
}

/// One tool call, relayed.
pub fn call(socket: Option<&Path>, app: Option<&str>, tool: &str, arguments: &Value) -> Result<Value, Failure> {
    let request = json!({ "v": 1, "app": app, "tool": tool, "arguments": arguments }).to_string();
    if request.len() >= MAX_REQUEST {
        return Err(Failure::coded(
            format!("The request exceeds Thoth's limit of {MAX_REQUEST} bytes, including JSON and the line ending"),
            Some("BAD_ARGUMENT"),
        ));
    }
    let socket = socket.ok_or_else(Failure::not_running)?;
    let answer = exchange(socket, &request)?;
    let answer: Value =
        serde_json::from_str(&answer).map_err(|_| Failure::new("Thoth sent an answer this thoth-mcp does not understand: install the same version of both"))?;
    match answer.get("ok").and_then(Value::as_bool) {
        Some(true) => answer.get("result").cloned().ok_or_else(|| Failure::new("Thoth sent an empty answer")),
        _ => {
            let error = answer.get("error");
            let message = error.and_then(|e| e.get("message")).and_then(Value::as_str).unwrap_or("Thoth could not answer");
            Err(Failure::coded(message, error.and_then(|e| e.get("code")).and_then(Value::as_str)))
        }
    }
}

/// Only a socket of this user, at this very path (not a link to one somewhere else).
#[cfg(unix)]
fn connect(socket: &Path) -> Result<std::os::unix::net::UnixStream, Failure> {
    use std::os::unix::fs::{FileTypeExt, MetadataExt};
    let meta = std::fs::symlink_metadata(socket).map_err(|_| Failure::not_running())?;
    if !meta.file_type().is_socket() || meta.uid() != rustix::process::geteuid().as_raw() {
        return Err(Failure::new(format!("{} is not Thoth's socket for this user", socket.display())));
    }
    std::os::unix::net::UnixStream::connect(socket).map_err(|_| Failure::not_running())
}

#[cfg(unix)]
fn exchange(socket: &Path, line: &str) -> Result<String, Failure> {
    use std::io::{BufReader, Write};
    use std::time::Duration;

    let mut stream = connect(socket)?;
    // The app may wait up to a minute for the user's Allow, then up to 15 s for its windows.
    let _ = stream.set_read_timeout(Some(Duration::from_secs(90)));
    let _ = stream.set_write_timeout(Some(Duration::from_secs(10)));
    stream.write_all(line.as_bytes()).and_then(|()| stream.write_all(b"\n")).map_err(|_| Failure::new(NOT_RUNNING))?;
    read_answer(BufReader::new(&stream))
}

/// Only this user's pipe (pipe.rs): another user's is refused, as a socket of another user is on Unix.
#[cfg(windows)]
fn connect(socket: &Path) -> Result<thoth_host::mcp::pipe::PipeStream, Failure> {
    use thoth_host::mcp::pipe::{self, ConnectError};
    pipe::connect(socket).map_err(|e| match e {
        ConnectError::NotRunning => Failure::not_running(),
        ConnectError::NotOurs => Failure::new(format!("The pipe for {} is not Thoth's for this user", socket.display())),
    })
}

#[cfg(windows)]
fn exchange(socket: &Path, line: &str) -> Result<String, Failure> {
    use std::io::{BufReader, Write};
    use std::time::{Duration, Instant};

    let stream = connect(socket)?;
    stream.set_deadline(Some(Instant::now() + Duration::from_secs(10)));
    let mut out = &stream;
    out.write_all(line.as_bytes()).and_then(|()| out.write_all(b"\n")).map_err(|_| Failure::new(NOT_RUNNING))?;
    // The app may wait up to a minute for the user's Allow, then up to 15 s for its windows.
    stream.set_deadline(Some(Instant::now() + Duration::from_secs(90)));
    read_answer(BufReader::new(&stream))
}

fn read_answer(input: impl BufRead) -> Result<String, Failure> {
    let mut answer = Vec::new();
    match input.take(MAX_RESPONSE as u64 + 2).read_until(b'\n', &mut answer) {
        Ok(0) => Err(Failure::new("Thoth closed the connection without answering")),
        Ok(_) => {
            if answer.last() == Some(&b'\n') {
                answer.pop();
            }
            if answer.len() > MAX_RESPONSE {
                return Err(Failure::new(format!("Thoth's answer exceeds the limit of {MAX_RESPONSE} bytes")));
            }
            String::from_utf8(answer).map_err(|_| Failure::new("Thoth's answer is not UTF-8 text"))
        }
        Err(e) if matches!(e.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) => {
            Err(Failure::new("Thoth did not answer in time: try again"))
        }
        Err(_) => Err(Failure::new("Thoth's answer could not be read")),
    }
}
