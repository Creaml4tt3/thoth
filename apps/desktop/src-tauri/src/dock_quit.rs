//! macOS: a Dock Quit, logout, restart or shutdown saves every window first (ADR-0019). tao 0.37's app delegate has no
//! `applicationShouldTerminate:`, so Thoth adds one at start: it answers "later", runs Thoth's own Quit, and replies to
//! AppKit once every window has answered. Windows and Linux build only the pure checks below.

use super::{INSTALL_ALLOWED, QuitOutcome, TERMINATE_PENDING, terminate_reply};
use std::sync::atomic::Ordering;
#[cfg(target_os = "macos")]
use {
    super::{CLOSING, EXITING, Terminate, installs_after, locked, quit, should_terminate},
    objc2::rc::Retained,
    objc2::runtime::{AnyObject, Imp, NSObjectProtocol, Sel},
    objc2::{MainThreadMarker, msg_send, sel},
    objc2_app_kit::{NSApplication, NSApplicationTerminateReply},
    objc2_foundation::{NSAppleEventDescriptor, NSAppleEventManager, NSUInteger},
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

/// Consumes the pending Dock Quit: what AppKit hears, at most once (None: nothing pending). A NO ends the quit, so a
/// cancelled logout's "no install" does not outlive it.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn take_reply(outcome: QuitOutcome) -> Option<bool> {
    let yes = terminate_reply(TERMINATE_PENDING.swap(false, Ordering::SeqCst), outcome);
    if yes == Some(false) {
        INSTALL_ALLOWED.store(true, Ordering::SeqCst);
    }
    yes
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
    let pending = TERMINATE_PENDING.load(Ordering::SeqCst);
    let allowed = installs_after(quit_reason());
    // A second ask while one is pending may only take the install away (a logout's deadline outranks a Dock Quit).
    if pending {
        INSTALL_ALLOWED.fetch_and(allowed, Ordering::SeqCst);
    } else {
        INSTALL_ALLOWED.store(allowed, Ordering::SeqCst);
    }
    let windows = app.webview_windows().len();
    // Under the CLOSING lock, where a Quit stops: a QuitStopped decided after this sees the pending reply and sends NO.
    let closing = locked(&CLOSING);
    let decision = should_terminate(windows, EXITING.load(Ordering::SeqCst), closing.quitting(), pending);
    if decision != Terminate::Now {
        TERMINATE_PENDING.store(true, Ordering::SeqCst);
    }
    drop(closing);
    match decision {
        Terminate::Now => NSApplicationTerminateReply::TerminateNow.0,
        Terminate::Join => NSApplicationTerminateReply::TerminateLater.0,
        Terminate::Later => {
            let handle = app.clone();
            if app.run_on_main_thread(move || quit(&handle)).is_err() {
                TERMINATE_PENDING.store(false, Ordering::SeqCst);
                return NSApplicationTerminateReply::TerminateNow.0;
            }
            NSApplicationTerminateReply::TerminateLater.0
        }
    }
}

/// The quit Apple event's `keyAEQuitReason` (logout, restart, shutdown), or None (a Dock Quit, another app's Quit).
#[cfg(target_os = "macos")]
fn quit_reason() -> Option<u32> {
    reason_of(&*NSAppleEventManager::sharedAppleEventManager().currentAppleEvent()?)
}

/// A quit event's `keyAEQuitReason`: an attribute, or else a parameter (the SDK names it a parameter; senders use both).
#[cfg(target_os = "macos")]
fn reason_of(event: &NSAppleEventDescriptor) -> Option<u32> {
    let why = u32::from_be_bytes(*b"why?");
    // Sent directly: objc2-foundation's binding needs its `objc2-core-services` feature, which adds crates to the lock.
    // SAFETY: both take an AEKeyword (u32) and return a nullable NSAppleEventDescriptor.
    let attribute: Option<Retained<NSAppleEventDescriptor>> = unsafe { msg_send![event, attributeDescriptorForKeyword: why] };
    let reason = attribute.or_else(|| unsafe { msg_send![event, paramDescriptorForKeyword: why] })?;
    Some(reason.enumCodeValue())
}

/// Replies to AppKit once (main thread). Does nothing when no reply is pending; true when it replied.
#[cfg(target_os = "macos")]
pub fn reply<R: Runtime>(app: &AppHandle<R>, outcome: QuitOutcome) -> bool {
    let Some(yes) = take_reply(outcome) else { return false };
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

    /// A quit Apple event ('aevt' 'quit'), with `why?` = `reason` as an attribute (true) or a parameter (false).
    #[cfg(target_os = "macos")]
    fn quit_event(reason: Option<(&[u8; 4], bool)>) -> Retained<NSAppleEventDescriptor> {
        let code = |c: &[u8; 4]| u32::from_be_bytes(*c);
        let target: Option<&NSAppleEventDescriptor> = None;
        // SAFETY: AEEventClass, AEEventID (u32), a nullable target, AEReturnID (i16, -1 = generate), AETransactionID (i32).
        let event: Retained<NSAppleEventDescriptor> = unsafe {
            msg_send![objc2::class!(NSAppleEventDescriptor), appleEventWithEventClass: code(b"aevt"), eventID: code(b"quit"), targetDescriptor: target, returnID: -1i16, transactionID: 0i32]
        };
        if let Some((why, as_attribute)) = reason {
            let value = NSAppleEventDescriptor::descriptorWithEnumCode(code(why));
            // SAFETY: both take an NSAppleEventDescriptor and an AEKeyword (u32), and return nothing.
            unsafe {
                if as_attribute {
                    let _: () = msg_send![&*event, setAttributeDescriptor: &*value, forKeyword: code(b"why?")];
                } else {
                    let _: () = msg_send![&*event, setParamDescriptor: &*value, forKeyword: code(b"why?")];
                }
            }
        }
        event
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_logout_reason_is_read_as_an_attribute_or_a_parameter() {
        let logout = Some(u32::from_be_bytes(*b"logo"));
        assert_eq!(reason_of(&quit_event(Some((b"logo", false)))), logout, "as a parameter");
        assert_eq!(reason_of(&quit_event(Some((b"logo", true)))), logout, "as an attribute");
        assert_eq!(reason_of(&quit_event(None)), None, "a Dock Quit");
        assert!(!installs_after(reason_of(&quit_event(Some((b"logo", false))))));
        assert!(!installs_after(reason_of(&quit_event(Some((b"logo", true))))));
        assert!(installs_after(reason_of(&quit_event(None))));
    }

    #[test]
    fn a_pending_dock_quit_is_answered_once() {
        TERMINATE_PENDING.store(true, Ordering::SeqCst);
        assert_eq!(take_reply(QuitOutcome::Saved), Some(true));
        assert_eq!(take_reply(QuitOutcome::Saved), None);
        assert!(!TERMINATE_PENDING.load(Ordering::SeqCst));
        // One test, as both halves share the statics: a cancelled logout lets a later Quit install again.
        TERMINATE_PENDING.store(true, Ordering::SeqCst);
        INSTALL_ALLOWED.store(false, Ordering::SeqCst);
        assert_eq!(take_reply(QuitOutcome::Stopped), Some(false));
        assert!(INSTALL_ALLOWED.load(Ordering::SeqCst));
    }
}
