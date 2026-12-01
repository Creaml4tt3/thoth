//! Where the host records versions (spec §1.2): after a window's rename onto a page, a delete, an outside change the
//! watcher saw, and a sweep of the folder at open (or after a watcher rescan). A first open also saves a first version
//! of every page (the baseline). Recording never fails what it rides on: errors are logged by their code only.
use super::{CAP_BYTES, History, MAX_PAGE_BYTES, Writer, prune};
use crate::error::HostResult;
use crate::paths::is_reserved_first_segment;
use crate::vault_fs::VaultFs;
use serde_json::Value;
use std::collections::HashSet;
use std::path::Path;
use std::sync::mpsc::{Receiver, RecvTimeoutError};
use std::sync::{Arc, Weak};
use std::time::Duration;

/// The folders the vault walk skips (`IGNORED_DIRS` in vault.ts): nothing in them is a page.
pub const IGNORED_DIRS: [&str; 5] = [".thoth", ".obsidian", ".git", ".trash", "node_modules"];
/// Pages the baseline records between progress updates.
const BATCH: usize = 256;
/// How often an open Space's history is pruned.
const PRUNE_EVERY: Duration = Duration::from_secs(3600);

pub enum Job {
    Changed(Vec<String>),
    Rescan,
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_millis() as i64)
}

/// A page the vault indexes (`isMarkdownPath` in @thoth/domain), outside the folders its walk skips.
pub fn is_page(path: &str) -> bool {
    let segments: Vec<&str> = path.split('/').collect();
    let (name, dirs) = segments.split_last().unwrap_or((&"", &[]));
    let skipped = |s: &&str| IGNORED_DIRS.contains(s) || is_reserved_first_segment(s);
    !path.is_empty() && (name.ends_with(".md") || name.ends_with(".markdown")) && !dirs.iter().any(skipped) && !skipped(name)
}

/// Thoth's staging folders: a rename from one onto a page is a save.
pub fn is_staged(path: &str) -> bool {
    path.starts_with(".thoth/tmp/") || path.starts_with(".thoth/operations/imports/")
}

fn reserved(path: &str) -> bool {
    is_reserved_first_segment(path.split('/').next().unwrap_or_default())
}

/// A stat's mtime as whole microseconds, the form `pages.mtime` keeps.
fn mtime_of(stat: &Value) -> Option<(u64, i64)> {
    Some((stat.get("size")?.as_u64()?, (stat.get("mtimeMs")?.as_f64()? * 1000.0) as i64))
}

fn logged<T>(what: &str, result: HostResult<T>) -> Option<T> {
    result.map_err(|e| log::warn!("Page history did not record {what} ({})", e.code)).ok()
}

impl History {
    /// After `fs.rename` from `from` to `to` succeeded. `incoming` is the text a save moved in (read from the staged
    /// file); the text it replaced was kept before the rename (`replacing`).
    pub fn renamed(&self, fs: &VaultFs, from: &str, to: &str, incoming: Option<Vec<u8>>, by: &Writer) {
        let now = now_ms();
        let result = (|| -> HostResult<()> {
            if is_staged(from) {
                if !is_page(to) {
                    return Ok(());
                }
                let store = self.store();
                if let Some(new) = incoming {
                    store.record(to, &new, by, now)?;
                }
                if let Some((size, mtime)) = mtime_of(&fs.stat(to)?) {
                    store.seen(to, size, mtime)?;
                }
            } else if to.starts_with(".thoth/tmp/") {
                // A delete through Thoth's temp folder (`deleteFileAtomic`).
                if !reserved(from) {
                    self.store().deleted(from, by, now)?;
                }
            } else if !reserved(from) && !reserved(to) {
                let folder = fs.stat(to)?.get("kind").and_then(Value::as_str) == Some("directory");
                match (folder, is_page(from), is_page(to)) {
                    (true, _, _) | (false, true, true) => self.store().moved(from, to)?,
                    (false, true, false) => drop(self.store().deleted(from, by, now)?),
                    (false, false, true) => {
                        let bytes = fs.read(to)?;
                        self.store().record(to, &bytes, by, now)?;
                    }
                    (false, false, false) => {}
                }
            }
            Ok(())
        })();
        logged("a save", result);
    }

    /// A save from `from` is about to replace the page at `to`, whose text is `old` (read for the compare-and-swap):
    /// keeps that text, called before the rename.
    pub fn replacing(&self, from: &str, to: &str, old: &[u8]) {
        if is_staged(from) && is_page(to) {
            logged("a save", self.store().record_before(to, old, now_ms()));
        }
    }

    /// `vault.trash` of a page or folder succeeded.
    pub fn trashed(&self, path: &str, by: &Writer) {
        logged("a delete", self.store().deleted(path, by, now_ms()));
    }

    /// Starts the worker once: the sweep, the baseline if there is none, prunes, and the watcher's changes.
    pub fn start(self: &Arc<Self>, root: &Path) {
        let mut slot = self.worker.lock().unwrap_or_else(|p| p.into_inner());
        if slot.is_some() {
            return;
        }
        let fd = match crate::open_root_dir(root) {
            Ok(fd) => fd,
            Err(e) => {
                logged::<()>("the folder", Err(e));
                return;
            }
        };
        let fs = VaultFs::new(fd, false);
        let (tx, rx) = std::sync::mpsc::channel();
        let weak = Arc::downgrade(self);
        let root = root.to_path_buf();
        if std::thread::Builder::new().name("thoth-history".into()).spawn(move || run(weak, fs, &root, rx)).is_ok() {
            *slot = Some(tx);
        }
    }

    /// The watcher saw `paths` change (or asks for a rescan).
    pub fn changed(&self, paths: Vec<String>, rescan: bool) {
        if let Some(tx) = self.worker.lock().unwrap_or_else(|p| p.into_inner()).as_ref() {
            let _ = tx.send(if rescan { Job::Rescan } else { Job::Changed(paths) });
        }
    }

    /// The watcher's batch of outside changes, in an order that keeps a renamed page's history whatever order the paths
    /// came in: the pages of a folder renamed whole that prove to be the same move, then removals are marked, then new
    /// and changed files are recorded (a file with the `thoth_id` of a page deleted a moment ago continues it), then the
    /// pages in new folders.
    pub fn outside_batch(&self, fs: &VaultFs, paths: &[String], now: i64) {
        let kind = |p: &str| fs.stat(p).ok().map(|s| s.get("kind").and_then(Value::as_str).map(str::to_owned));
        let mut gone = Vec::new();
        let mut files = Vec::new();
        let mut folders = Vec::new();
        for path in paths {
            match kind(path) {
                Some(None) => gone.push(path.as_str()),
                Some(Some(k)) if k == "directory" => folders.push(path.as_str()),
                Some(Some(_)) => files.push(path.as_str()),
                None => {}
            }
        }
        if !gone.is_empty() && !folders.is_empty() {
            let live: Vec<String> = self.store().live_stats().map(|m| m.into_keys().collect()).unwrap_or_default();
            let under = |dir: &str| -> Vec<String> {
                let prefix = format!("{dir}/");
                let mut pages: Vec<String> = live.iter().filter_map(|p| p.strip_prefix(&prefix).map(str::to_owned)).collect();
                pages.sort();
                pages
            };
            let mut taken = HashSet::new();
            for old in &gone {
                let pages = under(old);
                if pages.is_empty() {
                    continue;
                }
                let found = folders.iter().find(|new| {
                    !taken.contains(*new) && under(new).is_empty() && pages.iter().all(|rest| kind(&format!("{new}/{rest}")) == Some(Some("file".into())))
                });
                let Some(new) = found else { continue };
                taken.insert(*new);
                // The same names are no proof: a page moves only when its file is that page, by its `thoth_id` or the
                // text of its last version. The rest are deleted below and the new folder's files are new pages.
                for rest in &pages {
                    let (from, to) = (format!("{old}/{rest}"), format!("{new}/{rest}"));
                    let Ok(bytes) = fs.read(&to) else { continue };
                    let store = self.store();
                    let page = logged("an outside move", store.live_page(&from)).flatten();
                    let proven = page.and_then(|page| logged("an outside move", store.continues(&bytes, &[page])).flatten());
                    if proven.is_some() {
                        logged("an outside move", store.moved(&from, &to));
                    }
                }
            }
        }
        for path in gone.into_iter().chain(files) {
            logged("an outside change", self.outside(fs, path, now));
        }
        for folder in folders {
            for page in pages_under(fs, folder, 0) {
                logged("an outside change", self.outside(fs, &page, now));
            }
        }
    }

    /// An outside change at `path` (a file or a folder): new text is a version, a path that is gone is deleted. A new
    /// file with the `thoth_id` of a live page whose file is gone is that page, moved; when several pages have the id,
    /// only as `Store::continues` decides.
    pub fn outside(&self, fs: &VaultFs, path: &str, now: i64) -> HostResult<()> {
        let outside = Writer::Outside { closed: false };
        let stat = fs.stat(path)?;
        match stat.get("kind").and_then(Value::as_str) {
            None => drop(self.store().deleted(path, &outside, now)?),
            Some("file") if is_page(path) => {
                let Some((size, mtime)) = mtime_of(&stat) else { return Ok(()) };
                if size as usize <= MAX_PAGE_BYTES {
                    let bytes = fs.read(path)?;
                    let store = self.store();
                    if store.list(path)?.0.is_none()
                        && let Some(id) = std::str::from_utf8(&bytes).ok().and_then(|t| crate::mcp::closed::frontmatter_string(t, "thoth_id"))
                    {
                        let mut missing = Vec::new();
                        for (page, old) in store.live_with_thoth_id(&id)? {
                            if fs.stat(&old)?.is_null() {
                                missing.push((page, old));
                            }
                        }
                        let ids: Vec<i64> = missing.iter().map(|(page, _)| *page).collect();
                        if let Some(page) = store.continues(&bytes, &ids)?
                            && let Some((_, old)) = missing.iter().find(|(p, _)| *p == page)
                        {
                            store.moved(old, path)?;
                        }
                    }
                    store.record(path, &bytes, &outside, now)?;
                }
                self.store().seen(path, size, mtime)?;
            }
            _ => {}
        }
        Ok(())
    }
}

/// The pages in the folder `dir`, walked without following links; skipped folders are not entered.
fn pages_under(fs: &VaultFs, dir: &str, depth: usize) -> Vec<String> {
    let Ok(Value::Array(entries)) = fs.list(dir) else { return Vec::new() };
    let mut out = Vec::new();
    for entry in entries {
        let (Some(name), Some(kind)) = (entry.get("name").and_then(Value::as_str), entry.get("kind").and_then(Value::as_str)) else { continue };
        let path = format!("{dir}/{name}");
        match kind {
            "directory" if depth < 64 && !IGNORED_DIRS.contains(&name) => out.extend(pages_under(fs, &path, depth + 1)),
            "file" if is_page(&path) => out.push(path),
            _ => {}
        }
    }
    out
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct SweepReport {
    pub read: usize,
    pub recorded: usize,
    pub deleted: u64,
}

/// Compares the folder with what the history last saw: only files whose size or mtime differ are read. The first sweep
/// of a Space is its baseline ("First version Thoth saw"), skipping files a cloud service has not downloaded.
pub fn sweep(history: &Arc<History>, fs: &VaultFs, root: &Path, at_open: bool, now: i64) -> HostResult<SweepReport> {
    let mut report = SweepReport::default();
    let baseline = history.store().meta("baseline")?.is_none();
    let by = if baseline { Writer::First } else { Writer::Outside { closed: at_open } };
    let skip: Vec<String> = IGNORED_DIRS.iter().map(|s| (*s).to_owned()).collect();
    let scanned = fs.scan(&skip, true)?;
    let files: Vec<(String, u64, i64)> = scanned
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default()
        .iter()
        .filter(|e| e.get("kind").and_then(Value::as_str) == Some("file"))
        .filter_map(|e| {
            let path = e.get("path")?.as_str()?;
            let (size, mtime) = mtime_of(e)?;
            is_page(path).then(|| (path.to_owned(), size, mtime))
        })
        .collect();
    let known = history.store().live_stats()?;
    // Pages gone first, so a page renamed or moved outside Thoth finds its old row deleted a moment ago and continues it
    // (by its `thoth_id`), whatever order the walk meets the paths in.
    let present: HashSet<&str> = files.iter().map(|(p, _, _)| p.as_str()).collect();
    for path in known.keys().filter(|p| !present.contains(p.as_str())) {
        report.deleted += history.store().deleted(path, &Writer::Outside { closed: at_open }, now)?;
    }
    if baseline {
        history.set_progress(Some((0, files.len() as u64)));
    }
    for (n, chunk) in files.chunks(BATCH).enumerate() {
        // Only the worker still holds the history: every window on the Space closed.
        if Arc::strong_count(history) == 1 {
            return Ok(report);
        }
        for (path, size, mtime) in chunk {
            if known.get(path) == Some(&(Some(*size as i64), Some(*mtime))) {
                continue;
            }
            if *size as usize > MAX_PAGE_BYTES || (baseline && dataless(root, path)) {
                // Too large: noted so History says so. Not downloaded: recorded when it next changes.
                if *size as usize > MAX_PAGE_BYTES {
                    history.store().seen(path, *size, *mtime)?;
                }
                continue;
            }
            let Ok(bytes) = fs.read(path) else { continue };
            report.read += 1;
            // One file per lock, so a save waits for one file at most.
            let store = history.store();
            if store.record(path, &bytes, &by, now)?.is_some() {
                report.recorded += 1;
            }
            store.seen(path, *size, *mtime)?;
        }
        if baseline {
            history.set_progress(Some((((n + 1) * BATCH).min(files.len()) as u64, files.len() as u64)));
        }
    }
    if baseline {
        history.store().set_meta("baseline", &now.to_string())?;
        history.set_progress(None);
    }
    Ok(report)
}

fn run(history: Weak<History>, fs: VaultFs, root: &Path, rx: Receiver<Job>) {
    if let Some(h) = history.upgrade() {
        logged("the folder", sweep(&h, &fs, root, true, now_ms()));
        logged("a prune", prune::prune(&h.store(), now_ms(), CAP_BYTES));
    }
    loop {
        let job = rx.recv_timeout(PRUNE_EVERY);
        let Some(h) = history.upgrade() else { return };
        match job {
            Ok(Job::Changed(paths)) => {
                h.outside_batch(&fs, &paths, now_ms());
            }
            Ok(Job::Rescan) => drop(logged("the folder", sweep(&h, &fs, root, false, now_ms()))),
            Err(RecvTimeoutError::Timeout) => drop(logged("a prune", prune::prune(&h.store(), now_ms(), CAP_BYTES))),
            Err(RecvTimeoutError::Disconnected) => return,
        }
    }
}

/// A file a cloud service keeps only online: reading it would download it. macOS: `SF_DATALESS` in `st_flags` (iCloud
/// Drive and File Provider placeholders; `<sys/stat.h>`). Windows: `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` (OneDrive
/// and other cloud files placeholders) or `FILE_ATTRIBUTE_OFFLINE` (Microsoft's file attribute constants).
fn dataless(root: &Path, path: &str) -> bool {
    let full = path.split('/').fold(root.to_path_buf(), |p, s| p.join(s));
    std::fs::symlink_metadata(full).is_ok_and(|m| placeholder(&m))
}

#[cfg(target_os = "macos")]
fn placeholder(meta: &std::fs::Metadata) -> bool {
    const SF_DATALESS: u32 = 0x4000_0000;
    std::os::macos::fs::MetadataExt::st_flags(meta) & SF_DATALESS != 0
}

#[cfg(windows)]
fn placeholder(meta: &std::fs::Metadata) -> bool {
    const FILE_ATTRIBUTE_OFFLINE: u32 = 0x0000_1000;
    const FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS: u32 = 0x0040_0000;
    std::os::windows::fs::MetadataExt::file_attributes(meta) & (FILE_ATTRIBUTE_OFFLINE | FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS) != 0
}

#[cfg(not(any(target_os = "macos", windows)))]
fn placeholder(_: &std::fs::Metadata) -> bool {
    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pages_are_markdown_outside_skipped_folders() {
        assert!(is_page("a.md") && is_page("d/b.markdown") && is_page("Notes/.hidden.md"));
        assert!(!is_page("a.txt") && !is_page("a.MD") && !is_page(".thoth/x.md") && !is_page(".Thoth/x.md"));
        assert!(!is_page("node_modules/x.md") && !is_page("d/.git/x.md") && !is_page(".obsidian/a.md") && !is_page(""));
    }

    #[test]
    fn a_file_on_disk_is_not_a_placeholder() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("a.md"), "x").unwrap();
        assert!(!dataless(d.path(), "a.md"));
    }
}
