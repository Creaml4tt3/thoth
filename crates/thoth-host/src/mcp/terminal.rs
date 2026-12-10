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
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

/// The record of what was made, in the Connected apps folder.
pub const RECORD: &str = "terminal.json";
/// The program's file name, next to the app's own (Tauri `externalBin`).
pub const PROGRAM: &str = if cfg!(windows) { "thoth.exe" } else { "thoth" };
/// The largest profile file looked at, and the largest program copied.
const MAX_PROFILE: u64 = 256 * 1024;
const MAX_PROGRAM: u64 = 256 * 1024 * 1024;

static CHANGING: Mutex<()> = Mutex::new(());

fn changing() -> MutexGuard<'static, ()> {
    CHANGING.lock().unwrap_or_else(|e| e.into_inner())
}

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
    fn get(&self) -> HostResult<UserPathValue>;
    fn set(&self, expected: &UserPathValue, value: &str) -> HostResult<()>;
}

/// The PATH text together with its registry type for compare-and-set.
#[derive(Debug, PartialEq, Eq)]
pub struct UserPathValue {
    text: String,
    kind: Option<u32>,
    terminators: usize,
}

#[cfg(any(windows, test))]
impl UserPathValue {
    fn check(&self, current: &Self) -> HostResult<()> {
        if self == current { Ok(()) } else { Err(HostError::new("CONFLICT", "Your PATH changed while Thoth was editing it. Try again")) }
    }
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
    let mut report = json!({ "available": true, "on": record(place.dir).is_some_and(|saved| ours(&saved, &link)), "how": how(place), "path": shown(&link) });
    shell_hint(place, &mut report);
    report
}

/// `mcp.terminal { on }`: puts `thoth` on PATH, or takes it off, and says exactly what changed.
pub fn turn(place: &Place<'_>, on: bool, user_path: &dyn UserPath) -> HostResult<Value> {
    if !place.program.is_file() {
        return Err(HostError::new("UNAVAILABLE", "This copy of Thoth has no thoth program to put on PATH"));
    }
    let _changing = changing();
    if cfg!(windows) {
        return turn_path(place, on, user_path);
    }
    let link = link_path(place.home);
    let mut report = if on { link_on(place, &link) } else { link_off(place, &link) }?;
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

/// Only a destination that still matches the record is safe to replace or remove.
fn ours(saved: &Value, link: &Path) -> bool {
    if saved.get("path").and_then(Value::as_str) != Some(&shown(link)) {
        return false;
    }
    match saved.get("how").and_then(Value::as_str) {
        Some("link") => std::fs::read_link(link).is_ok_and(|p| saved.get("target") == Some(&link_target(&p))),
        Some("copy") => saved.get("copy").is_some_and(|identity| copy_identity(link).is_ok_and(|now| now == *identity)),
        _ => false,
    }
}

fn link_target(path: &Path) -> Value {
    json!(path.as_os_str().as_encoded_bytes())
}

fn copy_identity(path: &Path) -> std::io::Result<Value> {
    let before = std::fs::symlink_metadata(path)?;
    if !before.is_file() {
        return Err(std::io::Error::other("Thoth's copy must be a regular file"));
    }
    #[cfg(unix)]
    let file = {
        use std::os::unix::fs::OpenOptionsExt;
        let flags = rustix::fs::OFlags::NOFOLLOW | rustix::fs::OFlags::NONBLOCK;
        std::fs::OpenOptions::new().read(true).custom_flags(flags.bits() as i32).open(path)?
    };
    #[cfg(not(unix))]
    let file = std::fs::File::open(path)?;
    let meta = file.metadata()?;
    if !meta.is_file() {
        return Err(std::io::Error::other("Thoth's copy must be a regular file"));
    }
    let sha256 = program_digest(&file)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let after = std::fs::symlink_metadata(path)?;
        let stamp = |m: &std::fs::Metadata| (m.dev(), m.ino(), m.len(), m.mtime(), m.mtime_nsec(), m.ctime(), m.ctime_nsec());
        if stamp(&meta) != stamp(&after) || stamp(&before) != stamp(&meta) {
            return Err(std::io::Error::other("The program changed while it was read"));
        }
        Ok(json!({ "size": meta.len(), "sha256": sha256, "dev": meta.dev(), "ino": meta.ino() }))
    }
    #[cfg(not(unix))]
    Ok(json!({ "size": meta.len(), "sha256": sha256 }))
}

fn program_digest(file: &std::fs::File) -> std::io::Result<String> {
    use std::io::Read;
    let mut sha = Sha256::new();
    if std::io::copy(&mut file.take(MAX_PROGRAM + 1), &mut sha)? > MAX_PROGRAM {
        return Err(std::io::Error::other("The program is too large"));
    }
    Ok(format!("{:x}", sha.finalize()))
}

fn occupied(link: &Path) -> HostError {
    HostError::new("EEXIST", format!("{} is already there and is not Thoth's: Thoth left it as it is. Rename or remove it, then try again", shown(link)))
}

fn link_on(place: &Place<'_>, link: &Path) -> HostResult<Value> {
    let folder = bin_dir(place.home);
    let made_folder = !folder.exists();
    let copy = place.appimage.is_some();
    let previous = record(place.dir).filter(|saved| ours(saved, link));
    if previous.is_some() && !copy && std::fs::read_link(link).is_ok_and(|t| t == place.program) {
        return Ok(json!({ "on": true, "changed": "already", "madeFolder": false }));
    }
    if previous.is_none() && std::fs::symlink_metadata(link).is_ok() {
        return Err(occupied(link));
    }
    std::fs::create_dir_all(&folder).map_err(|e| HostError::io(&e, "mkdir", &shown(&folder)))?;
    let cannot_install = |e: std::io::Error| {
        if e.kind() == std::io::ErrorKind::AlreadyExists { occupied(link) } else { HostError::io(&e, if copy { "copy" } else { "symlink" }, &shown(link)) }
    };
    let previous_made = previous.as_ref().and_then(|r| r.get("madeFolder").and_then(Value::as_bool)).unwrap_or(false);
    super::private_dir(place.dir)?;
    let mut saved = json!({ "how": how(place), "path": shown(link), "madeFolder": made_folder || previous_made });
    if let Some(app) = &place.appimage {
        saved["app"] = json!(shown(app));
    }
    if !copy && previous.is_none() {
        saved["target"] = link_target(&place.program);
        symlink(&place.program, link).map_err(cannot_install)?;
    } else {
        let mut staging = tempfile::Builder::new();
        staging.prefix(".thoth-");
        let tmp = if copy {
            let mut file = staging.tempfile_in(&folder).map_err(cannot_install)?;
            copy_program(&place.program, file.as_file_mut()).map_err(cannot_install)?;
            saved["copy"] = copy_identity(file.path()).map_err(cannot_install)?;
            file.into_temp_path()
        } else {
            saved["target"] = link_target(&place.program);
            staging.make_in(&folder, |path| symlink(&place.program, path)).map_err(cannot_install)?.into_temp_path()
        };
        publish(&tmp, link, previous.as_ref()).map_err(cannot_install)?;
    }
    save(place.dir, &saved)?;
    Ok(json!({ "on": true, "changed": if copy { "copied" } else { "linked" }, "madeFolder": made_folder, "target": shown(&place.program) }))
}

fn publish(tmp: &Path, dest: &Path, previous: Option<&Value>) -> std::io::Result<()> {
    if let Some(saved) = previous {
        if !ours(saved, dest) {
            return Err(std::io::ErrorKind::AlreadyExists.into());
        }
        std::fs::rename(tmp, dest)
    } else {
        std::fs::hard_link(tmp, dest)
    }
}

fn link_off(place: &Place<'_>, link: &Path) -> HostResult<Value> {
    let saved = record(place.dir);
    let removed = saved.as_ref().is_some_and(|saved| ours(saved, link));
    if removed {
        std::fs::remove_file(link).map_err(|e| HostError::io(&e, "remove", &shown(link)))?;
    }
    let made_folder = saved.and_then(|r| r.get("madeFolder").and_then(Value::as_bool)).unwrap_or(false);
    forget(place.dir);
    // The folder goes too when Thoth made it and nothing else is in it now (remove_dir fails otherwise).
    if removed && made_folder {
        let _ = std::fs::remove_dir(bin_dir(place.home));
    }
    Ok(json!({ "on": false, "changed": if removed { "removed" } else { "nothing" } }))
}

#[cfg(unix)]
fn symlink(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::unix::fs::symlink(target, link)
}

#[cfg(windows)]
fn symlink(target: &Path, link: &Path) -> std::io::Result<()> {
    std::os::windows::fs::symlink_file(target, link)
}

fn copy_program(from: &Path, to: &mut std::fs::File) -> std::io::Result<()> {
    use std::io::Read;
    let from = std::fs::File::open(from)?;
    if std::io::copy(&mut from.take(MAX_PROGRAM + 1), to)? > MAX_PROGRAM {
        return Err(std::io::Error::other("The program is too large"));
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        to.set_permissions(std::fs::Permissions::from_mode(0o755))?;
    }
    Ok(())
}

/// With the AppImage, the copy is made again when the app (and so its `thoth`) changed: on each start, while it is on.
pub fn refresh(place: &Place<'_>) {
    let _changing = changing();
    let Some(app) = &place.appimage else { return };
    let link = link_path(place.home);
    let Some(mut saved) = record(place.dir).filter(|r| r["how"] == "copy" && ours(r, &link)) else { return };
    if saved["app"].as_str() != Some(&shown(app)) {
        saved["app"] = json!(shown(app));
        let _ = save(place.dir, &saved);
    }
    if place.program.is_file()
        && std::fs::File::open(&place.program).and_then(|file| program_digest(&file)).is_ok_and(|sha256| saved["copy"]["sha256"] != sha256)
    {
        let _ = link_on(place, &link);
    }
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

fn contains_entry(path: &str, dir: &str) -> bool {
    path.split(';').any(|e| same_dir(e, dir))
}

/// Removes the exact insertion, if it is still a whole entry at the recorded byte offset.
fn without_insertion(path: &str, saved: &Value) -> Option<String> {
    if saved["how"] != "path" {
        return None;
    }
    let offset = usize::try_from(saved["offset"].as_u64()?).ok()?;
    let entry = saved["entry"].as_str()?;
    let prefix = path.get(..offset)?;
    let rest = path[offset..].strip_prefix(entry)?;
    (rest.is_empty() || rest.starts_with(';')).then(|| format!("{prefix}{rest}"))
}

fn folder_of(place: &Place<'_>) -> HostResult<String> {
    place.program.parent().map(shown).ok_or_else(|| HostError::internal("The program has no folder"))
}

fn path_status(place: &Place<'_>, user_path: &dyn UserPath) -> Value {
    let Ok(folder) = folder_of(place) else { return json!({ "available": false }) };
    let on = user_path.get().is_ok_and(|p| contains_entry(&p.text, &folder));
    json!({ "available": true, "on": on, "how": "path", "path": folder, "onPath": on })
}

fn turn_path(place: &Place<'_>, on: bool, user_path: &dyn UserPath) -> HostResult<Value> {
    let folder = folder_of(place)?;
    let now = user_path.get()?;
    let changed = if on {
        if contains_entry(&now.text, &folder) {
            "already"
        } else {
            let entry = format!(";{folder}");
            super::private_dir(place.dir)?;
            user_path.set(&now, &format!("{}{entry}", now.text))?;
            save(place.dir, &json!({ "how": "path", "path": folder, "offset": now.text.len(), "entry": entry }))?;
            "added"
        }
    } else {
        let next = record(place.dir).and_then(|saved| without_insertion(&now.text, &saved));
        if let Some(next) = &next {
            user_path.set(&now, next)?;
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

    /// The value and its type; an absent value defaults to `REG_EXPAND_SZ` on write.
    fn read(key: windows_sys::Win32::System::Registry::HKEY) -> HostResult<UserPathValue> {
        use windows_sys::Win32::Foundation::ERROR_FILE_NOT_FOUND;
        use windows_sys::Win32::System::Registry::{REG_EXPAND_SZ, REG_SZ, RegQueryValueExW};
        let name = wide("Path");
        let (mut kind, mut size) = (0u32, 0u32);
        let status = unsafe { RegQueryValueExW(key, name.as_ptr(), std::ptr::null(), &mut kind, std::ptr::null_mut(), &mut size) };
        if status == ERROR_FILE_NOT_FOUND {
            return Ok(UserPathValue { text: String::new(), kind: None, terminators: 1 });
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
        if (kind != REG_SZ && kind != REG_EXPAND_SZ) || !size.is_multiple_of(2) {
            return Err(HostError::new("UNAVAILABLE", "Your PATH is not text in the registry: Thoth left it as it is"));
        }
        buffer.truncate((size as usize) / 2);
        let terminators = buffer.iter().rev().take_while(|&&c| c == 0).count();
        buffer.truncate(buffer.len() - terminators);
        let text = String::from_utf16(&buffer).map_err(|_| HostError::new("UNAVAILABLE", "Your PATH is not UTF-16 text"))?;
        Ok(UserPathValue { text, kind: Some(kind), terminators })
    }
}

#[cfg(windows)]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(Some(0)).collect()
}

#[cfg(windows)]
impl UserPath for Registry {
    fn get(&self) -> HostResult<UserPathValue> {
        use windows_sys::Win32::System::Registry::RegCloseKey;
        let key = Self::key(false)?;
        let value = Self::read(key);
        unsafe { RegCloseKey(key) };
        value
    }

    fn set(&self, expected: &UserPathValue, value: &str) -> HostResult<()> {
        use windows_sys::Win32::System::Registry::{REG_EXPAND_SZ, RegCloseKey, RegSetValueExW};
        use windows_sys::Win32::UI::WindowsAndMessaging::{HWND_BROADCAST, SMTO_ABORTIFHUNG, SendMessageTimeoutW, WM_SETTINGCHANGE};
        let key = Self::key(true)?;
        let name = wide("Path");
        let data: Vec<u16> = value.encode_utf16().chain(std::iter::repeat_n(0, expected.terminators)).collect();
        let written = Self::read(key).and_then(|now| {
            expected.check(&now)?;
            let kind = now.kind.unwrap_or(REG_EXPAND_SZ);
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
    fn get(&self) -> HostResult<UserPathValue> {
        Err(HostError::new("UNAVAILABLE", "No user PATH here"))
    }
    fn set(&self, _: &UserPathValue, _: &str) -> HostResult<()> {
        Err(HostError::new("UNAVAILABLE", "No user PATH here"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::RefCell;

    struct FakePath(RefCell<String>);

    impl UserPath for FakePath {
        fn get(&self) -> HostResult<UserPathValue> {
            Ok(UserPathValue { text: self.0.borrow().clone(), kind: Some(2), terminators: 1 })
        }

        fn set(&self, expected: &UserPathValue, value: &str) -> HostResult<()> {
            expected.check(&self.get()?)?;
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
    fn path_entries_are_recognized_without_changing_their_text() {
        assert!(!contains_entry("", r"C:\Thoth"));
        assert!(contains_entry(r"a;c:\thoth\;b", r"C:\Thoth"));
        assert!(contains_entry(r#"a;"C:\Thoth""#, r"C:\Thoth"));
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

    #[cfg(unix)]
    #[test]
    fn replaced_links_and_copies_are_left_alone() {
        let (tmp, home, program) = setup();
        let dir = tmp.path().join("mcp");
        let link = link_path(&home);
        for app in [None, Some(tmp.path().join("Thoth.AppImage"))] {
            let p = place(&home, &dir, &program, app.clone());
            turn(&p, true, &NoUserPath).unwrap();
            // Keep the previous inode alive so the replacement cannot reuse it.
            std::fs::rename(&link, tmp.path().join("original")).unwrap();
            if app.is_some() {
                std::fs::copy(&program, &link).unwrap();
                std::fs::write(&program, b"thoth v2").unwrap();
                refresh(&p);
                assert_eq!(std::fs::read(&link).unwrap(), b"thoth v1");
            } else {
                symlink(&tmp.path().join("someone-elses-thoth"), &link).unwrap();
            }
            assert_eq!(status(&p, &NoUserPath)["on"], false);
            assert_eq!(turn(&p, true, &NoUserPath).unwrap_err().code, "EEXIST");
            assert_eq!(turn(&p, false, &NoUserPath).unwrap()["changed"], "nothing");
            assert!(std::fs::symlink_metadata(&link).is_ok());
            std::fs::remove_file(&link).unwrap();
        }
    }

    #[cfg(unix)]
    #[test]
    fn edited_copy_with_the_same_size_is_left_alone() {
        let (tmp, home, program) = setup();
        let dir = tmp.path().join("mcp");
        let p = place(&home, &dir, &program, Some(tmp.path().join("Thoth.AppImage")));
        turn(&p, true, &NoUserPath).unwrap();
        let copy = link_path(&home);
        std::fs::write(&copy, b"thoth v9").unwrap();
        refresh(&p);
        assert_eq!(std::fs::read(&copy).unwrap(), b"thoth v9");
        assert_eq!(turn(&p, false, &NoUserPath).unwrap()["changed"], "nothing");
    }

    #[cfg(unix)]
    #[test]
    fn installing_leaves_an_existing_legacy_temp_file_alone() {
        let (tmp, home, program) = setup();
        let dir = tmp.path().join("mcp");
        let p = place(&home, &dir, &program, Some(tmp.path().join("Thoth.AppImage")));
        let bin = bin_dir(&home);
        std::fs::create_dir_all(&bin).unwrap();
        let unrelated = bin.join(".thoth.thoth-tmp");
        std::fs::write(&unrelated, b"unrelated").unwrap();
        turn(&p, true, &NoUserPath).unwrap();
        assert_eq!(std::fs::read(unrelated).unwrap(), b"unrelated");
    }

    #[test]
    fn path_toggle_keeps_empty_entries_and_equivalent_user_entries() {
        let (tmp, home, program) = setup();
        let dir = tmp.path().join("mcp");
        let p = place(&home, &dir, &program, None);
        let folder = folder_of(&p).unwrap();
        let user = FakePath(RefCell::new(r"C:\Tools;;".into()));
        turn_path(&p, true, &user).unwrap();
        assert_eq!(*user.0.borrow(), format!(r"C:\Tools;;;{folder}"));
        let extra = format!(";\"{}/\";{folder}", folder.to_lowercase());
        user.0.borrow_mut().push_str(&extra);
        turn_path(&p, false, &user).unwrap();
        assert_eq!(*user.0.borrow(), format!(r"C:\Tools;;{extra}"));
    }

    #[cfg(unix)]
    #[test]
    fn publishing_a_new_copy_refuses_a_destination_that_appeared_while_staging() {
        let dir = tempfile::tempdir().unwrap();
        let tmp = dir.path().join("staged");
        let dest = dir.path().join("thoth");
        std::fs::write(&tmp, b"Thoth's program").unwrap();
        std::fs::write(&dest, b"another program").unwrap();
        assert_eq!(publish(&tmp, &dest, None).unwrap_err().kind(), std::io::ErrorKind::AlreadyExists);
        assert_eq!(std::fs::read(&dest).unwrap(), b"another program");
    }

    #[test]
    fn registry_changes_between_reads_refuse_the_write() {
        struct ChangingPath(FakePath);

        impl UserPath for ChangingPath {
            fn get(&self) -> HostResult<UserPathValue> {
                self.0.get()
            }

            fn set(&self, expected: &UserPathValue, value: &str) -> HostResult<()> {
                self.0.0.borrow_mut().push_str(";changed");
                self.0.set(expected, value)
            }
        }

        let (tmp, home, program) = setup();
        let dir = tmp.path().join("mcp");
        let p = place(&home, &dir, &program, None);
        let user = ChangingPath(FakePath(RefCell::new("original".into())));
        assert_eq!(turn_path(&p, true, &user).unwrap_err().code, "CONFLICT");
        assert_eq!(user.get().unwrap().text, "original;changed");
        assert!(!dir.join(RECORD).exists());
    }

    #[cfg(unix)]
    #[test]
    fn moving_an_appimage_updates_its_record_without_recopying_the_cli() {
        use std::os::unix::fs::MetadataExt;
        let (tmp, home, program) = setup();
        let dir = tmp.path().join("mcp");
        let old = place(&home, &dir, &program, Some(tmp.path().join("before.AppImage")));
        turn(&old, true, &NoUserPath).unwrap();
        let copy = link_path(&home);
        let inode = std::fs::metadata(&copy).unwrap().ino();
        let moved = tmp.path().join("after.AppImage");
        refresh(&place(&home, &dir, &program, Some(moved.clone())));
        assert_eq!(recorded_app(&dir), Some(moved));
        assert_eq!(std::fs::metadata(&copy).unwrap().ino(), inode);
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
