//! Which history a Private Space uses (spec §1.5): `<data>/spaces/<key>/`, where `<key>` is the SHA-256 of the Space's
//! identity: its `vaultId` (`.thoth/config.json`), and for a folder found to be a copy also the copy id Thoth then
//! writes to its `.thoth/history-id`. Both travel with the folder, so a history follows a rename or a move, a copy's
//! too. A folder takes over a history only when it is proven to be the folder the history saw, by its identity on its
//! disk (`file_id`); any other folder, a copy or a move to another disk alike, gets a history of its own, never the
//! other's. A folder without a usable id falls back to ADR-0046's root digest.
use crate::error::{HostError, HostResult};
use crate::mcp::private_dir;
use rusqlite::{Connection, OpenFlags, OptionalExtension};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};

/// The folder under the data folder that holds one folder per Private Space.
pub const DIR: &str = "spaces";
/// The history database, in its Space's folder.
pub const FILE: &str = "history.sqlite";
/// The database and the files SQLite keeps next to it.
pub const FILES: [&str; 4] = ["history.sqlite", "history.sqlite-wal", "history.sqlite-shm", "history.sqlite-journal"];
/// In a Space found to be a copy: the copy id that gives it a history of its own.
pub const COPY_ID: &str = ".thoth/history-id";

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// The `vaultId` in the text of a `.thoth/config.json`: a short string without control characters, else None.
pub fn vault_id(config: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(config).ok()?;
    let id = value.get("vaultId")?.as_str()?;
    (!id.is_empty() && id.len() <= 128 && !id.chars().any(char::is_control)).then(|| id.to_owned())
}

/// The copy id in the text of a `.thoth/history-id`: 32 lowercase hex characters, else None.
pub fn copy_id(text: &[u8]) -> Option<String> {
    let id = std::str::from_utf8(text).ok()?.trim();
    (id.len() == 32 && id.bytes().all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))).then(|| id.to_owned())
}

/// A new random copy id.
pub fn new_copy_id() -> HostResult<String> {
    let mut bytes = [0u8; 16];
    getrandom::fill(&mut bytes).map_err(|e| HostError::internal(format!("No randomness for a copy id: {e}")))?;
    Ok(bytes.iter().map(|b| format!("{b:02x}")).collect())
}

fn identity_key(vault_id: &str, copy: Option<&str>) -> String {
    match copy {
        None => hex(vault_id.as_bytes()),
        Some(copy) => hex(format!("{vault_id}\ncopy\n{copy}").as_bytes()),
    }
}

/// The folder of `root`'s history under `base` (a canonical folder), made owner-only; a link on the way is refused.
/// `copy` is the Space's copy id; `give_copy_id` creates the file with a new one, never over one there, and returns
/// the id the file then holds: the new one, or one another window wrote first; None when there is none to use.
pub fn space_key(
    base: &Path,
    root: &Path,
    vault_id: Option<&str>,
    copy: Option<&str>,
    give_copy_id: &mut dyn FnMut(&str) -> Option<String>,
) -> HostResult<PathBuf> {
    let spaces = base.join(DIR);
    let key = match vault_id {
        None => crate::index_home::digest(root),
        Some(id) => {
            let key = identity_key(id, copy);
            match stored_root(&spaces.join(&key).join(FILE)) {
                Some((old, old_file)) if old != root && is_copy(&old, old_file.as_deref(), root, id, copy) => {
                    match give_copy_id(&new_copy_id()?) {
                        Some(won) => identity_key(id, Some(&won)),
                        // The Space cannot be written: a history for this place, as good as it gets.
                        None => hex(format!("{id}\n{}", root.to_string_lossy()).as_bytes()),
                    }
                }
                _ => key,
            }
        }
    };
    private_dir(&spaces)?;
    let dir = spaces.join(key);
    private_dir(&dir)?;
    #[cfg(windows)]
    refuse_links(&spaces, &dir)?;
    Ok(dir)
}

/// Is the folder at `root` a copy of the Space the history last saw at `old` (whose folder was `old_file`)? Only the
/// same folder, proven by its identity on its disk, keeps the history. An empty old place proves nothing: an unplugged
/// drive can leave its mount point behind, empty. So a folder moved to another disk, or one whose identity cannot be
/// read, starts a history of its own; the old one stays for the old place, should it come back.
fn is_copy(old: &Path, old_file: Option<&str>, root: &Path, id: &str, copy: Option<&str>) -> bool {
    holds(old, id, copy) || !matches!((old_file, file_id(root).as_deref()), (Some(was), Some(is)) if was == is)
}

/// The folder's identity on its disk, where the system gives one: `device:inode` on Unix, `volume serial:file index`
/// on Windows.
pub fn file_id(path: &Path) -> Option<String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        std::fs::metadata(path).ok().map(|m| format!("{}:{}", m.dev(), m.ino()))
    }
    #[cfg(windows)]
    {
        let handle = crate::win::nt::open_path(path, windows_sys::Win32::Storage::FileSystem::FILE_READ_ATTRIBUTES, true).ok()?;
        crate::win::nt::file_id(&handle).ok().map(|(volume, index)| format!("{volume}:{index}"))
    }
    #[cfg(not(any(unix, windows)))]
    {
        let _ = path;
        None
    }
}

/// The root a history database was last opened for (`meta.root`) and that folder's `file_id` (`meta.root_file`); None
/// when there is no such database.
fn stored_root(db: &Path) -> Option<(PathBuf, Option<String>)> {
    if std::fs::symlink_metadata(db).is_err() {
        return None;
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_NOFOLLOW;
    let conn = Connection::open_with_flags(db, flags).ok()?;
    let get = |key: &str| conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get::<_, String>(0)).optional().ok().flatten();
    Some((PathBuf::from(get("root")?), get("root_file")))
}

/// A small file of a Space's `.thoth/` read without following a link; None when it is not there or not a small file.
fn small_file(path: &Path) -> Option<Vec<u8>> {
    std::fs::symlink_metadata(path).ok().filter(|m| m.is_file() && m.len() < 64 * 1024)?;
    std::fs::read(path).ok()
}

/// Does the folder at `old` still hold a Space with this identity?
fn holds(old: &Path, id: &str, copy: Option<&str>) -> bool {
    small_file(&old.join(".thoth").join("config.json")).and_then(|b| vault_id(&b)).as_deref() == Some(id)
        && small_file(&old.join(COPY_ID)).and_then(|b| copy_id(&b)).as_deref() == copy
}

#[cfg(windows)]
fn refuse_links(spaces: &Path, dir: &Path) -> HostResult<()> {
    use std::os::windows::fs::MetadataExt;
    const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
    let linked = |p: &Path| std::fs::symlink_metadata(p).is_ok_and(|m| m.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0);
    if linked(spaces) || linked(dir) || FILES.iter().any(|f| linked(&dir.join(f))) {
        return Err(HostError::new("UNAVAILABLE", "The page history folder is a link"));
    }
    Ok(())
}

/// Moves a database that cannot be used aside as `history.sqlite.broken-<date>` (kept; Thoth never deletes it), with its
/// `-wal` and `-shm`, so a new one can start.
pub fn move_aside(dir: &Path, now: i64) -> HostResult<()> {
    let date = &crate::mcp::log::iso((now / 1000).max(0) as u64)[..10];
    for name in FILES {
        let from = dir.join(name);
        if std::fs::symlink_metadata(&from).is_ok() {
            let to = dir.join(format!("{name}.broken-{date}"));
            std::fs::rename(&from, &to).map_err(|e| HostError::io(&e, "rename", name))?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> (tempfile::TempDir, PathBuf) {
        let d = tempfile::tempdir().unwrap();
        let base = d.path().canonicalize().unwrap();
        (d, base)
    }

    /// Opens a history as `History::open` records it: the root and its folder identity.
    fn set_root(dir: &Path, root: &Path) {
        let conn = Connection::open(dir.join(FILE)).unwrap();
        conn.execute_batch("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)").unwrap();
        conn.execute("INSERT OR REPLACE INTO meta VALUES ('root', ?1)", [root.to_string_lossy()]).unwrap();
        if let Some(file) = file_id(root) {
            conn.execute("INSERT OR REPLACE INTO meta VALUES ('root_file', ?1)", [file]).unwrap();
        }
    }

    fn space(at: &Path, id: &str) {
        std::fs::create_dir_all(at.join(".thoth")).unwrap();
        std::fs::write(at.join(".thoth/config.json"), format!(r#"{{"configVersion":1,"vaultId":"{id}"}}"#)).unwrap();
    }

    /// `space_key` the way the host calls it: the Space's copy id read from it, a new one written into it.
    fn open(base: &Path, root: &Path, id: &str) -> PathBuf {
        let copy = std::fs::read(root.join(COPY_ID)).ok().and_then(|b| copy_id(&b));
        let dir = space_key(base, root, Some(id), copy.as_deref(), &mut |new| create_copy_id(root, new, copy.as_deref())).unwrap();
        set_root(&dir, root);
        dir
    }

    /// As the host gives a copy id: an exclusive create; else the id there when it is not the one read before
    /// (`before`), or the file replaced.
    fn create_copy_id(root: &Path, new: &str, before: Option<&str>) -> Option<String> {
        use std::io::Write;
        match std::fs::File::options().write(true).create_new(true).open(root.join(COPY_ID)) {
            Ok(mut file) => file.write_all(new.as_bytes()).is_ok().then(|| new.to_owned()),
            Err(_) => match std::fs::read(root.join(COPY_ID)).ok().and_then(|b| copy_id(&b)) {
                Some(won) if Some(won.as_str()) != before => Some(won),
                _ => std::fs::write(root.join(COPY_ID), new).is_ok().then(|| new.to_owned()),
            },
        }
    }

    #[test]
    fn a_copy_id_written_first_by_another_window_is_the_one_used() {
        let (_d, base) = base();
        let (old, copy) = (base.join("Notes"), base.join("Notes copy"));
        space(&old, "id1");
        open(&base, &old, "id1");
        copy_tree(&old, &copy);
        // This window read no copy id; another one then wrote its own.
        let theirs = new_copy_id().unwrap();
        std::fs::write(copy.join(COPY_ID), &theirs).unwrap();
        let dir = space_key(&base, &copy, Some("id1"), None, &mut |new| create_copy_id(&copy, new, None)).unwrap();
        assert_eq!(dir, base.join(DIR).join(identity_key("id1", Some(&theirs))));
        assert_eq!(std::fs::read_to_string(copy.join(COPY_ID)).unwrap(), theirs);
    }

    fn copy_tree(from: &Path, to: &Path) {
        std::fs::create_dir_all(to.join(".thoth")).unwrap();
        for entry in std::fs::read_dir(from.join(".thoth")).unwrap() {
            let entry = entry.unwrap();
            std::fs::copy(entry.path(), to.join(".thoth").join(entry.file_name())).unwrap();
        }
    }

    #[test]
    fn reads_the_vault_id_and_the_copy_id() {
        assert_eq!(vault_id(br#"{"vaultId":"01JX"}"#).as_deref(), Some("01JX"));
        assert_eq!(vault_id(br#"{"vaultId":""}"#), None);
        assert_eq!(vault_id(br#"{"vaultId":3}"#), None);
        assert_eq!(vault_id(b"not json"), None);
        assert_eq!(vault_id(br#"{"vaultId":"a\nb"}"#), None);
        let fresh = new_copy_id().unwrap();
        assert_eq!(copy_id(fresh.as_bytes()), Some(fresh.clone()));
        assert_eq!(copy_id(format!("{fresh}\n").as_bytes()), Some(fresh));
        assert_eq!(copy_id(b"../../x"), None);
        assert_eq!(copy_id(b"ABCDEF0123456789abcdef0123456789"), None);
    }

    #[test]
    fn same_id_same_root_reuses() {
        let (_d, base) = base();
        let root = base.join("Notes");
        space(&root, "id1");
        let a = open(&base, &root, "id1");
        assert_eq!(open(&base, &root, "id1"), a);
        assert!(!a.to_string_lossy().contains("Notes"));
        assert_ne!(space_key(&base, &root, Some("id2"), None, &mut |new| Some(new.to_owned())).unwrap(), a);
    }

    #[test]
    fn a_moved_folder_adopts_its_history() {
        let (_d, base) = base();
        let (old, new) = (base.join("Notes"), base.join("Moved"));
        space(&old, "id1");
        let a = open(&base, &old, "id1");
        std::fs::rename(&old, &new).unwrap();
        assert_eq!(open(&base, &new, "id1"), a);
        assert!(!new.join(COPY_ID).exists());
    }

    #[test]
    fn a_copied_folder_gets_its_own_and_keeps_it_when_moved() {
        let (_d, base) = base();
        let (old, copy, moved) = (base.join("Notes"), base.join("Notes copy"), base.join("Elsewhere"));
        space(&old, "id1");
        let a = open(&base, &old, "id1");
        copy_tree(&old, &copy);
        let b = open(&base, &copy, "id1");
        assert_ne!(a, b);
        assert!(copy_id(&std::fs::read(copy.join(COPY_ID)).unwrap()).is_some());
        assert_eq!(open(&base, &copy, "id1"), b);
        // The copy moves: its history goes with it.
        std::fs::rename(&copy, &moved).unwrap();
        assert_eq!(open(&base, &moved, "id1"), b);
        // The original still uses its own.
        assert_eq!(open(&base, &old, "id1"), a);
    }

    #[test]
    fn a_copy_of_a_copy_gets_its_own_too() {
        let (_d, base) = base();
        let (old, copy, again) = (base.join("Notes"), base.join("Copy"), base.join("Copy 2"));
        space(&old, "id1");
        let a = open(&base, &old, "id1");
        copy_tree(&old, &copy);
        let b = open(&base, &copy, "id1");
        copy_tree(&copy, &again);
        let c = open(&base, &again, "id1");
        assert!(a != c && b != c);
        assert_eq!(open(&base, &copy, "id1"), b);
    }

    #[test]
    fn a_copy_never_takes_the_history_of_an_original_that_is_offline() {
        let (_d, base) = base();
        // The original is on a drive that is now unplugged: its folder and the drive's are gone from view.
        let original = base.join("Drive").join("Notes");
        space(&original, "id1");
        let a = open(&base, &original, "id1");
        let copy = base.join("Notes copy");
        copy_tree(&original, &copy);
        std::fs::rename(base.join("Drive"), base.join("Unplugged")).unwrap();
        let b = open(&base, &copy, "id1");
        assert_ne!(a, b);
        // The drive comes back: the original keeps its history.
        std::fs::rename(base.join("Unplugged"), base.join("Drive")).unwrap();
        assert_eq!(open(&base, &original, "id1"), a);
    }

    #[test]
    fn without_a_folder_identity_a_move_is_never_proven() {
        let (_d, base) = base();
        let forget = |dir: &Path| Connection::open(dir.join(FILE)).unwrap().execute("DELETE FROM meta WHERE key = 'root_file'", []).map(drop).unwrap();
        let original = base.join("Drive").join("Notes");
        space(&original, "id1");
        let a = open(&base, &original, "id1");
        forget(&a);
        let moved = base.join("Drive").join("Moved");
        std::fs::rename(&original, &moved).unwrap();
        assert_ne!(space_key(&base, &moved, Some("id1"), None, &mut |new| Some(new.to_owned())).unwrap(), a);
    }

    #[test]
    fn an_empty_mount_point_is_not_proof_that_the_original_moved() {
        let (_d, base) = base();
        // The original is on another disk; the drive is unplugged and leaves its mount point behind, empty.
        let original = base.join("Drive").join("Notes");
        space(&original, "id1");
        let a = open(&base, &original, "id1");
        Connection::open(a.join(FILE)).unwrap().execute("UPDATE meta SET value = '999999:1' WHERE key = 'root_file'", []).unwrap();
        let copy = base.join("Notes copy");
        copy_tree(&original, &copy);
        std::fs::rename(&original, base.join("Unplugged")).unwrap();
        assert!(base.join("Drive").is_dir());
        let b = open(&base, &copy, "id1");
        assert_ne!(a, b);
        // The drive comes back: the original keeps its history.
        std::fs::rename(base.join("Unplugged"), &original).unwrap();
        assert_eq!(space_key(&base, &original, Some("id1"), None, &mut |new| Some(new.to_owned())).unwrap(), a);
    }

    #[cfg(unix)]
    #[test]
    fn a_copy_is_a_copy_even_after_the_original_moved() {
        let (_d, base) = base();
        let (old, copy, moved) = (base.join("Notes"), base.join("Notes copy"), base.join("Moved"));
        space(&old, "id1");
        let a = open(&base, &old, "id1");
        copy_tree(&old, &copy);
        std::fs::rename(&old, &moved).unwrap();
        // The copy is opened first, while the old place is empty: it is another folder on the same disk, so not the
        // one moved.
        let b = open(&base, &copy, "id1");
        assert_ne!(a, b);
        assert_eq!(open(&base, &moved, "id1"), a);
    }

    #[test]
    fn a_space_that_cannot_be_written_gets_a_history_for_its_place() {
        let (_d, base) = base();
        let (old, copy) = (base.join("Notes"), base.join("Notes copy"));
        space(&old, "id1");
        let a = open(&base, &old, "id1");
        copy_tree(&old, &copy);
        let b = space_key(&base, &copy, Some("id1"), None, &mut |_| None).unwrap();
        assert_ne!(a, b);
        assert_eq!(space_key(&base, &copy, Some("id1"), None, &mut |_| None).unwrap(), b);
    }

    #[test]
    fn a_missing_or_bad_id_uses_the_root_digest() {
        let (_d, base) = base();
        let root = base.join("Notes");
        assert_eq!(space_key(&base, &root, None, None, &mut |new| Some(new.to_owned())).unwrap(), base.join(DIR).join(crate::index_home::digest(&root)));
    }

    #[test]
    fn the_folders_are_owner_only_and_a_link_is_refused() {
        let (_d, base) = base();
        let key = |base: &Path| space_key(base, Path::new("/n"), Some("id1"), None, &mut |new| Some(new.to_owned()));
        let dir = key(&base).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            for d in [&dir, &base.join(DIR)] {
                assert_eq!(std::fs::metadata(d).unwrap().permissions().mode() & 0o777, 0o700);
            }
            let elsewhere = base.join("elsewhere");
            std::fs::create_dir(&elsewhere).unwrap();
            std::fs::remove_dir(&dir).unwrap();
            std::os::unix::fs::symlink(&elsewhere, &dir).unwrap();
            assert_eq!(key(&base).unwrap_err().code, "UNAVAILABLE");
            std::fs::remove_file(&dir).unwrap();
            std::fs::remove_dir_all(base.join(DIR)).unwrap();
            std::os::unix::fs::symlink(&elsewhere, base.join(DIR)).unwrap();
            assert_eq!(key(&base).unwrap_err().code, "UNAVAILABLE");
        }
    }
}
