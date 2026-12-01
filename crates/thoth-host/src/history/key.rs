//! Which history a Private Space uses (spec §1.5): `<data>/spaces/<key>/`, where `<key>` is the SHA-256 of the Space's
//! `vaultId` (`.thoth/config.json`), so the history follows the folder when it is renamed or moved. A copy of the folder
//! (the old root still has the id) gets one of its own; a folder without a usable id falls back to ADR-0046's root
//! digest.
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

fn hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// The `vaultId` in the text of a `.thoth/config.json`: a short string without control characters, else None.
pub fn vault_id(config: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(config).ok()?;
    let id = value.get("vaultId")?.as_str()?;
    (!id.is_empty() && id.len() <= 128 && !id.chars().any(char::is_control)).then(|| id.to_owned())
}

/// The folder of `root`'s history under `base` (a canonical folder), made owner-only; a link on the way is refused.
pub fn space_key(base: &Path, root: &Path, vault_id: Option<&str>) -> HostResult<PathBuf> {
    let spaces = base.join(DIR);
    let key = match vault_id {
        None => crate::index_home::digest(root),
        Some(id) => {
            let primary = hex(id.as_bytes());
            match stored_root(&spaces.join(&primary).join(FILE)) {
                // The history was last used at another folder that still is this Space: this folder is a copy.
                Some(old) if old != root && old_root_has(&old, id) => hex(format!("{id}\n{}", root.to_string_lossy()).as_bytes()),
                _ => primary,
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

/// The root a history database was last opened for (`meta.root`); None when there is no such database.
fn stored_root(db: &Path) -> Option<PathBuf> {
    if std::fs::symlink_metadata(db).is_err() {
        return None;
    }
    let flags = OpenFlags::SQLITE_OPEN_READ_ONLY | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_NOFOLLOW;
    let conn = Connection::open_with_flags(db, flags).ok()?;
    conn.query_row("SELECT value FROM meta WHERE key = 'root'", [], |r| r.get::<_, String>(0)).optional().ok()?.map(PathBuf::from)
}

/// Does the folder at `old` still hold a Space with this id?
fn old_root_has(old: &Path, id: &str) -> bool {
    let config = old.join(".thoth").join("config.json");
    // A config is a few hundred bytes; anything else is not one.
    std::fs::symlink_metadata(&config).is_ok_and(|m| m.is_file() && m.len() < 64 * 1024)
        && std::fs::read(&config).ok().and_then(|bytes| vault_id(&bytes)).as_deref() == Some(id)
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

    fn set_root(dir: &Path, root: &Path) {
        let conn = Connection::open(dir.join(FILE)).unwrap();
        conn.execute_batch("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL)").unwrap();
        conn.execute("INSERT OR REPLACE INTO meta VALUES ('root', ?1)", [root.to_string_lossy()]).unwrap();
    }

    fn space(at: &Path, id: &str) {
        std::fs::create_dir_all(at.join(".thoth")).unwrap();
        std::fs::write(at.join(".thoth/config.json"), format!(r#"{{"configVersion":1,"vaultId":"{id}"}}"#)).unwrap();
    }

    #[test]
    fn reads_the_vault_id() {
        assert_eq!(vault_id(br#"{"vaultId":"01JX"}"#).as_deref(), Some("01JX"));
        assert_eq!(vault_id(br#"{"vaultId":""}"#), None);
        assert_eq!(vault_id(br#"{"vaultId":3}"#), None);
        assert_eq!(vault_id(b"not json"), None);
        assert_eq!(vault_id(br#"{"vaultId":"a\nb"}"#), None);
    }

    #[test]
    fn same_id_same_root_reuses() {
        let (_d, base) = base();
        let root = base.join("Notes");
        let a = space_key(&base, &root, Some("id1")).unwrap();
        set_root(&a, &root);
        assert_eq!(space_key(&base, &root, Some("id1")).unwrap(), a);
        assert!(!a.to_string_lossy().contains("Notes"));
        assert_ne!(space_key(&base, &root, Some("id2")).unwrap(), a);
    }

    #[test]
    fn a_moved_folder_adopts_its_history() {
        let (_d, base) = base();
        let (old, new) = (base.join("Notes"), base.join("Moved"));
        space(&new, "id1");
        let a = space_key(&base, &old, Some("id1")).unwrap();
        set_root(&a, &old);
        // The old folder is gone (it was moved).
        assert_eq!(space_key(&base, &new, Some("id1")).unwrap(), a);
    }

    #[test]
    fn a_copied_folder_gets_its_own() {
        let (_d, base) = base();
        let (old, copy) = (base.join("Notes"), base.join("Notes copy"));
        space(&old, "id1");
        space(&copy, "id1");
        let a = space_key(&base, &old, Some("id1")).unwrap();
        set_root(&a, &old);
        let b = space_key(&base, &copy, Some("id1")).unwrap();
        assert_ne!(a, b);
        assert_eq!(space_key(&base, &copy, Some("id1")).unwrap(), b);
        // The original still uses its own.
        assert_eq!(space_key(&base, &old, Some("id1")).unwrap(), a);
    }

    #[test]
    fn a_missing_or_bad_id_uses_the_root_digest() {
        let (_d, base) = base();
        let root = base.join("Notes");
        assert_eq!(space_key(&base, &root, None).unwrap(), base.join(DIR).join(crate::index_home::digest(&root)));
    }

    #[test]
    fn the_folders_are_owner_only_and_a_link_is_refused() {
        let (_d, base) = base();
        let dir = space_key(&base, Path::new("/n"), Some("id1")).unwrap();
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
            assert_eq!(space_key(&base, Path::new("/n"), Some("id1")).unwrap_err().code, "UNAVAILABLE");
            std::fs::remove_file(&dir).unwrap();
            std::fs::remove_dir_all(base.join(DIR)).unwrap();
            std::os::unix::fs::symlink(&elsewhere, base.join(DIR)).unwrap();
            assert_eq!(space_key(&base, Path::new("/n"), Some("id1")).unwrap_err().code, "UNAVAILABLE");
        }
    }
}
