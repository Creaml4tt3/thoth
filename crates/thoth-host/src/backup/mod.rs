//! Backups of a Private Space (ADR-0059, spec §2): a dated ZIP of its files in a folder the user picked, the newest
//! 10 kept, made once a day while a window of the Space is open and on "Back up now". The settings are per Space and
//! per computer, in `<data>/spaces/<key>/backup.json` (owner-only), next to the Space's history.
pub mod names;
pub mod restore;
pub mod write;

use crate::error::{HostError, HostResult};
use crate::vault_fs::VaultFs;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard};
use write::Failure;

/// Backups of one Space kept in its folder.
pub const KEEP: usize = 10;
/// A daily run makes a backup only when the last good one is older than this.
pub const DUE_MS: i64 = 24 * 3600 * 1000;
const FILE: &str = "backup.json";

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    /// The folder the user picked; None: backups are off.
    pub folder: Option<String>,
    /// The folder before "Stop backing up", for "Turn back on"; None while backups are on.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_folder: Option<String>,
    pub last: Option<Last>,
    pub last_good: Option<Good>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Last {
    pub at: i64,
    pub ok: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Good {
    pub at: i64,
    pub file: String,
    pub files: u64,
    pub bytes: u64,
}

/// One Space's backups in this host: one run at a time however many windows ask, and its progress.
#[derive(Default)]
pub struct Space {
    run: Mutex<()>,
    running: Mutex<Option<(u64, u64)>>,
}

#[derive(Default)]
pub struct Backups {
    spaces: Mutex<HashMap<PathBuf, Arc<Space>>>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

pub fn load(dir: &Path) -> Settings {
    std::fs::read(dir.join(FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

pub fn save(dir: &Path, settings: &Settings) -> HostResult<()> {
    let bytes = serde_json::to_vec(settings).map_err(|e| HostError::internal(e.to_string()))?;
    crate::mcp::write_private(&dir.join(FILE), &bytes)
}

/// What a backup run needs to know about the Space.
pub struct Target<'a> {
    /// `<data>/spaces/<key>/`: its settings, and its key (the folder's name).
    pub dir: &'a Path,
    pub fs: &'a VaultFs,
    pub root: &'a Path,
    pub data: Option<&'a Path>,
    /// The Space's name, as its folder is called.
    pub space: &'a str,
    pub app: &'a str,
}

impl Target<'_> {
    fn key(&self) -> String {
        self.dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
    }
}

impl Backups {
    fn space(&self, dir: &Path) -> Arc<Space> {
        lock(&self.spaces).entry(dir.to_path_buf()).or_default().clone()
    }

    /// `BackupStatus`: the folder, the last run and the last good one, a run going on, how many backups are kept.
    pub fn status(&self, target: &Target) -> Value {
        let settings = load(target.dir);
        let kept = settings.folder.as_deref().map_or(0, |folder| {
            std::fs::read_dir(folder).map_or(0, |entries| {
                // As rotation counts: the name and the manifest's full key, read from at most its first 64 KiB.
                let key = target.key();
                let ours = |e: &std::fs::DirEntry| e.file_name().to_str().is_some_and(|n| names::is_ours(n, &key).is_some());
                entries.filter_map(Result::ok).filter(|e| ours(e) && write::manifest_key(&e.path()).as_deref() == Some(key.as_str())).count()
            })
        });
        let running = lock(&self.space(target.dir).running).map(|(done, total)| json!({ "done": done, "total": total }));
        json!({ "folder": settings.folder, "stoppedFolder": settings.last_folder, "last": settings.last, "lastGood": settings.last_good, "running": running, "kept": kept })
    }

    /// Backs up to the folder the user picked: the folder must exist and be outside the Space and the data folder.
    pub fn choose(&self, target: &Target, picked: &Path) -> HostResult<Value> {
        let folder = crate::paths::canonicalize_path(picked).map_err(|e| HostError::io(&e, "open", "the picked folder"))?;
        let within = |base: &Path| crate::paths::is_within(&folder, base);
        if within(target.root) || target.data.is_some_and(within) {
            return Err(HostError::not_allowed("Backups go to a folder outside the Private Space and outside Thoth's own folder"));
        }
        let mut settings = load(target.dir);
        settings.folder = Some(folder.to_string_lossy().into_owned());
        settings.last_folder = None;
        save(target.dir, &settings)?;
        Ok(self.status(target))
    }

    /// Turns backups off and keeps the folder as `last_folder`, for "Turn back on"; the backups in it stay.
    pub fn stop(&self, target: &Target) -> HostResult<Value> {
        let mut settings = load(target.dir);
        if let Some(folder) = settings.folder.take() {
            settings.last_folder = Some(folder);
        }
        save(target.dir, &settings)?;
        Ok(self.status(target))
    }

    /// "Turn back on": backs up again to the folder used before "Stop backing up", when it is still there.
    pub fn resume(&self, target: &Target) -> HostResult<Value> {
        let Some(folder) = load(target.dir).last_folder else { return Err(HostError::bad_argument("Choose a folder for backups first")) };
        if !Path::new(&folder).is_dir() {
            return Err(HostError::new("ENOENT", "The backup folder isn't there anymore (is the drive connected?). Choose a folder instead."));
        }
        self.choose(target, Path::new(&folder))
    }

    /// A backup now, or with `auto` only when backups are on and the last good one is a day old. A run already going
    /// (another window's) is joined: this one returns at once with its progress.
    pub fn run(&self, target: &Target, auto: bool, now: i64) -> HostResult<Value> {
        let space = self.space(target.dir);
        let Ok(_one_at_a_time) = space.run.try_lock() else { return Ok(self.status(target)) };
        let mut settings = load(target.dir);
        let Some(folder) = settings.folder.clone() else {
            return if auto { Ok(self.status(target)) } else { Err(HostError::bad_argument("Choose a folder for backups first")) };
        };
        if auto && settings.last_good.as_ref().is_some_and(|g| now - g.at < DUE_MS) {
            return Ok(self.status(target));
        }
        *lock(&space.running) = Some((0, 0));
        let key = target.key();
        let result = write::write_backup(
            target.fs,
            target.root,
            target.data,
            target.space,
            Path::new(&folder),
            &key,
            target.app,
            chrono::Local::now(),
            &mut |done, total| *lock(&space.running) = Some((done, total)),
            &AtomicBool::new(false),
        );
        *lock(&space.running) = None;
        match result {
            Ok(written) => {
                if let Err(e) = write::rotate(Path::new(&folder), &key, KEEP, &written.file) {
                    log::warn!("Old backups were not rotated ({:?})", e.kind());
                }
                settings.last = Some(Last { at: now, ok: true, reason: None });
                settings.last_good = Some(Good { at: now, file: written.file, files: written.files, bytes: written.bytes });
            }
            Err(failure) => {
                if let Failure::Failed(code) = &failure {
                    log::warn!("A backup failed ({code})");
                }
                settings.last = Some(Last { at: now, ok: false, reason: Some(failure.reason().to_owned()) });
            }
        }
        save(target.dir, &settings)?;
        Ok(self.status(target))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backup::write::tests::{Fixture, KEY, fixture};

    const NOW: i64 = 1_800_000_000_000;

    struct Space_ {
        f: Fixture,
        dir: PathBuf,
    }

    fn space() -> Space_ {
        let f = fixture(&[("a.md", b"# A"), ("b.md", b"# B")]);
        let dir = f.root.parent().unwrap().join("data").join(KEY);
        std::fs::create_dir_all(&dir).unwrap();
        Space_ { f, dir }
    }

    impl Space_ {
        fn target(&self) -> Target<'_> {
            Target { dir: &self.dir, fs: &self.f.fs, root: &self.f.root, data: None, space: "Notes", app: "0.14.0" }
        }
        fn zips(&self) -> usize {
            std::fs::read_dir(&self.f.dest).unwrap().filter(|e| e.as_ref().unwrap().file_name().to_string_lossy().ends_with(".zip")).count()
        }
    }

    #[test]
    fn run_auto_does_nothing_when_off() {
        let s = space();
        let backups = Backups::default();
        let status = backups.run(&s.target(), true, NOW).unwrap();
        assert_eq!(status["folder"], Value::Null);
        assert_eq!(backups.run(&s.target(), false, NOW).unwrap_err().code, "BAD_ARGUMENT");
    }

    #[test]
    fn run_auto_waits_24_hours_after_the_last_good_and_run_now_always_runs() {
        let s = space();
        let backups = Backups::default();
        backups.choose(&s.target(), &s.f.dest).unwrap();
        backups.run(&s.target(), true, NOW).unwrap();
        assert_eq!(s.zips(), 1);
        let status = backups.run(&s.target(), true, NOW + DUE_MS - 1).unwrap();
        assert_eq!(status["lastGood"]["at"], NOW);
        assert_eq!(status["lastGood"]["files"], 2);
        assert_eq!(status["kept"], 1);
        // A file with this Space's name pattern but another key is not one of its backups.
        let twin = names::backup_name("Notes", KEY, write::tests::now() - chrono::Duration::days(400));
        write::tests::fake_backup(&s.f.dest, &twin, Some(write::tests::TWIN));
        assert_eq!(backups.status(&s.target())["kept"], 1);
        std::fs::remove_file(s.f.dest.join(&twin)).unwrap();
        let status = backups.run(&s.target(), false, NOW + 1).unwrap();
        assert_eq!(status["lastGood"]["at"], NOW + 1);
    }

    #[test]
    fn two_windows_make_one_backup() {
        let s = space();
        let backups = Arc::new(Backups::default());
        backups.choose(&s.target(), &s.f.dest).unwrap();
        let space = backups.space(&s.dir);
        let held = space.run.lock().unwrap();
        // While one runs, another window's call returns at once.
        let status = backups.run(&s.target(), false, NOW).unwrap();
        assert_eq!(status["last"], Value::Null);
        drop(held);
        backups.run(&s.target(), true, NOW).unwrap();
        backups.run(&s.target(), true, NOW + 1000).unwrap();
        assert_eq!(s.zips(), 1);
    }

    #[test]
    fn a_failure_keeps_last_good() {
        let s = space();
        let backups = Backups::default();
        backups.choose(&s.target(), &s.f.dest).unwrap();
        backups.run(&s.target(), false, NOW).unwrap();
        let mut settings = load(&s.dir);
        settings.folder = Some(s.f.dest.join("unplugged").to_string_lossy().into_owned());
        save(&s.dir, &settings).unwrap();
        let status = backups.run(&s.target(), false, NOW + 1).unwrap();
        assert_eq!(status["last"], json!({ "at": NOW + 1, "ok": false, "reason": "missing" }));
        assert_eq!(status["lastGood"]["at"], NOW);
    }

    #[test]
    fn stop_forgets_the_folder_and_keeps_the_zips() {
        let s = space();
        let backups = Backups::default();
        backups.choose(&s.target(), &s.f.dest).unwrap();
        backups.run(&s.target(), false, NOW).unwrap();
        assert_eq!(backups.stop(&s.target()).unwrap()["folder"], Value::Null);
        assert_eq!(s.zips(), 1);
    }

    #[test]
    fn stop_keeps_the_last_folder_and_turn_back_on_restores_it() {
        let s = space();
        let backups = Backups::default();
        let folder = backups.choose(&s.target(), &s.f.dest).unwrap()["folder"].clone();
        assert_eq!(backups.status(&s.target())["stoppedFolder"], Value::Null);
        let stopped = backups.stop(&s.target()).unwrap();
        assert_eq!((stopped["folder"].clone(), stopped["stoppedFolder"].clone()), (Value::Null, folder.clone()));
        // Stopped twice still knows the folder, and a stopped folder never gets a scheduled backup.
        backups.stop(&s.target()).unwrap();
        backups.run(&s.target(), true, NOW).unwrap();
        assert_eq!(s.zips(), 0);
        let on = backups.resume(&s.target()).unwrap();
        assert_eq!((on["folder"].clone(), on["stoppedFolder"].clone()), (folder, Value::Null));
    }

    #[test]
    fn turn_back_on_a_missing_folder_says_so_and_stays_off() {
        let s = space();
        let backups = Backups::default();
        let gone = s.f.dest.join("unplugged");
        std::fs::create_dir(&gone).unwrap();
        backups.choose(&s.target(), &gone).unwrap();
        backups.stop(&s.target()).unwrap();
        std::fs::remove_dir(&gone).unwrap();
        assert_eq!(backups.resume(&s.target()).unwrap_err().code, "ENOENT");
        let status = backups.status(&s.target());
        assert_eq!(status["folder"], Value::Null);
        assert!(status["stoppedFolder"].is_string());
        assert_eq!(backups.run(&s.target(), true, NOW).unwrap()["last"], Value::Null);
    }

    #[test]
    fn choose_refuses_a_folder_inside_the_space() {
        let s = space();
        std::fs::create_dir(s.f.root.join("Backups")).unwrap();
        assert_eq!(Backups::default().choose(&s.target(), &s.f.root.join("Backups")).unwrap_err().code, "NOT_ALLOWED");
    }

    #[test]
    fn backup_json_is_owner_only() {
        let s = space();
        Backups::default().choose(&s.target(), &s.f.dest).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(s.dir.join(FILE)).unwrap().permissions().mode() & 0o777, 0o600);
        }
    }
}
