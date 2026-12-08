//! Meaning search over all notes (spec 2026-12-07 part 6), per Private Space.
//!
//! - The switch `meaningScope` (`memories`, the default, or `all`) is kept by the host in the Space's index folder,
//!   `<data>/indexes/<digest>/meaning-scope.json`, owner-only, never in the notes folder. The folder is where the
//!   Space's `meaning.sqlite` already lives (ADR-0046).
//! - Pieces: a page is cut at headings, then at paragraphs, into pieces of at most `MAX_WORDS` words (and `MAX_CHARS`
//!   characters, for text written without spaces). A heading with nothing under it joins the piece that follows. Each
//!   piece is embedded as `<page title>\n<piece>` (the passage prefix is the program's), under the key
//!   `page:<path>#<n>` and the hash of that text, so only a changed piece is embedded again.
//! - Building runs on a thread of its own, one per Space: a full pass when the switch goes to `all` or the module is
//!   installed, then only the pages that changed. It reports `meaning.build.progress { vault, done, total }`.
//! - Switching back to `memories` deletes every `page:` row.
//! - `nearest`: the closest piece of each page to a query; `Host`'s `meaning.pages` reads the piece again for its snippet.
use crate::error::{HostError, HostResult};
use crate::meaning::MeaningIndex;
use crate::modules::Modules;
use crate::recall_meaning::{Filled, Searcher, widen};
use crate::vault_fs::VaultFs;
use crate::{MeaningSearch, VaultEntry, lock};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// The switch's file, in the Space's index folder.
pub const SCOPE_FILE: &str = "meaning-scope.json";
/// The event a build sends: `{ vault, done, total }`, pieces embedded so far of those to do.
pub const BUILD_EVENT: &str = "meaning.build.progress";
/// A piece holds at most this many words (spec part 6: "a few hundred").
pub const MAX_WORDS: usize = 300;
/// A piece holds at most this many characters: text without spaces (Thai) has few "words" and long runs.
const MAX_CHARS: usize = 3000;
/// The largest page read, and the most pages one build reads.
const MAX_PAGE: u64 = 1024 * 1024;
const MAX_PAGES: usize = 20_000;
/// A snippet is cut to this many characters.
const SNIPPET_CHARS: usize = 200;
/// After a page changes, a build waits this long for more changes before it starts.
pub const EDIT_DELAY: Duration = Duration::from_secs(2);
/// Folders no page is read from (the vault's `IGNORED_DIRS`).
const SKIPPED: [&str; 5] = [".thoth", ".obsidian", ".git", ".trash", "node_modules"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Scope {
    Memories,
    All,
}

impl Scope {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Memories => "memories",
            Self::All => "all",
        }
    }

    pub fn parse(text: &str) -> Option<Self> {
        match text {
            "memories" => Some(Self::Memories),
            "all" => Some(Self::All),
            _ => None,
        }
    }
}

/// The Space's index folder: where `meaning.sqlite` and the switch are, from its `index.sqlite`'s path.
fn dir_of(index_db: &Path) -> Option<PathBuf> {
    #[cfg(windows)]
    let index_db = crate::win::paths::for_win32(index_db);
    #[cfg(windows)]
    let index_db = index_db.as_path();
    index_db.parent().map(Path::to_path_buf)
}

/// The switch of the Space whose index database is `index_db`: `memories` when nothing (readable) is kept.
pub fn load_scope(index_db: &Path) -> Scope {
    dir_of(index_db)
        .and_then(|d| std::fs::read(d.join(SCOPE_FILE)).ok())
        .and_then(|b| serde_json::from_slice::<Value>(&b).ok())
        .and_then(|v| v.get("meaningScope")?.as_str().and_then(Scope::parse))
        .unwrap_or(Scope::Memories)
}

pub fn save_scope(index_db: &Path, scope: Scope) -> HostResult<()> {
    let dir = dir_of(index_db).ok_or_else(|| HostError::new("UNAVAILABLE", "This Private Space has no index folder"))?;
    crate::mcp::write_private(&dir.join(SCOPE_FILE), json!({ "meaningScope": scope.as_str() }).to_string().as_bytes())
}

/// A page's title: its frontmatter `title`, else its first `# ` heading, else its file name.
pub fn page_title(path: &str, source: &str) -> String {
    let (front, body) = split_front(source);
    let from_front =
        front.and_then(|f| f.lines().find_map(|l| l.strip_prefix("title:")).map(|t| t.trim().trim_matches('"').trim_matches('\'').trim().to_owned()));
    let heading = || body.lines().find_map(|l| l.strip_prefix("# ")).map(|t| t.trim().to_owned());
    from_front
        .filter(|t| !t.is_empty())
        .or_else(heading)
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md").trim_end_matches(".markdown").to_owned())
}

/// (frontmatter, body): the frontmatter only when the text starts with `---` and a closing `---` line follows.
fn split_front(source: &str) -> (Option<&str>, &str) {
    let source = source.strip_prefix('\u{feff}').unwrap_or(source);
    let Some(rest) = source.strip_prefix("---\n") else { return (None, source) };
    match rest.find("\n---") {
        Some(end) if rest[end + 4..].is_empty() || rest[end + 4..].starts_with('\n') => (Some(&rest[..end]), rest[end + 4..].trim_start_matches('\n')),
        _ => (None, source),
    }
}

fn words(text: &str) -> usize {
    text.split_whitespace().count()
}

/// Cuts text over `MAX_CHARS` characters into pieces of that size, at character boundaries.
fn by_chars(piece: String, out: &mut Vec<String>) {
    if piece.chars().count() <= MAX_CHARS {
        out.push(piece);
        return;
    }
    let chars: Vec<char> = piece.chars().collect();
    out.extend(chars.chunks(MAX_CHARS).map(|c| c.iter().collect::<String>()).filter(|c| !c.trim().is_empty()));
}

/// Cuts a page's text into pieces (without the title): at headings (outside code fences), then at paragraphs, each
/// piece at most `MAX_WORDS` words; a paragraph longer than that is cut by words. Empty pages have no piece.
pub fn pieces(source: &str) -> Vec<String> {
    let (_, body) = split_front(source);
    let mut sections: Vec<Vec<&str>> = vec![Vec::new()];
    let mut fenced = false;
    for line in body.lines() {
        if line.trim_start().starts_with("```") || line.trim_start().starts_with("~~~") {
            fenced = !fenced;
        }
        let heading = !fenced && line.starts_with('#') && line.trim_start_matches('#').starts_with(' ') && line.len() - line.trim_start_matches('#').len() <= 6;
        if heading {
            sections.push(Vec::new());
        }
        if let Some(last) = sections.last_mut() {
            last.push(line);
        }
    }
    let mut out: Vec<String> = Vec::new();
    // A heading with nothing under it goes on to the next piece.
    let mut carry = String::new();
    for section in sections {
        let mut paragraphs: Vec<String> = Vec::new();
        let mut current: Vec<&str> = Vec::new();
        for line in section.into_iter().chain(std::iter::once("")) {
            if line.trim().is_empty() {
                if !current.is_empty() {
                    paragraphs.push(current.join("\n"));
                    current.clear();
                }
            } else {
                current.push(line);
            }
        }
        if !carry.is_empty() {
            match paragraphs.first_mut() {
                Some(first) => *first = format!("{carry}\n\n{first}"),
                None => paragraphs.push(std::mem::take(&mut carry)),
            }
            carry.clear();
        }
        if !paragraphs.is_empty() && paragraphs.iter().all(|p| p.lines().all(|l| l.starts_with('#'))) {
            carry = paragraphs.join("\n");
            continue;
        }
        let (mut piece, mut count) = (String::new(), 0);
        for paragraph in paragraphs {
            let n = words(&paragraph);
            if n > MAX_WORDS {
                if !piece.is_empty() {
                    by_chars(std::mem::take(&mut piece), &mut out);
                    count = 0;
                }
                let all: Vec<&str> = paragraph.split_whitespace().collect();
                for chunk in all.chunks(MAX_WORDS) {
                    by_chars(chunk.join(" "), &mut out);
                }
            } else if count + n > MAX_WORDS && !piece.is_empty() {
                by_chars(std::mem::replace(&mut piece, paragraph), &mut out);
                count = n;
            } else {
                if !piece.is_empty() {
                    piece.push_str("\n\n");
                }
                piece.push_str(&paragraph);
                count += n;
            }
        }
        if !piece.is_empty() {
            by_chars(piece, &mut out);
        }
    }
    if !carry.is_empty() {
        match out.last_mut() {
            Some(last) => {
                last.push_str("\n\n");
                last.push_str(&carry);
            }
            None => out.push(carry),
        }
    }
    out
}

/// What is embedded for a piece: the page's title, then the piece.
pub fn embedded(title: &str, piece: &str) -> String {
    format!("{title}\n{piece}")
}

/// A piece's row key.
pub fn row_key(path: &str, n: usize) -> String {
    format!("page:{path}#{n}")
}

/// The path of a `page:<path>#<n>` key, and `n`.
pub fn parse_key(key: &str) -> Option<(&str, usize)> {
    let (path, n) = key.strip_prefix("page:")?.rsplit_once('#')?;
    Some((path, n.parse().ok()?))
}

/// A snippet: the piece on one line, cut to `SNIPPET_CHARS` characters.
pub fn snippet(piece: &str) -> String {
    let flat = piece.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.chars().count() <= SNIPPET_CHARS {
        return flat;
    }
    format!("{}…", flat.chars().take(SNIPPET_CHARS).collect::<String>().trim_end())
}

/// A page file's name: markdown, outside the folders no walk enters.
fn is_page(path: &str) -> bool {
    let lower = path.to_lowercase();
    (lower.ends_with(".md") || lower.ends_with(".markdown")) && !path.split('/').rev().skip(1).any(|d| SKIPPED.contains(&d.to_lowercase().as_str()))
}

/// What a build covers: every page, or the pages that changed.
#[derive(Clone, Debug, PartialEq)]
pub enum Work {
    All,
    Pages(HashSet<String>),
}

impl Work {
    fn merge(self, other: Work) -> Work {
        match (self, other) {
            (Work::Pages(mut a), Work::Pages(b)) => {
                a.extend(b);
                Work::Pages(a)
            }
            _ => Work::All,
        }
    }
}

/// What a build found to embed: rows (key, text), each page's piece count, and the pages that are gone.
#[derive(Default)]
struct Collected {
    rows: Vec<(String, String)>,
    counts: HashMap<String, usize>,
    gone: Vec<String>,
}

fn read_page(fs: &VaultFs, path: &str) -> Option<String> {
    let stat = fs.stat(path).ok()?;
    if stat["kind"] != "file" || stat["size"].as_u64()? > MAX_PAGE {
        return None;
    }
    Some(String::from_utf8_lossy(&fs.read(path).ok()?).into_owned())
}

fn collect(fs: &VaultFs, index: &MeaningIndex, work: &Work) -> Collected {
    let mut got = Collected::default();
    let mut add = |path: &str, source: &str| {
        let title = page_title(path, source);
        let cut = pieces(source);
        got.counts.insert(path.to_owned(), cut.len());
        got.rows.extend(cut.iter().enumerate().map(|(n, p)| (row_key(path, n), embedded(&title, p))));
    };
    match work {
        Work::All => {
            let listed = fs.scan(&SKIPPED.map(str::to_owned), false).unwrap_or(Value::Null);
            let mut paths: Vec<&str> = listed
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_default()
                .iter()
                .filter(|e| e["kind"] == "file")
                .filter_map(|e| e["path"].as_str())
                .filter(|p| is_page(p))
                .collect();
            paths.sort_unstable();
            paths.truncate(MAX_PAGES);
            let have: HashSet<&str> = paths.iter().copied().collect();
            for path in &paths {
                if let Some(source) = read_page(fs, path) {
                    add(path, &source);
                }
            }
            got.gone = index
                .keys("page:")
                .unwrap_or_default()
                .iter()
                .filter_map(|k| parse_key(k).map(|(p, _)| p))
                .filter(|p| !have.contains(p))
                .map(str::to_owned)
                .collect::<HashSet<_>>()
                .into_iter()
                .collect();
        }
        Work::Pages(paths) => {
            for path in paths.iter().filter(|p| is_page(p)) {
                match read_page(fs, path) {
                    Some(source) => add(path, &source),
                    None => got.gone.push(path.clone()),
                }
            }
        }
    }
    got
}

/// One pass: brings the page rows of `index` in line with the notes. Returns what the embedding did.
fn run(entry: &VaultEntry, modules: &Modules, searcher: &Searcher, work: &Work, cancel: &AtomicBool, progress: &mut dyn FnMut(usize, usize)) -> Filled {
    let none = Filled { stored: 0, total: 0, failed: None };
    let Some((key, _)) = modules.meaning_thresholds() else { return none };
    let Some(index) = MeaningIndex::open_beside(&entry.index_db, &key) else { return none };
    let got = collect(&entry.fs, &index, work);
    for path in &got.gone {
        let _ = index.forget(&format!("page:{path}#"));
    }
    for (path, count) in &got.counts {
        let _ = index.trim_page(path, *count);
    }
    searcher.fill_rows(modules.embedder(), &index, &got.rows, cancel, progress)
}

/// What a build needs from the Host, cheap to clone.
#[derive(Clone)]
pub(crate) struct Env {
    pub modules: Arc<Modules>,
    pub meaning: Arc<MeaningSearch>,
    pub events: crate::EventSink,
}

/// The build running for one Private Space: stopped by `cancel`, with the work that came in meanwhile.
#[derive(Default)]
pub(crate) struct Slot {
    cancel: AtomicBool,
    pending: std::sync::Mutex<Option<Work>>,
    /// The latest (done, total) of the run going now, for a window that opens mid-build; none between runs.
    pub(crate) progress: std::sync::Mutex<Option<(usize, usize)>>,
}

/// The running build's latest (done, total) for the Space at `root`, or none when no build is running there.
pub(crate) fn building_progress(env: &Env, root: &std::path::Path) -> Option<(usize, usize)> {
    let slot = lock(&env.meaning.building).get(root).cloned()?;
    let progress = *lock(&slot.progress);
    // A build that has been asked for but not started reading yet counts as 0 of 0.
    Some(progress.unwrap_or((0, 0)))
}

/// Starts a build of `work` for `entry`'s Space on a thread of its own after `delay`, or hands the work to the build
/// already running there (one at a time per Space). Nothing happens unless the switch is `all` and the module is
/// installed: without it no build is started, so `meaning.scope.get` never shows one that would do nothing.
pub(crate) fn request(env: &Env, entry: &Arc<VaultEntry>, handle: &str, work: Work, delay: Duration) {
    if load_scope(&entry.index_db) != Scope::All || env.modules.meaning_thresholds().is_none() {
        return;
    }
    {
        let mut building = lock(&env.meaning.building);
        if let Some(slot) = building.get(&entry.root) {
            // Wanted again after a switch to `memories` cancelled it: the running pass goes on and this work follows it,
            // putting back the rows the switch deleted.
            slot.cancel.store(false, Ordering::SeqCst);
            let mut pending = lock(&slot.pending);
            *pending = Some(match pending.take() {
                Some(was) => was.merge(work),
                None => work,
            });
            return;
        }
        building.insert(
            entry.root.clone(),
            Arc::new(Slot { cancel: AtomicBool::new(false), pending: std::sync::Mutex::new(Some(work)), progress: std::sync::Mutex::new(None) }),
        );
    }
    let (env, entry, handle) = (env.clone(), entry.clone(), handle.to_owned());
    std::thread::spawn(move || {
        std::thread::sleep(delay);
        loop {
            let (slot, work) = {
                let mut building = lock(&env.meaning.building);
                let Some(slot) = building.get(&entry.root).cloned() else { return };
                let next = lock(&slot.pending).take().filter(|_| !slot.cancel.load(Ordering::SeqCst));
                match next {
                    Some(work) => (slot, work),
                    None => {
                        building.remove(&entry.root);
                        return;
                    }
                }
            };
            let mut last = Instant::now() - Duration::from_secs(1);
            let mut report = |done: usize, total: usize| {
                *lock(&slot.progress) = Some((done, total));
                if done == total || last.elapsed() >= Duration::from_millis(250) {
                    last = Instant::now();
                    (env.events)(BUILD_EVENT, json!({ "vault": handle, "done": done, "total": total }));
                }
            };
            let done = run(&entry, &env.modules, &env.meaning.searcher, &work, &slot.cancel, &mut report);
            // A build that stopped on an error says so, so the screen drops its line now and can say why.
            if let Some(code) = done.failed {
                (env.events)(BUILD_EVENT, json!({ "vault": handle, "done": done.stored, "total": done.total, "failed": code }));
            }
            *lock(&slot.progress) = None;
            // Switched off while this ran: no page row stays.
            if load_scope(&entry.index_db) != Scope::All
                && let Some((key, _)) = env.modules.meaning_thresholds()
                && let Some(index) = MeaningIndex::open_beside(&entry.index_db, &key)
            {
                let _ = index.forget("page:");
            }
        }
    });
}

/// `meaning.scope.set`: keeps the switch; `all` starts the first build (when the module is installed), `memories` stops a
/// build and deletes every page row.
pub(crate) fn set_scope(env: &Env, entry: &Arc<VaultEntry>, handle: &str, scope: Scope) -> HostResult<()> {
    save_scope(&entry.index_db, scope)?;
    match scope {
        Scope::All => request(env, entry, handle, Work::All, Duration::ZERO),
        Scope::Memories => {
            if let Some(slot) = lock(&env.meaning.building).get(&entry.root) {
                slot.cancel.store(true, Ordering::SeqCst);
            }
            if let Some((key, _)) = env.modules.meaning_thresholds()
                && let Some(index) = MeaningIndex::open_beside(&entry.index_db, &key)
            {
                index.forget("page:")?;
            }
        }
    }
    Ok(())
}

/// The closest piece of each page to the query vector `q`, at or above `floor`, closest first: (path, piece, similarity).
pub fn nearest(index: &MeaningIndex, q: &[f32], floor: f64, limit: usize) -> HostResult<Vec<(String, usize, f64)>> {
    let mut best: HashMap<String, (usize, f32)> = HashMap::new();
    index.scan("page:", &mut |key, vector| {
        let Some((path, n)) = parse_key(key) else { return };
        let sim = crate::meaning::cosine(q, vector);
        let slot = best.entry(path.to_owned()).or_insert((n, f32::MIN));
        if sim > slot.1 {
            *slot = (n, sim);
        }
    })?;
    let mut found: Vec<(String, usize, f64)> = best.into_iter().map(|(p, (n, s))| (p, n, widen(s))).filter(|(_, _, s)| *s >= floor).collect();
    found.sort_by(|a, b| b.2.total_cmp(&a.2).then_with(|| a.0.cmp(&b.0)));
    found.truncate(limit);
    Ok(found)
}

/// `meaning.pages`: null when the switch is `memories`, the module is not installed or meaning fails this time.
pub(crate) fn pages(env: &Env, entry: &VaultEntry, query: &str, limit: usize) -> HostResult<Value> {
    if load_scope(&entry.index_db) != Scope::All {
        return Ok(Value::Null);
    }
    let Some((key, t)) = env.modules.meaning_thresholds() else { return Ok(Value::Null) };
    let Some(index) = MeaningIndex::open_beside(&entry.index_db, &key) else { return Ok(Value::Null) };
    let Some(q) = env.meaning.searcher.query(env.modules.embedder(), query) else { return Ok(Value::Null) };
    let Ok(found) = nearest(&index, &q, t.floor, limit) else { return Ok(Value::Null) };
    let hits: Vec<Value> = found
        .into_iter()
        .filter_map(|(path, n, similarity)| {
            // The piece is read again: no note text is kept in the vectors' file.
            let source = read_page(&entry.fs, &path)?;
            let cut = pieces(&source);
            let piece = cut.get(n).or(cut.first())?;
            Some(json!({ "path": path, "similarity": similarity, "snippet": snippet(piece) }))
        })
        .collect();
    Ok(json!({ "hits": hits, "floor": t.floor, "sure": t.sure, "k": t.k }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn long(words: usize, seed: &str) -> String {
        (0..words).map(|i| format!("{seed}{i}")).collect::<Vec<_>>().join(" ")
    }

    #[test]
    fn a_page_is_cut_at_headings_then_paragraphs() {
        let source =
            "---\ntitle: Design\n---\n# Design\n\nIntro line.\n\n## Fonts\n\nHeadings use Inter.\n\nBody uses Source Serif.\n\n## Colors\n\nWarm orange.\n";
        assert_eq!(
            pieces(source),
            vec!["# Design\n\nIntro line.", "## Fonts\n\nHeadings use Inter.\n\nBody uses Source Serif.", "## Colors\n\nWarm orange."],
            "frontmatter dropped; one piece per heading while it fits"
        );
        assert_eq!(page_title("Notes/Design.md", source), "Design");
        assert_eq!(page_title("Notes/Plan.md", "# The plan\n\nx"), "The plan");
        assert_eq!(page_title("Notes/Plan.md", "no heading"), "Plan");
        assert!(pieces("").is_empty() && pieces("---\ntitle: x\n---\n\n\n").is_empty());
    }

    #[test]
    fn a_section_over_300_words_is_cut_at_paragraphs_and_a_long_paragraph_by_words() {
        let source = format!("# A\n\n{}\n\n{}\n\n{}\n", long(200, "a"), long(150, "b"), long(700, "c"));
        let cut = pieces(&source);
        assert!(cut.iter().all(|p| words(p) <= MAX_WORDS), "{:?}", cut.iter().map(|p| words(p)).collect::<Vec<_>>());
        // "# A" + 200 words, then 150 words, then 300 + 300 + 100.
        assert_eq!(cut.len(), 5);
        assert!(cut[0].starts_with("# A\n\na0 ") && cut[1].starts_with("b0 "));
        assert_eq!(words(&cut[2]), 300);
        // Text without spaces is cut by characters.
        let thai = "ก".repeat(7000);
        let cut = pieces(&thai);
        assert_eq!(cut.len(), 3);
        assert!(cut.iter().all(|p| p.chars().count() <= MAX_CHARS));
    }

    #[test]
    fn a_heading_with_nothing_under_it_joins_the_next_piece_and_code_is_not_a_heading() {
        assert_eq!(pieces("# Top\n## Sub\n\nText under sub.\n"), vec!["# Top\n\n## Sub\n\nText under sub."]);
        assert_eq!(pieces("# Only a heading\n"), vec!["# Only a heading"]);
        assert_eq!(pieces("Intro\n\n# Tail\n"), vec!["Intro\n\n# Tail"]);
        let fenced = "# A\n\n```sh\n# not a heading\nls\n```\n";
        assert_eq!(pieces(fenced).len(), 1);
        assert_eq!(pieces("#hashtag is not a heading\n\n#2 neither\n").len(), 1);
    }

    #[test]
    fn keys_hashes_and_snippets() {
        assert_eq!(row_key("A/b c.md", 2), "page:A/b c.md#2");
        assert_eq!(parse_key("page:A/b#c.md#12"), Some(("A/b#c.md", 12)));
        assert_eq!(parse_key("memory:x"), None);
        assert_eq!(embedded("T", "p"), "T\np");
        assert_eq!(snippet("a\n\n  b   c"), "a b c");
        assert!(snippet(&"x".repeat(500)).chars().count() <= SNIPPET_CHARS + 1);
        assert!(is_page("a/b.MD") && !is_page(".thoth/x.md") && !is_page("a/node_modules/x.md") && !is_page("a/b.png"));
    }

    #[test]
    fn the_switch_is_kept_beside_the_index_and_defaults_to_memories() {
        let tmp = tempfile::tempdir().unwrap();
        let db = tmp.path().join("index.sqlite");
        assert_eq!(load_scope(&db), Scope::Memories);
        save_scope(&db, Scope::All).unwrap();
        assert_eq!(load_scope(&db), Scope::All);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(tmp.path().join(SCOPE_FILE)).unwrap().permissions().mode() & 0o777, 0o600);
        }
        std::fs::write(tmp.path().join(SCOPE_FILE), "not json").unwrap();
        assert_eq!(load_scope(&db), Scope::Memories, "unreadable is the default");
        save_scope(&db, Scope::Memories).unwrap();
        assert_eq!(load_scope(&db), Scope::Memories);
    }
}
