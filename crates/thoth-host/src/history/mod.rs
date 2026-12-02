//! Page history of a Private Space (ADR-0059): earlier versions of its Markdown pages, kept in the app data folder on
//! this computer, never in the notes folder. One SQLite database per Space (`store`), written only by the host with
//! fixed statements; no `sql.*` command reaches it.
pub mod key;
pub mod prune;
pub mod store;
pub mod sweep;

use crate::error::HostResult;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, MutexGuard, Weak};

pub use store::{DeletedPage, Store, VersionSummary, Via, Writer};

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;

/// A page larger than this is not versioned (History says so).
pub const MAX_PAGE_BYTES: usize = 2 * 1024 * 1024;
/// Saves by one writer are one version while the last save is this recent…
pub const GROUP_IDLE_MS: i64 = 5 * MINUTE;
/// …and the version started this recently.
pub const GROUP_LONG_MS: i64 = 15 * MINUTE;
/// The most deleted pages `history.deleted` lists, the most recently deleted first.
pub const MAX_DELETED_LISTED: usize = 500;
/// A new file outside Thoth with the `thoth_id` of a page deleted outside this recently is that page, moved.
pub const REVIVE_MS: i64 = 10 * MINUTE;
/// Every version saved this recently is kept…
pub const KEEP_ALL_MS: i64 = 7 * DAY;
/// …then the newest of each page for each UTC day, until this age.
pub const KEEP_DAILY_MS: i64 = 90 * DAY;
/// The most a Space's history holds (its blobs, compressed); a prune above it goes down to 90 % of it.
pub const CAP_BYTES: u64 = 1024 * 1024 * 1024;

/// One Space's history, shared by every window on it.
pub struct History {
    /// `<data>/spaces/<key>/`.
    pub dir: PathBuf,
    store: Mutex<Store>,
    /// The worker's queue (`sweep::start`); dropping it with the history ends the worker.
    worker: Mutex<Option<std::sync::mpsc::Sender<sweep::Job>>>,
    /// The baseline's progress while it runs: (done, total).
    progress: Mutex<Option<(u64, u64)>>,
}

impl History {
    /// Opens the history in `dir` for the Space at `root`. A database that is damaged is moved aside and a new one
    /// started; `meta.broken` says when.
    pub fn open(dir: PathBuf, root: &Path, vault_id: Option<&str>, now: i64) -> HostResult<History> {
        let db = dir.join(key::FILE);
        let store = match Store::open(&db, now) {
            Err(e) if e.code == "CORRUPT" => {
                log::warn!("Page history was damaged and starts again ({})", e.code);
                key::move_aside(&dir, now)?;
                let store = Store::open(&db, now)?;
                store.set_meta("broken", &now.to_string())?;
                store
            }
            other => other?,
        };
        store.set_meta("root", &root.to_string_lossy())?;
        // Empty when it cannot be read, so an old identity never stands for this folder.
        store.set_meta("root_file", &key::file_id(root).unwrap_or_default())?;
        if let Some(id) = vault_id {
            store.set_meta("vault_id", id)?;
        }
        Ok(History { dir, store: Mutex::new(store), worker: Mutex::new(None), progress: Mutex::new(None) })
    }

    /// The store, one caller at a time.
    pub fn store(&self) -> MutexGuard<'_, Store> {
        self.store.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    pub fn progress(&self) -> Option<(u64, u64)> {
        *self.progress.lock().unwrap_or_else(|p| p.into_inner())
    }

    fn set_progress(&self, value: Option<(u64, u64)>) {
        *self.progress.lock().unwrap_or_else(|p| p.into_inner()) = value;
    }

    /// Makes every later write fail, as a read-only or full disk would (tests).
    #[cfg(test)]
    pub fn break_for_test(&self) {
        self.store().conn.execute_batch("PRAGMA query_only = ON").unwrap();
    }

    /// The first 6 hex characters of the Space key, in backup names.
    pub fn short_key(&self) -> String {
        self.dir.file_name().map(|n| n.to_string_lossy().chars().take(6).collect()).unwrap_or_default()
    }
}

/// The open histories, by folder, so two windows on one Space share one.
#[derive(Default)]
pub struct Histories {
    open: Mutex<HashMap<PathBuf, Weak<History>>>,
}

impl Histories {
    /// The history of the Space at `root` (canonical), whose `.thoth/config.json` holds `config`; `fs` reaches the
    /// Space, to read and write its copy id (`key::COPY_ID`). None without a data folder: a history that vanished at
    /// exit would mislead, so there is none.
    pub fn for_root(
        &self,
        data: Option<&Path>,
        root: &Path,
        config: Option<&[u8]>,
        fs: Option<&crate::vault_fs::VaultFs>,
        now: i64,
    ) -> HostResult<Option<Arc<History>>> {
        let Some(data) = data else { return Ok(None) };
        let base = crate::index_home::canonical_base(data)?;
        let id = config.and_then(key::vault_id);
        // Reading the copy id, deciding and writing one happen under the lock, so two windows opening a copy at once
        // decide once; the exclusive create covers another app writing it in between.
        let mut open = self.open.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        let read = || fs.and_then(|fs| fs.read(key::COPY_ID).ok()).and_then(|b| key::copy_id(&b));
        let copy = read();
        let mut give = |new: &str| match fs?.write(key::COPY_ID, new.as_bytes(), true) {
            Ok(()) => Some(new.to_owned()),
            Err(e) if e.code == "EEXIST" => match read() {
                // Another app wrote one after the read above: that one is used.
                Some(won) if Some(won.as_str()) != copy.as_deref() => Some(won),
                // Still the one read above (copied with the folder) or unreadable: replaced.
                // shortcut: a second app process writing in this moment could be overwritten, lock across processes if two ever run.
                _ => fs?.write(key::COPY_ID, new.as_bytes(), false).ok().map(|()| new.to_owned()),
            },
            Err(_) => None,
        };
        let dir = key::space_key(&base, root, id.as_deref(), copy.as_deref(), &mut give)?;
        open.retain(|_, h| h.strong_count() > 0);
        if let Some(history) = open.get(&dir).and_then(Weak::upgrade) {
            return Ok(Some(history));
        }
        let history = Arc::new(History::open(dir.clone(), root, id.as_deref(), now)?);
        open.insert(dir, Arc::downgrade(&history));
        Ok(Some(history))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const NOW: i64 = 1_800_000_000_000;

    #[test]
    fn two_windows_share_one_history() {
        let d = tempfile::tempdir().unwrap();
        let histories = Histories::default();
        let config = br#"{"vaultId":"id1"}"#;
        let a = histories.for_root(Some(d.path()), Path::new("/n"), Some(config), None, NOW).unwrap().unwrap();
        let b = histories.for_root(Some(d.path()), Path::new("/n"), Some(config), None, NOW).unwrap().unwrap();
        assert!(Arc::ptr_eq(&a, &b));
        assert_eq!(a.short_key().len(), 6);
        let other = histories.for_root(Some(d.path()), Path::new("/m"), Some(br#"{"vaultId":"id2"}"#), None, NOW).unwrap().unwrap();
        assert!(!Arc::ptr_eq(&a, &other));
    }

    #[test]
    fn windows_opening_a_copy_at_once_agree_on_one_copy_id() {
        let d = tempfile::tempdir().unwrap();
        let base = d.path().canonicalize().unwrap();
        let (data, old, copy) = (base.join("data"), base.join("Notes"), base.join("Notes copy"));
        let config = br#"{"vaultId":"id1"}"#;
        for root in [&old, &copy] {
            std::fs::create_dir_all(root.join(".thoth")).unwrap();
            std::fs::write(root.join(".thoth/config.json"), config).unwrap();
        }
        let histories = Histories::default();
        let fs_old = crate::vault_fs::VaultFs::new(crate::open_root_dir(&old).unwrap(), false);
        let original = histories.for_root(Some(&data), &old, Some(config), Some(&fs_old), NOW).unwrap().unwrap();
        let opened: Vec<_> = std::thread::scope(|s| {
            let open = || {
                let fs = crate::vault_fs::VaultFs::new(crate::open_root_dir(&copy).unwrap(), false);
                histories.for_root(Some(&data), &copy, Some(config), Some(&fs), NOW).unwrap().unwrap()
            };
            let all: Vec<_> = (0..8).map(|_| s.spawn(open)).collect();
            all.into_iter().map(|h| h.join().unwrap()).collect()
        });
        assert!(opened.iter().all(|h| Arc::ptr_eq(h, &opened[0])));
        assert_ne!(opened[0].dir, original.dir);
        assert!(key::copy_id(&std::fs::read(copy.join(key::COPY_ID)).unwrap()).is_some());
        // The id in the folder is the one its history was chosen by: a later open, in a new app run, finds it again.
        let dir = opened[0].dir.clone();
        drop(opened);
        let again = crate::vault_fs::VaultFs::new(crate::open_root_dir(&copy).unwrap(), false);
        assert_eq!(Histories::default().for_root(Some(&data), &copy, Some(config), Some(&again), NOW).unwrap().unwrap().dir, dir);
    }

    #[test]
    fn no_data_folder_means_history_off() {
        assert!(Histories::default().for_root(None, Path::new("/n"), None, None, NOW).unwrap().is_none());
    }

    #[test]
    fn a_corrupt_database_is_moved_aside_and_a_new_one_started() {
        let d = tempfile::tempdir().unwrap();
        let histories = Histories::default();
        let dir = histories.for_root(Some(d.path()), Path::new("/n"), None, None, NOW).unwrap().unwrap().dir.clone();
        std::fs::write(dir.join(key::FILE), vec![0x5a; 8192]).unwrap();
        let _ = std::fs::remove_file(dir.join("history.sqlite-wal"));
        let _ = std::fs::remove_file(dir.join("history.sqlite-shm"));
        let history = histories.for_root(Some(d.path()), Path::new("/n"), None, None, NOW + 1).unwrap().unwrap();
        assert_eq!(history.store().meta("broken").unwrap(), Some((NOW + 1).to_string()));
        let kept = dir.join(format!("history.sqlite.broken-{}", &crate::mcp::log::iso((NOW / 1000) as u64)[..10]));
        assert_eq!(std::fs::read(kept).unwrap(), vec![0x5a; 8192]);
        history.store().record("a.md", b"1", &Writer::You, NOW).unwrap();
    }
}
