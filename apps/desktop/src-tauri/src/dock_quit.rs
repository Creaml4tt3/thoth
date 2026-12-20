//! macOS: a Dock Quit, logout, restart or shutdown saves every window first, and never installs an update (ADR-0019).
//! tao 0.37's app delegate has no `applicationShouldTerminate:`, so Thoth adds one at start: it answers "later", runs
//! Thoth's own Quit, and replies to AppKit once every window has answered. Windows and Linux build only the pure checks
//! below.

#[cfg(target_os = "macos")]
use {
    super::{CLOSING, QuitOutcome, Terminate, locked, quit, terminate_reply},
    objc2::ffi::NSUInteger,
    objc2::runtime::{AnyObject, Imp, NSObjectProtocol, Sel},
    objc2::{MainThreadMarker, sel},
    objc2_app_kit::{NSApplication, NSApplicationTerminateReply},
    std::sync::OnceLock,
    tauri::{AppHandle, Manager, Runtime},
};

/// The class tao 0.37 makes the app delegate. Another name is a tao this hook was not checked against.
const DELEGATE_CLASS: &str = "TaoAppDelegateParent";

/// Pure check used by `install`: the class name, and whether the method is already answered.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn hook_allowed(class_name: &str, already_answers: bool) -> Result<(), String> {
    if class_name != DELEGATE_CLASS {
        return Err(format!("the app delegate is {class_name}, not {DELEGATE_CLASS}"));
    }
    if already_answers {
        return Err("already answers applicationShouldTerminate:".to_owned());
    }
    Ok(())
}

#[cfg(target_os = "macos")]
static APP: OnceLock<AppHandle> = OnceLock::new();

/// Checks tao's delegate and adds `applicationShouldTerminate:`. On Err(reason) the caller logs it and quitting works as in
/// 0.18.0 (a method added before a failed last check stays, unseen by AppKit).
#[cfg(target_os = "macos")]
pub fn install(app: AppHandle) -> Result<(), String> {
    let mtm = MainThreadMarker::new().ok_or("not on the main thread")?;
    let delegate = NSApplication::sharedApplication(mtm).delegate().ok_or("the app has no delegate")?;
    let object: &AnyObject = (*delegate).as_ref();
    let class = object.class();
    let selector = sel!(applicationShouldTerminate:);
    // `responds_to` looks up the superclasses too.
    hook_allowed(&class.name().to_string_lossy(), class.responds_to(selector))?;
    APP.set(app).map_err(|_| "installed already")?;
    // SAFETY: the signature matches the "Q@:@" types given with it (self, _cmd, sender -> NSApplicationTerminateReply).
    let imp = unsafe { std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject) -> NSUInteger, Imp>(should_terminate_hook) };
    // SAFETY: a registered class on the main thread; the method is new to it and its superclasses (checked above).
    let added = unsafe { objc2::ffi::class_addMethod((class as *const objc2::runtime::AnyClass).cast_mut(), selector, imp, c"Q@:@".as_ptr()) };
    if !added.as_bool() {
        return Err("class_addMethod failed".to_owned());
    }
    if !delegate.respondsToSelector(selector) {
        return Err("AppKit does not see the added method".to_owned());
    }
    Ok(())
}

/// `applicationShouldTerminate:`: at once when no window is open or Thoth's Quit is done; otherwise later, once every
/// window has saved in Thoth's Quit (started here, or the one already going), when `reply` answers.
#[cfg(target_os = "macos")]
extern "C-unwind" fn should_terminate_hook(_this: &AnyObject, _cmd: Sel, _sender: *mut AnyObject) -> NSUInteger {
    let Some(app) = APP.get() else { return NSApplicationTerminateReply::TerminateNow.0 };
    let windows = app.webview_windows().len();
    // Under the CLOSING lock, where a Quit ends and stops: a stop answers NO only to a Dock Quit that joined it.
    let decision = locked(&CLOSING).terminate(windows);
    match decision {
        Terminate::Now => NSApplicationTerminateReply::TerminateNow.0,
        Terminate::Join => NSApplicationTerminateReply::TerminateLater.0,
        Terminate::Later => {
            let handle = app.clone();
            if app.run_on_main_thread(move || quit(&handle)).is_err() {
                locked(&CLOSING).take_pending();
                return NSApplicationTerminateReply::TerminateNow.0;
            }
            NSApplicationTerminateReply::TerminateLater.0
        }
    }
}

/// Replies to AppKit (main thread) when a Dock Quit was `pending` (`Closing::take_pending`, so once); true when it replied.
#[cfg(target_os = "macos")]
pub fn reply<R: Runtime>(app: &AppHandle<R>, pending: bool, outcome: QuitOutcome) -> bool {
    let Some(yes) = terminate_reply(pending, outcome) else { return false };
    let sent = app.run_on_main_thread(move || {
        if let Some(mtm) = MainThreadMarker::new() {
            NSApplication::sharedApplication(mtm).replyToApplicationShouldTerminate(yes);
        }
    });
    if sent.is_err() {
        log::warn!("dock-quit reply not sent");
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hook_allowed_only_on_taos_delegate_without_the_method() {
        assert_eq!(hook_allowed("TaoAppDelegateParent", false), Ok(()));
        assert!(hook_allowed("TaoAppDelegate2", false).is_err_and(|e| e.contains("TaoAppDelegate2")));
        assert_eq!(hook_allowed("TaoAppDelegateParent", true), Err("already answers applicationShouldTerminate:".to_owned()));
    }
}
