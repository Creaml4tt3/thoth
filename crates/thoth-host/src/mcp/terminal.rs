//! "Use Thoth from the terminal" (ADR-0064): puts the `thoth` program bundled next to the app's own on the user's PATH,
//! and takes it off again. Never with admin rights, and never over anything that is not Thoth's.
//!
//! - macOS, and Linux outside an AppImage: a symbolic link `~/.local/bin/thoth` to the bundled program.
//! - Linux AppImage, whose folder changes on every run: a copy at `~/.local/bin/thoth`, and the AppImage's own path in
//!   the record, for `thoth open`.
//! - Windows: the app's folder added to the user's own PATH (`HKCU\Environment`), nothing else.
//!
//! What Thoth made is kept in `<data>/mcp/terminal.json`; turning it off removes only that. Whether `~/.local/bin` is
//! on PATH is the app's own PATH, or a shell profile that names `.local/bin` (a GUI app on macOS gets a short PATH);
//! nothing of a profile is read out or kept.
use crate::error::{HostError, HostResult};
use serde_json::{Value, json};
use std::path::{Path, PathBuf};

/// The record of what was made, in the Connected apps folder.
pub const RECORD: &str = "terminal.json";
/// The program's file name, next to the app's own (Tauri `externalBin`).
pub const PROGRAM: &str = if cfg!(windows) { "thoth.exe" } else { "thoth" };
/// The largest profile file looked at, and the largest program copied.
const MAX_PROFILE: u64 = 256 * 1024;
const MAX_PROGRAM: u64 = 256 * 1024 * 1024;

/// Where things are on this computer.
pub struct Place<'a> {
    pub home: &'a Path,
    /// The Connected apps folder (`<data>/mcp`), where the record is kept.
    pub dir: &'a Path,
    /// The bundled `thoth`.
    pub program: PathBuf,
    /// The AppImage this app runs from (Linux `$APPIMAGE`): then `thoth` is copied, not linked.
    pub appimage: Option<PathBuf>,
    /// The app's own PATH.
    pub path: Option<std::ffi::OsString>,
    /// The user's shell (`$SHELL`), for the line to add to its profile.
    pub shell: Option<String>,
}

/// The user's PATH on Windows (the registry), behind a trait so the logic is tested on every system.
pub trait UserPath {
    fn get(&self) -> HostResult<String>;
    fn set(&self, value: &str) -> HostResult<()>;
}

fn record(dir: &Path) -> Option<Value> {
    let bytes = std::fs::read(dir.join(RECORD)).ok()?;
    serde_json::from_slice::<Value>(&bytes).ok().filter(Value::is_object)
}

fn save(dir: &Path, value: &Value) -> HostResult<()> {
    super::private_dir(dir)?;
    super::write_private(&dir.join(RECORD), value.to_string().as_bytes())
}

fn forget(dir: &Path) {
    let _ = std::fs::remove_file(dir.join(RECORD));
}

/// The AppImage the record names, for `thoth open` run from a copy.
pub fn recorded_app(dir: &Path) -> Option<PathBuf> {
    record(dir)?.get("app")?.as_str().map(PathBuf::from).filter(|p| p.is_absolute())
}

fn shown(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// `mcp.terminal`: what is there now; writes nothing.
pub fn status(place: &Place<'_>, user_path: &dyn UserPath) -> Value {
    if !place.program.is_file() {
        return json!({ "available": false });
    }
    if cfg!(windows) {
        return path_status(place, user_path);
    }
    let link = link_path(place.home);
    let mut report = json!({ "available": true, "on": ours(place, &link), "how": how(place), "path": shown(&link) });
    shell_hint(place, &mut report);
    report
}

/// `mcp.terminal { on }`: puts `thoth` on PATH, or takes it off, and says exactly what changed.
pub fn turn(place: &Place<'_>, on: bool, user_path: &dyn UserPath) -> HostResult<Value> {
    if !place.program.is_file() {
        return Err(HostError::new("UNAVAILABLE", "This copy of Thoth has no thoth program to put on PATH"));
    }
    if cfg!(windows) {
        return turn_path(place, on, user_path);
    }
    let link = link_path(place.home);
    let mut report = if on { link_on(place, &link)? } else { link_off(place, &link) };
    report["available"] = json!(true);
    report["path"] = json!(shown(&link));
    report["how"] = json!(how(place));
    shell_hint(place, &mut report);
    Ok(report)
}

fn bin_dir(home: &Path) -> PathBuf {
    home.join(".local").join("bin")
}

fn link_path(home: &Path) -> PathBuf {
    bin_dir(home).join(PROGRAM)
}

fn how(place: &Place<'_>) -> &'static str {
    if place.appimage.is_some() { "copy" } else { "link" }
}

/// Whether `link` is what Thoth made: a link to this program, or the link or copy the record names.
fn ours(place: &Place<'_>, link: &Path) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(link) else { return false };
    if meta.file_type().is_symlink() && std::fs::read_link(link).is_ok_and(|t| t == place.program) {
        return true;
    }
    let Some(record) = record(place.dir) else { return false };
    if record.get("path").and_then(Value::as_str) != Some(&shown(link)) {
        return false;
    }
    match record.get("how").and_then(Value::as_str) {
        Some("link") => meta.file_type().is_symlink(),
        Some("copy") => meta.is_file(),
        _ => false,
    }
}

fn link_on(place: &Place<'_>, link: &Path) -> HostResult<Value> {
    let folder = bin_dir(place.home);
    let made_folder = !folder.exists();
    let copy = place.appimage.is_some();
    let mine = ours(place, link);
    if mine && !copy && std::fs::read_link(link).is_ok_and(|t| t == place.program) {
        return Ok(json!({ "on": true, "changed": "already", "madeFolder": false }));
    }
    if !mine && std::fs::symlink_metadata(link).is_ok() {
        return Err(HostError::new(
            "EEXIST",
            format!("{} is already there and is not Thoth's: Thoth left it as it is. Rename or remove it, then try again", shown(link)),
        ));
    }
    std::fs::create_dir_all(&folder).map_err(|e| HostError::io(&e, "mkdir", &shown(&folder)))?;
    // What was there before was Thoth's own (an older link or copy): replaced in one rename.
    let tmp = folder.join(format!(".{PROGRAM}.thoth-tmp"));
    let _ = std::fs::remove_file(&tmp);
    let made = if copy { copy_program(&place.program, &tmp) } else { symlink(&place.program, &tmp) };
    made.and_then(|()| std::fs::rename(&tmp, link)).map_err(|e| {
        let _ = std::fs::remove_file(&tmp);
        HostError::io(&e, if copy { "copy" } else { "symlink" }, &shown(link))
    })?;
    let previous_made = record(place.dir).and_then(|r| r.get("madeFolder").and_then(Value::as_bool)).unwrap_or(false);
    let mut saved = json!({ "how": how(place), "path": shown(link), "madeFolder": made_folder || (mine && previous_made) });
    if let Some(app) = &place.appimage {
        saved["app"] = json!(shown(app));
    }
    save(place.dir, &saved)?;
    Ok(json!({ "on": true, "changed": if copy { "copied" } else { "linked" }, "madeFolder": made_folder, "target": shown(&place.program) }))
}

fn link_off(place: &Place<'_>, link: &Path) -> Value {
    let removed = ours(place, link) && std::fs::remove_file(link).is_ok();
    let made_folder = record(place.dir).and_then(|r| r.get("madeFolder").and_then(Value::as_bool)).unwrap_or(false);
    forget(place.dir);
    // The folder goes too when Thoth made it and nothing else is in it now (remove_dir fails otherwise).
    if removed && made_folder {
        let _ = std::fs::remove_dir(bin_dir(place.home));
    }
    json!({ "on": false, "changed": if removed { "removed" } else { "nothing" } })
}

#[cfg(unix)]
fn symlink(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

#[cfg(windows)]
fn symlink(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_file(target, link)
}

fn copy_program(from: &Path, to: &Path) -> std::io::Result<()> {
    if std::fs::metadata(from)?.len() > MAX_PROGRAM {
        return Err(std::io::Error::other("the program is too large"));
    }
    std::fs::copy(from, to)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(to, std::fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

/// With the AppImage, the copy is made again when the app (and so its `thoth`) changed: on each start, while it is on.
pub fn refresh(place: &Place<'_>) {
    let link = link_path(place.home);
    if place.appimage.is_none() || !place.program.is_file() || record(place.dir).and_then(|r| r.get("how").cloned()) != Some(json!("copy")) {
        return;
    }
    if !ours(place, &link) || std::fs::read(&link).ok() == std::fs::read(&place.program).ok() {
        return;
    }
    let _ = link_on(place, &link);
}

/// Whether `~/.local/bin` is on PATH, and if not, the line to add to the shell's profile.
fn shell_hint(place: &Place<'_>, report: &mut Value) {
    let folder = bin_dir(place.home);
    let in_path = place.path.as_ref().is_some_and(|p| std::env::split_paths(p).any(|d| d == folder));
    let shell = place.shell.as_deref().and_then(|s| Path::new(s).file_name()).map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    let profile = match shell.as_str() {
        "zsh" => ".zshrc",
        "bash" if cfg!(target_os = "macos") => ".bash_profile",
        "bash" => ".bashrc",
        "fish" => ".config/fish/config.fish",
        _ => ".profile",
    };
    let named = [".zshrc", ".zprofile", ".zshenv", ".bashrc", ".bash_profile", ".profile", ".config/fish/config.fish"]
        .iter()
        .any(|f| mentions_local_bin(&place.home.join(f)));
    let line = if shell == "fish" { "fish_add_path $HOME/.local/bin" } else { "export PATH=\"$HOME/.local/bin:$PATH\"" };
    report["onPath"] = json!(in_path || named);
    report["profile"] = json!(shown(&place.home.join(profile)));
    report["line"] = json!(line);
}

fn mentions_local_bin(file: &Path) -> bool {
    use std::io::Read;
    let mut text = String::new();
    std::fs::File::open(file).and_then(|f| f.take(MAX_PROFILE).read_to_string(&mut text)).is_ok() && text.contains(".local/bin")
}

// Windows: the app's folder in the user's PATH.

fn same_dir(a: &str, b: &str) -> bool {
    let clean = |s: &str| s.trim().trim_matches('"').trim_end_matches(['\\', '/']).to_lowercase();
    !a.trim().is_empty() && clean(a) == clean(b)
}

/// `path` with `dir` added at the end, or `None` when it is there already.
pub fn with_entry(path: &str, dir: &str) -> Option<String> {
    if path.split(';').any(|e| same_dir(e, dir)) {
        return None;
    }
    let kept = path.trim_end_matches(';');
    Some(if kept.is_empty() { dir.to_owned() } else { format!("{kept};{dir}") })
}

/// `path` without `dir`, or `None` when it was not there; every other entry is kept as it was.
pub fn without_entry(path: &str, dir: &str) -> Option<String> {
    let entries: Vec<&str> = path.split(';').collect();
    let kept: Vec<&str> = entries.iter().copied().filter(|e| !same_dir(e, dir)).collect();
    (kept.len() != entries.len()).then(|| kept.join(";"))
}

fn folder_of(place: &Place<'_>) -> HostResult<String> {
    place.program.parent().map(shown).ok_or_else(|| HostError::internal("The program has no folder"))
}

fn path_status(place: &Place<'_>, user_path: &dyn UserPath) -> Value {
    let Ok(folder) = folder_of(place) else { return json!({ "available": false }) };
    let on = user_path.get().is_ok_and(|p| with_entry(&p, &folder).is_none());
    json!({ "available": true, "on": on, "how": "path", "path": folder, "onPath": on })
}

fn turn_path(place: &Place<'_>, on: bool, user_path: &dyn UserPath) -> HostResult<Value> {
    let folder = folder_of(place)?;
    let now = user_path.get()?;
    let changed = if on {
        match with_entry(&now, &folder) {
            Some(next) => {
                user_path.set(&next)?;
                save(place.dir, &json!({ "how": "path", "path": folder }))?;
                "added"
            }
            None => "already",
        }
    } else {
        // Only an entry Thoth added: one the user put there stays.
        let added = record(place.dir).is_some_and(|r| r.get("path").and_then(Value::as_str).is_some_and(|p| same_dir(p, &folder)));
        let next = if added { without_entry(&now, &folder) } else { None };
        if let Some(next) = &next {
            user_path.set(next)?;
        }
        forget(place.dir);
        if next.is_some() { "removed" } else { "nothing" }
    };
    Ok(json!({ "available": true, "on": on, "how": "path", "path": folder, "onPath": on, "changed": changed }))
}

/// The user's PATH in `HKCU\Environment`, kept as the type it has (usually `REG_EXPAND_SZ`, so `%USERPROFILE%` stays),
/// and every window told that it changed.
#[cfg(windows)]
pub struct Registry;

#[cfg(windows)]
impl Registry {
    fn key(write: bool) -> HostResult<windows_sys::Win32::System::Registry::HKEY> {
        use windows_sys::Win32::System::Registry::{HKEY_CURRENT_USER, KEY_QUERY_VALUE, KEY_SET_VALUE, RegOpenKeyExW};
        let name = wide("Environment");
        let mut key = std::ptr::null_mut();
        let access = if write { KEY_QUERY_VALUE | KEY_SET_VALUE } else { KEY_QUERY_VALUE };
        let status = unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, name.as_ptr(), 0, access, &mut key) };
        if status != 0 {
            return Err(HostError::win32(status, "open", "HKCU\\Environment"));
        }
        Ok(key)
    }

    /// The value and its type; empty `REG_EXPAND_SZ` when there is none.
    fn read(key: windows_sys::Win32::System::Registry::HKEY) -> HostResult<(String, u32)> {
        use windows_sys::Win32::Foundation::ERROR_FILE_NOT_FOUND;
        use windows_sys::Win32::System::Registry::{REG_EXPAND_SZ, REG_SZ, RegQueryValueExW};
        let name = wide("Path");
        let (mut kind, mut size) = (0u32, 0u32);
        let status = unsafe { RegQueryValueExW(key, name.as_ptr(), std::ptr::null(), &mut kind, std::ptr::null_mut(), &mut size) };
        if status == ERROR_FILE_NOT_FOUND {
            return Ok((String::new(), REG_EXPAND_SZ));
        }
        if status != 0 {
            return Err(HostError::win32(status, "read", "HKCU\\Environment\\Path"));
        }
        if kind != REG_SZ && kind != REG_EXPAND_SZ {
            return Err(HostError::new("UNAVAILABLE", "Your PATH is not text in the registry: Thoth left it as it is"));
        }
        let mut buffer = vec![0u16; (size as usize).div_ceil(2) + 1];
        let mut size = (buffer.len() * 2) as u32;
        let status = unsafe { RegQueryValueExW(key, name.as_ptr(), std::ptr::null(), &mut kind, buffer.as_mut_ptr().cast(), &mut size) };
        if status != 0 {
            return Err(HostError::win32(status, "read", "HKCU\\Environment\\Path"));
        }
        buffer.truncate((size as usize) / 2);
        while buffer.last() == Some(&0) {
            buffer.pop();
        }
        Ok((String::from_utf16_lossy(&buffer), kind))
    }
}

#[cfg(windows)]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

#[cfg(windows)]
impl UserPath for Registry {
    fn get(&self) -> HostResult<String> {
        use windows_sys::Win32::System::Registry::RegCloseKey;
        let key = Self::key(false)?;
        let value = Self::read(key);
        unsafe { RegCloseKey(key) };
        value.map(|(v, _)| v)
    }

    fn set(&self, value: &str) -> HostResult<()> {
        use windows_sys::Win32::System::Registry::{RegCloseKey, RegSetValueExW};
        use windows_sys::Win32::UI::WindowsAndMessaging::{HWND_BROADCAST, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_SETTINGCHANGE};
        let key = Self::key(true)?;
        let written = Self::read(key).and_then(|(_, kind)| {
            let (name, data) = (wide("Path"), wide(value));
            let status = unsafe { RegSetValueExW(key, name.as_ptr(), 0, kind, data.as_ptr().cast(), (data.len() * 2) as u32) };
            if status == 0 { Ok(()) } else { Err(HostError::win32(status, "write", "HKCU\\Environment\\Path")) }
        });
        unsafe { RegCloseKey(key) };
        written?;
        // New terminals read the new PATH; Explorer hears of it here.
        let area = wide("Environment");
        unsafe { SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, area.as_ptr() as isize, SMTO_ABORTIFHUNG, 2000, std::ptr::null_mut()) };
        Ok(())
    }
}

/// Elsewhere there is no user PATH to change.
pub struct NoUserPath;

impl UserPath for NoUserPath {
    fn get(&self) -> HostResult<String> {
        Err(HostError::new("UNAVAILABLE", "No user PATH here"))
    }
    fn set(&self, _: &str) -> HostResult<()> {
        Err(HostError::new("UNAVAILABLE", "No user PATH here"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct FakePath(RefCell<String>);
    impl UserPath for FakePath {
        fn get(&self) -> HostResult<String> {
            Ok(self.0.borrow().clone())
        }
        fn set(&self, value: &str) -> HostResult<()> {
            *self.0.borrow_mut() = value.to_owned();
            Ok(())
        }
    }

    /// A temporary home (never the real one) with a fake app folder holding `thoth`.
    fn setup() -> (tempfile::TempDir, PathBuf, PathBuf) {
        let tmp = tempfile::tempdir().unwrap();
        let app = tmp.path().join("App");
        std::fs::create_dir_all(&app).unwrap();
        let program = app.join(PROGRAM);
        std::fs::write(&program, b"thoth v1").unwrap();
        let home = tmp.path().join("home");
        std::fs::create_dir_all(&home).unwrap();
        (tmp, home, program)
    }

    fn place<'a>(home: &'a Path, dir: &'a Path, program: &Path, appimage: Option<PathBuf>) -> Place<'a> {
        Place { home, dir, program: program.to_owned(), appimage, path: Some("/usr/bin:/bin".into()), shell: Some("/bin/zsh".into()) }
    }

    #[test]
    fn path_entries_are_added_once_and_removed_alone() {
        assert_eq!(with_entry("", r"C:\Thoth").as_deref(), Some(r"C:\Thoth"));
        assert_eq!(with_entry(r"%USERPROFILE%\bin;", r"C:\Thoth").as_deref(), Some(r"%USERPROFILE%\bin;C:\Thoth"));
        assert_eq!(with_entry(r"a;c:\thoth\;b", r"C:\Thoth"), None);
        assert_eq!(with_entry(r#"a;"C:\Thoth""#, r"C:\Thoth"), None);
        assert_eq!(without_entry(r"%USERPROFILE%\bin;C:\Thoth;D:\x", r"C:\Thoth").as_deref(), Some(r"%USERPROFILE%\bin;D:\x"));
        assert_eq!(without_entry(r"a;b", r"C:\Thoth"), None);
        assert_eq!(without_entry(r"C:\Thoth", r"c:\thoth\").as_deref(), Some(""));
    }

    #[test]
    fn the_user_path_gets_the_folder_and_loses_only_what_thoth_added() {
        let (tmp, home, program) = setup();
        let dir = tmp.path().join("data").join("mcp");
        let p = place(&home, &dir, &program, None);
        let folder = shown(program.parent().unwrap());
        let user = FakePath(RefCell::new(r"%USERPROFILE%\bin".into()));
        let on = turn_path(&p, true, &user).unwrap();
        assert_eq!((on["changed"].as_str(), on["on"].as_bool()), (Some("added"), Some(true)));
        assert_eq!(*user.0.borrow(), format!(r"%USERPROFILE%\bin;{folder}"));
        assert_eq!(path_status(&p, &user)["on"], true);
        assert_eq!(turn_path(&p, true, &user).unwrap()["changed"], "already");
        let off = turn_path(&p, false, &user).unwrap();
        assert_eq!(off["changed"], "removed");
        assert_eq!(*user.0.borrow(), r"%USERPROFILE%\bin");
        // The user's own entry is never taken out.
        *user.0.borrow_mut() = folder.clone();
        assert_eq!(turn_path(&p, false, &user).unwrap()["changed"], "nothing");
        assert_eq!(*user.0.borrow(), folder);
    }

    #[cfg(unix)]
    #[test]
    fn a_link_in_local_bin_is_made_said_and_undone() {
        let (tmp, home, program) = setup();
        let dir = tmp.path().join("data").join("mcp");
        let p = place(&home, &dir, &program, None);
        let link = home.join(".local/bin/thoth");
        assert_eq!(status(&p, &NoUserPath)["on"], false);
        let on = turn(&p, true, &NoUserPath).unwrap();
        assert_eq!((on["changed"].as_str(), on["madeFolder"].as_bool(), on["how"].as_str()), (Some("linked"), Some(true), Some("link")));
        assert_eq!(std::fs::read_link(&link).unwrap(), program);
        // ~/.local/bin is on no PATH here: the line for zsh's profile.
        assert_eq!((on["onPath"].as_bool(), on["line"].as_str()), (Some(false), Some("export PATH=\"$HOME/.local/bin:$PATH\"")));
        assert_eq!(on["profile"], shown(&home.join(".zshrc")));
        assert_eq!(status(&p, &NoUserPath)["on"], true);
        assert_eq!(turn(&p, true, &NoUserPath).unwrap()["changed"], "already");
        let off = turn(&p, false, &NoUserPath).unwrap();
        assert_eq!(off["changed"], "removed");
        assert!(std::fs::symlink_metadata(&link).is_err());
        // The folder Thoth made, empty again, goes too.
        assert!(!home.join(".local/bin").exists());
        assert_eq!(turn(&p, false, &NoUserPath).unwrap()["changed"], "nothing");
    }

    #[cfg(unix)]
    #[test]
    fn a_thoth_that_is_not_thoths_is_never_replaced_or_removed() {
        let (tmp, home, program) = setup();
        let dir = tmp.path().join("data").join("mcp");
        let p = place(&home, &dir, &program, None);
        let bin = home.join(".local/bin");
        std::fs::create_dir_all(&bin).unwrap();
        std::fs::write(bin.join("thoth"), b"someone else's").unwrap();
        std::fs::write(home.join(".zshrc"), "export PATH=$HOME/.local/bin:$PATH\n").unwrap();
        let refused = turn(&p, true, &NoUserPath).unwrap_err();
        assert_eq!(refused.code, "EEXIST");
        assert_eq!(turn(&p, false, &NoUserPath).unwrap()["changed"], "nothing");
        assert_eq!(std::fs::read(bin.join("thoth")).unwrap(), b"someone else's");
        // A profile that names ~/.local/bin counts as on PATH.
        assert_eq!(status(&p, &NoUserPath)["onPath"], true);
    }

    #[cfg(unix)]
    #[test]
    fn with_an_appimage_thoth_is_copied_kept_up_to_date_and_its_app_recorded() {
        let (tmp, home, program) = setup();
        let dir = tmp.path().join("data").join("mcp");
        let appimage = tmp.path().join("Thoth.AppImage");
        let p = place(&home, &dir, &program, Some(appimage.clone()));
        let copy = home.join(".local/bin/thoth");
        assert_eq!(turn(&p, true, &NoUserPath).unwrap()["changed"], "copied");
        assert!(!std::fs::symlink_metadata(&copy).unwrap().file_type().is_symlink());
        assert_eq!(std::fs::read(&copy).unwrap(), b"thoth v1");
        assert_eq!(recorded_app(&dir), Some(appimage));
        std::fs::write(&program, b"thoth v2").unwrap();
        refresh(&p);
        assert_eq!(std::fs::read(&copy).unwrap(), b"thoth v2");
        assert_eq!(turn(&p, false, &NoUserPath).unwrap()["changed"], "removed");
        assert!(!copy.exists() && recorded_app(&dir).is_none());
    }

    #[test]
    fn without_the_program_nothing_is_offered() {
        let (tmp, home, program) = setup();
        std::fs::remove_file(&program).unwrap();
        let dir = tmp.path().join("mcp");
        let p = place(&home, &dir, &program, None);
        assert_eq!(status(&p, &NoUserPath), json!({ "available": false }));
        assert_eq!(turn(&p, true, &NoUserPath).unwrap_err().code, "UNAVAILABLE");
    }
}
