//! Modules (ADR-0055, plan §5): large local features downloaded on demand. OCR, and meaning search (spec 2026-12-07).
//!
//! - `catalog`: what can be installed. OCR's program files come from `runtime.json`, compiled into the app (code changes
//!   only with an app update); its models from the signed model list, with a compiled-in copy as the fallback. Meaning
//!   search's program and model come from its own signed list, `meaning.json`.
//! - `store`: downloads, checks and switches the files under `<app-data>/modules/ocr/`. ONNX Runtime (in `runtime.json`)
//!   is one download for both modules, kept while either is installed.
//! - `runner`: runs `thoth-ocr` per job as a supervised child. Meaning search's warm `thoth-embed` is
//!   `crate::meaning::Embedder`, which the app keeps here and stops on Remove, update and quit.
//!
//! `Modules` is what the `module.*` and `ocr.*` commands call. Nothing is downloaded unless the person clicks Download
//! (or turned on automatic updates and the module is installed). One download runs at a time, for either module.
//! Images, PDFs and text never leave the computer.
pub mod catalog;
pub mod runner;
pub mod store;

use crate::error::{HostError, HostResult};
use crate::install::Failure;
use crate::links::fetch::{Fetcher, Lookup, SystemLookup, Want};
use crate::meaning::{EmbedKind, EmbedProgram, Embedder, ModelKey, cosine};
use crate::updates::Version;
use catalog::{Catalog, MeaningEntry, MeaningList, ModelId, ModuleFile, for_target};
use runner::{Kind, Program, Runner};
use serde_json::{Value, json};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use store::{Dest, Fetch, Store};

/// This build's target, as `runtime.json` and the model list name it.
pub const TARGET: &str = if cfg!(all(target_os = "macos", target_arch = "aarch64")) {
    "aarch64-apple-darwin"
} else if cfg!(all(target_os = "macos", target_arch = "x86_64")) {
    "x86_64-apple-darwin"
} else if cfg!(all(target_os = "windows", target_arch = "x86_64")) {
    "x86_64-pc-windows-msvc"
} else if cfg!(all(target_os = "linux", target_arch = "x86_64")) {
    "x86_64-unknown-linux-gnu"
} else {
    "unsupported"
};

pub const PROGRESS_EVENT: &str = "module.progress";
pub const OCR_PROGRESS_EVENT: &str = "ocr.progress";
/// Meaning search's download and check, with `meaning_status()` (the OCR card's stays `module.progress`).
pub const MEANING_PROGRESS_EVENT: &str = "module.meaning.progress";
/// The longest a new meaning model may take to answer each test sentence (it loads first).
const CHECK_TIME: Duration = Duration::from_secs(120);
/// The longest a module download may take, all files together.
const DOWNLOAD_TIME: Duration = Duration::from_secs(30 * 60);
/// The signed list and its signature are small.
const MAX_LIST: usize = 256 * 1024;
const TEST_FILE: &str = "ocr-test.png";
/// How long Undo can put a removed OCR model back. Settings' toast leaves a second earlier (ModulesSettings.tsx), and the
/// status the host sends when this ends closes a toast the pointer or focus kept up.
pub const UNDO_TIME: Duration = Duration::from_secs(10);

/// The program files under the runtime folder.
const EXE: &str = if cfg!(windows) { "thoth-ocr.exe" } else { "thoth-ocr" };
/// Meaning search's program, under its own folder.
pub(crate) const EMBED_EXE: &str = if cfg!(windows) { "thoth-embed.exe" } else { "thoth-embed" };
/// ONNX Runtime, in the runtime folder; a target whose runtime has none (an Intel Mac: OCR runs on tract there) is not
/// offered meaning search.
pub(crate) const ORT: &str = if cfg!(windows) {
    "onnxruntime.dll"
} else if cfg!(target_os = "macos") {
    "libonnxruntime.dylib"
} else {
    "libonnxruntime.so"
};

type Sink = Arc<dyn Fn(&str, Value) + Send + Sync>;
/// What runs when meaning search has just been installed.
pub type InstalledHook = Arc<dyn Fn(&Arc<Modules>) + Send + Sync>;

/// The real downloads: `links::fetch`'s fetcher, https only, public addresses, capped at the listed size.
pub struct HttpFetch {
    fetcher: Fetcher,
    user_agent: String,
}

impl HttpFetch {
    pub fn new(app: &str, lookup: Arc<dyn Lookup>, allow_loopback: bool) -> Self {
        Self { fetcher: Fetcher { lookup, allow_loopback }, user_agent: format!("Thoth/{app} (modules)") }
    }

    fn small(&self, url: &str) -> Option<Vec<u8>> {
        let want = Want { accept: "*/*", user_agent: &self.user_agent, https_only: true, max: MAX_LIST, stop_at_head: false, refuse_longer: true };
        self.fetcher.get(&url::Url::parse(url).ok()?, Instant::now() + crate::links::fetch::TIMEOUT, &want).ok().map(|f| f.body)
    }
}

impl Fetch for HttpFetch {
    fn open(&self, url: &str, max: u64) -> Result<Box<dyn std::io::Read + Send>, Failure> {
        let url = url::Url::parse(url).map_err(|_| Failure::Verify)?;
        let want = Want { accept: "*/*", user_agent: &self.user_agent, https_only: true, max: max as usize, stop_at_head: false, refuse_longer: true };
        self.fetcher.open(&url, Instant::now() + DOWNLOAD_TIME, &want).map(|(_, _, r)| r).map_err(|e| download_failure(e.code, &e.message))
    }
}

/// What a failed download says. The server answered (a missing or wrong file) is not "offline": only a connection that
/// failed, broke or took too long is.
fn download_failure(code: &str, message: &str) -> Failure {
    if code == "NOT_ALLOWED" || message.contains("too large") {
        Failure::Verify
    } else if message.contains("the server answered") || message.contains("redirect") {
        Failure::Failed
    } else {
        Failure::Offline
    }
}

/// What a fetcher of the signed lists gives: `models.json` or `meaning.json`, and its `.sig`.
pub trait ListSource: Send + Sync {
    fn list(&self) -> Option<(Vec<u8>, String)>;
    fn meaning(&self) -> Option<(Vec<u8>, String)> {
        None
    }
}

impl HttpFetch {
    fn signed(&self, url: &str) -> Option<(Vec<u8>, String)> {
        let json = self.small(url)?;
        let sig = String::from_utf8(self.small(&format!("{url}.sig"))?).ok()?;
        Some((json, sig))
    }
}

impl ListSource for HttpFetch {
    fn list(&self) -> Option<(Vec<u8>, String)> {
        self.signed(catalog::LIST_URL)
    }
    fn meaning(&self) -> Option<(Vec<u8>, String)> {
        self.signed(catalog::MEANING_URL)
    }
}

/// Runs the list's test image through a newly installed model: true when every expected phrase is in the text.
/// It runs on the app's own runner, so Cancel, Remove and quitting stop it as they stop a read.
type Tester = Arc<dyn Fn(&Runner, &Program, &[u8], &[String]) -> bool + Send + Sync>;

pub struct ModuleOptions {
    /// `<app-data>/modules/ocr`; `None`: no data folder, OCR unavailable.
    pub root: Option<PathBuf>,
    pub app: String,
    pub fetch: Arc<dyn Fetch>,
    pub source: Arc<dyn ListSource>,
    pub catalog: Catalog,
    /// Meaning search's list (the compiled-in copy until the signed one is read).
    pub meaning: MeaningList,
    /// The key both signed lists are checked with (tests use their own).
    pub key: &'static str,
    pub events: Option<Sink>,
    pub idle: Duration,
    /// How a new model is checked before it is switched in; the default runs the program.
    pub tester: Option<Tester>,
    /// How long Undo can put a removed model back (`UNDO_TIME`).
    pub undo: Duration,
}

impl ModuleOptions {
    pub fn new(root: Option<PathBuf>, app: &str) -> Self {
        let http = Arc::new(HttpFetch::new(app, Arc::new(SystemLookup), false));
        Self {
            root,
            app: app.to_owned(),
            fetch: http.clone(),
            source: http,
            catalog: Catalog::compiled(),
            meaning: MeaningList::compiled(),
            key: catalog::PUBLIC_KEY,
            events: None,
            idle: runner::IDLE,
            tester: None,
            undo: UNDO_TIME,
        }
    }
}

/// What a download is for.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Part {
    Ocr(ModelId),
    Meaning,
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Job {
    Idle,
    Downloading { part: Part, received: u64, total: Option<u64> },
    Checking { part: Part },
    Failed { part: Part, reason: &'static str },
}

impl Job {
    fn part(&self) -> Option<Part> {
        match self {
            Job::Idle => None,
            Job::Downloading { part, .. } | Job::Checking { part } | Job::Failed { part, .. } => Some(*part),
        }
    }

    fn going(&self) -> bool {
        matches!(self, Job::Downloading { .. } | Job::Checking { .. })
    }
}

pub struct Modules {
    store: Option<Store>,
    app: Option<Version>,
    fetch: Arc<dyn Fetch>,
    source: Arc<dyn ListSource>,
    catalog: Mutex<Catalog>,
    meaning_list: Mutex<MeaningList>,
    key: &'static str,
    events: Sink,
    runner: Runner,
    /// The app's one warm thoth-embed; every start reads the active folders from `state.json` (rule 3).
    embedder: Embedder,
    tester: Tester,
    job: Mutex<Job>,
    cancel: AtomicBool,
    /// Called when meaning search has just been installed and checked (the host starts its fill and build).
    after_meaning: Mutex<Option<InstalledHook>>,
    /// The removed models Undo can still put back, each with the number of its Remove (only the last one counts).
    held: Mutex<HashMap<ModelId, u64>>,
    removes: AtomicU64,
    undo: Duration,
}

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

fn model_arg(args: &Value) -> HostResult<ModelId> {
    args.get("model").and_then(Value::as_str).and_then(ModelId::parse).ok_or_else(|| HostError::bad_argument("model must be \"fast\" or \"second\""))
}

/// The real test: the program reads the image, and every phrase must be in its text.
fn run_test(runner: &Runner, program: &Program, image: &[u8], expect: &[String]) -> bool {
    let Ok((pages, _)) = runner.run(program, Kind::Image, image, &mut |_, _| {}) else { return false };
    let text: String = pages.iter().map(|p| p.text.as_str()).collect::<Vec<_>>().join("\n");
    expect.iter().all(|e| text.contains(e.as_str()))
}

impl Modules {
    pub fn new(options: ModuleOptions) -> Arc<Self> {
        let program = match &options.root {
            Some(root) => EmbedProgram::installed(root.clone()),
            None => EmbedProgram::new(|| Err(HostError::new("MEANING_NOT_INSTALLED", "Meaning search isn't downloaded yet"))),
        };
        Arc::new(Self {
            store: options.root.map(Store::open),
            app: Version::parse(&options.app),
            fetch: options.fetch,
            source: options.source,
            catalog: Mutex::new(options.catalog),
            meaning_list: Mutex::new(options.meaning),
            key: options.key,
            events: options.events.unwrap_or_else(|| Arc::new(|_, _| {})),
            runner: Runner::new(options.idle),
            embedder: Embedder::new(program, crate::meaning::APP_IDLE),
            tester: options.tester.unwrap_or_else(|| Arc::new(run_test)),
            job: Mutex::new(Job::Idle),
            cancel: AtomicBool::new(false),
            after_meaning: Mutex::new(None),
            held: Mutex::new(HashMap::new()),
            removes: AtomicU64::new(0),
            undo: options.undo,
        })
    }

    /// Sets what runs when meaning search has just been installed.
    pub fn on_meaning_installed(&self, hook: InstalledHook) {
        *locked(&self.after_meaning) = Some(hook);
    }

    fn available(&self) -> bool {
        self.store.is_some() && self.app.is_some() && locked(&self.catalog).runtime_files().is_some()
    }

    fn store(&self) -> HostResult<&Store> {
        self.store.as_ref().filter(|_| self.available()).ok_or_else(|| HostError::not_allowed("OCR isn't available in this build"))
    }

    fn sizes(files: &[ModuleFile]) -> u64 {
        files.iter().map(|f| f.size).sum()
    }

    /// `module.status`.
    pub fn status(&self) -> Value {
        // Only OCR's own job: a meaning search download is its card's.
        let job = match &*locked(&self.job) {
            Job::Downloading { part: Part::Ocr(model), received, total } => {
                json!({ "state": "downloading", "model": model.as_str(), "received": received, "total": total })
            }
            Job::Checking { part: Part::Ocr(model) } => json!({ "state": "checking", "model": model.as_str() }),
            Job::Failed { part: Part::Ocr(model), reason } => json!({ "state": "failed", "model": model.as_str(), "reason": reason }),
            _ => json!({ "state": "idle" }),
        };
        let (Some(store), Some(app), true) = (&self.store, &self.app, self.available()) else {
            return json!({ "available": false, "runtime": null, "models": [], "autoUpdate": false, "job": job });
        };
        let installed = store.installed();
        let held = locked(&self.held).clone();
        let catalog = locked(&self.catalog);
        let runtime_files = for_target(catalog.runtime_files().unwrap_or_default());
        let runtime_missing = installed.runtime.as_deref() != Some(catalog.runtime.version.as_str());
        let models: Vec<Value> = ModelId::ALL
            .iter()
            .map(|&id| {
                let have = match id {
                    ModelId::Fast => installed.fast.clone(),
                    ModelId::Second => installed.second.clone(),
                };
                let entry = catalog.model(id, app);
                let model_size = entry.map_or(0, |m| Self::sizes(&for_target(&m.files)));
                let update = entry.filter(|m| have.as_ref().is_some_and(|h| *h != m.version)).map(|m| m.version.clone());
                let size = have.as_ref().map_or(0, |_| store.model_bytes(id));
                // The download a click costs now: the model (or its update), plus the program if it is missing or old.
                let download = model_size + if runtime_missing { Self::sizes(&runtime_files) } else { 0 };
                // `offered`: the list has a version this app can run; false, Download would be refused (a newer app is needed).
                // `restorable`: just removed, and Undo can still put it back (its files are never counted).
                json!({ "id": id.as_str(), "installed": have, "update": update, "downloadSize": download, "size": size, "offered": entry.is_some(),
                        "restorable": have.is_none() && held.contains_key(&id) })
            })
            .collect();
        json!({ "available": true, "runtime": installed.runtime, "models": models, "autoUpdate": store.auto_update(), "job": job })
    }

    fn set_job(&self, job: Job) {
        // Idle has no part: the end of a job is told to the card whose job it was.
        let part = {
            let mut now = locked(&self.job);
            let part = job.part().or(now.part());
            *now = job;
            part
        };
        self.emit(part == Some(Part::Meaning));
    }

    fn emit(&self, meaning: bool) {
        if meaning {
            (self.events)(MEANING_PROGRESS_EVENT, self.meaning_status());
        } else {
            (self.events)(PROGRESS_EVENT, self.status());
        }
    }

    /// Reads the signed lists now (`module.status { refresh }`, and with the update check when a module is installed).
    /// Each list is checked on its own: one that fails any check is ignored, and the app keeps what it had of it.
    pub fn refresh(self: &Arc<Self>) {
        let Ok(store) = self.store() else { return };
        if let Some((json, sig)) = self.source.list()
            && let Ok(next) = Catalog::from_signed_with(&json, &sig, store.serial(), self.key)
        {
            let _ = store.set_serial(next.list.serial);
            *locked(&self.catalog) = next;
            if store.auto_update() && !locked(&self.job).going() {
                let status = self.status();
                for m in status["models"].as_array().into_iter().flatten() {
                    if !m["update"].is_null()
                        && let Some(id) = m["id"].as_str().and_then(ModelId::parse)
                    {
                        let _ = self.install(id);
                        break;
                    }
                }
            }
        }
        if let Some((json, sig)) = self.source.meaning()
            && let Ok(next) = MeaningList::from_signed_with(&json, &sig, store.meaning_serial(), self.key)
        {
            let _ = store.set_meaning_serial(next.serial);
            *locked(&self.meaning_list) = next;
            // Busy with an OCR download: the next check tries again.
            if store.meaning_auto_update() && !locked(&self.job).going() && !self.meaning_status()["update"].is_null() {
                let _ = self.install_meaning();
            }
        }
        self.emit(false);
        self.emit(true);
    }

    /// Whether the update check should read the signed lists too: only when some module is installed.
    pub fn wants_list(&self) -> bool {
        self.store.as_ref().is_some_and(|s| {
            let i = s.installed();
            i.fast.is_some() || i.second.is_some() || i.meaning.is_some()
        })
    }

    /// `module.install`: downloads the model (and the program, if it is missing or older) on a thread of its own.
    pub fn install(self: &Arc<Self>, id: ModelId) -> HostResult<Value> {
        self.store()?;
        let app = self.app.clone().ok_or_else(|| HostError::not_allowed("OCR isn't available in this build"))?;
        let (runtime, entry, test) = {
            let catalog = locked(&self.catalog);
            let entry = catalog.model(id, &app).cloned().ok_or_else(|| HostError::not_allowed("This model isn't available for this version of Thoth"))?;
            (catalog.runtime.clone(), entry, catalog.list.test.clone())
        };
        {
            let mut job = locked(&self.job);
            // One download at a time: a second click joins the one going; meaning search's must finish first.
            let going = job.going();
            if going && job.part() == Some(Part::Meaning) {
                return Err(busy());
            }
            if !going {
                *job = Job::Downloading { part: Part::Ocr(id), received: 0, total: None };
                // The new copy replaces the removed one (its files go when the download starts).
                locked(&self.held).remove(&id);
            }
            drop(job);
            if going {
                return Ok(self.status());
            }
        }
        self.cancel.store(false, Ordering::SeqCst);
        (self.events)(PROGRESS_EVENT, self.status());
        let me = self.clone();
        std::thread::spawn(move || {
            let outcome = me.install_now(id, &runtime, &entry, &test);
            me.set_job(match outcome {
                Ok(()) => Job::Idle,
                Err(reason) => Job::Failed { part: Part::Ocr(id), reason },
            });
        });
        Ok(self.status())
    }

    fn install_now(&self, id: ModelId, runtime: &catalog::Runtime, entry: &catalog::ModelEntry, test: &catalog::TestImage) -> Result<(), &'static str> {
        let Some(store) = &self.store else { return Err("failed") };
        let runtime_files = for_target(runtime.targets.get(TARGET).map(Vec::as_slice).unwrap_or_default());
        let mut model_files = for_target(&entry.files);
        model_files.push(catalog::ModuleFile { name: TEST_FILE.into(), ..test.file.clone() });
        let need_runtime = store.installed().runtime.as_deref() != Some(runtime.version.as_str());
        let total = model_files.iter().chain(if need_runtime { runtime_files.as_slice() } else { &[] }).map(|f| f.size).sum::<u64>();
        let mut done = 0u64;
        let progress = |offset: u64| {
            move |received: u64, _: Option<u64>| {
                let mut job = locked(&self.job);
                if matches!(*job, Job::Downloading { .. }) {
                    *job = Job::Downloading { part: Part::Ocr(id), received: offset + received, total: Some(total) };
                    drop(job);
                    (self.events)(PROGRESS_EVENT, self.status());
                }
            }
        };
        let reason = |f: Failure| f.reason();
        let mut staged_runtime = None;
        if need_runtime {
            let staged = store.install(Dest::Runtime, &runtime.version, &runtime_files, self.fetch.as_ref(), &mut progress(0), &self.cancel).map_err(reason)?;
            done = Self::sizes(&runtime_files);
            staged_runtime = Some(staged);
        }
        let staged = match store.install(Dest::Model(id), &entry.version, &model_files, self.fetch.as_ref(), &mut progress(done), &self.cancel) {
            Ok(s) => s,
            Err(f) => {
                if let Some(r) = staged_runtime {
                    let _ = std::fs::remove_dir_all(&r.path);
                }
                return Err(reason(f));
            }
        };
        self.set_job(Job::Checking { part: Part::Ocr(id) });
        if let Some(r) = &staged_runtime {
            store.activate(r).map_err(|_| "disk")?;
        }
        store.activate(&staged).map_err(|_| "disk")?;
        let passed = self
            .program(id, &entry.preset)
            .ok()
            .zip(std::fs::read(staged.path.join(TEST_FILE)).ok())
            .is_some_and(|(program, image)| (self.tester)(&self.runner, &program, &image, &test.expect));
        if !passed {
            let _ = store.roll_back(&staged);
            if let Some(r) = &staged_runtime {
                let _ = store.roll_back(r);
            }
            // Cancel (or quitting) during the check stops the test: that is not the model's fault.
            return Err(if self.cancel.load(Ordering::SeqCst) { "cancelled" } else { "test" });
        }
        let _ = store.forget_previous(Dest::Model(id));
        if staged_runtime.is_some() {
            let _ = store.forget_previous(Dest::Runtime);
        }
        Ok(())
    }

    fn program(&self, id: ModelId, preset: &str) -> HostResult<Program> {
        let store = self.store()?;
        let not_installed = || HostError::new("OCR_NOT_INSTALLED", "OCR isn't downloaded yet");
        let runtime = store.active(Dest::Runtime).ok_or_else(not_installed)?;
        let models = store.active(Dest::Model(id)).ok_or_else(not_installed)?;
        let ort = runtime.join(ORT);
        Ok(Program { exe: runtime.join(EXE), ort: ort.exists().then_some(ort), models, preset: preset.to_owned() })
    }

    /// `module.cancel`: stops an OCR download, or the test of a new model (which then keeps what was there).
    pub fn cancel(&self) -> Value {
        let job = locked(&self.job).clone();
        match job {
            Job::Downloading { part: Part::Ocr(_), .. } => self.cancel.store(true, Ordering::SeqCst),
            Job::Checking { part: Part::Ocr(_) } => {
                self.cancel.store(true, Ordering::SeqCst);
                self.runner.cancel();
            }
            _ => {}
        }
        self.status()
    }

    /// `module.remove`: stops a running read first, then removes the model (and the program with the last one). Its
    /// files are held for `UNDO_TIME` so `restore` can put them back, and deleted when that time ends.
    /// Refused while any download or check runs: removing the other model could take the program it is about to use.
    pub fn remove(self: &Arc<Self>, id: ModelId) -> HostResult<Value> {
        let store = self.store()?;
        if locked(&self.job).going() {
            return Err(ocr_busy());
        }
        self.runner.cancel();
        {
            let mut held = locked(&self.held);
            held.remove(&id);
            if store.hold(id)? {
                let number = self.removes.fetch_add(1, Ordering::SeqCst) + 1;
                held.insert(id, number);
                let me = Arc::downgrade(self);
                let undo = self.undo;
                std::thread::spawn(move || {
                    std::thread::sleep(undo);
                    if let Some(me) = me.upgrade() {
                        me.end_undo(id, number);
                    }
                });
            }
        }
        let status = self.status();
        (self.events)(PROGRESS_EVENT, status.clone());
        Ok(status)
    }

    /// Undo's time for Remove number `number` of `id` ended: its held files are deleted (ONNX Runtime's with the last).
    fn end_undo(&self, id: ModelId, number: u64) {
        let Some(store) = &self.store else { return };
        let mut held = locked(&self.held);
        if held.get(&id) != Some(&number) {
            return;
        }
        held.remove(&id);
        store.drop_held(Dest::Model(id));
        if held.is_empty() {
            store.drop_held(Dest::Runtime);
        }
        drop(held);
        self.emit(false);
    }

    /// `module.restore`: Undo of the last Remove of `id`, within `UNDO_TIME`. Its files are renamed back and it is
    /// installed again at once, with no download and no check. `OCR_NOT_HELD` when that can't be done any more.
    pub fn restore(&self, id: ModelId) -> HostResult<Value> {
        let store = self.store()?;
        if locked(&self.job).going() {
            return Err(ocr_busy());
        }
        {
            let mut held = locked(&self.held);
            held.remove(&id).ok_or_else(store::not_held)?;
            let restored = store.restore(id);
            if restored.is_err() {
                store.drop_held(Dest::Model(id));
            }
            if held.is_empty() {
                store.drop_held(Dest::Runtime);
            }
            restored?;
        }
        let status = self.status();
        (self.events)(PROGRESS_EVENT, status.clone());
        Ok(status)
    }

    /// `module.settings`.
    pub fn settings(&self, args: &Value) -> HostResult<Value> {
        let on = args.get("autoUpdate").and_then(Value::as_bool).ok_or_else(|| HostError::bad_argument("autoUpdate must be a boolean"))?;
        self.store()?.set_auto_update(on)?;
        Ok(self.status())
    }

    /// `ocr.read`: the text of an image or a PDF. `model`: `fast` if installed, else `second`.
    pub fn read(&self, args: &Value, bytes: &[u8]) -> HostResult<Value> {
        self.read_as("", args, bytes)
    }

    /// `read` for `owner` (the window that asked): only its own `ocr.cancel` stops it.
    pub fn read_as(&self, owner: &str, args: &Value, bytes: &[u8]) -> HostResult<Value> {
        let kind = match args.get("kind").and_then(Value::as_str) {
            Some("image") => Kind::Image,
            Some("pdf") => Kind::Pdf,
            _ => return Err(HostError::bad_argument("kind must be \"image\" or \"pdf\"")),
        };
        let store = self.store()?;
        let installed = store.installed();
        let id = match args.get("model") {
            None | Some(Value::Null) => {
                if installed.fast.is_some() {
                    ModelId::Fast
                } else {
                    ModelId::Second
                }
            }
            Some(_) => model_arg(args)?,
        };
        let preset = {
            let catalog = locked(&self.catalog);
            let version = match id {
                ModelId::Fast => installed.fast.clone(),
                ModelId::Second => installed.second.clone(),
            }
            .ok_or_else(|| HostError::new("OCR_NOT_INSTALLED", "OCR isn't downloaded yet"))?;
            // The preset of the installed version, wherever the list now is; a model id always has the same preset.
            catalog
                .list
                .models
                .iter()
                .find(|m| m.id == id && m.version == version)
                .map_or_else(|| if id == ModelId::Fast { "openthai".to_owned() } else { "pp5".to_owned() }, |m| m.preset.clone())
        };
        // Every file again before each run: a changed program or model is never started.
        store.verify(Dest::Runtime)?;
        store.verify(Dest::Model(id))?;
        let program = self.program(id, &preset)?;
        let events = self.events.clone();
        let (pages, total) =
            self.runner.run_as(owner, &program, kind, bytes, &mut |page, pages| events(OCR_PROGRESS_EVENT, json!({ "page": page, "pages": pages })))?;
        let pages: Vec<Value> = pages.iter().map(|p| json!({ "text": p.text, "source": p.source })).collect();
        Ok(match total {
            Some(total) => json!({ "model": id.as_str(), "pages": pages, "total": total }),
            None => json!({ "model": id.as_str(), "pages": pages }),
        })
    }

    /// `ocr.cancel` from `owner`: stops its own read, never another window's.
    pub fn cancel_read(&self, owner: &str) {
        self.runner.cancel_for(owner);
    }

    /// The app quits: a running read and the warm thoth-embed are killed, and a download stops.
    pub fn shutdown(&self) {
        self.cancel.store(true, Ordering::SeqCst);
        self.runner.cancel();
        self.embedder.stop();
    }

    // ------------------------------------------------------------------------------------------- meaning search

    /// The app's warm thoth-embed (5 minutes idle), for recall and search.
    pub fn embedder(&self) -> &Embedder {
        &self.embedder
    }

    /// The installed meaning model and its thresholds (`meaning.status`); `None`: not installed.
    pub fn meaning_thresholds(&self) -> Option<(ModelKey, crate::recall_meaning::Thresholds)> {
        crate::recall_meaning::installed_for_app(self.store.as_ref()?.root(), &locked(&self.meaning_list))
    }

    /// Meaning search's card: `available` false with `reason` `computer` where ONNX Runtime has no build (an Intel
    /// Mac) or `build` without a data folder; `offered` false when the list has nothing this app can run.
    pub fn meaning_status(&self) -> Value {
        let job = match &*locked(&self.job) {
            Job::Downloading { part: Part::Meaning, received, total } => json!({ "state": "downloading", "received": received, "total": total }),
            Job::Checking { part: Part::Meaning } => json!({ "state": "checking" }),
            Job::Failed { part: Part::Meaning, reason } => json!({ "state": "failed", "reason": reason }),
            _ => json!({ "state": "idle" }),
        };
        let off = |reason: &str| {
            json!({ "available": false, "reason": reason, "model": null, "installed": null, "program": null, "update": null,
                    "downloadSize": 0, "size": 0, "offered": false, "autoUpdate": false, "job": job })
        };
        let (Some(store), Some(app)) = (&self.store, &self.app) else { return off("build") };
        let catalog = locked(&self.catalog);
        if !catalog.runtime_files().unwrap_or_default().iter().any(|f| f.name == ORT) {
            return off("computer");
        }
        let list = locked(&self.meaning_list);
        let installed = store.installed();
        let key = ModelKey::installed(store.root());
        let entry = list.model(app).filter(|_| list.program_files().is_some());
        let need_runtime = installed.runtime.as_deref() != Some(catalog.runtime.version.as_str());
        let need_program = installed.embed.as_deref() != Some(list.program.version.as_str());
        let download = entry.map_or(0, |e| {
            Self::sizes(&for_target(&e.files))
                + if need_program { Self::sizes(&for_target(list.program_files().unwrap_or_default())) } else { 0 }
                + if need_runtime { Self::sizes(&for_target(catalog.runtime_files().unwrap_or_default())) } else { 0 }
        });
        let update = entry.filter(|e| installed.meaning.as_ref().is_some_and(|have| *have != e.folder() || need_program)).map(|e| e.version.clone());
        json!({
            "available": true, "reason": null,
            "model": key.as_ref().map(|k| k.id.clone()), "installed": key.map(|k| k.version), "program": installed.embed,
            "update": update, "downloadSize": download, "size": store.meaning_bytes(), "offered": entry.is_some(),
            "autoUpdate": store.meaning_auto_update(), "job": job,
        })
    }

    /// Downloads meaning search on a thread of its own: the model, thoth-embed if it is missing or another version, and
    /// ONNX Runtime only if it is missing or older (a computer with OCR has it).
    pub fn install_meaning(self: &Arc<Self>) -> HostResult<Value> {
        if self.meaning_status()["available"] != true {
            return Err(HostError::not_allowed("Meaning search isn't available on this computer"));
        }
        let app = self.app.clone().ok_or_else(|| HostError::not_allowed("Meaning search isn't available in this build"))?;
        let (runtime, program, entry) = {
            let catalog = locked(&self.catalog);
            let list = locked(&self.meaning_list);
            let entry = list
                .model(&app)
                .filter(|_| list.program_files().is_some())
                .cloned()
                .ok_or_else(|| HostError::not_allowed("Meaning search isn't available for this version of Thoth"))?;
            (catalog.runtime.clone(), list.program.clone(), entry)
        };
        {
            let mut job = locked(&self.job);
            if job.going() {
                let ours = job.part() == Some(Part::Meaning);
                drop(job);
                return if ours { Ok(self.meaning_status()) } else { Err(busy()) };
            }
            *job = Job::Downloading { part: Part::Meaning, received: 0, total: None };
        }
        self.cancel.store(false, Ordering::SeqCst);
        self.emit(true);
        let me = self.clone();
        std::thread::spawn(move || {
            let outcome = me.install_meaning_now(&runtime, &program, &entry);
            let installed = outcome.is_ok();
            me.set_job(match outcome {
                Ok(()) => Job::Idle,
                Err(reason) => Job::Failed { part: Part::Meaning, reason },
            });
            // Installed and the job done: the memories get their vectors at once, not at the next window open.
            let hook = locked(&me.after_meaning).clone();
            if let (true, Some(hook)) = (installed, hook) {
                hook(&me);
            }
        });
        Ok(self.meaning_status())
    }

    fn install_meaning_now(&self, runtime: &catalog::Runtime, program: &catalog::MeaningProgram, entry: &MeaningEntry) -> Result<(), &'static str> {
        let Some(store) = &self.store else { return Err("failed") };
        let installed = store.installed();
        let folder = entry.folder();
        let mut parts: Vec<(Dest, &str, Vec<ModuleFile>)> = Vec::new();
        if installed.runtime.as_deref() != Some(runtime.version.as_str()) {
            parts.push((Dest::Runtime, &runtime.version, for_target(runtime.targets.get(TARGET).map(Vec::as_slice).unwrap_or_default())));
        }
        if installed.embed.as_deref() != Some(program.version.as_str()) {
            parts.push((Dest::Embed, &program.version, for_target(program.targets.get(TARGET).map(Vec::as_slice).unwrap_or_default())));
        }
        if installed.meaning.as_deref() != Some(folder.as_str()) {
            parts.push((Dest::Meaning, &folder, for_target(&entry.files)));
        }
        let total: u64 = parts.iter().map(|(_, _, f)| Self::sizes(f)).sum();
        let progress = |offset: u64| {
            move |received: u64, _: Option<u64>| {
                let mut job = locked(&self.job);
                if matches!(*job, Job::Downloading { .. }) {
                    *job = Job::Downloading { part: Part::Meaning, received: offset + received, total: Some(total) };
                    drop(job);
                    self.emit(true);
                }
            }
        };
        let mut staged = Vec::new();
        let mut done = 0;
        for (dest, version, files) in &parts {
            match store.install(*dest, version, files, self.fetch.as_ref(), &mut progress(done), &self.cancel) {
                Ok(s) => staged.push(s),
                Err(f) => {
                    for s in &staged {
                        let _ = std::fs::remove_dir_all(&s.path);
                    }
                    return Err(f.reason());
                }
            }
            done += Self::sizes(files);
        }
        self.set_job(Job::Checking { part: Part::Meaning });
        // Rule 4: the warm program runs the files being replaced; it goes before the switch.
        self.embedder.stop();
        for s in &staged {
            store.activate(s).map_err(|_| "disk")?;
        }
        let passed = self.meaning_check(entry);
        self.embedder.stop();
        if !passed {
            for s in staged.iter().rev() {
                let _ = store.roll_back(s);
            }
            return Err(if self.cancel.load(Ordering::SeqCst) { "cancelled" } else { "test" });
        }
        for s in &staged {
            let _ = store.forget_previous(s.dest);
        }
        // Its thresholds go with it, for a closed-mode thoth-mcp, which never reads the signed list (Task 6).
        if let Some(dir) = store.active(Dest::Meaning) {
            let _ = crate::recall_meaning::write_thresholds(&dir, entry);
        }
        Ok(())
    }

    /// A new model is used only if it places the list's test question near its test passage.
    fn meaning_check(&self, entry: &MeaningEntry) -> bool {
        let one = |kind, text: &str| self.embedder.embed(kind, &[text.to_owned()], CHECK_TIME).ok().and_then(|mut v| v.pop());
        let Some(query) = one(EmbedKind::Query, &entry.test_query) else { return false };
        if self.cancel.load(Ordering::SeqCst) {
            return false;
        }
        one(EmbedKind::Passage, &entry.test_passage).is_some_and(|passage| cosine(&query, &passage) >= entry.test_min)
    }

    /// Stops meaning search's download, or the check of a new model (which then keeps what was there).
    pub fn cancel_meaning(&self) -> Value {
        let job = locked(&self.job).clone();
        match job {
            Job::Downloading { part: Part::Meaning, .. } => self.cancel.store(true, Ordering::SeqCst),
            Job::Checking { part: Part::Meaning } => {
                self.cancel.store(true, Ordering::SeqCst);
                self.embedder.stop();
            }
            _ => {}
        }
        self.meaning_status()
    }

    /// Stops the warm thoth-embed first (rule 4), then deletes meaning search, and ONNX Runtime too unless OCR needs it.
    /// Refused while any download or check runs.
    pub fn remove_meaning(&self) -> HostResult<Value> {
        let store = self.store()?;
        if locked(&self.job).going() {
            return Err(HostError::new("MEANING_BUSY", "Wait for the download to finish or cancel it first"));
        }
        self.embedder.stop();
        store.remove_meaning()?;
        self.emit(true);
        self.emit(false);
        Ok(self.meaning_status())
    }

    /// Meaning search's automatic updates, its own switch.
    pub fn meaning_settings(&self, args: &Value) -> HostResult<Value> {
        let on = args.get("autoUpdate").and_then(Value::as_bool).ok_or_else(|| HostError::bad_argument("autoUpdate must be a boolean"))?;
        self.store()?.set_meaning_auto_update(on)?;
        Ok(self.meaning_status())
    }
}

fn ocr_busy() -> HostError {
    HostError::new("OCR_BUSY", "Wait for the download to finish or cancel it first")
}

fn busy() -> HostError {
    HostError::new("MODULE_BUSY", "Wait for the other download to finish or cancel it first")
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use catalog::{List, MeaningEntry, MeaningList, MeaningProgram, ModelEntry, Runtime, TestImage};
    use flate2::Compression;
    use flate2::write::GzEncoder;
    use sha2::{Digest, Sha256};
    use std::collections::{BTreeMap, HashMap};
    use std::io::Write;

    fn gz(bytes: &[u8]) -> Vec<u8> {
        let mut e = GzEncoder::new(Vec::new(), Compression::default());
        e.write_all(bytes).unwrap();
        e.finish().unwrap()
    }

    /// Bodies by URL, the stall switch, and every URL opened.
    #[derive(Default)]
    struct Served(Mutex<HashMap<String, Vec<u8>>>, Arc<AtomicBool>, Mutex<Vec<String>>);

    impl Served {
        /// While set, every body waits before its first byte (a server that stalls).
        fn slow(&self) -> &AtomicBool {
            &self.1
        }
    }

    /// Waits while `slow` is set, then reads the body.
    struct Stalling(Arc<AtomicBool>, std::io::Cursor<Vec<u8>>);
    impl std::io::Read for Stalling {
        fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
            while self.0.load(Ordering::SeqCst) {
                std::thread::sleep(Duration::from_millis(5));
            }
            self.1.read(buf)
        }
    }

    impl Fetch for Served {
        fn open(&self, url: &str, _max: u64) -> Result<Box<dyn std::io::Read + Send>, Failure> {
            locked(&self.2).push(url.to_owned());
            let body = locked(&self.0).get(url).cloned().ok_or(Failure::Offline)?;
            Ok(Box::new(Stalling(self.1.clone(), std::io::Cursor::new(body))))
        }
    }

    struct NoList;
    impl ListSource for NoList {
        fn list(&self) -> Option<(Vec<u8>, String)> {
            None
        }
    }

    /// A file served as `.gz` at a modules URL, listed with its real size and hash.
    fn serve(served: &Served, path: &str, name: &str, body: &[u8], executable: bool) -> ModuleFile {
        let url = format!("{}{path}/{name}.gz", catalog::BASE);
        let gz = gz(body);
        let sha256 = Sha256::digest(&gz).iter().map(|b| format!("{b:02x}")).collect();
        let file = ModuleFile { name: name.into(), url: url.clone(), size: gz.len() as u64, sha256, targets: None, executable };
        locked(&served.0).insert(url, gz);
        file
    }

    /// The program: a shell script that answers `text` for any image (and sleeps first when `SLOW` is in its folder).
    const PROGRAM: &str = r#"#!/bin/sh
head -n 1 > /dev/null
[ -f "$(dirname "$0")/SLOW" ] && sleep 30
echo '{"page":1,"pages":1,"source":"ocr","text":"Getting Started"}'
echo '{"done":true}'
"#;

    fn setup(dir: &std::path::Path, tester: Option<Tester>) -> (Arc<Modules>, Arc<Served>) {
        build(dir, tester, true)
    }

    /// `ort`: this target's runtime has ONNX Runtime (false: an Intel Mac, where OCR runs on tract).
    fn build(dir: &std::path::Path, tester: Option<Tester>, ort: bool) -> (Arc<Modules>, Arc<Served>) {
        build_with(dir, tester, ort, UNDO_TIME, None)
    }

    /// `undo`: how long Undo can put a removed model back.
    fn build_with(dir: &std::path::Path, tester: Option<Tester>, ort: bool, undo: Duration, events: Option<Sink>) -> (Arc<Modules>, Arc<Served>) {
        let served = Arc::new(Served::default());
        let mut runtime_files = vec![serve(&served, "ocr/0.1.0/t", EXE, PROGRAM.as_bytes(), true)];
        if ort {
            runtime_files.push(serve(&served, "ocr/0.1.0/t", ORT, b"onnxruntime", false));
        }
        let runtime =
            Runtime { version: "0.1.0".into(), protocol: 1, onnxruntime: "1.28.0".into(), targets: BTreeMap::from([(TARGET.to_owned(), runtime_files)]) };
        let model = |id: ModelId, preset: &str| ModelEntry {
            id,
            version: "v1".into(),
            preset: preset.into(),
            min_app: "0.12.0".into(),
            protocol: 1,
            files: vec![serve(&served, &format!("models/{}/v1", id.as_str()), "det.onnx", b"weights", false)],
        };
        let test = TestImage { file: serve(&served, "test/1", TEST_FILE, b"png", false), expect: vec!["Getting Started".into()] };
        let list = List { serial: 1, models: vec![model(ModelId::Fast, "openthai"), model(ModelId::Second, "pp5")], test };
        let modules = Modules::new(ModuleOptions {
            root: Some(dir.to_path_buf()),
            app: "0.12.0".into(),
            fetch: served.clone(),
            source: Arc::new(NoList),
            catalog: Catalog { runtime, list },
            meaning: MeaningList {
                serial: 1,
                program: MeaningProgram {
                    version: "0.1.0".into(),
                    protocol: 1,
                    targets: BTreeMap::from([(TARGET.to_owned(), vec![serve(&served, "meaning/program/0.1.0/t", EMBED_EXE, FAKE_EMBED.as_bytes(), true)])]),
                },
                models: vec![meaning_entry(&served, "q4-1", ONE, ONE)],
            },
            key: catalog::PUBLIC_KEY,
            events,
            idle: Duration::from_secs(10),
            tester,
            undo,
        });
        (modules, served)
    }

    fn wait_idle(m: &Modules) -> Value {
        for _ in 0..500 {
            let s = m.status();
            if !matches!(s["job"]["state"].as_str(), Some("downloading" | "checking")) {
                return s;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("the download did not finish");
    }

    #[test]
    fn not_available_without_runtime_files_for_this_target() {
        let m = Modules::new(ModuleOptions::new(None, "0.12.0"));
        assert_eq!(m.status()["available"], false);
        assert_eq!(m.install(ModelId::Fast).unwrap_err().code, "NOT_ALLOWED");
        assert_eq!(m.read(&json!({ "kind": "image" }), b"x").unwrap_err().code, "NOT_ALLOWED");
    }

    #[test]
    fn installs_the_program_and_a_model_then_reads() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        let before = m.status();
        assert_eq!(before["available"], true);
        assert!(before["models"][0]["downloadSize"].as_u64().unwrap() > 0);
        assert_eq!(before["models"][0]["offered"], true);
        assert_eq!(m.read(&json!({ "kind": "image" }), b"x").unwrap_err().code, "OCR_NOT_INSTALLED");
        m.install(ModelId::Fast).unwrap();
        let after = wait_idle(&m);
        assert_eq!(after["job"]["state"], "idle", "{after}");
        assert_eq!(after["models"][0]["installed"], "v1");
        assert_eq!(after["runtime"], "0.1.0");
        let read = m.read(&json!({ "kind": "image" }), b"x").unwrap();
        assert_eq!(read, json!({ "model": "fast", "pages": [{ "text": "Getting Started", "source": "ocr" }] }));
    }

    #[test]
    fn a_failed_test_image_keeps_nothing_new() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), Some(Arc::new(|_: &Runner, _: &Program, _: &[u8], _: &[String]| false)));
        m.install(ModelId::Fast).unwrap();
        let s = wait_idle(&m);
        assert_eq!(s["job"], json!({ "state": "failed", "model": "fast", "reason": "test" }));
        assert_eq!(s["models"][0]["installed"], Value::Null);
        assert_eq!(s["runtime"], Value::Null);
    }

    #[test]
    fn verifies_hashes_before_each_run() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        let exe = m.store.as_ref().unwrap().active(Dest::Runtime).unwrap().join(EXE);
        std::fs::write(&exe, "#!/bin/sh\ntouch \"$(dirname \"$0\")/started\"\n").unwrap();
        assert_eq!(m.read(&json!({ "kind": "image" }), b"x").unwrap_err().code, "OCR_FAILED");
        assert!(!exe.with_file_name("started").exists());
    }

    #[test]
    fn remove_while_a_job_runs_kills_it_first() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        let runtime = m.store.as_ref().unwrap().active(Dest::Runtime).unwrap();
        std::fs::write(runtime.join("SLOW"), "").unwrap();
        let reader = m.clone();
        let job = std::thread::spawn(move || reader.read(&json!({ "kind": "image" }), b"x"));
        while !m.runner.busy() {
            std::thread::sleep(Duration::from_millis(10));
        }
        let status = m.remove(ModelId::Fast).unwrap();
        assert_eq!(job.join().unwrap().unwrap_err().code, "OCR_CANCELLED");
        assert_eq!(status["models"][0]["installed"], Value::Null);
        assert!(!runtime.exists(), "the program goes with the last model");
    }

    #[test]
    fn quitting_kills_a_running_job() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        m.install(ModelId::Second).unwrap();
        wait_idle(&m);
        std::fs::write(m.store.as_ref().unwrap().active(Dest::Runtime).unwrap().join("SLOW"), "").unwrap();
        let reader = m.clone();
        let t = Instant::now();
        let job = std::thread::spawn(move || reader.read(&json!({ "kind": "image" }), b"x"));
        while !m.runner.busy() {
            std::thread::sleep(Duration::from_millis(10));
        }
        m.shutdown();
        assert_eq!(job.join().unwrap().unwrap_err().code, "OCR_CANCELLED");
        assert!(t.elapsed() < Duration::from_secs(5));
    }

    #[test]
    fn remove_waits_for_the_other_models_download() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        // Second downloads slowly; removing Fast meanwhile would take the program Second's test needs.
        served.slow().store(true, Ordering::SeqCst);
        m.install(ModelId::Second).unwrap();
        assert_eq!(m.remove(ModelId::Fast).unwrap_err().code, "OCR_BUSY");
        served.slow().store(false, Ordering::SeqCst);
        let s = wait_idle(&m);
        assert_eq!((s["models"][0]["installed"].as_str(), s["models"][1]["installed"].as_str()), (Some("v1"), Some("v1")));
        assert_eq!(s["job"]["state"], "idle");
    }

    #[test]
    fn remove_then_undo_puts_it_back_without_a_download() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        let store = m.store.as_ref().unwrap();
        let (model, runtime) = (store.active(Dest::Model(ModelId::Fast)).unwrap(), store.active(Dest::Runtime).unwrap());
        let files = |d: &std::path::Path| -> BTreeMap<String, Vec<u8>> {
            std::fs::read_dir(d).unwrap().flatten().map(|e| (e.file_name().into_string().unwrap(), std::fs::read(e.path()).unwrap())).collect()
        };
        let before = (files(&model), files(&runtime));
        let downloads = locked(&served.2).len();

        let removed = m.remove(ModelId::Fast).unwrap();
        assert_eq!((removed["models"][0]["installed"].clone(), removed["models"][0]["restorable"].clone()), (Value::Null, json!(true)));
        assert_eq!((removed["runtime"].clone(), removed["models"][0]["size"].clone()), (Value::Null, json!(0)), "held files are never counted");
        assert_eq!(store.installed().bytes, 0);
        assert!(!model.exists() && !runtime.exists() && dir.path().join(".removed/fast").is_dir());
        assert_eq!(m.read(&json!({ "kind": "image" }), b"x").unwrap_err().code, "OCR_NOT_INSTALLED");

        let back = m.restore(ModelId::Fast).unwrap();
        assert_eq!((back["models"][0]["installed"].as_str(), back["runtime"].as_str()), (Some("v1"), Some("0.1.0")));
        assert_eq!(back["models"][0]["restorable"], false);
        assert_eq!((files(&model), files(&runtime)), before, "the same files, byte for byte");
        assert_eq!(locked(&served.2).len(), downloads, "nothing downloaded");
        assert!(!dir.path().join(".removed").exists());
        // OCR works again at once, without a restart; and only the last Remove can be undone.
        assert_eq!(m.read(&json!({ "kind": "image" }), b"x").unwrap()["pages"][0]["text"], "Getting Started");
        assert_eq!(m.restore(ModelId::Fast).unwrap_err().code, "OCR_NOT_HELD");
    }

    #[test]
    fn undo_of_either_model_brings_the_program_back_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        for id in [ModelId::Fast, ModelId::Second] {
            m.install(id).unwrap();
            wait_idle(&m);
        }
        m.remove(ModelId::Second).unwrap();
        // The last model: the program goes with it, and comes back with whichever is undone first.
        assert_eq!(m.remove(ModelId::Fast).unwrap()["runtime"], Value::Null);
        assert_eq!(m.restore(ModelId::Second).unwrap()["runtime"], "0.1.0");
        let s = m.restore(ModelId::Fast).unwrap();
        assert_eq!((s["models"][0]["installed"].as_str(), s["models"][1]["installed"].as_str()), (Some("v1"), Some("v1")));
        assert_eq!(m.read(&json!({ "kind": "image", "model": "second" }), b"x").unwrap()["model"], "second");
    }

    #[test]
    fn undo_is_refused_after_its_time_and_after_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = build_with(dir.path(), None, true, Duration::from_millis(50), None);
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        m.remove(ModelId::Fast).unwrap();
        for _ in 0..500 {
            if m.status()["models"][0]["restorable"] == false {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(!dir.path().join(".removed").exists(), "deleted when Undo's time ended");
        assert_eq!(m.restore(ModelId::Fast).unwrap_err().code, "OCR_NOT_HELD");
        // Quit (or crash) within the time: the next start deletes what was held.
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        let (m, _) = setup(dir.path(), None);
        m.remove(ModelId::Fast).unwrap();
        assert!(dir.path().join(".removed/fast").is_dir() && dir.path().join(".removed/runtime").is_dir());
        let (again, _) = setup(dir.path(), None);
        assert!(!dir.path().join(".removed").exists());
        assert_eq!(again.restore(ModelId::Fast).unwrap_err().code, "OCR_NOT_HELD");
        assert_eq!(m.restore(ModelId::Fast).unwrap_err().code, "OCR_NOT_HELD", "the files are gone");
        assert_eq!(m.status()["models"][0]["installed"], Value::Null);
    }

    #[test]
    fn a_new_download_of_the_model_drops_the_held_copy() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        m.remove(ModelId::Fast).unwrap();
        m.install(ModelId::Fast).unwrap();
        assert_eq!(m.status()["models"][0]["restorable"], false);
        assert_eq!(wait_idle(&m)["models"][0]["installed"], "v1");
        assert!(!dir.path().join(".removed").exists());
        assert_eq!(m.restore(ModelId::Fast).unwrap_err().code, "OCR_NOT_HELD");
        assert_eq!(m.status()["models"][0]["installed"], "v1", "the new copy stays");
    }

    #[test]
    fn undo_waits_for_a_download_and_then_puts_the_model_back() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        m.remove(ModelId::Fast).unwrap();
        served.slow().store(true, Ordering::SeqCst);
        m.install(ModelId::Second).unwrap();
        assert_eq!(m.restore(ModelId::Fast).unwrap_err().code, "OCR_BUSY");
        served.slow().store(false, Ordering::SeqCst);
        wait_idle(&m);
        // Second brought a program of its own; Fast's model comes back beside it.
        let s = m.restore(ModelId::Fast).unwrap();
        assert_eq!((s["models"][0]["installed"].as_str(), s["models"][1]["installed"].as_str()), (Some("v1"), Some("v1")));
        assert_eq!(m.read(&json!({ "kind": "image", "model": "fast" }), b"x").unwrap()["model"], "fast");
    }

    #[test]
    fn cancel_works_while_the_server_stalls() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        served.slow().store(true, Ordering::SeqCst);
        m.install(ModelId::Fast).unwrap();
        m.cancel();
        let s = wait_idle(&m);
        assert_eq!(s["job"], json!({ "state": "failed", "model": "fast", "reason": "cancelled" }));
        served.slow().store(false, Ordering::SeqCst);
    }

    #[test]
    fn cancel_during_the_check_keeps_what_was_there() {
        let dir = tempfile::tempdir().unwrap();
        let checking = Arc::new(AtomicBool::new(false));
        let seen = checking.clone();
        // A test that runs until the runner is cancelled, as a real program would.
        let tester: Tester = Arc::new(move |runner: &Runner, p: &Program, _: &[u8], _: &[String]| {
            // The program sleeps until killed (the SLOW marker next to it).
            let _ = std::fs::write(p.exe.parent().unwrap().join("SLOW"), b"");
            seen.store(true, Ordering::SeqCst);
            runner.run(p, Kind::Image, b"x", &mut |_, _| {}).is_ok()
        });
        let (m, _) = setup(dir.path(), Some(tester));
        m.install(ModelId::Fast).unwrap();
        while !checking.load(Ordering::SeqCst) || !m.runner.busy() {
            std::thread::sleep(Duration::from_millis(10));
        }
        m.cancel();
        let s = wait_idle(&m);
        assert_eq!(s["job"]["reason"], "cancelled");
        assert_eq!(s["models"][0]["installed"], Value::Null);
    }

    #[test]
    fn a_server_answer_is_not_offline() {
        assert_eq!(download_failure("PREVIEW_UNAVAILABLE", "No preview from https://download.thothnotes.com: the server answered 404"), Failure::Failed);
        assert_eq!(download_failure("PREVIEW_UNAVAILABLE", "No preview from https://download.thothnotes.com: it is too large"), Failure::Verify);
        assert_eq!(download_failure("PREVIEW_UNAVAILABLE", "No preview from https://download.thothnotes.com: too many redirects"), Failure::Failed);
        assert_eq!(download_failure("NOT_ALLOWED", "not https"), Failure::Verify);
        for m in ["the connection failed", "it took too long", "the host name was not found", "the connection broke"] {
            assert_eq!(download_failure("PREVIEW_UNAVAILABLE", m), Failure::Offline, "{m}");
        }
    }

    #[test]
    fn checks_its_arguments() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        assert_eq!(m.read(&json!({ "kind": "audio" }), b"x").unwrap_err().code, "BAD_ARGUMENT");
        assert_eq!(m.read(&json!({ "kind": "image", "model": "big" }), b"x").unwrap_err().code, "BAD_ARGUMENT");
        assert_eq!(m.settings(&json!({ "autoUpdate": "yes" })).unwrap_err().code, "BAD_ARGUMENT");
        assert_eq!(m.settings(&json!({ "autoUpdate": true })).unwrap()["autoUpdate"], true);
    }

    // ----------------------------------------------------------------------------------------------- meaning search

    const FAKE_EMBED: &str = include_str!("testdata/fake-embed.sh");
    const ONE: &str = "{\"vectors\":[[0.6,0.8]]}\n";
    const OTHER: &str = "{\"vectors\":[[0.8,0.6]]}\n";
    const ACROSS: &str = "{\"vectors\":[[-0.8,0.6]]}\n";

    /// A meaning model whose fake program answers `query` and `passage` (the files `fake-embed.sh` reads).
    fn meaning_entry(served: &Served, version: &str, query: &str, passage: &str) -> MeaningEntry {
        let path = format!("meaning/models/voyage-4-nano/{version}");
        MeaningEntry {
            id: "voyage-4-nano".into(),
            version: version.into(),
            min_app: "0.12.0".into(),
            protocol: 1,
            files: vec![
                serve(served, &path, "model.onnx", b"weights", false),
                serve(served, &path, "query", query.as_bytes(), false),
                serve(served, &path, "passage", passage.as_bytes(), false),
            ],
            test_query: "Which typeface do titles use?".into(),
            test_passage: "Headings are set in Inter Bold.".into(),
            test_min: 0.5,
            floor: 0.3,
            sure: 0.56,
            k: 60,
        }
    }

    fn wait_meaning(m: &Modules) -> Value {
        for _ in 0..500 {
            let s = m.meaning_status();
            if !matches!(s["job"]["state"].as_str(), Some("downloading" | "checking")) {
                return s;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        panic!("the meaning download did not finish");
    }

    fn pids(folder: &std::path::Path) -> Vec<String> {
        std::fs::read_to_string(folder.join("pids")).unwrap_or_default().lines().map(str::to_owned).collect()
    }

    fn alive(pid: &str) -> bool {
        std::process::Command::new("kill").args(["-0", pid]).stderr(std::process::Stdio::null()).status().unwrap().success()
    }

    const WAIT: Duration = Duration::from_secs(10);

    fn warm(m: &Modules) -> String {
        assert_eq!(m.embedder().embed(EmbedKind::Query, &["fonts".into()], WAIT).unwrap(), vec![vec![0.6, 0.8]]);
        let folder = m.store.as_ref().unwrap().active(Dest::Meaning).unwrap();
        let pid = pids(&folder).last().cloned().unwrap();
        assert!(alive(&pid));
        pid
    }

    #[test]
    fn meaning_installs_with_the_shared_runtime_and_passes_its_check() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        let before = m.meaning_status();
        assert_eq!((before["available"].as_bool(), before["offered"].as_bool(), before["installed"].as_str()), (Some(true), Some(true), None));
        assert!(before["downloadSize"].as_u64().unwrap() > 0);
        m.install_meaning().unwrap();
        let after = wait_meaning(&m);
        assert_eq!(after["job"]["state"], "idle", "{after}");
        assert_eq!((after["model"].as_str(), after["installed"].as_str(), after["program"].as_str()), (Some("voyage-4-nano"), Some("q4-1"), Some("0.1.0")));
        assert_eq!(after["update"], Value::Null);
        assert!(after["size"].as_u64().unwrap() > 0);
        // The check ran the program on the two test sentences and stopped it again.
        assert_eq!(pids(&m.store.as_ref().unwrap().active(Dest::Meaning).unwrap()).len(), 1);
        assert!(!m.embedder().running());
        // OCR's status: the runtime is there, no model is.
        let ocr = m.status();
        assert_eq!(ocr["runtime"], "0.1.0");
        assert_eq!(ocr["models"][0]["installed"], Value::Null);
        assert_eq!(ocr["job"]["state"], "idle");
        warm(&m);
        assert_eq!(ModelKey::installed(dir.path()), Some(ModelKey { id: "voyage-4-nano".into(), version: "q4-1".into() }));
        // Its thresholds are beside it for closed mode, which reads no signed list (Task 6).
        let closed = crate::recall_meaning::installed(dir.path(), &MeaningList::compiled()).unwrap();
        assert_eq!(closed.1, crate::recall_meaning::Thresholds { floor: 0.3, sure: 0.56, k: 60.0 });
        assert_eq!(m.meaning_thresholds(), Some(closed));
    }

    #[test]
    fn the_meaning_card_hears_its_install_end() {
        // 0.15.0: the last event of an install went out as `module.progress`, so the card stayed on "Checking" until a restart.
        let dir = tempfile::tempdir().unwrap();
        let heard: Arc<Mutex<Vec<(String, Value)>>> = Arc::default();
        let log = heard.clone();
        let sink: Sink = Arc::new(move |event: &str, status: Value| locked(&log).push((event.to_owned(), status)));
        let (m, _) = build_with(dir.path(), None, true, UNDO_TIME, Some(sink));
        m.install_meaning().unwrap();
        assert_eq!(wait_meaning(&m)["job"]["state"], "idle");
        let last = locked(&heard).iter().rev().find(|(e, _)| e == MEANING_PROGRESS_EVENT).map(|(_, s)| s.clone()).unwrap();
        assert_eq!(last["job"]["state"], "idle", "{last}");
        assert_eq!(last["installed"], "q4-1");
    }

    #[test]
    fn the_host_is_told_when_meaning_is_installed_and_not_when_it_fails() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        let told = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let count = told.clone();
        m.on_meaning_installed(Arc::new(move |_| {
            count.fetch_add(1, Ordering::SeqCst);
        }));
        let good = locked(&m.meaning_list).models.clone();
        locked(&m.meaning_list).models = vec![meaning_entry(&served, "q4-2", ONE, ACROSS)];
        m.install_meaning().unwrap();
        assert_eq!(wait_meaning(&m)["job"]["state"], "failed");
        std::thread::sleep(Duration::from_millis(100));
        assert_eq!(told.load(Ordering::SeqCst), 0, "a failed install tells nobody");
        locked(&m.meaning_list).models = good;
        m.install_meaning().unwrap();
        assert_eq!(wait_meaning(&m)["installed"], "q4-1");
        for _ in 0..500 {
            if told.load(Ordering::SeqCst) > 0 {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(told.load(Ordering::SeqCst), 1);
    }

    #[test]
    fn a_newer_list_with_the_same_model_changes_the_thresholds_the_app_uses_and_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        m.install_meaning().unwrap();
        wait_meaning(&m);
        assert_eq!(m.meaning_thresholds().unwrap().1.sure, 0.56);
        let mut entry = meaning_entry(&served, "q4-1", ONE, ONE);
        entry.sure = 0.6;
        locked(&m.meaning_list).models = vec![entry];
        assert_eq!(m.meaning_thresholds().unwrap().1.sure, 0.6, "the signed list wins");
        let written = crate::recall_meaning::installed(dir.path(), &MeaningList::compiled()).unwrap();
        assert_eq!(written.1.sure, 0.6, "thresholds.json now holds it, for closed mode");
        // Deleted: written again.
        std::fs::remove_file(m.store.as_ref().unwrap().active(Dest::Meaning).unwrap().join(crate::recall_meaning::THRESHOLDS_FILE)).unwrap();
        assert_eq!(m.meaning_thresholds().unwrap().1.sure, 0.6);
        assert!(crate::recall_meaning::installed(dir.path(), &MeaningList::compiled()).is_some());
    }

    #[test]
    fn a_computer_with_ocr_downloads_onnx_runtime_once() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        let ort_url = format!("{}ocr/0.1.0/t/{ORT}.gz", catalog::BASE);
        let with_runtime = m.meaning_status()["downloadSize"].as_u64().unwrap();
        m.install_meaning().unwrap();
        assert_eq!(wait_meaning(&m)["installed"], "q4-1");
        assert_eq!(locked(&served.2).iter().filter(|u| **u == ort_url).count(), 1);
        // With the runtime there, meaning search costs only its own files.
        let fresh = tempfile::tempdir().unwrap();
        let (m2, _) = setup(fresh.path(), None);
        assert!(with_runtime < m2.meaning_status()["downloadSize"].as_u64().unwrap());
    }

    #[test]
    fn a_model_whose_test_sentences_are_far_apart_keeps_nothing_new() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        locked(&m.meaning_list).models = vec![meaning_entry(&served, "q4-1", ONE, ACROSS)];
        m.install_meaning().unwrap();
        let s = wait_meaning(&m);
        assert_eq!(s["job"], json!({ "state": "failed", "reason": "test" }));
        assert_eq!((s["installed"].as_str(), s["program"].as_str()), (None, None));
        assert_eq!(m.status()["runtime"], Value::Null, "the runtime downloaded for it goes too");
        assert!(!m.embedder().running());
        assert_eq!(m.embedder().embed(EmbedKind::Query, &["x".into()], WAIT).unwrap_err().code, "MEANING_NOT_INSTALLED");
    }

    #[test]
    fn remove_meaning_while_the_program_is_warm_stops_it_first() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        m.install_meaning().unwrap();
        wait_meaning(&m);
        let pid = warm(&m);
        let status = m.remove_meaning().unwrap();
        assert!(!alive(&pid), "the warm thoth-embed was killed before its files were deleted");
        assert!(!m.embedder().running());
        assert_eq!(status["installed"], Value::Null);
        assert!(!dir.path().join("meaning").exists());
        assert!(!dir.path().join("runtime").exists(), "no OCR: ONNX Runtime goes with it");
    }

    #[test]
    fn a_meaning_update_stops_the_warm_program_first_and_the_next_start_uses_the_new_folder() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        m.install_meaning().unwrap();
        wait_meaning(&m);
        let old = m.store.as_ref().unwrap().active(Dest::Meaning).unwrap();
        let pid = warm(&m);
        locked(&m.meaning_list).models = vec![meaning_entry(&served, "q4-2", OTHER, OTHER)];
        assert_eq!(m.meaning_status()["update"], "q4-2");
        m.install_meaning().unwrap();
        let s = wait_meaning(&m);
        assert_eq!(s["installed"], "q4-2", "{s}");
        assert!(!alive(&pid));
        assert!(!old.exists(), "the old version goes once the new one passed");
        let new = m.store.as_ref().unwrap().active(Dest::Meaning).unwrap();
        assert_eq!(pids(&new).len(), 1, "the check ran the new program, not the warm old one");
        assert_eq!(m.embedder().embed(EmbedKind::Query, &["fonts".into()], WAIT).unwrap(), vec![vec![0.8, 0.6]]);
        assert_eq!(ModelKey::installed(dir.path()).unwrap().version, "q4-2");
    }

    #[test]
    fn removing_ocr_keeps_meaning_search_working() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        m.install(ModelId::Fast).unwrap();
        wait_idle(&m);
        m.install_meaning().unwrap();
        wait_meaning(&m);
        m.remove(ModelId::Fast).unwrap();
        assert_eq!(m.status()["runtime"], "0.1.0");
        warm(&m);
        m.remove_meaning().unwrap();
        assert!(!dir.path().join("runtime").exists());
    }

    #[test]
    fn meaning_search_is_not_offered_where_onnx_runtime_has_no_build() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = build(dir.path(), None, false);
        let s = m.meaning_status();
        assert_eq!((s["available"].as_bool(), s["reason"].as_str()), (Some(false), Some("computer")));
        assert_eq!(m.install_meaning().unwrap_err().code, "NOT_ALLOWED");
        // OCR there is unchanged.
        assert_eq!(m.status()["available"], true);
    }

    #[test]
    fn one_download_at_a_time_across_modules() {
        let dir = tempfile::tempdir().unwrap();
        let (m, served) = setup(dir.path(), None);
        served.slow().store(true, Ordering::SeqCst);
        m.install_meaning().unwrap();
        assert_eq!(m.status()["job"]["state"], "idle", "OCR's card shows no meaning download");
        assert_eq!(m.install(ModelId::Fast).unwrap_err().code, "MODULE_BUSY");
        assert_eq!(m.remove_meaning().unwrap_err().code, "MEANING_BUSY");
        // OCR's cancel leaves meaning's download alone; meaning's own stops it.
        m.cancel();
        assert_eq!(m.meaning_status()["job"]["state"], "downloading");
        m.cancel_meaning();
        let s = wait_meaning(&m);
        assert_eq!(s["job"], json!({ "state": "failed", "reason": "cancelled" }));
        served.slow().store(false, Ordering::SeqCst);
    }

    #[test]
    fn quitting_stops_the_warm_program() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        m.install_meaning().unwrap();
        wait_meaning(&m);
        let pid = warm(&m);
        m.shutdown();
        assert!(!alive(&pid));
    }

    #[test]
    fn meaning_auto_update_is_its_own_setting() {
        let dir = tempfile::tempdir().unwrap();
        let (m, _) = setup(dir.path(), None);
        assert_eq!(m.meaning_settings(&json!({ "autoUpdate": true })).unwrap()["autoUpdate"], true);
        assert_eq!(m.status()["autoUpdate"], false);
        assert_eq!(m.meaning_settings(&json!({})).unwrap_err().code, "BAD_ARGUMENT");
    }

    const LIST: &[u8] = include_bytes!("testdata/list.json");
    const LIST_SIG: &str = include_str!("testdata/list.json.test2.sig");
    const MEANING: &[u8] = include_bytes!("testdata/meaning.json");
    const MEANING_SIG: &str = include_str!("testdata/meaning.json.sig");
    const TEST2_KEY: &str = include_str!("testdata/test2.pub");

    struct Lists(Vec<u8>, Vec<u8>);
    impl ListSource for Lists {
        fn list(&self) -> Option<(Vec<u8>, String)> {
            Some((self.0.clone(), LIST_SIG.into()))
        }
        fn meaning(&self) -> Option<(Vec<u8>, String)> {
            Some((self.1.clone(), MEANING_SIG.into()))
        }
    }

    fn with_lists(dir: &std::path::Path, models: &[u8], meaning: &[u8]) -> Arc<Modules> {
        let (m, served) = setup(dir, None);
        let options = ModuleOptions {
            root: Some(dir.to_path_buf()),
            app: "0.12.0".into(),
            fetch: served,
            source: Arc::new(Lists(models.to_vec(), meaning.to_vec())),
            catalog: locked(&m.catalog).clone(),
            meaning: locked(&m.meaning_list).clone(),
            key: TEST2_KEY,
            events: None,
            idle: Duration::from_secs(10),
            tester: None,
            undo: UNDO_TIME,
        };
        Modules::new(options)
    }

    #[test]
    fn a_bad_meaning_list_is_refused_and_the_ocr_list_still_loads() {
        let dir = tempfile::tempdir().unwrap();
        let tampered = String::from_utf8(MEANING.to_vec()).unwrap().replace("0.30", "0.10");
        let m = with_lists(dir.path(), LIST, tampered.as_bytes());
        m.refresh();
        assert_eq!(locked(&m.catalog).list.serial, 5);
        assert_eq!(locked(&m.meaning_list).serial, 1, "the meaning list it had");
        // And the other way round.
        let dir = tempfile::tempdir().unwrap();
        let tampered = String::from_utf8(LIST.to_vec()).unwrap().replace("\"Q4\"", "\"Q5\"");
        let m = with_lists(dir.path(), tampered.as_bytes(), MEANING);
        m.refresh();
        assert_eq!(locked(&m.catalog).list.serial, 1);
        assert_eq!(locked(&m.meaning_list).serial, 3);
        // The serial is remembered per list: the same meaning list is read again after a restart.
        let m = with_lists(dir.path(), tampered.as_bytes(), MEANING);
        m.refresh();
        assert_eq!(locked(&m.meaning_list).serial, 3);
    }
}
