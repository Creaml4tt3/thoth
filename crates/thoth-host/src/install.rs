//! In-app updates (ADR-0034): when the person clicks Update, the host downloads the new version that `latest.json`
//! names, checks its signature against the public key built into the app, installs it where the platform installs in
//! place (macOS, the AppImage), and waits for the person to restart. Nothing is downloaded before that click, unless the
//! person turned on "Install updates when you quit" (ADR-0063, O3): then a check that finds an update downloads it in the
//! background (`crate::updates`), and the shell installs it as the app quits, without opening it again.
//!
//! The work is the `Installer`'s: the desktop shell's is the Tauri updater plugin's Rust API (the webview gets no
//! plugin permission, ADR-0008); this module keeps one update at a time for the whole app (every window sees the same
//! one), its progress (sent as `update.progress` events) and the rules for restarting.
use crate::error::{HostError, HostResult};
use serde_json::{Value, json};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::Duration;

/// The event the host sends while an update downloads and when it ends (the state, as `update.status` gives it).
pub const PROGRESS_EVENT: &str = "update.progress";

/// Why an update did not install. Each is told apart in the popup; each keeps the Download button.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Failure {
    /// The download or the check could not reach the server.
    Offline,
    /// The signature is missing, wrong, or not from the key built into the app; or the file was not where it must be.
    Verify,
    /// There was no room on the disk for it.
    Disk,
    /// The person cancelled it.
    Cancelled,
    /// Anything else (the installer could not run, the archive was not one).
    Failed,
    /// It was to install as Thoth quit, and the next start is still the old version (told once, at that start).
    Quit,
}

impl Failure {
    pub fn reason(self) -> &'static str {
        match self {
            Self::Offline => "offline",
            Self::Verify => "verify",
            Self::Disk => "disk",
            Self::Cancelled => "cancelled",
            Self::Failed => "failed",
            Self::Quit => "quit",
        }
    }
}

/// What a finished download is.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Fetched {
    /// The version downloaded (the one `latest.json` names now).
    pub version: String,
    /// True when it is already in place and only a restart is needed. False when the verified update is still
    /// waiting to be installed at restart or quit.
    pub installed: bool,
}

/// Whether to put a verified update in place now or keep it for a saved exit.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum InstallTiming {
    Now,
    OnQuit,
}

/// What does the downloading and installing. Blocking: the host runs `fetch` on a thread of its own.
pub trait Installer: Send + Sync {
    /// Whether this copy of the app can replace itself: a bundle the updater can update, not a .deb install, not a
    /// build run from the source tree.
    fn supported(&self) -> bool;
    /// Finds the update, downloads it (`progress(received, total)`), checks the signature and, where the platform
    /// installs in place, installs it for `InstallTiming::Now`. Returns `Failure::Cancelled` soon after `cancel` is set.
    fn fetch(&self, timing: InstallTiming, progress: &mut dyn FnMut(u64, Option<u64>), cancel: &AtomicBool) -> Result<Fetched, Failure>;
    /// Starts the restart into the new version. The windows write their edits first (the shell asks them, as for Quit).
    fn restart(&self) -> HostResult<()>;
    /// Whether a ready update can be installed as the app quits, with nothing asked of the person and without opening
    /// the app again ("Install updates when you quit"). False: that system keeps "Restart now" only.
    fn installs_on_quit(&self) -> bool {
        false
    }
}

/// The installer of a copy that cannot update itself: the notice only.
pub struct NoInstaller;

impl Installer for NoInstaller {
    fn supported(&self) -> bool {
        false
    }
    fn fetch(&self, _: InstallTiming, _: &mut dyn FnMut(u64, Option<u64>), _: &AtomicBool) -> Result<Fetched, Failure> {
        Err(Failure::Failed)
    }
    fn restart(&self) -> HostResult<()> {
        Err(HostError::not_allowed("This copy of Thoth cannot update itself"))
    }
}

#[derive(Clone, Debug, PartialEq, Eq)]
enum Phase {
    Idle,
    Downloading {
        received: u64,
        total: Option<u64>,
    },
    Ready(Fetched),
    Failed(Failure),
    /// The update it restarts into: ready again if the shell stops the restart.
    Restarting(Fetched),
}

impl Phase {
    fn to_json(&self) -> Value {
        match self {
            Self::Idle => json!({ "phase": "idle" }),
            Self::Downloading { received, total } => match total {
                Some(total) => json!({ "phase": "downloading", "received": received, "total": total }),
                None => json!({ "phase": "downloading", "received": received }),
            },
            Self::Ready(f) => json!({ "phase": "ready", "version": f.version, "installed": f.installed }),
            Self::Failed(why) => json!({ "phase": "failed", "reason": why.reason() }),
            Self::Restarting(_) => json!({ "phase": "restarting" }),
        }
    }
}

type Sink = Arc<dyn Fn(&str, Value) + Send + Sync>;

/// The one update of the running app.
pub(crate) struct InApp {
    installer: Arc<dyn Installer>,
    phase: Mutex<Phase>,
    cancel: AtomicBool,
    events: Sink,
    /// "Install updates when you quit" is on and this system can: a ready update says so (`onQuit`).
    on_quit: AtomicBool,
}

fn locked<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|p| p.into_inner())
}

impl InApp {
    pub(crate) fn new(installer: Arc<dyn Installer>, events: Option<Sink>) -> Arc<Self> {
        Arc::new(Self {
            installer,
            phase: Mutex::new(Phase::Idle),
            cancel: AtomicBool::new(false),
            events: events.unwrap_or_else(|| Arc::new(|_, _| {})),
            on_quit: AtomicBool::new(false),
        })
    }

    pub(crate) fn installs_on_quit(&self) -> bool {
        self.installer.installs_on_quit()
    }

    /// The state as `update.status` and `update.progress` give it.
    fn view(&self, phase: &Phase) -> Value {
        let mut value = phase.to_json();
        if matches!(phase, Phase::Ready(_)) && self.on_quit.load(Ordering::SeqCst) {
            value["onQuit"] = Value::Bool(true);
        }
        value
    }

    /// The switch changed (or was read at start): every window hears the state again.
    pub(crate) fn set_on_quit(&self, on: bool) {
        if self.on_quit.swap(on, Ordering::SeqCst) != on {
            (self.events)(PROGRESS_EVENT, self.status());
        }
    }

    /// The update downloaded, its signature checked, waiting for a restart or a quit.
    pub(crate) fn ready(&self) -> Option<Fetched> {
        match &*locked(&self.phase) {
            Phase::Ready(fetched) => Some(fetched.clone()),
            _ => None,
        }
    }

    /// The last quit was to install an update and this start is not it: the person is told once, here.
    pub(crate) fn missed_at_quit(&self) {
        *locked(&self.phase) = Phase::Failed(Failure::Quit);
    }

    /// "Check now" found an update: one that failed before can be asked for again. Anything else stays as it is.
    pub(crate) fn clear_failed(&self) {
        let mut phase = locked(&self.phase);
        if matches!(*phase, Phase::Failed(_)) {
            *phase = Phase::Idle;
            let value = self.view(&phase);
            drop(phase);
            (self.events)(PROGRESS_EVENT, value);
        }
    }

    pub(crate) fn supported(&self) -> bool {
        self.installer.supported()
    }

    pub(crate) fn status(&self) -> Value {
        self.view(&locked(&self.phase))
    }

    fn set(&self, phase: Phase) {
        let value = self.view(&phase);
        *locked(&self.phase) = phase;
        (self.events)(PROGRESS_EVENT, value);
    }

    /// Starts the download, unless one is going or done: then its state, so a second window joins it.
    pub(crate) fn start(self: &Arc<Self>, timing: InstallTiming) -> (bool, Value) {
        let mut phase = locked(&self.phase);
        if !matches!((&*phase, timing), (Phase::Idle, _) | (Phase::Failed(_), InstallTiming::Now)) {
            return (false, self.view(&phase));
        }
        *phase = Phase::Downloading { received: 0, total: None };
        let started = phase.to_json();
        self.cancel.store(false, Ordering::SeqCst);
        drop(phase);
        (self.events)(PROGRESS_EVENT, started.clone());
        let me = self.clone();
        std::thread::spawn(move || {
            // One event per whole percent (or per 256 KB when the size is not known): enough for a progress bar,
            // never one per chunk.
            let mut shown: Option<u64> = None;
            let mut progress = |received: u64, total: Option<u64>| {
                let step = total.filter(|t| *t > 0).map_or(received / (256 * 1024), |t| received.saturating_mul(100) / t);
                if shown == Some(step) {
                    return;
                }
                shown = Some(step);
                let mut phase = locked(&me.phase);
                if matches!(*phase, Phase::Downloading { .. }) {
                    *phase = Phase::Downloading { received, total };
                    let value = phase.to_json();
                    drop(phase);
                    (me.events)(PROGRESS_EVENT, value);
                }
            };
            let outcome = me.installer.fetch(timing, &mut progress, &me.cancel);
            let cancelled = me.cancel.load(Ordering::SeqCst);
            me.set(match outcome {
                // A cancel that came too late to stop it still counts: the person said no.
                Ok(fetched) if !cancelled || fetched.installed => Phase::Ready(fetched),
                Ok(_) => Phase::Failed(Failure::Cancelled),
                Err(failure) => Phase::Failed(failure),
            });
        });
        (true, started)
    }

    pub(crate) fn cancel(&self) -> Value {
        let phase = locked(&self.phase);
        if matches!(*phase, Phase::Downloading { .. }) {
            self.cancel.store(true, Ordering::SeqCst);
        }
        self.view(&phase)
    }

    /// Restarts into the ready update. `running`: the assistant runs going now; unless `even_if_running`, the answer is
    /// `busy` and nothing happens, so the person can choose.
    pub(crate) fn restart(&self, even_if_running: bool, running: usize) -> HostResult<Value> {
        let mut phase = locked(&self.phase);
        let Phase::Ready(fetched) = &*phase else {
            return Err(HostError::not_allowed("No update is ready to restart into"));
        };
        let fetched = fetched.clone();
        if running > 0 && !even_if_running {
            return Ok(json!({ "state": "busy", "runs": running }));
        }
        *phase = Phase::Restarting(fetched.clone());
        drop(phase);
        // Told before the shell starts: it may stop the restart (`stopped`, "ready") before `restart` returns.
        (self.events)(PROGRESS_EVENT, json!({ "phase": "restarting" }));
        if let Err(error) = self.installer.restart() {
            self.set(Phase::Ready(fetched));
            return Err(error);
        }
        Ok(json!({ "state": "restarting" }))
    }

    /// The shell stopped the restart (a window could not save its edits): the update is ready again. False when no
    /// restart was going.
    pub(crate) fn stopped(&self) -> bool {
        let mut phase = locked(&self.phase);
        let Phase::Restarting(fetched) = &*phase else { return false };
        *phase = Phase::Ready(fetched.clone());
        let value = self.view(&phase);
        drop(phase);
        (self.events)(PROGRESS_EVENT, value);
        true
    }
}

// ------------------------------------------------------------------------------------------------ for tests

/// A scripted installer for tests and the stdio harness's `--update-installer`: it reports `chunks` as progress
/// (`(received, total)`, one per `step`), honours cancel between them, then gives `outcome`. Restarting counts, and
/// calls `on_restart` (the harness tells the test).
pub struct ScriptedInstaller {
    supported: bool,
    outcome: Mutex<Result<Fetched, Failure>>,
    pub chunks: Mutex<Vec<(u64, Option<u64>)>>,
    step: Duration,
    fetches: AtomicUsize,
    restarts: AtomicUsize,
    /// Set when a fetch stopped because of a cancel.
    pub saw_cancel: AtomicBool,
    on_restart: Option<Box<dyn Fn() + Send + Sync>>,
    on_quit: bool,
}

impl ScriptedInstaller {
    pub fn new(outcome: Result<Fetched, Failure>) -> Self {
        Self {
            supported: true,
            outcome: Mutex::new(outcome),
            chunks: Mutex::new(Vec::new()),
            step: Duration::ZERO,
            fetches: AtomicUsize::new(0),
            restarts: AtomicUsize::new(0),
            saw_cancel: AtomicBool::new(false),
            on_restart: None,
            on_quit: false,
        }
    }

    pub fn unsupported() -> Self {
        Self { supported: false, ..Self::new(Err(Failure::Failed)) }
    }

    #[must_use]
    pub fn chunks(self, chunks: &[(u64, Option<u64>)]) -> Self {
        *locked(&self.chunks) = chunks.to_vec();
        self
    }

    #[must_use]
    pub fn step(mut self, step: Duration) -> Self {
        self.step = step;
        self
    }

    #[must_use]
    pub fn on_restart(mut self, f: impl Fn() + Send + Sync + 'static) -> Self {
        self.on_restart = Some(Box::new(f));
        self
    }

    /// This system installs a ready update quietly as the app quits.
    #[must_use]
    pub fn installs_on_quit(mut self, on: bool) -> Self {
        self.on_quit = on;
        self
    }

    pub fn fetches(&self) -> usize {
        self.fetches.load(Ordering::SeqCst)
    }

    pub fn restarts(&self) -> usize {
        self.restarts.load(Ordering::SeqCst)
    }
}

impl Installer for ScriptedInstaller {
    fn supported(&self) -> bool {
        self.supported
    }

    fn fetch(&self, timing: InstallTiming, progress: &mut dyn FnMut(u64, Option<u64>), cancel: &AtomicBool) -> Result<Fetched, Failure> {
        self.fetches.fetch_add(1, Ordering::SeqCst);
        let chunks = locked(&self.chunks).clone();
        for (received, total) in chunks {
            if cancel.load(Ordering::SeqCst) {
                self.saw_cancel.store(true, Ordering::SeqCst);
                return Err(Failure::Cancelled);
            }
            progress(received, total);
            std::thread::sleep(self.step);
        }
        locked(&self.outcome).clone().map(|mut fetched| {
            if timing == InstallTiming::OnQuit {
                fetched.installed = false;
            }
            fetched
        })
    }

    fn restart(&self) -> HostResult<()> {
        self.restarts.fetch_add(1, Ordering::SeqCst);
        if let Some(f) = &self.on_restart {
            f();
        }
        Ok(())
    }

    fn installs_on_quit(&self) -> bool {
        self.on_quit
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::OnceLock;

    #[test]
    fn a_restart_the_shell_stops_while_it_starts_ends_on_ready_for_every_window() {
        // The shell can stop the quit (a window could not save) before `restart` returns: the last word must be "ready".
        let me: Arc<OnceLock<Arc<InApp>>> = Arc::default();
        let hook = me.clone();
        let installer = ScriptedInstaller::new(Ok(Fetched { version: "0.2.4".into(), installed: true })).on_restart(move || {
            hook.get().unwrap().stopped();
        });
        let events: Arc<Mutex<Vec<Value>>> = Arc::default();
        let sink = events.clone();
        let in_app = InApp::new(Arc::new(installer), Some(Arc::new(move |_: &str, v: Value| locked(&sink).push(v))));
        let _ = me.set(in_app.clone());
        in_app.start(InstallTiming::Now);
        let deadline = std::time::Instant::now() + Duration::from_secs(10);
        while in_app.status()["phase"] != "ready" {
            assert!(std::time::Instant::now() < deadline);
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(in_app.restart(false, 0).unwrap()["state"], "restarting");
        let ready = json!({ "phase": "ready", "version": "0.2.4", "installed": true });
        assert_eq!(in_app.status(), ready);
        assert_eq!(locked(&events).last(), Some(&ready));
    }
}
