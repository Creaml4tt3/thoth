//! Meaning search in `recall` (spec 2026-12-07 parts 4 and 5), shared by the app (`meaning.similar`, for
//! `memory-recall.ts`) and the closed path (`mcp/closed.rs`), so both place a memory from the same text and share one
//! `meaning.sqlite`.
//!
//! - `memory_text`: what is embedded for a memory, exactly as the spike embedded it (`memory_text` in
//!   `tests/memory-bench/meaning/embed.py`): the title, asks, tags and topic lines of the frontmatter, then the body.
//! - `Searcher::similar`: the query's similarity to each memory. A memory without a row (new, changed, or written
//!   while Thoth was closed) is embedded on the spot, at most `MAX_FILL` per recall; the rest are left to words and
//!   counted. Any failure (no module, a program that exits or hangs, a broken database) is no meaning, never an error,
//!   and meaning stays off for `cool_down` so a broken program does not slow every recall.
//! - `fuse` and `closest`: `memory-meaning.ts`'s, for the closed path's merge.
use crate::error::HostResult;
use crate::meaning::{EmbedKind, Embedder, MeaningIndex, ModelKey, cosine};
use crate::modules::catalog::{MeaningEntry, MeaningList};
use crate::modules::store::{Dest, active_in};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard};
use std::time::{Duration, Instant};

/// The most memories a recall embeds on the spot (spec part 4); the rest are ranked by words and counted.
pub const MAX_FILL: usize = 20;
/// The model's own settings, written into the installed model's folder when it is switched in, so a closed-mode
/// `thoth-mcp` (which never reads the signed list) uses the same thresholds as the app.
pub const THRESHOLDS_FILE: &str = "thresholds.json";
/// Memories embedded per request by the background fill.
const FILL_BATCH: usize = 8;

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

/// `MeaningOptions`' numbers: below `floor` meaning finds nothing; a meaning-only find below `sure` is a weak match.
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
pub struct Thresholds {
    pub floor: f64,
    pub sure: f64,
    pub k: f64,
}

/// An `f32` as the double its shortest decimal names: what a JSON reader (the app's TypeScript) gets for it, so the app
/// and the closed path compare the very same numbers.
pub fn widen(x: f32) -> f64 {
    x.to_string().parse().unwrap_or(f64::from(x))
}

impl Thresholds {
    pub fn of(entry: &MeaningEntry) -> Self {
        Self { floor: widen(entry.floor), sure: widen(entry.sure), k: f64::from(entry.k) }
    }

    fn sensible(&self) -> bool {
        (-1.0..=1.0).contains(&self.floor) && self.floor <= self.sure && self.sure <= 1.0 && self.k >= 1.0
    }
}

/// The installed meaning model of the store at `modules_root` and its thresholds: from its folder's `thresholds.json`,
/// else from `list`'s entry for that id and version. `None`: not installed, or nothing says how to use it.
pub fn installed(modules_root: &Path, list: &MeaningList) -> Option<(ModelKey, Thresholds)> {
    let key = ModelKey::installed(modules_root)?;
    let dir = active_in(modules_root, Dest::Meaning)?;
    let written = std::fs::read(dir.join(THRESHOLDS_FILE)).ok().and_then(|b| serde_json::from_slice::<Thresholds>(&b).ok()).filter(Thresholds::sensible);
    let thresholds = written.or_else(|| list.models.iter().rfind(|m| m.id == key.id && m.version == key.version).map(Thresholds::of))?;
    Some((key, thresholds))
}

/// The app's view: the signed list's entry for the installed id and version wins. When the folder's `thresholds.json`
/// differs from that entry, or is missing, it is rewritten from the entry, so a closed-mode `thoth-mcp` (which reads
/// the file first) follows the app. No entry for it in the list: as `installed`.
pub fn installed_for_app(modules_root: &Path, list: &MeaningList) -> Option<(ModelKey, Thresholds)> {
    let Some(entry) = ModelKey::installed(modules_root).and_then(|k| list.models.iter().rfind(|m| m.id == k.id && m.version == k.version)) else {
        return installed(modules_root, list);
    };
    let key = ModelKey::installed(modules_root)?;
    let dir = active_in(modules_root, Dest::Meaning)?;
    let wanted = Thresholds::of(entry);
    let written = std::fs::read(dir.join(THRESHOLDS_FILE)).ok().and_then(|b| serde_json::from_slice::<Thresholds>(&b).ok());
    if written != Some(wanted) {
        let _ = write_thresholds(&dir, entry);
    }
    Some((key, wanted))
}

/// Records `entry`'s thresholds in its installed folder `dir`.
pub fn write_thresholds(dir: &Path, entry: &MeaningEntry) -> std::io::Result<()> {
    std::fs::write(dir.join(THRESHOLDS_FILE), serde_json::to_vec(&Thresholds::of(entry)).unwrap_or_default())
}

/// Python's `str.isspace`, which `strip()` and the spike's `\s` use.
fn py_space(c: char) -> bool {
    c.is_whitespace() || ('\u{1c}'..='\u{1f}').contains(&c)
}

fn py_strip(s: &str) -> &str {
    s.trim_matches(py_space)
}

/// What is embedded for a memory file's `source` (spec part 4), character for character as the spike's `memory_text`:
/// without frontmatter, the whole text stripped; with it, each `title`, `asks`, `tags` and `topic` line's value as
/// written (quotes at its ends dropped), then the body, one per line.
pub fn memory_text(source: &str) -> String {
    // re.match(r"---\n(.*?)\n---\n?(.*)", source, re.S)
    let Some((front, body)) = source.strip_prefix("---\n").and_then(|rest| rest.find("\n---").map(|end| (&rest[..end], &rest[end + 4..]))) else {
        return py_strip(source).to_owned();
    };
    let body = body.strip_prefix('\n').unwrap_or(body);
    // re.findall(r"^(title|asks|tags|topic):\s*(.*)$", front, re.M): `\s*` may run past the end of the line.
    let mut keep: Vec<&str> = Vec::new();
    // `at` is always the start of a line.
    let mut at = 0;
    loop {
        let mut next = at;
        if let Some(after) = ["title:", "asks:", "tags:", "topic:"].iter().find_map(|k| front[at..].strip_prefix(k)) {
            let start = front.len() - after.trim_start_matches(py_space).len();
            let end = front[start..].find('\n').map_or(front.len(), |i| start + i);
            keep.push(py_strip(&front[start..end]).trim_matches('"'));
            // The match ends here; the next one starts on a later line.
            next = end;
        }
        match front[next..].find('\n') {
            Some(i) => at = next + i + 1,
            None => break,
        }
    }
    keep.push(py_strip(body));
    keep.join("\n")
}

/// A memory's row key in `meaning.sqlite`.
pub fn row_key(path: &str) -> String {
    format!("memory:{path}")
}

/// The hash a row is stored under: the SHA-256 of the embedded text.
pub fn text_hash(text: &str) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(text.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

/// What turns text into vectors: the warm `thoth-embed` (`Embedder`), or a test's stand-in.
pub trait Embed: Send + Sync {
    fn embed(&self, kind: EmbedKind, texts: &[String], timeout: Duration) -> HostResult<Vec<Vec<f32>>>;
}

impl Embed for Embedder {
    fn embed(&self, kind: EmbedKind, texts: &[String], timeout: Duration) -> HostResult<Vec<Vec<f32>>> {
        Embedder::embed(self, kind, texts, timeout)
    }
}

/// The query's similarity to each memory that has a vector, in the order asked, and how many were left to words.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Similar {
    pub sims: Vec<(String, f64)>,
    pub not_yet: usize,
}

/// What `fill_rows` did: rows stored, rows it had to do, and the code of the failure that stopped it (none: it did not fail).
pub struct Filled {
    pub stored: usize,
    pub total: usize,
    pub failed: Option<&'static str>,
}

pub struct Searcher {
    failed: Mutex<Option<Instant>>,
    /// The query's vector, the program's start and model load included.
    pub query_time: Duration,
    /// The memories embedded on the spot (at most `MAX_FILL`, one request).
    pub passage_time: Duration,
    /// How long meaning stays off after a failure.
    pub cool_down: Duration,
}

impl Default for Searcher {
    fn default() -> Self {
        Self::new(Duration::from_secs(5), Duration::from_secs(30), Duration::from_secs(60))
    }
}

impl Searcher {
    pub fn new(query_time: Duration, passage_time: Duration, cool_down: Duration) -> Self {
        Self { failed: Mutex::new(None), query_time, passage_time, cool_down }
    }

    fn cooling(&self) -> bool {
        locked(&self.failed).is_some_and(|at| at.elapsed() < self.cool_down)
    }

    fn fail(&self, code: &str) {
        // The code only: a message may name a path.
        log::warn!("Meaning search is off for now; recall uses words ({code})");
        *locked(&self.failed) = Some(Instant::now());
    }

    /// The similarity of `query` to each of `memories` (path, `memory_text`), embedding up to `MAX_FILL` missing rows on
    /// the spot. `None`: no meaning this time (the caller ranks by words, as Phase 1).
    pub fn similar(&self, embed: &dyn Embed, index: &MeaningIndex, query: &str, memories: &[(&str, &str)]) -> Option<Similar> {
        if self.cooling() {
            return None;
        }
        let keys: Vec<(String, String)> = memories.iter().map(|(path, text)| (row_key(path), text_hash(text))).collect();
        let mut rows = match index.get(&keys) {
            Ok(rows) => rows,
            Err(e) => {
                self.fail(e.code);
                return None;
            }
        };
        let q = match embed.embed(EmbedKind::Query, &[query.to_owned()], self.query_time) {
            Ok(mut v) if v.len() == 1 => v.remove(0),
            Ok(_) => {
                self.fail("MEANING_FAILED");
                return None;
            }
            Err(e) => {
                self.fail(e.code);
                return None;
            }
        };
        let missing: Vec<usize> = (0..memories.len()).filter(|&i| !rows.contains_key(&keys[i].0)).collect();
        let now: Vec<usize> = missing.iter().copied().take(MAX_FILL).collect();
        let mut not_yet = missing.len();
        if !now.is_empty() {
            let texts: Vec<String> = now.iter().map(|&i| memories[i].1.to_owned()).collect();
            match embed.embed(EmbedKind::Passage, &texts, self.passage_time) {
                Ok(vectors) if vectors.len() == now.len() => {
                    let put: Vec<(String, String, Vec<f32>)> = now.iter().zip(vectors).map(|(&i, v)| (keys[i].0.clone(), keys[i].1.clone(), v)).collect();
                    // Not stored is only slower next time: the vectors still count now.
                    if let Err(e) = index.put(&put) {
                        log::warn!("Meaning search could not store vectors ({})", e.code);
                    }
                    not_yet -= put.len();
                    rows.extend(put.into_iter().map(|(k, _, v)| (k, v)));
                }
                // The query's vector stands; the memories without one are left to words.
                Ok(_) => self.fail("MEANING_FAILED"),
                Err(e) => self.fail(e.code),
            }
        }
        let sims = memories.iter().zip(&keys).filter_map(|((path, _), (key, _))| rows.get(key).map(|v| ((*path).to_owned(), widen(cosine(&q, v))))).collect();
        Some(Similar { sims, not_yet })
    }

    /// The query's vector, or `None` (no meaning this time) when meaning is cooling down or fails.
    pub fn query(&self, embed: &dyn Embed, text: &str) -> Option<Vec<f32>> {
        if self.cooling() {
            return None;
        }
        match embed.embed(EmbedKind::Query, &[text.to_owned()], self.query_time) {
            Ok(mut v) if v.len() == 1 => Some(v.remove(0)),
            Ok(_) => {
                self.fail("MEANING_FAILED");
                None
            }
            Err(e) => {
                self.fail(e.code);
                None
            }
        }
    }

    /// Embeds the `rows` (key, text) that have no vector for their text yet, in batches, reporting (done, total) as each
    /// batch is stored; stops when `cancel` is set and at the first failure, which the answer names by its code.
    pub fn fill_rows(
        &self,
        embed: &dyn Embed,
        index: &MeaningIndex,
        rows: &[(String, String)],
        cancel: &AtomicBool,
        progress: &mut dyn FnMut(usize, usize),
    ) -> Filled {
        let mut out = Filled { stored: 0, total: 0, failed: None };
        if self.cooling() {
            return out;
        }
        let keys: Vec<(String, String)> = rows.iter().map(|(key, text)| (key.clone(), text_hash(text))).collect();
        let have = match index.get(&keys) {
            Ok(have) => have,
            Err(e) => {
                out.failed = Some(e.code);
                return out;
            }
        };
        let missing: Vec<usize> = (0..rows.len()).filter(|&i| !have.contains_key(&keys[i].0)).collect();
        out.total = missing.len();
        for batch in missing.chunks(FILL_BATCH) {
            if cancel.load(Ordering::SeqCst) {
                break;
            }
            let texts: Vec<String> = batch.iter().map(|&i| rows[i].1.clone()).collect();
            match embed.embed(EmbedKind::Passage, &texts, self.passage_time) {
                Ok(vectors) if vectors.len() == batch.len() => {
                    let put: Vec<(String, String, Vec<f32>)> = batch.iter().zip(vectors).map(|(&i, v)| (keys[i].0.clone(), keys[i].1.clone(), v)).collect();
                    if let Err(e) = index.put(&put) {
                        out.failed = Some(e.code);
                        break;
                    }
                    out.stored += put.len();
                    progress(out.stored, out.total);
                }
                Ok(_) => {
                    self.fail("MEANING_FAILED");
                    out.failed = Some("MEANING_FAILED");
                    break;
                }
                Err(e) => {
                    self.fail(e.code);
                    out.failed = Some(e.code);
                    break;
                }
            }
        }
        out
    }

    /// Embeds every memory of `memories` without a row (the app's background fill). Stops at the first failure.
    /// Returns how many were stored.
    pub fn fill(&self, embed: &dyn Embed, index: &MeaningIndex, memories: &[(&str, &str)]) -> usize {
        if self.cooling() {
            return 0;
        }
        let keys: Vec<(String, String)> = memories.iter().map(|(path, text)| (row_key(path), text_hash(text))).collect();
        let Ok(rows) = index.get(&keys) else { return 0 };
        let missing: Vec<usize> = (0..memories.len()).filter(|&i| !rows.contains_key(&keys[i].0)).collect();
        let mut stored = 0;
        for batch in missing.chunks(FILL_BATCH) {
            let texts: Vec<String> = batch.iter().map(|&i| memories[i].1.to_owned()).collect();
            match embed.embed(EmbedKind::Passage, &texts, self.passage_time) {
                Ok(vectors) if vectors.len() == batch.len() => {
                    let put: Vec<(String, String, Vec<f32>)> = batch.iter().zip(vectors).map(|(&i, v)| (keys[i].0.clone(), keys[i].1.clone(), v)).collect();
                    if index.put(&put).is_err() {
                        return stored;
                    }
                    stored += put.len();
                }
                Ok(_) => {
                    self.fail("MEANING_FAILED");
                    return stored;
                }
                Err(e) => {
                    self.fail(e.code);
                    return stored;
                }
            }
        }
        stored
    }
}

/// `fuse` in memory-meaning.ts: two best-first lists merged by reciprocal rank fusion, each place adding
/// 1 / (k + rank); ties keep the first appearance, word list first.
pub fn fuse(word: &[String], meaning: &[String], k: f64) -> Vec<String> {
    let mut score: HashMap<&str, f64> = HashMap::new();
    for list in [word, meaning] {
        for (i, key) in list.iter().enumerate() {
            *score.entry(key.as_str()).or_default() += 1.0 / (k + i as f64 + 1.0);
        }
    }
    let mut first: Vec<&String> = Vec::new();
    for key in word.iter().chain(meaning) {
        if !first.contains(&key) {
            first.push(key);
        }
    }
    first.sort_by(|a, b| score[b.as_str()].total_cmp(&score[a.as_str()]));
    first.into_iter().cloned().collect()
}

/// `closest` in memory-meaning.ts: the memories at or above `floor`, closest first (ties in the order given).
pub fn closest(sims: &[(String, f64)], floor: f64) -> Vec<(String, f64)> {
    let mut found: Vec<(String, f64)> = sims.iter().filter(|(_, s)| *s >= floor).cloned().collect();
    found.sort_by(|a, b| b.1.total_cmp(&a.1));
    found
}

/// A meaning module installed as the app installs it, with a shell script for thoth-embed (tests only).
#[cfg(all(test, unix))]
pub(crate) mod fake {
    use serde_json::{Value, json};
    use std::path::{Path, PathBuf};

    /// Vectors by a word, for every text of a request: [1, 0] for a text with "font" or "typeface" in it, else [0, 1].
    /// Assumes the texts hold no `","` (true of these tests' memories).
    pub const BY_WORD: &str = r#"#!/bin/sh
echo $$ >> "$1/pids"
exec awk '{
  s = $0; sub(/^.*"texts":\["/, "", s); sub(/"\]\}[ \t\r]*$/, "", s)
  n = split(s, t, "\",\""); out = "{\"vectors\":["
  for (i = 1; i <= n; i++) out = out (i > 1 ? "," : "") (tolower(t[i]) ~ /font|typeface/ ? "[1,0]" : "[0,1]")
  print out "]}"; fflush()
}'
"#;

    /// `BY_WORD`, and every passage text it is asked for is added to `passages` in the model's folder, one per line.
    pub const BY_WORD_LOGGED: &str = r#"#!/bin/sh
echo $$ >> "$1/pids"
exec awk -v D="$1" '{
  s = $0; sub(/^.*"texts":\["/, "", s); sub(/"\]\}[ \t\r]*$/, "", s)
  n = split(s, t, "\",\""); out = "{\"vectors\":["
  for (i = 1; i <= n; i++) {
    out = out (i > 1 ? "," : "") (tolower(t[i]) ~ /font|typeface/ ? "[1,0]" : "[0,1]")
    if ($0 ~ /"kind":"passage"/) { print t[i] >> (D "/passages"); close(D "/passages") }
  }
  print out "]}"; fflush()
}'
"#;

    /// A meaning module as the app installs it under `data` (ADR-0055 layout, `files.json` hashes), with `program` as
    /// thoth-embed. Returns the model's folder.
    pub fn install(data: &Path, program: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let root = data.join("modules").join("ocr");
        let folder = |dir: PathBuf, files: &[(&str, &str)]| {
            std::fs::create_dir_all(&dir).unwrap();
            let mut hashes = serde_json::Map::new();
            for (name, text) in files {
                std::fs::write(dir.join(name), text).unwrap();
                hashes.insert((*name).to_owned(), json!(super::text_hash(text)));
            }
            std::fs::write(dir.join("files.json"), Value::Object(hashes).to_string()).unwrap();
            dir
        };
        folder(root.join("runtime/1.28.0"), &[(crate::modules::ORT, "not a real library")]);
        let program_dir = folder(root.join("meaning/program/0.1.0"), &[(crate::modules::EMBED_EXE, program)]);
        std::fs::set_permissions(program_dir.join(crate::modules::EMBED_EXE), std::fs::Permissions::from_mode(0o755)).unwrap();
        let model = folder(root.join("meaning/models/voyage-4-nano.q4-1"), &[("config.json", "{}"), ("model.onnx", "weights")]);
        std::fs::write(model.join(super::THRESHOLDS_FILE), r#"{"floor":0.3,"sure":0.56,"k":60}"#).unwrap();
        std::fs::write(root.join("state.json"), r#"{"active":{"runtime":"1.28.0","embed":"0.1.0","meaning":"voyage-4-nano.q4-1"}}"#).unwrap();
        model
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::HostError;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn the_text_is_the_spikes_for_two_benchmark_memories() {
        let set = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../tests/memory-bench/set");
        let read = |name: &str| std::fs::read_to_string(set.join(name)).unwrap();
        // From `memory_text` in tests/memory-bench/meaning/embed.py, run on these files.
        assert_eq!(
            memory_text(&read("portfolio-fonts.md")),
            "Portfolio fonts\nportfolio/fonts\n[portfolio, design]\nPortfolio fonts: Fraunces for headings, Inter for body text, IBM Plex Sans Thai for Thai."
        );
        assert_eq!(
            memory_text(&read("backup-alert-thai.md")),
            "สำรองข้อมูลทุกคืน\ntools/backup-alert\n[tools, thai]\nrestic สำรองข้อมูลไป Backblaze ทุกคืนตีสอง ถ้าล้มเหลวให้แจ้งนกตอนเช้า ไม่ใช่กลางคืน"
        );
        assert_eq!(memory_text(&read("coffee-order.md")), "Nok's usual: oat latte, no sugar. Order from the cafe downstairs before a long call.");
    }

    #[test]
    fn the_text_follows_the_spikes_regex_at_its_edges() {
        // A key with nothing after it takes the next line, as `\s*` does.
        assert_eq!(memory_text("---\ntags:\n  - a\ntopic: x\n---\nBody\n"), "- a\nx\nBody");
        assert_eq!(memory_text("---\ntitle:\ntopic: x\n---\nBody"), "topic: x\nBody");
        // Quotes at the ends only; other keys and indented ones dropped; no blank line needed after the frontmatter.
        assert_eq!(memory_text("---\nkind: note\ntitle: \"\"Say \"hi\"\"\" \n subtitle: no\nasks: [a, b]\n---Body"), "Say \"hi\n[a, b]\nBody");
        // Not frontmatter: the whole text, stripped.
        assert_eq!(memory_text("  ---\ntitle: x\n---\n"), "---\ntitle: x\n---");
        assert_eq!(memory_text("---\r\ntitle: x\r\n---\r\nBody"), "---\r\ntitle: x\r\n---\r\nBody");
        assert_eq!(memory_text("---\n---\nBody"), "---\n---\nBody");
        assert_eq!(memory_text("---\n\n---\nBody"), "Body");
        assert_eq!(memory_text("---\ntitle: T\n---\n\nBody\n\n"), "T\nBody");
        assert_eq!(memory_text("---\ntitle: T"), "---\ntitle: T");
        assert_eq!(memory_text("---\ntitle: T\n---"), "T\n");
        assert_eq!(memory_text("\u{1f}x\u{a0}"), "x");
    }

    #[test]
    fn fuse_and_closest_are_memory_meaning_ts() {
        let s = |v: &[&str]| v.iter().map(|x| (*x).to_owned()).collect::<Vec<_>>();
        assert_eq!(fuse(&s(&["a", "b"]), &s(&["b", "c"]), 60.0), s(&["b", "a", "c"]));
        assert_eq!(fuse(&s(&["a"]), &[], 60.0), s(&["a"]));
        assert_eq!(fuse(&[], &s(&["c", "d"]), 60.0), s(&["c", "d"]));
        let sims = vec![("a".to_owned(), 0.4), ("b".to_owned(), 0.9), ("c".to_owned(), 0.2), ("d".to_owned(), 0.9)];
        assert_eq!(closest(&sims, 0.3), vec![("b".to_owned(), 0.9), ("d".to_owned(), 0.9), ("a".to_owned(), 0.4)]);
        assert_eq!(widen(0.3), 0.3);
        assert_eq!(widen(0.56), 0.56);
    }

    /// Vectors by a word: a text with "font" in it is [1, 0], any other [0, 1]. Counts the passages embedded.
    struct Words {
        passages: AtomicUsize,
        fail: Option<&'static str>,
    }

    impl Embed for Words {
        fn embed(&self, kind: EmbedKind, texts: &[String], _: Duration) -> HostResult<Vec<Vec<f32>>> {
            if let Some(code) = self.fail {
                return Err(HostError::new(code, "no"));
            }
            if kind == EmbedKind::Passage {
                self.passages.fetch_add(texts.len(), Ordering::SeqCst);
            }
            Ok(texts.iter().map(|t| if t.contains("font") { vec![1.0, 0.0] } else { vec![0.0, 1.0] }).collect())
        }
    }

    fn index() -> (tempfile::TempDir, MeaningIndex) {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().canonicalize().unwrap();
        let index = MeaningIndex::open(&path, &ModelKey { id: "m".into(), version: "1".into() }).unwrap();
        (dir, index)
    }

    #[test]
    fn missing_rows_are_embedded_on_the_spot_up_to_20_and_the_rest_counted() {
        let (_tmp, index) = index();
        let texts: Vec<(String, String)> = (0..21).map(|i| (format!("Memory/m{i:02}.md"), format!("memory {i} about fonts"))).collect();
        let memories: Vec<(&str, &str)> = texts.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect();
        let words = Words { passages: AtomicUsize::new(0), fail: None };
        let searcher = Searcher::default();
        let got = searcher.similar(&words, &index, "which font", &memories).unwrap();
        assert_eq!(got.sims.len(), 20);
        assert_eq!(got.not_yet, 1);
        assert_eq!(got.sims[0], ("Memory/m00.md".to_owned(), 1.0));
        // The next recall finds the 20 stored and embeds the last one.
        let again = searcher.similar(&words, &index, "which font", &memories).unwrap();
        assert_eq!((again.sims.len(), again.not_yet), (21, 0));
        assert_eq!(words.passages.load(Ordering::SeqCst), 21);
        // A changed memory has a new hash: it is embedded again.
        let changed: Vec<(&str, &str)> = vec![("Memory/m00.md", "now about cats")];
        let got = searcher.similar(&words, &index, "which font", &changed).unwrap();
        assert_eq!(got.sims, vec![("Memory/m00.md".to_owned(), 0.0)]);
        assert_eq!(words.passages.load(Ordering::SeqCst), 22);
    }

    #[test]
    fn the_fill_embeds_every_missing_row_in_batches() {
        let (_tmp, index) = index();
        let texts: Vec<(String, String)> = (0..40).map(|i| (format!("Memory/m{i:02}.md"), format!("memory {i}"))).collect();
        let memories: Vec<(&str, &str)> = texts.iter().map(|(p, t)| (p.as_str(), t.as_str())).collect();
        let words = Words { passages: AtomicUsize::new(0), fail: None };
        let searcher = Searcher::default();
        assert_eq!(searcher.fill(&words, &index, &memories), 40);
        assert_eq!(searcher.fill(&words, &index, &memories), 0, "nothing left");
        let got = searcher.similar(&words, &index, "q", &memories).unwrap();
        assert_eq!((got.sims.len(), got.not_yet), (40, 0));
        assert_eq!(words.passages.load(Ordering::SeqCst), 40);
    }

    #[test]
    fn a_failure_is_no_meaning_and_meaning_stays_off_for_a_while() {
        let (_tmp, index) = index();
        let memories = [("Memory/a.md", "fonts")];
        let broken = Words { passages: AtomicUsize::new(0), fail: Some("MEANING_FAILED") };
        let searcher = Searcher::new(Duration::from_secs(1), Duration::from_secs(1), Duration::from_millis(200));
        assert_eq!(searcher.similar(&broken, &index, "q", &memories), None);
        let working = Words { passages: AtomicUsize::new(0), fail: None };
        assert_eq!(searcher.similar(&working, &index, "q", &memories), None, "cooling down");
        std::thread::sleep(Duration::from_millis(250));
        assert!(searcher.similar(&working, &index, "q", &memories).is_some());
    }

    #[test]
    fn the_apps_thresholds_come_from_the_signed_list_and_rewrite_the_file() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let list = crate::modules::catalog::parse_meaning(include_bytes!("modules/testdata/meaning.json")).unwrap();
        std::fs::write(root.join("state.json"), r#"{"active":{"meaning":"voyage-4-nano.q4-1"}}"#).unwrap();
        let dir = root.join("meaning/models/voyage-4-nano.q4-1");
        std::fs::create_dir_all(&dir).unwrap();
        let read = || std::fs::read(dir.join(THRESHOLDS_FILE)).ok().and_then(|b| serde_json::from_slice::<Thresholds>(&b).ok());
        // Missing: written from the entry.
        assert_eq!(installed_for_app(root, &list).unwrap().1, Thresholds { floor: 0.3, sure: 0.56, k: 60.0 });
        assert_eq!(read(), Some(Thresholds { floor: 0.3, sure: 0.56, k: 60.0 }));
        // A newer list, same id and version, another `sure`: the app uses it and the file now holds it.
        let mut newer = list.clone();
        newer.models[0].sure = 0.62;
        assert_eq!(installed_for_app(root, &newer).unwrap().1, Thresholds { floor: 0.3, sure: 0.62, k: 60.0 });
        assert_eq!(read(), Some(Thresholds { floor: 0.3, sure: 0.62, k: 60.0 }));
        assert_eq!(installed(root, &crate::modules::catalog::MeaningList::compiled()).unwrap().1.sure, 0.62, "closed mode reads the file");
        // A list without the entry: the file.
        assert_eq!(installed_for_app(root, &crate::modules::catalog::MeaningList::compiled()).unwrap().1.sure, 0.62);
    }

    #[test]
    fn thresholds_come_from_the_model_folder_else_the_list() {
        let tmp = tempfile::tempdir().unwrap();
        let root = tmp.path();
        let list = crate::modules::catalog::parse_meaning(include_bytes!("modules/testdata/meaning.json")).unwrap();
        assert_eq!(installed(root, &list), None, "nothing installed");
        std::fs::write(root.join("state.json"), r#"{"active":{"meaning":"voyage-4-nano.q4-1"}}"#).unwrap();
        let dir = root.join("meaning/models/voyage-4-nano.q4-1");
        std::fs::create_dir_all(&dir).unwrap();
        let key = ModelKey { id: "voyage-4-nano".into(), version: "q4-1".into() };
        assert_eq!(installed(root, &list), Some((key.clone(), Thresholds { floor: 0.3, sure: 0.56, k: 60.0 })));
        assert_eq!(installed(root, &crate::modules::catalog::MeaningList::compiled()), None, "no list entry, no file");
        let mut entry = list.models[0].clone();
        entry.sure = 0.6;
        write_thresholds(&dir, &entry).unwrap();
        assert_eq!(installed(root, &crate::modules::catalog::MeaningList::compiled()), Some((key, Thresholds { floor: 0.3, sure: 0.6, k: 60.0 })));
        std::fs::write(dir.join(THRESHOLDS_FILE), r#"{"floor":0.9,"sure":0.2,"k":60}"#).unwrap();
        assert_eq!(installed(root, &crate::modules::catalog::MeaningList::compiled()), None, "nonsense is not used");
    }
}
