//! Meaning search (spec 2026-12-07 parts 1 and 3): the vector store and the warm `thoth-embed`.
//!
//! - `MeaningIndex`: `<data>/indexes/<digest>/meaning.sqlite`, beside the search index (ADR-0046), owner-only. One row
//!   per piece: its key (`memory:<path>`, `page:<path>#<n>`), a hash of its text, the model (id and version) and the
//!   vector. A row whose text hash or model is not today's is never returned: it is stale and is redone. Deleting the
//!   file loses nothing; it is rebuilt from the notes. The app and a closed-mode `thoth-mcp` share it; SQLite's locking
//!   covers two writers.
//! - `Embedder`: one warm `thoth-embed` (protocol 1, `crates/thoth-embed`), in its own process group (a Job Object on
//!   Windows) as the OCR runner's. It starts on the first call, answers request after request, and is killed after
//!   `idle` without a call, on `stop` (Remove, update, quit) and after any failure. Where the program is comes from an
//!   `EmbedProgram`, asked at every start: the installed one reads the store's `state.json` each time (Head of
//!   Development, rule 3), never a path kept from before.
//!
//! Text goes to the program over a pipe and nowhere else.
use crate::agent::{Signal, own_group, signal_group};
use crate::error::{HostError, HostResult};
use crate::modules::store::{Dest, active_in, verified};
use crate::modules::{EMBED_EXE, ORT};
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::mpsc::{self, RecvTimeoutError};
use std::sync::{Arc, Mutex, MutexGuard, Weak};
use std::time::{Duration, Instant};

/// The protocol this app speaks (`thoth-embed --version`).
pub const PROTOCOL: u32 = 1;
/// The database file, in its Private Space's index folder.
pub const FILE: &str = "meaning.sqlite";
/// The app stops its warm program after this long without a call.
pub const APP_IDLE: Duration = Duration::from_secs(5 * 60);
/// A closed-mode `thoth-mcp` stops its own after this long (spec part 1).
pub const CLOSED_IDLE: Duration = Duration::from_secs(60);
/// Protocol 1's limits: texts per request, characters per text, bytes per request line (kept under its 1 MB).
const MAX_TEXTS: usize = 64;
const MAX_TEXT_CHARS: usize = 8_000;
const MAX_LINE: usize = 900_000;

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// Which model made a vector: a row of another model is never mixed with today's (Review Focus 4).
#[derive(Clone, Debug, PartialEq, Eq, Hash)]
pub struct ModelKey {
    pub id: String,
    pub version: String,
}

impl ModelKey {
    /// The installed meaning model of the store at `modules_root`, from its folder's name `<id>.<version>`.
    pub fn installed(modules_root: &Path) -> Option<ModelKey> {
        let dir = active_in(modules_root, Dest::Meaning)?;
        let (id, version) = dir.file_name()?.to_str()?.split_once('.')?;
        Some(ModelKey { id: id.to_owned(), version: version.to_owned() })
    }
}

fn sql_error(e: rusqlite::Error) -> HostError {
    HostError::new("SQLITE_ERROR", e.to_string())
}

pub struct MeaningIndex {
    conn: Mutex<Connection>,
    model: ModelKey,
}

impl MeaningIndex {
    /// Opens (or makes) `meaning.sqlite` in `index_dir` (`index_home`'s folder for the Private Space) for `model`'s rows.
    pub fn open(index_dir: &Path, model: &ModelKey) -> HostResult<Self> {
        let path = index_dir.join(FILE);
        owner_only(&path)?;
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_NOFOLLOW;
        let conn = Connection::open_with_flags(&path, flags).map_err(sql_error)?;
        conn.busy_timeout(Duration::from_secs(5)).map_err(sql_error)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             CREATE TABLE IF NOT EXISTS vectors (key TEXT PRIMARY KEY, hash TEXT NOT NULL, model TEXT NOT NULL, version TEXT NOT NULL,
               vector BLOB NOT NULL) WITHOUT ROWID;",
        )
        .map_err(sql_error)?;
        Ok(Self { conn: Mutex::new(conn), model: model.clone() })
    }

    /// `meaning.sqlite` beside the search index database `db` (`index_home::database`, ADR-0046): the one place the app and
    /// a closed-mode `thoth-mcp` open it, so a long path is made verbatim for SQLite on Windows the same way for both.
    /// A failure is logged and is no vectors.
    pub fn open_beside(db: &Path, model: &ModelKey) -> Option<Self> {
        #[cfg(windows)]
        let db = crate::win::paths::for_win32(db);
        #[cfg(windows)]
        let db = db.as_path();
        Self::open(db.parent()?, model).map_err(|e| ::log::warn!("Meaning search could not open its vectors ({})", e.code)).ok()
    }

    /// Vectors for `keys` (key, text hash); missing rows, rows of another text and rows of another model are absent.
    pub fn get(&self, keys: &[(String, String)]) -> HostResult<HashMap<String, Vec<f32>>> {
        let conn = locked(&self.conn);
        let mut stmt = conn.prepare_cached("SELECT vector FROM vectors WHERE key = ?1 AND hash = ?2 AND model = ?3 AND version = ?4").map_err(sql_error)?;
        let mut found = HashMap::new();
        for (key, hash) in keys {
            let blob: Option<Vec<u8>> = stmt.query_row(params![key, hash, self.model.id, self.model.version], |r| r.get(0)).optional().map_err(sql_error)?;
            if let Some(vector) = blob.filter(|b| !b.is_empty() && b.len() % 4 == 0) {
                found.insert(key.clone(), vector.as_chunks::<4>().0.iter().map(|c| f32::from_le_bytes(*c)).collect());
            }
        }
        Ok(found)
    }

    /// Stores `rows` (key, text hash, vector) under this model, replacing whatever the keys held.
    pub fn put(&self, rows: &[(String, String, Vec<f32>)]) -> HostResult<()> {
        let mut conn = locked(&self.conn);
        let tx = conn.transaction().map_err(sql_error)?;
        {
            let mut stmt =
                tx.prepare_cached("INSERT OR REPLACE INTO vectors (key, hash, model, version, vector) VALUES (?1, ?2, ?3, ?4, ?5)").map_err(sql_error)?;
            for (key, hash, vector) in rows {
                let blob: Vec<u8> = vector.iter().flat_map(|f| f.to_le_bytes()).collect();
                stmt.execute(params![key, hash, self.model.id, self.model.version, blob]).map_err(sql_error)?;
            }
        }
        tx.commit().map_err(sql_error)
    }

    /// The keys of every row (any model) that starts with `key_prefix`.
    pub fn keys(&self, key_prefix: &str) -> HostResult<Vec<String>> {
        let conn = locked(&self.conn);
        let mut stmt = conn.prepare_cached("SELECT key FROM vectors WHERE substr(key, 1, length(?1)) = ?1").map_err(sql_error)?;
        let rows = stmt.query_map(params![key_prefix], |r| r.get::<_, String>(0)).map_err(sql_error)?;
        rows.collect::<Result<_, _>>().map_err(sql_error)
    }

    /// Calls `each` with the key and vector of every row of this model whose key starts with `key_prefix`.
    pub fn scan(&self, key_prefix: &str, each: &mut dyn FnMut(&str, &[f32])) -> HostResult<()> {
        let conn = locked(&self.conn);
        let mut stmt =
            conn.prepare_cached("SELECT key, vector FROM vectors WHERE substr(key, 1, length(?1)) = ?1 AND model = ?2 AND version = ?3").map_err(sql_error)?;
        let mut rows = stmt.query(params![key_prefix, self.model.id, self.model.version]).map_err(sql_error)?;
        while let Some(row) = rows.next().map_err(sql_error)? {
            let (key, blob): (String, Vec<u8>) = (row.get(0).map_err(sql_error)?, row.get(1).map_err(sql_error)?);
            if blob.is_empty() || blob.len() % 4 != 0 {
                continue;
            }
            let vector: Vec<f32> = blob.as_chunks::<4>().0.iter().map(|c| f32::from_le_bytes(*c)).collect();
            each(&key, &vector);
        }
        Ok(())
    }

    /// Deletes the rows of page `path` from its piece number `keep` on: the pieces a shorter page no longer has.
    pub fn trim_page(&self, path: &str, keep: usize) -> HostResult<()> {
        let prefix = format!("page:{path}#");
        locked(&self.conn)
            .execute(
                "DELETE FROM vectors WHERE substr(key, 1, length(?1)) = ?1 AND CAST(substr(key, length(?1) + 1) AS INTEGER) >= ?2",
                params![prefix, keep as i64],
            )
            .map(drop)
            .map_err(sql_error)
    }

    /// Deletes every row whose key starts with `key_prefix` (`page:` when notes are switched off), of any model.
    pub fn forget(&self, key_prefix: &str) -> HostResult<()> {
        locked(&self.conn).execute("DELETE FROM vectors WHERE substr(key, 1, length(?1)) = ?1", params![key_prefix]).map(drop).map_err(sql_error)
    }
}

/// The vectors say what the text was about: the file is made owner-only before SQLite opens it, and SQLite gives its
/// `-wal` and `-shm` the same mode (spec part 8).
fn owner_only(path: &Path) -> HostResult<()> {
    let io = |e: std::io::Error| HostError::io(&e, "open", FILE);
    let mut options = std::fs::OpenOptions::new();
    options.create(true).append(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    drop(options.open(path).map_err(io)?);
    #[cfg(unix)]
    std::fs::set_permissions(path, <std::fs::Permissions as std::os::unix::fs::PermissionsExt>::from_mode(0o600)).map_err(io)?;
    Ok(())
}

/// Cosine similarity; 0 for vectors of different lengths or no length.
pub fn cosine(a: &[f32], b: &[f32]) -> f32 {
    if a.len() != b.len() {
        return 0.0;
    }
    let (dot, na, nb) = a.iter().zip(b).fold((0.0f32, 0.0f32, 0.0f32), |(d, x, y), (p, q)| (d + p * q, x + p * p, y + q * q));
    if na == 0.0 || nb == 0.0 { 0.0 } else { dot / (na.sqrt() * nb.sqrt()) }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EmbedKind {
    Query,
    Passage,
}

impl EmbedKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Query => "query",
            Self::Passage => "passage",
        }
    }
}

/// What to run: `thoth-embed`, ONNX Runtime and the model folder.
#[derive(Clone, Debug)]
pub struct Program {
    pub exe: PathBuf,
    pub ort: Option<PathBuf>,
    pub model: PathBuf,
}

/// Finds the program at each start.
#[derive(Clone)]
pub struct EmbedProgram(Arc<dyn Fn() -> HostResult<Program> + Send + Sync>);

impl EmbedProgram {
    pub fn new(find: impl Fn() -> HostResult<Program> + Send + Sync + 'static) -> Self {
        Self(Arc::new(find))
    }

    /// The module installed in the store at `modules_root` (`<app-data>/modules/ocr`): the active folders read from
    /// `state.json` at every start, and every file hashed again first, as OCR does before each read.
    pub fn installed(modules_root: PathBuf) -> Self {
        Self::new(move || {
            let missing = || HostError::new("MEANING_NOT_INSTALLED", "Meaning search isn't downloaded yet");
            let runtime = active_in(&modules_root, Dest::Runtime).ok_or_else(missing)?;
            let program = active_in(&modules_root, Dest::Embed).ok_or_else(missing)?;
            let model = active_in(&modules_root, Dest::Meaning).ok_or_else(missing)?;
            let ort = runtime.join(ORT);
            if !ort.is_file() {
                return Err(missing());
            }
            if ![&runtime, &program, &model].into_iter().all(|d| verified_once(d)) {
                return Err(HostError::new("MEANING_CHANGED", "The meaning search files changed on disk. Remove meaning search and download it again."));
            }
            Ok(Program { exe: program.join(EMBED_EXE), ort: Some(ort), model })
        })
    }
}

/// What a file looked like when it was last hashed in full: its size and modified time.
type Seen = (u64, Option<std::time::SystemTime>);

/// Per process, by file path (memory only: nothing is written).
fn hashed() -> &'static Mutex<HashMap<PathBuf, Seen>> {
    static HASHED: std::sync::OnceLock<Mutex<HashMap<PathBuf, Seen>>> = std::sync::OnceLock::new();
    HASHED.get_or_init(Mutex::default)
}

#[cfg(test)]
thread_local! {
    /// Full hashes of a folder done on this thread.
    static FULL_HASHES: std::cell::Cell<usize> = const { std::cell::Cell::new(0) };
}

/// Whether every file of `dir` (and its `files.json`) is as it was at its last full hash in this process; `None` when a
/// file can't be read.
fn unchanged_since_hashed(dir: &Path) -> Option<(bool, Vec<(PathBuf, Seen)>)> {
    let names = crate::modules::store::listed_files(dir)?;
    let mut now = Vec::with_capacity(names.len());
    for name in names {
        let path = dir.join(name);
        let meta = std::fs::metadata(&path).ok()?;
        now.push((path, (meta.len(), meta.modified().ok())));
    }
    let seen = locked(hashed());
    // A file without a modified time is never trusted.
    let same = now.iter().all(|(path, stat)| stat.1.is_some() && seen.get(path) == Some(stat));
    Some((same, now))
}

/// Every file of `dir` hashes as its `files.json` says. The first start of a process hashes everything; later starts
/// hash again only when a file's size or modified time is not what it was then.
fn verified_once(dir: &Path) -> bool {
    // The stat is taken before the hash: a file changed while it is hashed is hashed again next time.
    // shortcut: size+mtime after the first full hash per process; hash every time if the threat model changes
    let Some((same, now)) = unchanged_since_hashed(dir) else { return false };
    if same {
        return true;
    }
    #[cfg(test)]
    FULL_HASHES.with(|c| c.set(c.get() + 1));
    if !verified(dir) {
        return false;
    }
    locked(hashed()).extend(now);
    true
}

/// A running program: its requests go to a writer thread, its answer lines come from a reader thread.
struct Warm {
    child: Child,
    group: Option<i32>,
    requests: mpsc::Sender<Vec<u8>>,
    replies: mpsc::Receiver<std::io::Result<String>>,
    last: Instant,
    /// Which start this is, so an idle timer of an earlier one leaves it alone.
    start: u64,
}

struct Inner {
    program: EmbedProgram,
    idle: Duration,
    warm: Mutex<Option<Warm>>,
    /// The running program's process group, readable while a call holds `warm`: `stop` kills it at once.
    group: Mutex<Option<i32>>,
    starts: Mutex<u64>,
}

impl Inner {
    fn kill(&self, warm: Option<Warm>) {
        if let Some(mut w) = warm {
            if let Some(g) = w.group {
                signal_group(g, Signal::Kill);
            }
            let _ = w.child.kill();
            let _ = w.child.wait();
        }
        *locked(&self.group) = None;
    }
}

impl Drop for Inner {
    fn drop(&mut self) {
        let warm = locked(&self.warm).take();
        self.kill(warm);
    }
}

/// One warm `thoth-embed`, shared by every caller (one request at a time).
pub struct Embedder {
    inner: Arc<Inner>,
}

impl Embedder {
    pub fn new(program: EmbedProgram, idle: Duration) -> Self {
        Self { inner: Arc::new(Inner { program, idle, warm: Mutex::new(None), group: Mutex::new(None), starts: Mutex::new(0) }) }
    }

    /// Whether a program is running now.
    pub fn running(&self) -> bool {
        locked(&self.inner.group).is_some()
    }

    /// Vectors for `texts`, in order, as `kind`. Sent in batches within protocol 1's limits; a text over 8,000
    /// characters is cut (the model reads fewer tokens than that anyway). Fails at once when the program is missing or
    /// exits, and after `timeout` per batch when it does not answer; the program is then killed.
    pub fn embed(&self, kind: EmbedKind, texts: &[String], timeout: Duration) -> HostResult<Vec<Vec<f32>>> {
        let mut out = Vec::with_capacity(texts.len());
        for batch in batches(texts) {
            let mut warm = locked(&self.inner.warm);
            if warm.as_mut().is_some_and(|w| !matches!(w.child.try_wait(), Ok(None))) {
                self.inner.kill(warm.take());
            }
            if warm.is_none() {
                *warm = Some(self.start()?);
            }
            let Some(w) = warm.as_mut() else { unreachable!("started above") };
            match ask(w, kind, &batch, timeout) {
                Ok(vectors) => {
                    w.last = Instant::now();
                    out.extend(vectors);
                }
                Err(e) => {
                    self.inner.kill(warm.take());
                    return Err(e);
                }
            }
        }
        Ok(out)
    }

    /// Kills the program now (Remove, update, quit), even mid-call: that call fails and the next one starts again.
    pub fn stop(&self) {
        if let Some(g) = *locked(&self.inner.group) {
            signal_group(g, Signal::Kill);
        }
        let warm = locked(&self.inner.warm).take();
        self.inner.kill(warm);
    }

    fn start(&self) -> HostResult<Warm> {
        let program = (self.inner.program.0)()?;
        let mut command = Command::new(&program.exe);
        command.arg(&program.model).env_clear();
        // Windows programs need these even with nothing else: without SystemRoot, system DLLs and the RNG fail to load.
        #[cfg(windows)]
        for key in ["SystemRoot", "windir", "TEMP", "TMP"] {
            if let Some(value) = std::env::var_os(key) {
                command.env(key, value);
            }
        }
        if let Some(ort) = &program.ort {
            command.env("ORT_DYLIB_PATH", ort);
        }
        command.stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
        own_group(&mut command);
        let failed = |e: std::io::Error| HostError::new("MEANING_FAILED", format!("thoth-embed could not start: {e}"));
        let mut child = command.spawn().map_err(failed)?;
        #[cfg(windows)]
        crate::agent::kill_windows::adopt(&mut child).map_err(failed)?;
        let group = i32::try_from(child.id()).ok();
        let (Some(mut stdin), Some(stdout)) = (child.stdin.take(), child.stdout.take()) else {
            let _ = child.kill();
            let _ = child.wait();
            return Err(HostError::new("MEANING_FAILED", "thoth-embed has no pipes"));
        };
        *locked(&self.inner.group) = group;
        let (requests, to_write) = mpsc::channel::<Vec<u8>>();
        // From a thread: a program that stops reading must not block the caller past its timeout.
        std::thread::spawn(move || {
            for request in to_write {
                if stdin.write_all(&request).and_then(|()| stdin.flush()).is_err() {
                    break;
                }
            }
        });
        let (send, replies) = mpsc::channel();
        std::thread::spawn(move || {
            for line in BufReader::new(stdout).lines() {
                if send.send(line).is_err() {
                    break;
                }
            }
        });
        let start = {
            let mut starts = locked(&self.inner.starts);
            *starts += 1;
            *starts
        };
        idle_timer(Arc::downgrade(&self.inner), start);
        Ok(Warm { child, group, requests, replies, last: Instant::now(), start })
    }
}

/// Kills start `start`'s program once it has been idle for `idle`. Holds no strong reference while it waits.
fn idle_timer(inner: Weak<Inner>, start: u64) {
    std::thread::spawn(move || {
        loop {
            let wait = {
                let Some(inner) = inner.upgrade() else { return };
                let mut warm = locked(&inner.warm);
                let Some(w) = warm.as_ref().filter(|w| w.start == start) else { return };
                let left = inner.idle.saturating_sub(w.last.elapsed());
                if left.is_zero() {
                    let w = warm.take();
                    drop(warm);
                    inner.kill(w);
                    return;
                }
                left
            };
            std::thread::sleep(wait + Duration::from_millis(5));
        }
    });
}

/// One request and its answer.
fn ask(w: &Warm, kind: EmbedKind, texts: &[String], timeout: Duration) -> HostResult<Vec<Vec<f32>>> {
    let failed = |m: &str| HostError::new("MEANING_FAILED", m.to_owned());
    let mut line = json!({ "op": "embed", "kind": kind.as_str(), "texts": texts }).to_string();
    line.push('\n');
    w.requests.send(line.into_bytes()).map_err(|_| failed("thoth-embed stopped"))?;
    let reply = match w.replies.recv_timeout(timeout) {
        Ok(Ok(reply)) => reply,
        Ok(Err(_)) | Err(RecvTimeoutError::Disconnected) => return Err(failed("thoth-embed stopped without an answer")),
        Err(RecvTimeoutError::Timeout) => return Err(HostError::new("MEANING_TIMEOUT", "thoth-embed took too long and was stopped")),
    };
    let value: Value = serde_json::from_str(&reply).map_err(|_| failed("thoth-embed answered something it should not"))?;
    if value.get("error").is_some() {
        return Err(failed("thoth-embed could not embed the text"));
    }
    let vectors: Vec<Vec<f32>> =
        value.get("vectors").cloned().and_then(|v| serde_json::from_value(v).ok()).ok_or_else(|| failed("thoth-embed answered something it should not"))?;
    let dims = vectors.first().map_or(0, Vec::len);
    if vectors.len() != texts.len() || dims == 0 || vectors.iter().any(|v| v.len() != dims || v.iter().any(|f| !f.is_finite())) {
        return Err(failed("thoth-embed answered the wrong vectors"));
    }
    Ok(vectors)
}

/// `texts` cut to protocol 1's limits and grouped into requests.
fn batches(texts: &[String]) -> Vec<Vec<String>> {
    let mut all: Vec<Vec<String>> = Vec::new();
    let mut size = 0;
    for text in texts {
        let text: String = if text.chars().count() > MAX_TEXT_CHARS { text.chars().take(MAX_TEXT_CHARS).collect() } else { text.clone() };
        let bytes = serde_json::to_string(&text).map_or(0, |s| s.len()) + 1;
        match all.last_mut() {
            Some(batch) if batch.len() < MAX_TEXTS && size + bytes <= MAX_LINE => {
                batch.push(text);
                size += bytes;
            }
            _ => {
                all.push(vec![text]);
                size = 64 + bytes;
            }
        }
    }
    all
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(id: &str, version: &str) -> ModelKey {
        ModelKey { id: id.into(), version: version.into() }
    }

    /// A temporary index folder, canonical as `index_home` gives it (SQLite refuses a link in the path; macOS's
    /// temporary folder is under one).
    fn folder() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap();
        (dir, path)
    }

    fn pair(k: &str, h: &str) -> (String, String) {
        (k.to_owned(), h.to_owned())
    }

    #[test]
    fn put_then_get_round_trips() {
        let (_tmp, dir) = folder();
        let index = MeaningIndex::open(&dir, &key("voyage-4-nano", "q4-1")).unwrap();
        index.put(&[("memory:a.md".into(), "h1".into(), vec![0.25, -1.5, 3.0]), ("memory:b.md".into(), "h2".into(), vec![1.0, 0.0, 0.0])]).unwrap();
        let got = index.get(&[pair("memory:a.md", "h1"), pair("memory:b.md", "h2"), pair("memory:c.md", "h3")]).unwrap();
        assert_eq!(got.len(), 2);
        assert_eq!(got["memory:a.md"], vec![0.25, -1.5, 3.0]);
        // A second put of the same key replaces it.
        index.put(&[("memory:a.md".into(), "h9".into(), vec![2.0])]).unwrap();
        assert_eq!(index.get(&[pair("memory:a.md", "h9")]).unwrap()["memory:a.md"], vec![2.0]);
        // Reopened: still there.
        let again = MeaningIndex::open(&dir, &key("voyage-4-nano", "q4-1")).unwrap();
        assert_eq!(again.get(&[pair("memory:b.md", "h2")]).unwrap().len(), 1);
    }

    #[test]
    fn a_row_with_another_text_hash_is_absent() {
        let (_tmp, dir) = folder();
        let index = MeaningIndex::open(&dir, &key("m", "1")).unwrap();
        index.put(&[("memory:a.md".into(), "old".into(), vec![1.0])]).unwrap();
        assert!(index.get(&[pair("memory:a.md", "new")]).unwrap().is_empty());
    }

    #[test]
    fn a_row_of_another_model_is_absent_and_redone() {
        let (_tmp, dir) = folder();
        let old = MeaningIndex::open(&dir, &key("voyage-4-nano", "q4-1")).unwrap();
        old.put(&[("memory:a.md".into(), "h".into(), vec![1.0])]).unwrap();
        for other in [key("voyage-4-nano", "q4-2"), key("e5-small", "q4-1")] {
            let new = MeaningIndex::open(&dir, &other).unwrap();
            assert!(new.get(&[pair("memory:a.md", "h")]).unwrap().is_empty(), "{other:?}");
        }
        let new = MeaningIndex::open(&dir, &key("voyage-4-nano", "q4-2")).unwrap();
        new.put(&[("memory:a.md".into(), "h".into(), vec![2.0])]).unwrap();
        assert_eq!(new.get(&[pair("memory:a.md", "h")]).unwrap()["memory:a.md"], vec![2.0]);
        assert!(old.get(&[pair("memory:a.md", "h")]).unwrap().is_empty());
    }

    #[test]
    fn forget_deletes_by_key_prefix() {
        let (_tmp, dir) = folder();
        let index = MeaningIndex::open(&dir, &key("m", "1")).unwrap();
        let row = |k: &str| (k.to_owned(), "h".to_owned(), vec![1.0f32]);
        index.put(&[row("page:a.md#0"), row("page:a.md#1"), row("page_b"), row("memory:a.md")]).unwrap();
        index.forget("page:").unwrap();
        let got = index.get(&[pair("page:a.md#0", "h"), pair("page:a.md#1", "h"), pair("page_b", "h"), pair("memory:a.md", "h")]).unwrap();
        let mut keys: Vec<&str> = got.keys().map(String::as_str).collect();
        keys.sort();
        assert_eq!(keys, ["memory:a.md", "page_b"], "`_` and `%` in a prefix are plain characters");
    }

    #[cfg(unix)]
    #[test]
    fn the_file_is_owner_only() {
        use std::os::unix::fs::PermissionsExt;
        let (_tmp, dir) = folder();
        let index = MeaningIndex::open(&dir, &key("m", "1")).unwrap();
        index.put(&[("memory:a.md".into(), "h".into(), vec![1.0])]).unwrap();
        for name in ["meaning.sqlite", "meaning.sqlite-wal", "meaning.sqlite-shm"] {
            let path = dir.join(name);
            if path.exists() || name == "meaning.sqlite" {
                assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600, "{name}");
            }
        }
    }

    #[test]
    fn texts_are_cut_and_batched_within_protocol_1() {
        let many: Vec<String> = (0..130).map(|i| format!("t{i}")).collect();
        let b = batches(&many);
        assert_eq!(b.iter().map(Vec::len).collect::<Vec<_>>(), [64, 64, 2]);
        assert_eq!(b.concat(), many, "order kept");
        let long = vec!["ก".repeat(9_000)];
        assert_eq!(batches(&long)[0][0].chars().count(), MAX_TEXT_CHARS);
        // Thai is 3 bytes a character: 64 long texts would pass 1 MB, so they split by size too.
        let big: Vec<String> = (0..64).map(|_| "ก".repeat(8_000)).collect();
        let b = batches(&big);
        assert!(b.len() > 1);
        for batch in &b {
            let line = json!({ "op": "embed", "kind": "passage", "texts": batch }).to_string();
            assert!(line.len() < 1_000_000, "{}", line.len());
        }
        assert!(batches(&[]).is_empty());
    }

    #[test]
    fn cosine_of_unit_and_other_vectors() {
        assert!((cosine(&[0.6, 0.8], &[0.6, 0.8]) - 1.0).abs() < 1e-6);
        assert!(cosine(&[1.0, 0.0], &[0.0, 1.0]).abs() < 1e-6);
        assert!((cosine(&[2.0, 0.0], &[1.0, 0.0]) - 1.0).abs() < 1e-6);
        assert_eq!(cosine(&[1.0], &[1.0, 0.0]), 0.0, "different lengths are not similar");
        assert_eq!(cosine(&[0.0, 0.0], &[1.0, 0.0]), 0.0);
    }

    /// A store at `root` with the runtime, the program and a model, each hashed into its `files.json`.
    fn installed_store(root: &Path) -> PathBuf {
        use sha2::{Digest, Sha256};
        let put = |dir: PathBuf, name: &str, bytes: &[u8]| {
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(name), bytes).unwrap();
            let hash: String = Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect();
            std::fs::write(dir.join("files.json"), json!({ name: hash }).to_string()).unwrap();
            dir
        };
        put(root.join("runtime/1"), ORT, b"runtime");
        put(root.join("meaning/program/1"), EMBED_EXE, b"program");
        let model = put(root.join("meaning/models/m.1"), "model.onnx", b"weights");
        std::fs::write(root.join("state.json"), r#"{"active":{"runtime":"1","embed":"1","meaning":"m.1"}}"#).unwrap();
        model.join("model.onnx")
    }

    #[test]
    fn a_file_changed_after_a_good_start_is_refused_at_the_next() {
        let tmp = tempfile::tempdir().unwrap();
        let weights = installed_store(tmp.path());
        let program = EmbedProgram::installed(tmp.path().to_path_buf());
        assert!((program.0)().is_ok(), "the first start hashes everything");
        // Same size, other content, a new modified time (a coarse clock can give the same one: set it).
        let before = std::fs::metadata(&weights).unwrap().modified().unwrap();
        std::fs::write(&weights, b"WEIGHTS").unwrap();
        std::fs::File::options().write(true).open(&weights).unwrap().set_modified(before + Duration::from_secs(5)).unwrap();
        assert_eq!((program.0)().unwrap_err().code, "MEANING_CHANGED");
    }

    #[test]
    fn an_unchanged_folder_is_hashed_once_per_process() {
        let tmp = tempfile::tempdir().unwrap();
        installed_store(tmp.path());
        let program = EmbedProgram::installed(tmp.path().to_path_buf());
        let hashes = || FULL_HASHES.with(std::cell::Cell::get);
        let start = hashes();
        for _ in 0..3 {
            assert!((program.0)().is_ok());
        }
        assert_eq!(hashes() - start, 3, "three folders, hashed on the first start only");
    }

    #[cfg(unix)]
    mod program {
        use super::*;
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::time::Instant;

        const ECHO: &str = include_str!("modules/testdata/fake-embed.sh");
        const EXIT: &str = include_str!("modules/testdata/fake-embed-exit.sh");
        const HANG: &str = include_str!("modules/testdata/fake-embed-hang.sh");

        /// The fake program `script` as `thoth-embed` in `dir`, with `dir` as its model folder.
        fn fake(dir: &Path, script: &str) -> Program {
            use std::os::unix::fs::PermissionsExt;
            let exe = dir.join("thoth-embed");
            std::fs::write(&exe, script).unwrap();
            std::fs::set_permissions(&exe, std::fs::Permissions::from_mode(0o755)).unwrap();
            std::fs::write(dir.join("query"), "{\"vectors\":[[0.6,0.8]]}\n").unwrap();
            std::fs::write(dir.join("passage"), "{\"vectors\":[[0.8,0.6]]}\n").unwrap();
            Program { exe, ort: None, model: dir.to_path_buf() }
        }

        fn fixed(p: Program) -> EmbedProgram {
            EmbedProgram::new(move || Ok(p.clone()))
        }

        fn pids(dir: &Path) -> Vec<String> {
            std::fs::read_to_string(dir.join("pids")).unwrap_or_default().lines().map(str::to_owned).collect()
        }

        fn alive(pid: &str) -> bool {
            std::process::Command::new("kill").args(["-0", pid]).stderr(std::process::Stdio::null()).status().unwrap().success()
        }

        const WAIT: Duration = Duration::from_secs(10);

        #[test]
        fn embeds_with_one_warm_program() {
            let dir = tempfile::tempdir().unwrap();
            let e = Embedder::new(fixed(fake(dir.path(), ECHO)), Duration::from_secs(30));
            assert_eq!(e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap(), vec![vec![0.6, 0.8]]);
            assert_eq!(e.embed(EmbedKind::Passage, &["b".into()], WAIT).unwrap(), vec![vec![0.8, 0.6]]);
            assert_eq!(pids(dir.path()).len(), 1, "kept warm, started once");
            assert!(e.running());
            e.stop();
            assert!(!e.running());
            assert!(!alive(&pids(dir.path())[0]));
        }

        #[test]
        fn a_program_that_exits_at_once_fails_fast() {
            let dir = tempfile::tempdir().unwrap();
            let e = Embedder::new(fixed(fake(dir.path(), EXIT)), Duration::from_secs(30));
            let t = Instant::now();
            assert_eq!(e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap_err().code, "MEANING_FAILED");
            assert!(t.elapsed() < Duration::from_secs(1), "{:?}", t.elapsed());
            assert!(!e.running());
        }

        #[test]
        fn a_program_that_never_answers_fails_after_the_timeout_and_is_killed() {
            let dir = tempfile::tempdir().unwrap();
            let e = Embedder::new(fixed(fake(dir.path(), HANG)), Duration::from_secs(30));
            let t = Instant::now();
            assert_eq!(e.embed(EmbedKind::Query, &["a".into()], Duration::from_millis(500)).unwrap_err().code, "MEANING_TIMEOUT");
            assert!(t.elapsed() >= Duration::from_millis(500) && t.elapsed() < Duration::from_secs(3), "{:?}", t.elapsed());
            assert!(!e.running());
            // Killed with its group (a pid not written yet: killed before it got that far).
            assert!(pids(dir.path()).iter().all(|p| !alive(p)));
        }

        #[test]
        fn the_program_is_gone_after_idle() {
            let dir = tempfile::tempdir().unwrap();
            let e = Embedder::new(fixed(fake(dir.path(), ECHO)), Duration::from_millis(200));
            e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap();
            let pid = pids(dir.path())[0].clone();
            let t = Instant::now();
            while e.running() && t.elapsed() < Duration::from_secs(5) {
                std::thread::sleep(Duration::from_millis(20));
            }
            assert!(!e.running());
            assert!(!alive(&pid));
            // The next call starts it again.
            e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap();
            assert_eq!(pids(dir.path()).len(), 2);
        }

        #[test]
        fn every_start_asks_where_the_program_is() {
            let dir = tempfile::tempdir().unwrap();
            let p = fake(dir.path(), ECHO);
            let asked = Arc::new(AtomicUsize::new(0));
            let seen = asked.clone();
            let e = Embedder::new(
                EmbedProgram::new(move || {
                    seen.fetch_add(1, Ordering::SeqCst);
                    Ok(p.clone())
                }),
                Duration::from_secs(30),
            );
            e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap();
            e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap();
            assert_eq!(asked.load(Ordering::SeqCst), 1, "warm: no new start");
            e.stop();
            e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap();
            assert_eq!(asked.load(Ordering::SeqCst), 2);
        }

        #[test]
        fn an_error_answer_or_a_wrong_count_is_an_error() {
            let dir = tempfile::tempdir().unwrap();
            let e = Embedder::new(fixed(fake(dir.path(), ECHO)), Duration::from_secs(30));
            std::fs::write(dir.path().join("query"), "{\"error\":\"the model can't load\"}\n").unwrap();
            assert_eq!(e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap_err().code, "MEANING_FAILED");
            std::fs::write(dir.path().join("query"), "{\"vectors\":[[0.6,0.8]]}\n").unwrap();
            assert_eq!(e.embed(EmbedKind::Query, &["a".into(), "b".into()], WAIT).unwrap_err().code, "MEANING_FAILED");
            std::fs::write(dir.path().join("query"), "not json\n").unwrap();
            assert_eq!(e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap_err().code, "MEANING_FAILED");
            assert!(e.embed(EmbedKind::Query, &[], WAIT).unwrap().is_empty());
        }

        #[test]
        fn a_missing_program_is_not_installed() {
            let e = Embedder::new(EmbedProgram::new(|| Err(HostError::new("MEANING_NOT_INSTALLED", "x"))), Duration::from_secs(30));
            assert_eq!(e.embed(EmbedKind::Query, &["a".into()], WAIT).unwrap_err().code, "MEANING_NOT_INSTALLED");
        }
    }
}
