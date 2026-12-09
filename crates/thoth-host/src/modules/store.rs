//! The modules' files on disk (ADR-0055, plan §5; meaning search, spec 2026-12-07 part 1):
//!
//! ```text
//! <app-data>/modules/ocr/state.json                 { "autoUpdate": false, "serial": 0, "active": {...}, "previous": {...},
//!                                                     "meaningAutoUpdate": false, "meaningSerial": 0 }
//! <app-data>/modules/ocr/runtime/<version>/         thoth-ocr, ONNX Runtime, NOTICE.txt, files.json
//! <app-data>/modules/ocr/models/<fast|second>/<version>/
//! <app-data>/modules/ocr/meaning/program/<version>/ thoth-embed, NOTICE.txt, files.json
//! <app-data>/modules/ocr/meaning/models/<id>.<version>/   model.onnx, its weights, tokenizer.json, config.json
//! ```
//!
//! The folder keeps OCR's name: renaming it would move every installed OCR. ONNX Runtime is the `runtime` folder's,
//! shared: it is kept while an OCR model or meaning search is installed, and goes with the last of them.
//!
//! A download goes to `<version>.part/`: each `.gz` is hashed while it streams and decompressed only after its SHA-256
//! matches. The finished folder is renamed to `<version>/` and becomes active; the previous one is kept until
//! `forget_previous` (after the new one read the test image). `files.json` records the SHA-256 of each decompressed
//! file, which `verify` checks again before each run. Stale `.part` folders are removed when the store opens.
//!
//! Remove of an OCR model is a rename into `<root>/.removed/<fast|second>/<version>/` (ONNX Runtime with the last one,
//! into `.removed/runtime/<version>/`), so Undo can rename it back. Nothing there is installed or counted; it is deleted
//! when Undo can no longer run, when that part is downloaded again, and when the store opens.
use super::catalog::{ModelId, ModuleFile, plain_name};
use crate::error::{HostError, HostResult};
use crate::install::Failure;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, MutexGuard, mpsc};
use std::time::Duration;

/// Reads `reader` to its end on a thread of its own: chunks, then an empty one at the end, or the error. When the
/// receiver goes (Cancel), the thread ends at its next chunk, or when the download's own deadline closes the stream.
fn read_on_a_thread(mut reader: Box<dyn Read + Send>) -> mpsc::Receiver<std::io::Result<Vec<u8>>> {
    let (send, receive) = mpsc::sync_channel(4);
    std::thread::spawn(move || {
        let mut buf = vec![0u8; 64 * 1024];
        loop {
            let chunk = match reader.read(&mut buf) {
                Ok(n) => Ok(buf[..n].to_vec()),
                Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
                Err(e) => Err(e),
            };
            let last = !matches!(&chunk, Ok(c) if !c.is_empty());
            if send.send(chunk).is_err() || last {
                break;
            }
        }
    });
    receive
}

/// Where a set of files goes.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Dest {
    /// `runtime.json`'s files: thoth-ocr and ONNX Runtime (OCR's and meaning search's).
    Runtime,
    Model(ModelId),
    /// thoth-embed (the meaning list's program).
    Embed,
    /// The meaning model, its version `<id>.<version>`.
    Meaning,
}

/// Opens a URL for reading, at most `max` bytes (the listed size). The real one is `links::fetch`'s fetcher.
pub trait Fetch: Send + Sync {
    fn open(&self, url: &str, max: u64) -> Result<Box<dyn Read + Send>, Failure>;
}

/// A finished download, not active yet.
#[derive(Debug, PartialEq, Eq)]
pub struct Staged {
    pub dest: Dest,
    pub version: String,
    pub path: PathBuf,
}

/// What is installed: each part's active version and its bytes on disk.
#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub struct Installed {
    pub runtime: Option<String>,
    pub fast: Option<String>,
    pub second: Option<String>,
    pub embed: Option<String>,
    pub meaning: Option<String>,
    pub bytes: u64,
}

pub struct Store {
    root: PathBuf,
    /// One change to `state.json` at a time.
    lock: Mutex<()>,
}

/// `state.json`. Unknown or broken: the defaults (nothing active, auto-update off).
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct State {
    auto_update: bool,
    serial: u64,
    /// Active version per dest key (`runtime`, `fast`, `second`).
    active: BTreeMap<String, String>,
    /// The version kept until the new one passed its test.
    previous: BTreeMap<String, String>,
    meaning_auto_update: bool,
    /// The serial of the last signed meaning list read.
    meaning_serial: u64,
}

impl Dest {
    fn key(self) -> &'static str {
        match self {
            Self::Runtime => "runtime",
            Self::Model(id) => id.as_str(),
            Self::Embed => "embed",
            Self::Meaning => "meaning",
        }
    }

    const ALL: [Dest; 5] = [Dest::Runtime, Dest::Model(ModelId::Fast), Dest::Model(ModelId::Second), Dest::Embed, Dest::Meaning];

    fn dir(self, root: &Path) -> PathBuf {
        match self {
            Self::Runtime => root.join("runtime"),
            Self::Model(id) => root.join("models").join(id.as_str()),
            Self::Embed => root.join("meaning").join("program"),
            Self::Meaning => root.join("meaning").join("models"),
        }
    }
}

fn read_state(root: &Path) -> State {
    std::fs::read(root.join(STATE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

/// The active folder of `dest` in the store at `root`, read from `state.json` alone: no folder is touched, so another
/// process (a `thoth-mcp`) may ask while the app downloads. Asked again at every start, never kept (Head of Development,
/// rule 3): an update makes another folder active.
pub fn active_in(root: &Path, dest: Dest) -> Option<PathBuf> {
    let version = read_state(root).active.remove(dest.key())?;
    plain_name(&version).ok()?;
    Some(dest.dir(root).join(version))
}

/// The files `dir`'s `files.json` lists, and `files.json` itself; `None` when it can't be read or names an unsafe file.
pub fn listed_files(dir: &Path) -> Option<Vec<String>> {
    let hashes = std::fs::read(dir.join(FILES)).ok().and_then(|b| serde_json::from_slice::<BTreeMap<String, String>>(&b).ok())?;
    let mut names: Vec<String> = hashes.into_keys().collect();
    names.iter().all(|n| plain_name(n).is_ok()).then(|| {
        names.push(FILES.to_owned());
        names
    })
}

/// Every file of `dir` hashes as its `files.json` says.
pub fn verified(dir: &Path) -> bool {
    let Some(hashes) = std::fs::read(dir.join(FILES)).ok().and_then(|b| serde_json::from_slice::<BTreeMap<String, String>>(&b).ok()) else {
        return false;
    };
    hashes.into_iter().all(|(name, want)| {
        plain_name(&name).is_ok()
            && std::fs::File::open(dir.join(&name)).is_ok_and(|mut file| {
                let mut hash = Sha256::new();
                std::io::copy(&mut file, &mut hash).is_ok() && hex(&hash.finalize()) == want
            })
    })
}

const STATE: &str = "state.json";
const FILES: &str = "files.json";
/// Removed parts held for Undo.
const HELD: &str = ".removed";

/// What Undo answers when the files it would put back are gone (its time ran out, or the model was downloaded again).
pub fn not_held() -> HostError {
    HostError::new("OCR_NOT_HELD", "It couldn't be put back. Download it again.")
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

fn disk(e: &std::io::Error) -> Failure {
    if e.kind() == std::io::ErrorKind::StorageFull { Failure::Disk } else { Failure::Failed }
}

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn folder_size(dir: &Path) -> u64 {
    std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| match e.metadata() {
            Ok(m) if m.is_dir() => folder_size(&e.path()),
            Ok(m) => m.len(),
            Err(_) => 0,
        })
        .sum()
}

impl Store {
    /// The store at `root` (`<app-data>/modules/ocr`). Every folder that is not an active version goes: stale `.part`
    /// downloads, a version that never passed its test (the app quit while checking), and an old version a running read
    /// kept from being deleted (Windows).
    pub fn open(root: PathBuf) -> Store {
        let store = Store { root, lock: Mutex::new(()) };
        // What a Remove held for Undo when the app quit or crashed.
        let _ = std::fs::remove_dir_all(store.root.join(HELD));
        let state = store.state();
        if !state.previous.is_empty() {
            let _ = store.change(|s| s.previous.clear());
        }
        for dest in Dest::ALL {
            let active = state.active.get(dest.key());
            for e in std::fs::read_dir(store.dir(dest)).into_iter().flatten().flatten() {
                if active.is_none_or(|v| e.file_name().to_str() != Some(v.as_str())) {
                    let _ = std::fs::remove_dir_all(e.path());
                }
            }
        }
        store
    }

    fn dir(&self, dest: Dest) -> PathBuf {
        dest.dir(&self.root)
    }

    fn state(&self) -> State {
        read_state(&self.root)
    }

    /// The store's folder (`<app-data>/modules/ocr`).
    pub fn root(&self) -> &Path {
        &self.root
    }

    fn change(&self, f: impl FnOnce(&mut State)) -> HostResult<()> {
        let _one = locked(&self.lock);
        let mut state = self.state();
        f(&mut state);
        std::fs::create_dir_all(&self.root).map_err(|e| HostError::io(&e, "mkdir", "modules"))?;
        let mut tmp = tempfile::NamedTempFile::new_in(&self.root).map_err(|e| HostError::io(&e, "write", STATE))?;
        tmp.write_all(serde_json::to_string(&state).unwrap_or_default().as_bytes()).map_err(|e| HostError::io(&e, "write", STATE))?;
        tmp.persist(self.root.join(STATE)).map_err(|e| HostError::io(&e.error, "rename", STATE))?;
        Ok(())
    }

    pub fn installed(&self) -> Installed {
        let state = self.state();
        let get = |k: &str| state.active.get(k).cloned();
        Installed {
            runtime: get("runtime"),
            fast: get("fast"),
            second: get("second"),
            embed: get("embed"),
            meaning: get("meaning"),
            bytes: folder_size(&self.root.join("runtime")) + folder_size(&self.root.join("models")) + folder_size(&self.root.join("meaning")),
        }
    }

    /// Bytes on disk of meaning search's own folders (the program and the model; ONNX Runtime is shared).
    pub fn meaning_bytes(&self) -> u64 {
        folder_size(&self.root.join("meaning"))
    }

    pub fn meaning_auto_update(&self) -> bool {
        self.state().meaning_auto_update
    }

    pub fn set_meaning_auto_update(&self, on: bool) -> HostResult<()> {
        self.change(|s| s.meaning_auto_update = on)
    }

    /// The serial of the last signed meaning list read (0: none).
    pub fn meaning_serial(&self) -> u64 {
        self.state().meaning_serial
    }

    pub fn set_meaning_serial(&self, serial: u64) -> HostResult<()> {
        self.change(|s| s.meaning_serial = s.meaning_serial.max(serial))
    }

    /// Bytes on disk of one model's folder (every version kept).
    pub fn model_bytes(&self, id: ModelId) -> u64 {
        folder_size(&self.dir(Dest::Model(id)))
    }

    pub fn auto_update(&self) -> bool {
        self.state().auto_update
    }

    pub fn set_auto_update(&self, on: bool) -> HostResult<()> {
        self.change(|s| s.auto_update = on)
    }

    /// The serial of the last signed list read (0: none).
    pub fn serial(&self) -> u64 {
        self.state().serial
    }

    pub fn set_serial(&self, serial: u64) -> HostResult<()> {
        self.change(|s| s.serial = s.serial.max(serial))
    }

    /// The active folder of `dest`, if any.
    pub fn active(&self, dest: Dest) -> Option<PathBuf> {
        active_in(&self.root, dest)
    }

    /// Downloads `files` (version `version`) for `dest` into a `.part` folder and renames it to the version's folder.
    /// Nothing is left behind on failure.
    pub fn install(
        &self,
        dest: Dest,
        version: &str,
        files: &[ModuleFile],
        fetch: &dyn Fetch,
        progress: &mut dyn FnMut(u64, Option<u64>),
        cancel: &AtomicBool,
    ) -> Result<Staged, Failure> {
        plain_name(version).map_err(|_| Failure::Verify)?;
        for f in files {
            plain_name(&f.name).map_err(|_| Failure::Verify)?;
        }
        // A new copy replaces what a Remove held for Undo.
        if matches!(dest, Dest::Runtime | Dest::Model(_)) {
            self.drop_held(dest);
        }
        let dir = self.dir(dest);
        let part = dir.join(format!("{version}.part"));
        let _ = std::fs::remove_dir_all(&part);
        std::fs::create_dir_all(&part).map_err(|e| disk(&e))?;
        let result = self.download(&part, files, fetch, progress, cancel).and_then(|()| {
            let path = dir.join(version);
            // Installing the active version again (a repair) is refused: it would replace files in use.
            if self.state().active.get(dest.key()).is_some_and(|v| v == version) {
                return Err(Failure::Failed);
            }
            let _ = std::fs::remove_dir_all(&path);
            std::fs::rename(&part, &path).map_err(|e| disk(&e))?;
            Ok(Staged { dest, version: version.to_owned(), path })
        });
        if result.is_err() {
            let _ = std::fs::remove_dir_all(&part);
        }
        result
    }

    fn download(
        &self,
        part: &Path,
        files: &[ModuleFile],
        fetch: &dyn Fetch,
        progress: &mut dyn FnMut(u64, Option<u64>),
        cancel: &AtomicBool,
    ) -> Result<(), Failure> {
        let total: u64 = files.iter().map(|f| f.size).sum();
        let mut received = 0u64;
        let mut hashes = BTreeMap::new();
        progress(0, Some(total));
        for f in files {
            let gz_path = part.join(format!("{}.gz", f.name));
            let reader = fetch.open(&f.url, f.size)?;
            let mut out = std::fs::File::create(&gz_path).map_err(|e| disk(&e))?;
            let mut hash = Sha256::new();
            let mut got = 0u64;
            let chunks = read_on_a_thread(reader);
            loop {
                if cancel.load(Ordering::SeqCst) {
                    return Err(Failure::Cancelled);
                }
                // A server that stops sending must not hold Cancel: wait in short steps.
                let chunk = match chunks.recv_timeout(Duration::from_millis(200)) {
                    Ok(Ok(chunk)) if chunk.is_empty() => break,
                    Ok(Ok(chunk)) => chunk,
                    Err(mpsc::RecvTimeoutError::Timeout) => continue,
                    Ok(Err(_)) | Err(mpsc::RecvTimeoutError::Disconnected) => return Err(Failure::Offline),
                };
                got += chunk.len() as u64;
                if got > f.size {
                    return Err(Failure::Verify);
                }
                hash.update(&chunk);
                out.write_all(&chunk).map_err(|e| disk(&e))?;
                received += chunk.len() as u64;
                progress(received, Some(total));
            }
            if cancel.load(Ordering::SeqCst) {
                return Err(Failure::Cancelled);
            }
            out.sync_all().map_err(|e| disk(&e))?;
            drop(out);
            if got != f.size || !hex(&hash.finalize()).eq_ignore_ascii_case(&f.sha256) {
                return Err(Failure::Verify);
            }
            // Only now, with the .gz checked, is it decompressed.
            let plain = part.join(&f.name);
            let mut buf = vec![0u8; 64 * 1024];
            let mut decoder = flate2::read::GzDecoder::new(std::fs::File::open(&gz_path).map_err(|e| disk(&e))?);
            let mut file = std::fs::File::create(&plain).map_err(|e| disk(&e))?;
            let mut hash = Sha256::new();
            loop {
                let n = decoder.read(&mut buf).map_err(|_| Failure::Verify)?;
                if n == 0 {
                    break;
                }
                hash.update(&buf[..n]);
                file.write_all(&buf[..n]).map_err(|e| disk(&e))?;
            }
            file.sync_all().map_err(|e| disk(&e))?;
            #[cfg(unix)]
            if f.executable {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(&plain, std::fs::Permissions::from_mode(0o755)).map_err(|e| disk(&e))?;
            }
            let _ = std::fs::remove_file(&gz_path);
            hashes.insert(f.name.clone(), hex(&hash.finalize()));
        }
        std::fs::write(part.join(FILES), serde_json::to_vec(&hashes).unwrap_or_default()).map_err(|e| disk(&e))
    }

    /// Makes `staged` the active version; the one active before stays on disk as the previous.
    pub fn activate(&self, staged: &Staged) -> HostResult<()> {
        let key = staged.dest.key();
        let mut dropped = None;
        self.change(|s| {
            if let Some(old) = s.active.insert(key.to_owned(), staged.version.clone()).filter(|old| *old != staged.version) {
                // Only one previous is kept: an older one still waiting goes now.
                dropped = s.previous.insert(key.to_owned(), old).filter(|p| *p != staged.version);
            }
        })?;
        if let Some(old) = dropped {
            let _ = std::fs::remove_dir_all(self.dir(staged.dest).join(old));
        }
        Ok(())
    }

    /// Goes back to the previous version after `staged` failed its test image, and deletes `staged`.
    pub fn roll_back(&self, staged: &Staged) -> HostResult<()> {
        let key = staged.dest.key();
        self.change(|s| {
            if s.active.get(key) == Some(&staged.version) {
                match s.previous.remove(key) {
                    Some(previous) => s.active.insert(key.to_owned(), previous),
                    None => s.active.remove(key),
                };
            }
        })?;
        std::fs::remove_dir_all(&staged.path).map_err(|e| HostError::io(&e, "remove", &staged.version))
    }

    /// Deletes the previous version of `dest`.
    pub fn forget_previous(&self, dest: Dest) -> HostResult<()> {
        let mut gone = None;
        self.change(|s| gone = s.previous.remove(dest.key()))?;
        if let Some(old) = gone {
            std::fs::remove_dir_all(self.dir(dest).join(&old)).map_err(|e| HostError::io(&e, "remove", &old))?;
        }
        Ok(())
    }

    /// Removes an OCR model, and ONNX Runtime with the last one unless meaning search still needs it, by renaming their
    /// active folders into `.removed/` for `restore` (Undo): instant, nothing copied. A folder that can't be moved
    /// (Windows: a file in use) is deleted as Remove always did, and can't be put back. True: the model was kept.
    pub fn hold(&self, id: ModelId) -> HostResult<bool> {
        let model = Dest::Model(id);
        let active = self.state().active;
        let kept = std::cell::Cell::new(false);
        self.drop_held(model);
        self.remove_dests_with(&[model], id.as_str(), &|dir| {
            if let Some(dest) = [model, Dest::Runtime].into_iter().find(|d| self.dir(*d) == dir)
                && let Some(version) = active.get(dest.key()).filter(|v| plain_name(v).is_ok())
            {
                let to = self.held_dir(dest);
                let _ = std::fs::remove_dir_all(&to);
                match std::fs::create_dir_all(&to).and_then(|()| std::fs::rename(dir.join(version), to.join(version))) {
                    Ok(()) => kept.set(kept.get() || dest == model),
                    Err(e) => {
                        log::warn!("A removed module could not be kept for Undo ({}: {:?})", dest.key(), e.kind());
                        self.drop_held(dest);
                    }
                }
            }
            // What is left: other versions (usually none).
            std::fs::remove_dir_all(dir)
        })?;
        let _ = std::fs::remove_dir(self.root.join("models"));
        Ok(kept.get())
    }

    /// Undo of `hold`: renames the model back, and ONNX Runtime too when it went with it and nothing installed one since,
    /// and makes them active again; no download and no check (every read verifies the files anyway). `not_held` when
    /// the files are gone or a newer copy of the model is installed.
    pub fn restore(&self, id: ModelId) -> HostResult<()> {
        let model = Dest::Model(id);
        let active = self.state().active;
        if active.contains_key(model.key()) {
            return Err(not_held());
        }
        let version = self.held_version(model).ok_or_else(not_held)?;
        let runtime = if active.contains_key(Dest::Runtime.key()) { None } else { Some(self.held_version(Dest::Runtime).ok_or_else(not_held)?) };
        let back =
            |dest: Dest, v: &str| std::fs::create_dir_all(self.dir(dest)).and_then(|()| std::fs::rename(self.held_dir(dest).join(v), self.dir(dest).join(v)));
        let failed = |e: std::io::Error| HostError::io(&e, "rename", id.as_str());
        back(model, &version).map_err(failed)?;
        if let Some(r) = &runtime
            && let Err(e) = back(Dest::Runtime, r)
        {
            let _ = std::fs::rename(self.dir(model).join(&version), self.held_dir(model).join(&version));
            return Err(failed(e));
        }
        self.change(|s| {
            s.active.insert(model.key().to_owned(), version.clone());
            if let Some(r) = &runtime {
                s.active.insert(Dest::Runtime.key().to_owned(), r.clone());
            }
        })?;
        self.drop_held(model);
        if runtime.is_some() {
            self.drop_held(Dest::Runtime);
        }
        Ok(())
    }

    fn held_dir(&self, dest: Dest) -> PathBuf {
        self.root.join(HELD).join(dest.key())
    }

    /// The version folder a Remove held of `dest`, if any.
    fn held_version(&self, dest: Dest) -> Option<String> {
        std::fs::read_dir(self.held_dir(dest)).ok()?.flatten().find_map(|e| {
            let name = e.file_name().into_string().ok()?;
            (plain_name(&name).is_ok() && e.path().is_dir()).then_some(name)
        })
    }

    /// Deletes what a Remove held of `dest` for Undo.
    pub fn drop_held(&self, dest: Dest) {
        let _ = std::fs::remove_dir_all(self.held_dir(dest));
        let _ = std::fs::remove_dir(self.root.join(HELD));
    }

    /// Deletes meaning search (its program and model), and the runtime too unless an OCR model still needs it.
    pub fn remove_meaning(&self) -> HostResult<()> {
        self.remove_dests(&[Dest::Embed, Dest::Meaning], "meaning")?;
        let _ = std::fs::remove_dir(self.root.join("meaning"));
        Ok(())
    }

    /// The shared runtime is counted by what is active: it goes when no OCR model and no meaning model is left.
    fn remove_dests(&self, dests: &[Dest], label: &str) -> HostResult<()> {
        self.remove_dests_with(dests, label, &|dir| std::fs::remove_dir_all(dir))
    }

    /// `remove_dir` deletes a folder. Once `state.json` says the module is gone, a delete that fails (Windows: a running
    /// `thoth-embed` of a `thoth-mcp` holds a file) is logged and the call still succeeds: nothing is active any more,
    /// and `Store::open` clears the leftover on the next start. Failures before `state.json` is written still fail.
    fn remove_dests_with(&self, dests: &[Dest], label: &str, remove_dir: &dyn Fn(&Path) -> std::io::Result<()>) -> HostResult<()> {
        let mut last = false;
        self.change(|s| {
            for d in dests {
                s.active.remove(d.key());
                s.previous.remove(d.key());
            }
            last = !["fast", "second", "meaning"].iter().any(|k| s.active.contains_key(*k));
            if last {
                s.active.remove("runtime");
                s.previous.remove("runtime");
            }
        })?;
        let mut dirs: Vec<PathBuf> = dests.iter().map(|d| self.dir(*d)).collect();
        if last {
            dirs.push(self.dir(Dest::Runtime));
        }
        for dir in dirs {
            match remove_dir(&dir) {
                Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                    log::warn!("A removed module's folder is left for the next start to delete ({label}: {:?})", e.kind());
                }
                _ => {}
            }
        }
        Ok(())
    }

    /// Hashes every file of `dest`'s active version again against `files.json`.
    pub fn verify(&self, dest: Dest) -> HostResult<()> {
        let dir = self.active(dest).ok_or_else(|| HostError::new("OCR_NOT_INSTALLED", "OCR isn't downloaded yet"))?;
        if verified(&dir) { Ok(()) } else { Err(HostError::new("OCR_FAILED", "The OCR files changed on disk. Remove OCR and download it again.")) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use flate2::Compression;
    use flate2::write::GzEncoder;
    use std::collections::HashMap;

    fn gz(bytes: &[u8]) -> Vec<u8> {
        let mut e = GzEncoder::new(Vec::new(), Compression::default());
        e.write_all(bytes).unwrap();
        e.finish().unwrap()
    }

    fn sha(bytes: &[u8]) -> String {
        hex(&Sha256::digest(bytes))
    }

    /// Serves `.gz` bodies by URL; `cut` ends a body early, `cancel_after` sets the flag after that many reads.
    #[derive(Default)]
    struct FakeFetch {
        bodies: HashMap<String, Vec<u8>>,
        cut: Option<String>,
        offline: bool,
        opened: Mutex<Vec<String>>,
    }

    impl Fetch for FakeFetch {
        fn open(&self, url: &str, _max: u64) -> Result<Box<dyn Read + Send>, Failure> {
            self.opened.lock().unwrap().push(url.to_owned());
            if self.offline {
                return Err(Failure::Offline);
            }
            let mut body = self.bodies.get(url).cloned().ok_or(Failure::Failed)?;
            if self.cut.as_deref() == Some(url) {
                body.truncate(body.len() / 2);
            }
            Ok(Box::new(std::io::Cursor::new(body)))
        }
    }

    /// Files named `names`, each with its own text, listed with the right size and hash.
    fn files(fetch: &mut FakeFetch, version: &str, names: &[&str]) -> Vec<ModuleFile> {
        names
            .iter()
            .map(|n| {
                let url = format!("https://download.thothnotes.com/modules/models/fast/{version}/{n}.gz");
                let body = gz(format!("{n} of {version}").as_bytes());
                let file = ModuleFile { name: (*n).into(), url: url.clone(), size: body.len() as u64, sha256: sha(&body), targets: None, executable: false };
                fetch.bodies.insert(url, body);
                file
            })
            .collect()
    }

    fn no_progress() -> impl FnMut(u64, Option<u64>) {
        |_, _| {}
    }

    fn parts(root: &Path) -> Vec<PathBuf> {
        fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
            for e in std::fs::read_dir(dir).into_iter().flatten().flatten() {
                let p = e.path();
                if p.extension().is_some_and(|x| x == "part") {
                    out.push(p.clone());
                }
                if p.is_dir() {
                    walk(&p, out);
                }
            }
        }
        let mut out = Vec::new();
        walk(root, &mut out);
        out
    }

    const FAST: Dest = Dest::Model(ModelId::Fast);

    fn installed(store: &Store, fetch: &FakeFetch, version: &str, files: &[ModuleFile]) -> Staged {
        let staged = store.install(FAST, version, files, fetch, &mut no_progress(), &AtomicBool::new(false)).unwrap();
        store.activate(&staged).unwrap();
        staged
    }

    #[test]
    fn installs_checks_and_activates() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let list = files(&mut fetch, "v1", &["det.onnx", "rec.onnx"]);
        let mut seen = Vec::new();
        let staged = store.install(FAST, "v1", &list, &fetch, &mut |r, t| seen.push((r, t)), &AtomicBool::new(false)).unwrap();
        let total: u64 = list.iter().map(|f| f.size).sum();
        assert_eq!(seen.last(), Some(&(total, Some(total))));
        store.activate(&staged).unwrap();
        let active = store.active(FAST).unwrap();
        assert_eq!(std::fs::read_to_string(active.join("det.onnx")).unwrap(), "det.onnx of v1");
        assert_eq!(store.installed().fast.as_deref(), Some("v1"));
        assert!(store.installed().bytes > 0);
        store.verify(FAST).unwrap();
    }

    #[test]
    fn a_hash_mismatch_keeps_the_installed_version_and_leaves_no_part_folder() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let v1 = files(&mut fetch, "v1", &["det.onnx"]);
        installed(&store, &fetch, "v1", &v1);
        let mut v2 = files(&mut fetch, "v2", &["det.onnx", "rec.onnx"]);
        v2[1].sha256 = "0".repeat(64);
        let err = store.install(FAST, "v2", &v2, &fetch, &mut no_progress(), &AtomicBool::new(false)).unwrap_err();
        assert_eq!(err, Failure::Verify);
        assert_eq!(store.installed().fast.as_deref(), Some("v1"));
        assert!(parts(dir.path()).is_empty());
        assert!(!dir.path().join("models/fast/v2").exists());
        // A download cut short is a verify failure too, never a half file.
        let mut fetch = FakeFetch { cut: Some(v2[0].url.clone()), ..fetch };
        v2 = files(&mut fetch, "v2", &["det.onnx", "rec.onnx"]);
        assert!(store.install(FAST, "v2", &v2, &fetch, &mut no_progress(), &AtomicBool::new(false)).is_err());
        assert!(parts(dir.path()).is_empty());
        store.verify(FAST).unwrap();
    }

    #[test]
    fn a_cancelled_download_leaves_no_part_folder() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let list = files(&mut fetch, "v1", &["det.onnx", "rec.onnx"]);
        let cancel = AtomicBool::new(false);
        let err = store.install(FAST, "v1", &list, &fetch, &mut |_, _| cancel.store(true, Ordering::SeqCst), &cancel).unwrap_err();
        assert_eq!(err, Failure::Cancelled);
        assert!(parts(dir.path()).is_empty());
        assert_eq!(store.installed().fast, None);
    }

    #[test]
    fn activate_keeps_the_previous_until_forgotten() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let v1 = files(&mut fetch, "v1", &["det.onnx"]);
        installed(&store, &fetch, "v1", &v1);
        let v2 = files(&mut fetch, "v2", &["det.onnx"]);
        installed(&store, &fetch, "v2", &v2);
        assert_eq!(store.installed().fast.as_deref(), Some("v2"));
        assert!(dir.path().join("models/fast/v1").is_dir());
        store.forget_previous(FAST).unwrap();
        assert!(!dir.path().join("models/fast/v1").exists());
        assert!(dir.path().join("models/fast/v2").is_dir());
    }

    #[test]
    fn a_failed_test_rolls_back_to_the_previous() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let v1 = files(&mut fetch, "v1", &["det.onnx"]);
        installed(&store, &fetch, "v1", &v1);
        let v2 = files(&mut fetch, "v2", &["det.onnx"]);
        let staged = installed(&store, &fetch, "v2", &v2);
        store.roll_back(&staged).unwrap();
        assert_eq!(store.installed().fast.as_deref(), Some("v1"));
        assert!(!dir.path().join("models/fast/v2").exists());
        store.verify(FAST).unwrap();
    }

    #[test]
    fn remove_deletes_only_that_model_and_the_runtime_with_the_last() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let list = files(&mut fetch, "v1", &["det.onnx"]);
        for dest in [Dest::Runtime, FAST, Dest::Model(ModelId::Second)] {
            let s = store.install(dest, "v1", &list, &fetch, &mut no_progress(), &AtomicBool::new(false)).unwrap();
            store.activate(&s).unwrap();
        }
        store.hold(ModelId::Fast).unwrap();
        let i = store.installed();
        assert_eq!((i.runtime.as_deref(), i.fast.as_deref(), i.second.as_deref()), (Some("v1"), None, Some("v1")));
        assert!(!dir.path().join("models/fast").exists());
        store.hold(ModelId::Second).unwrap();
        assert_eq!(store.installed(), Installed::default());
        assert!(!dir.path().join("runtime").exists());
    }

    #[test]
    fn a_version_never_tested_goes_on_start_and_the_active_one_stays() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let v1 = files(&mut fetch, "v1", &["det.onnx"]);
        installed(&store, &fetch, "v1", &v1);
        // v2 was activated and the app quit during its test: v1 is "previous" and v2 never passed.
        let v2 = files(&mut fetch, "v2", &["det.onnx"]);
        installed(&store, &fetch, "v2", &v2);
        std::fs::create_dir_all(dir.path().join("models/fast/v0")).unwrap();
        let store = Store::open(dir.path().to_path_buf());
        assert_eq!(store.installed().fast.as_deref(), Some("v2"));
        assert!(dir.path().join("models/fast/v2").is_dir());
        assert!(!dir.path().join("models/fast/v1").exists());
        assert!(!dir.path().join("models/fast/v0").exists());
        store.verify(FAST).unwrap();
    }

    #[test]
    fn stale_part_folders_are_removed_on_start() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join("models/fast/v3.part")).unwrap();
        std::fs::write(dir.path().join("models/fast/v3.part/det.onnx.gz"), b"half").unwrap();
        std::fs::create_dir_all(dir.path().join("runtime/0.1.0.part")).unwrap();
        let _store = Store::open(dir.path().to_path_buf());
        assert!(parts(dir.path()).is_empty());
    }

    #[test]
    fn the_runtime_is_shared_and_goes_with_the_last_module_that_needs_it() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let list = files(&mut fetch, "v1", &["det.onnx"]);
        let all = |store: &Store| {
            for dest in [Dest::Runtime, FAST, Dest::Embed, Dest::Meaning] {
                let s = store.install(dest, "v1", &list, &fetch, &mut no_progress(), &AtomicBool::new(false)).unwrap();
                store.activate(&s).unwrap();
            }
        };
        // OCR goes first: meaning search still needs ONNX Runtime.
        all(&store);
        store.hold(ModelId::Fast).unwrap();
        let i = store.installed();
        assert_eq!((i.runtime.as_deref(), i.fast.as_deref(), i.embed.as_deref(), i.meaning.as_deref()), (Some("v1"), None, Some("v1"), Some("v1")));
        assert!(dir.path().join("runtime/v1").is_dir());
        store.remove_meaning().unwrap();
        assert_eq!(store.installed(), Installed::default());
        assert!(!dir.path().join("runtime").exists() && !dir.path().join("meaning").exists());
        // Meaning search goes first: OCR still needs it.
        all(&store);
        store.remove_meaning().unwrap();
        let i = store.installed();
        assert_eq!((i.runtime.as_deref(), i.fast.as_deref(), i.embed.as_deref(), i.meaning.as_deref()), (Some("v1"), Some("v1"), None, None));
        assert!(dir.path().join("runtime/v1").is_dir());
        store.verify(Dest::Runtime).unwrap();
        store.hold(ModelId::Fast).unwrap();
        assert!(!dir.path().join("runtime").exists());
    }

    #[test]
    fn a_failed_delete_after_state_json_is_written_is_not_a_failure_and_the_next_open_clears_it() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let list = files(&mut fetch, "v1", &["det.onnx"]);
        for dest in [Dest::Runtime, Dest::Embed, Dest::Meaning] {
            let s = store.install(dest, "v1", &list, &fetch, &mut no_progress(), &AtomicBool::new(false)).unwrap();
            store.activate(&s).unwrap();
        }
        // Windows: the delete fails (a running program holds a file).
        let locked_files = |_: &Path| Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "in use"));
        store.remove_dests_with(&[Dest::Embed, Dest::Meaning], "meaning", &locked_files).unwrap();
        assert_eq!(store.installed().embed, None);
        assert_eq!(store.installed().meaning, None);
        assert_eq!(store.installed().runtime, None, "state.json says the runtime is gone too");
        let state: serde_json::Value = serde_json::from_slice(&std::fs::read(dir.path().join(STATE)).unwrap()).unwrap();
        assert!(state["active"].as_object().unwrap().is_empty(), "{state}");
        assert!(dir.path().join("meaning/models/v1").is_dir() && dir.path().join("runtime/v1").is_dir(), "left behind");
        let _store = Store::open(dir.path().to_path_buf());
        assert!(!dir.path().join("meaning/models/v1").exists() && !dir.path().join("meaning/program/v1").exists());
        assert!(!dir.path().join("runtime/v1").exists());
    }

    #[test]
    fn meaning_folders_are_versioned_and_old_ones_go_on_start() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let v1 = files(&mut fetch, "v1", &["model.onnx"]);
        let v2 = files(&mut fetch, "v2", &["model.onnx"]);
        for v in ["m.v1", "m.v2"] {
            let s = store.install(Dest::Meaning, v, if v == "m.v1" { &v1 } else { &v2 }, &fetch, &mut no_progress(), &AtomicBool::new(false)).unwrap();
            store.activate(&s).unwrap();
        }
        // v2 is active; v1 is kept (a running thoth-embed may hold it) until the store next opens.
        assert!(dir.path().join("meaning/models/m.v1").is_dir());
        std::fs::create_dir_all(dir.path().join("meaning/models/m.v3.part")).unwrap();
        std::fs::create_dir_all(dir.path().join("meaning/program/0.2.0.part")).unwrap();
        let store = Store::open(dir.path().to_path_buf());
        assert!(parts(dir.path()).is_empty());
        assert!(!dir.path().join("meaning/models/m.v1").exists());
        assert_eq!(store.active(Dest::Meaning), Some(dir.path().join("meaning/models/m.v2")));
        store.verify(Dest::Meaning).unwrap();
    }

    #[test]
    fn active_folders_are_read_without_opening_the_store() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let list = files(&mut fetch, "v1", &["thoth-embed"]);
        let s = store.install(Dest::Embed, "v1", &list, &fetch, &mut no_progress(), &AtomicBool::new(false)).unwrap();
        store.activate(&s).unwrap();
        // A download going on (another process's view): reading the state must not clean it up.
        std::fs::create_dir_all(dir.path().join("meaning/program/v2.part")).unwrap();
        assert_eq!(active_in(dir.path(), Dest::Embed), Some(dir.path().join("meaning/program/v1")));
        assert_eq!(active_in(dir.path(), Dest::Meaning), None);
        assert!(dir.path().join("meaning/program/v2.part").is_dir());
        assert!(verified(&dir.path().join("meaning/program/v1")));
    }

    #[test]
    fn verify_fails_after_a_file_is_changed() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let list = files(&mut fetch, "v1", &["det.onnx"]);
        installed(&store, &fetch, "v1", &list);
        std::fs::write(store.active(FAST).unwrap().join("det.onnx"), b"changed").unwrap();
        assert!(store.verify(FAST).is_err());
        std::fs::remove_file(store.active(FAST).unwrap().join("det.onnx")).unwrap();
        assert!(store.verify(FAST).is_err());
    }

    #[test]
    fn offline_start_uses_what_is_installed() {
        let dir = tempfile::tempdir().unwrap();
        let mut fetch = FakeFetch::default();
        let list = files(&mut fetch, "v1", &["det.onnx"]);
        {
            let store = Store::open(dir.path().to_path_buf());
            installed(&store, &fetch, "v1", &list);
            store.set_auto_update(true).unwrap();
            store.set_serial(7).unwrap();
        }
        let store = Store::open(dir.path().to_path_buf());
        let offline = FakeFetch { offline: true, ..FakeFetch::default() };
        assert_eq!(store.install(FAST, "v2", &list, &offline, &mut no_progress(), &AtomicBool::new(false)), Err(Failure::Offline));
        assert_eq!(store.installed().fast.as_deref(), Some("v1"));
        assert!(store.auto_update());
        assert_eq!(store.serial(), 7);
        store.verify(FAST).unwrap();
    }

    #[test]
    fn refuses_an_unsafe_version_or_name() {
        let dir = tempfile::tempdir().unwrap();
        let store = Store::open(dir.path().to_path_buf());
        let mut fetch = FakeFetch::default();
        let mut list = files(&mut fetch, "v1", &["det.onnx"]);
        assert!(store.install(FAST, "../x", &list, &fetch, &mut no_progress(), &AtomicBool::new(false)).is_err());
        list[0].name = "../evil".into();
        assert!(store.install(FAST, "v1", &list, &fetch, &mut no_progress(), &AtomicBool::new(false)).is_err());
        assert!(!dir.path().join("models/evil").exists());
    }
}
