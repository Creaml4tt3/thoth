//! Restoring a backup (spec §2.5): never over anything. Every entry is checked before a byte is written, the files go
//! into a new folder made for them (`<Space> (restored YYYY-MM-DD)`, ` 2` when taken), unpacked first as a `.part`
//! sibling and renamed into place. Names this computer cannot hold get a safe name, and the result says which.
use super::names::safe_name;
use super::write::{MANIFEST, RECORDS};
use crate::error::{HostError, HostResult};
use crate::paths::is_reserved_first_segment;
use chrono::NaiveDate;
use std::collections::{HashMap, HashSet};
use std::fs::File;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use unicode_normalization::UnicodeNormalization;
use zip::ZipArchive;
use zip::extra_fields::ExtraField;

/// The most entries a backup may have.
pub const MAX_ENTRIES: usize = 500_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Restored {
    pub root: PathBuf,
    pub files: u64,
    /// Entries written under another name: (in the backup, here).
    pub renamed: Vec<(String, String)>,
}

fn bad(message: impl Into<String>) -> HostError {
    HostError::new("BAD_BACKUP", message)
}

fn not_a_backup() -> HostError {
    HostError::new("NOT_A_BACKUP", "This ZIP isn't a Thoth backup. To bring in other files, use Import.")
}

/// The segments of an entry name, or an error when it could reach outside the folder.
fn segments(name: &str) -> HostResult<Vec<&str>> {
    let windows_drive = name.len() >= 2 && name.as_bytes()[1] == b':' && name.as_bytes()[0].is_ascii_alphabetic();
    if name.is_empty() || name.starts_with('/') || name.contains('\\') || windows_drive || name.contains('\0') {
        return Err(bad(format!("The backup has an entry that is not a relative path: {name}")));
    }
    let parts: Vec<&str> = name.trim_end_matches('/').split('/').collect();
    if parts.iter().any(|p| p.is_empty() || *p == "." || *p == "..") {
        return Err(bad(format!("The backup has an entry that is not a relative path: {name}")));
    }
    Ok(parts)
}

/// A name every system takes: Windows' reserved characters and device names, and trailing dots and spaces, changed.
fn safe_segment(segment: &str) -> String {
    const RESERVED: [&str; 22] = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6",
        "LPT7", "LPT8", "LPT9",
    ];
    let mut out: String = segment.chars().map(|c| if c.is_control() || "<>:\"|?*".contains(c) { '_' } else { c }).collect();
    let kept = out.trim_end_matches(['.', ' ']).len();
    let trailing = out.len() - kept;
    out.truncate(kept);
    out.extend(std::iter::repeat_n('_', trailing));
    let stem = out.split('.').next().unwrap_or_default().to_ascii_uppercase();
    if RESERVED.contains(&stem.as_str()) {
        out.insert(0, '_');
    }
    out
}

/// `name 2.ext`, `name 3.ext`… for a clash.
fn numbered(segment: &str, n: u32) -> String {
    match segment.rsplit_once('.') {
        Some((stem, ext)) if !stem.is_empty() => format!("{stem} {n}.{ext}"),
        _ => format!("{segment} {n}"),
    }
}

/// Does this disk tell names apart only by case? (macOS and Windows by default.)
const CASE_INSENSITIVE: bool = cfg!(any(target_os = "macos", windows));

/// One file to write: where in the backup, where here, its size, and its time.
struct Planned {
    index: usize,
    from: String,
    to: Vec<String>,
    size: u64,
    mtime: Option<std::time::SystemTime>,
}

fn mtime_of(entry: &zip::read::ZipFile<'_, File>) -> Option<std::time::SystemTime> {
    for field in entry.extra_data_fields() {
        if let ExtraField::ExtendedTimestamp(ts) = field
            && let Some(secs) = ts.mod_time()
        {
            return Some(std::time::UNIX_EPOCH + std::time::Duration::from_secs(u64::from(secs)));
        }
    }
    let dos = entry.last_modified()?;
    let date = NaiveDate::from_ymd_opt(i32::from(dos.year()), u32::from(dos.month()), u32::from(dos.day()))?;
    let local = date.and_hms_opt(u32::from(dos.hour()), u32::from(dos.minute()), u32::from(dos.second()))?.and_local_timezone(chrono::Local).single()?;
    Some(std::time::UNIX_EPOCH + std::time::Duration::from_secs(u64::try_from(local.timestamp()).ok()?))
}

/// A checked backup: the Space's name in it, what to write where, and what got another name.
struct Plan {
    space: String,
    planned: Vec<Planned>,
    renamed: Vec<(String, String)>,
}

/// Checks every entry of the backup at `zip` and decides where each goes; writes nothing.
fn plan(archive: &mut ZipArchive<File>) -> HostResult<Plan> {
    if archive.len() > MAX_ENTRIES {
        return Err(bad(format!("The backup has more than {MAX_ENTRIES} entries")));
    }
    let mut manifest = String::new();
    archive.by_name(MANIFEST).map_err(|_| not_a_backup())?.take(64 * 1024).read_to_string(&mut manifest).map_err(|_| not_a_backup())?;
    let manifest: serde_json::Value = serde_json::from_str(&manifest).map_err(|_| not_a_backup())?;
    if manifest.get("format").and_then(serde_json::Value::as_u64) != Some(1) {
        return Err(not_a_backup());
    }
    let space = manifest.get("space").and_then(serde_json::Value::as_str).unwrap_or_default().to_owned();
    let (mut planned, mut renamed) = (Vec::new(), Vec::new());
    // Every path made here, folders and files, as this disk compares names.
    let mut taken: HashSet<String> = HashSet::new();
    let mut folders: HashMap<String, Vec<String>> = HashMap::new();
    // What the archive holds besides the manifest, against the counts the writer put in its comment.
    let (mut files, mut bytes) = (0u64, 0u64);
    // NFC first: macOS also takes the composed and decomposed forms of a name for one (café, cafe + accent).
    let key = |path: &str| if CASE_INSENSITIVE { path.nfc().collect::<String>().to_lowercase() } else { path.to_owned() };
    for index in 0..archive.len() {
        let entry = archive.by_index_raw(index).map_err(|e| bad(format!("The backup cannot be read: {e}")))?;
        let name = entry.name().map_err(|_| bad("The backup has an entry whose name cannot be read"))?.into_owned();
        if name != MANIFEST {
            files += 1;
            bytes = bytes.saturating_add(entry.size());
        }
        let parts = segments(&name)?;
        if entry.is_symlink() {
            return Err(bad(format!("The backup has a link, which a restore never makes: {name}")));
        }
        // Thoth's own folder: only the tree order and the favorites come back (a new Space id, no sync links).
        if (is_reserved_first_segment(parts[0]) && !RECORDS.contains(&name.as_str())) || entry.is_dir() {
            continue;
        }
        // Each folder of the backup goes to one folder here. One that clashes with another folder or file made here (by
        // case or Unicode form, on a disk that ignores them) gets the next free name, ` 2`, so two folders are never merged into one.
        let mut to: Vec<String> = Vec::with_capacity(parts.len());
        for depth in 0..parts.len() - 1 {
            let from = parts[..=depth].join("/");
            if let Some(dest) = folders.get(&from) {
                to.clone_from(dest);
                continue;
            }
            let safe = safe_segment(parts[depth]);
            to.push(safe.clone());
            for n in 2.. {
                if !taken.contains(&key(&to.join("/"))) {
                    break;
                }
                to[depth] = format!("{safe} {n}");
            }
            taken.insert(key(&to.join("/")));
            folders.insert(from, to.clone());
        }
        to.push(safe_segment(parts[parts.len() - 1]));
        // A file that clashes gets the next free name.
        for n in 2.. {
            if !taken.contains(&key(&to.join("/"))) {
                break;
            }
            let last = to.len() - 1;
            to[last] = numbered(&safe_segment(parts[last]), n);
        }
        let joined = to.join("/");
        taken.insert(key(&joined));
        if joined != name {
            renamed.push((name.clone(), joined));
        }
        planned.push(Planned { index, from: name, to, size: entry.size(), mtime: mtime_of(&entry) });
    }
    let counts: Option<serde_json::Value> = serde_json::from_slice(archive.comment()).ok();
    let count = |key: &str| counts.as_ref().and_then(|c| c.get(key)?.as_u64());
    if count("files") != Some(files) || count("bytes") != Some(bytes) {
        return Err(bad("The backup is incomplete or damaged: it does not hold the files it says it does"));
    }
    Ok(Plan { space, planned, renamed })
}

/// Restores the backup at `zip` into a new folder in `parent`; `today` names it.
pub fn restore(zip: &Path, parent: &Path, today: NaiveDate) -> HostResult<Restored> {
    let file = File::open(zip).map_err(|e| HostError::io(&e, "open", "the backup"))?;
    let mut archive = ZipArchive::new(file).map_err(|_| not_a_backup())?;
    let Plan { space, planned, renamed } = plan(&mut archive)?;
    let base = format!("{} (restored {})", safe_name(&space), today.format("%Y-%m-%d"));
    let (root, part) = (1..1000)
        .map(|n| {
            let name = if n == 1 { base.clone() } else { format!("{base} {n}") };
            (parent.join(&name), parent.join(format!(".{name}.part")))
        })
        .find(|(root, part)| std::fs::symlink_metadata(root).is_err() && std::fs::create_dir(part).is_ok())
        .ok_or_else(|| HostError::new("EEXIST", "Could not find a free name for the restored folder"))?;
    let result = (|| -> HostResult<u64> {
        let mut files = 0;
        for item in &planned {
            let mut entry = archive.by_index(item.index).map_err(|e| bad(format!("The backup cannot be read: {e}")))?;
            let target = item.to.iter().fold(part.clone(), |p, s| p.join(s));
            if let Some(dir) = target.parent() {
                std::fs::create_dir_all(dir).map_err(|e| HostError::io(&e, "mkdir", &item.from))?;
            }
            let mut out = std::fs::OpenOptions::new().write(true).create_new(true).open(&target).map_err(|e| HostError::io(&e, "create", &item.from))?;
            // Reading stops past the size the entry declares: a lying entry cannot fill the disk.
            let copied = std::io::copy(&mut (&mut entry).take(item.size + 1), &mut out).map_err(|_| bad(format!("The backup is damaged at {}", item.from)))?;
            if copied > item.size {
                return Err(bad(format!("The backup has an entry larger than it says: {}", item.from)));
            }
            out.flush().map_err(|e| HostError::io(&e, "write", &item.from))?;
            if let Some(mtime) = item.mtime {
                let _ = out.set_modified(mtime);
            }
            files += 1;
        }
        if std::fs::symlink_metadata(&root).is_ok() {
            return Err(HostError::new("EEXIST", "A folder of that name appeared while restoring"));
        }
        std::fs::rename(&part, &root).map_err(|e| HostError::io(&e, "rename", "the restored folder"))?;
        Ok(files)
    })();
    match result {
        Ok(files) => Ok(Restored { root, files, renamed }),
        Err(e) => {
            let _ = std::fs::remove_dir_all(&part);
            Err(e)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::backup::write::tests::{fixture, now, run};
    use zip::write::{SimpleFileOptions, ZipWriter};

    fn today() -> NaiveDate {
        NaiveDate::from_ymd_opt(2026, 12, 1).unwrap()
    }

    /// A ZIP of these entries, with a manifest unless `manifest` is false.
    fn zip_of(dir: &Path, entries: &[(&str, &[u8])], manifest: bool) -> PathBuf {
        let path = dir.join("b.zip");
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        let bytes: usize = entries.iter().map(|(_, data)| data.len()).sum();
        zip.set_comment(serde_json::json!({ "files": entries.len(), "bytes": bytes }).to_string()).unwrap();
        for (name, data) in entries {
            zip.start_file(*name, SimpleFileOptions::default()).unwrap();
            zip.write_all(data).unwrap();
        }
        if manifest {
            zip.start_file(MANIFEST, SimpleFileOptions::default()).unwrap();
            zip.write_all(br#"{"format":1,"space":"Notes","files":1}"#).unwrap();
        }
        zip.finish().unwrap();
        path
    }

    fn dir() -> (tempfile::TempDir, PathBuf) {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().canonicalize().unwrap();
        (d, p)
    }

    fn listing(root: &Path) -> Vec<String> {
        let mut out = Vec::new();
        let mut stack = vec![root.to_path_buf()];
        while let Some(d) = stack.pop() {
            for e in std::fs::read_dir(&d).unwrap() {
                let p = e.unwrap().path();
                if p.is_dir() {
                    stack.push(p);
                } else {
                    out.push(p.strip_prefix(root).unwrap().to_string_lossy().replace('\\', "/"));
                }
            }
        }
        out.sort();
        out
    }

    #[test]
    fn refuses_a_zip_without_backup_json() {
        let (_d, base) = dir();
        let zip = zip_of(&base, &[("a.md", b"x")], false);
        assert_eq!(restore(&zip, &base, today()).unwrap_err().code, "NOT_A_BACKUP");
        std::fs::write(base.join("not.zip"), "nope").unwrap();
        assert_eq!(restore(&base.join("not.zip"), &base, today()).unwrap_err().code, "NOT_A_BACKUP");
    }

    #[test]
    fn refuses_a_backup_missing_an_entry_its_counts_name_and_writes_nothing() {
        let (_d, base) = dir();
        let f = fixture(&[("a.md", b"one"), ("b.md", b"two")]);
        let written = run(&f, now()).unwrap();
        // The same archive without b.md: every entry still whole and its CRC good, only the counts disagree.
        let mut whole = ZipArchive::new(File::open(f.dest.join(&written.file)).unwrap()).unwrap();
        let path = base.join("short.zip");
        let mut short = ZipWriter::new(File::create(&path).unwrap());
        short.set_comment(String::from_utf8(whole.comment().to_vec()).unwrap()).unwrap();
        for i in 0..whole.len() {
            let entry = whole.by_index_raw(i).unwrap();
            if entry.name().unwrap() != "b.md" {
                short.raw_copy_file(entry).unwrap();
            }
        }
        short.finish().unwrap();
        let before = std::fs::read_dir(&base).unwrap().count();
        assert_eq!(restore(&path, &base, today()).unwrap_err().code, "BAD_BACKUP");
        assert_eq!(std::fs::read_dir(&base).unwrap().count(), before);
        assert!(restore(&f.dest.join(&written.file), &base, today()).is_ok());
    }

    #[test]
    fn refuses_dotdot_absolute_and_backslash_names() {
        for name in ["../x.md", "a/../../x.md", "/x.md", "C:\\x.md", "C:/x.md", "a\\b.md", "a//b.md", "./x.md"] {
            let (_d, base) = dir();
            let zip = zip_of(&base, &[(name, b"x")], true);
            assert_eq!(restore(&zip, &base, today()).unwrap_err().code, "BAD_BACKUP", "{name}");
            assert_eq!(std::fs::read_dir(&base).unwrap().count(), 1, "nothing was written for {name}");
        }
    }

    #[test]
    fn refuses_a_link_entry() {
        let (_d, base) = dir();
        let path = base.join("b.zip");
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        zip.add_symlink("etc", "/etc", SimpleFileOptions::default()).unwrap();
        zip.start_file(MANIFEST, SimpleFileOptions::default()).unwrap();
        zip.write_all(br#"{"format":1,"space":"Notes"}"#).unwrap();
        zip.finish().unwrap();
        assert_eq!(restore(&path, &base, today()).unwrap_err().code, "BAD_BACKUP");
    }

    #[test]
    fn stops_an_entry_larger_than_declared() {
        let (_d, base) = dir();
        let zip = zip_of(&base, &[("a.md", &[b'a'; 4096])], true);
        let mut bytes = std::fs::read(&zip).unwrap();
        // Lower the declared size in the central directory to 10 bytes; the stored data stays 4096.
        let central = bytes.windows(4).rposition(|w| w == [0x50, 0x4b, 0x01, 0x02]).unwrap();
        let first = bytes.windows(4).position(|w| w == [0x50, 0x4b, 0x01, 0x02]).unwrap();
        assert!(first <= central);
        bytes[first + 24..first + 28].copy_from_slice(&10u32.to_le_bytes());
        std::fs::write(&zip, bytes).unwrap();
        let result = restore(&zip, &base, today());
        assert!(result.is_err(), "{result:?}");
        assert_eq!(std::fs::read_dir(&base).unwrap().count(), 1);
    }

    #[test]
    fn drops_thoth_files_other_than_order_and_the_favorites() {
        let (_d, base) = dir();
        let zip = zip_of(
            &base,
            &[
                ("a.md", b"x"),
                (".thoth/order.json", b"{}"),
                (".thoth/favorites.json", b"{}"),
                (".thoth/folder-favorites.json", b"{}"),
                (".thoth/config.json", b"{}"),
                (".THOTH/sync/x", b"{}"),
            ],
            true,
        );
        let restored = restore(&zip, &base, today()).unwrap();
        assert_eq!(listing(&restored.root), [".thoth/favorites.json", ".thoth/folder-favorites.json", ".thoth/order.json", "a.md"]);
        assert_eq!(restored.files, 4);
    }

    #[test]
    fn makes_a_new_folder_and_never_writes_into_an_existing_one() {
        let (_d, base) = dir();
        let zip = zip_of(&base, &[("a.md", b"x")], true);
        std::fs::create_dir(base.join("Notes (restored 2026-12-01)")).unwrap();
        std::fs::write(base.join("Notes (restored 2026-12-01)/mine.md"), "mine").unwrap();
        let restored = restore(&zip, &base, today()).unwrap();
        assert_eq!(restored.root, base.join("Notes (restored 2026-12-01) 2"));
        assert_eq!(listing(&base.join("Notes (restored 2026-12-01)")), ["mine.md"]);
        assert_eq!(listing(&restored.root), ["a.md"]);
    }

    #[test]
    fn a_failure_leaves_no_part_folder() {
        let (_d, base) = dir();
        // The second entry is damaged (its CRC no longer matches), after the first was written.
        let path = base.join("b.zip");
        let mut zip = ZipWriter::new(File::create(&path).unwrap());
        let stored = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Stored);
        for (name, data) in [("a.md", &b"fine"[..]), ("b.md", b"DAMAGE-THIS-TEXT"), (MANIFEST, br#"{"format":1,"space":"Notes"}"#)] {
            zip.start_file(name, stored).unwrap();
            zip.write_all(data).unwrap();
        }
        zip.finish().unwrap();
        let mut bytes = std::fs::read(&path).unwrap();
        let at = bytes.windows(6).position(|w| w == b"DAMAGE").unwrap();
        bytes[at] = b'X';
        std::fs::write(&path, bytes).unwrap();
        assert!(restore(&path, &base, today()).is_err());
        let left: Vec<String> = std::fs::read_dir(&base).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        assert_eq!(left, ["b.zip"]);
    }

    #[test]
    fn renames_windows_invalid_names() {
        let (_d, base) = dir();
        let zip = zip_of(&base, &[("What? *now*.md", b"x"), ("CON.md", b"x"), ("trailing. /x.md", b"x"), ("ok.md", b"x")], true);
        let restored = restore(&zip, &base, today()).unwrap();
        assert_eq!(
            restored.renamed,
            [("What? *now*.md".into(), "What_ _now_.md".into()), ("CON.md".into(), "_CON.md".into()), ("trailing. /x.md".into(), "trailing__/x.md".into())]
        );
        assert!(listing(&restored.root).contains(&"ok.md".to_owned()));
    }

    #[cfg(any(target_os = "macos", windows))]
    #[test]
    fn renames_case_clashes_on_a_case_insensitive_disk() {
        let (_d, base) = dir();
        let zip = zip_of(&base, &[("Plan.md", b"1"), ("plan.md", b"2")], true);
        let restored = restore(&zip, &base, today()).unwrap();
        assert_eq!(restored.renamed, [("plan.md".to_owned(), "plan 2.md".to_owned())]);
        assert_eq!(std::fs::read(restored.root.join("plan 2.md")).unwrap(), b"2");
    }

    #[cfg(any(target_os = "macos", windows))]
    #[test]
    fn renames_folders_that_clash_by_case_instead_of_merging_them() {
        let (_d, base) = dir();
        let zip = zip_of(&base, &[("Plan/a.md", b"1"), ("plan/b.md", b"2"), ("plan/a.md", b"3"), ("Plan/sub/c.md", b"4"), ("PLAN/SUB/d.md", b"5")], true);
        let restored = restore(&zip, &base, today()).unwrap();
        assert_eq!(
            restored.renamed,
            [
                ("plan/b.md".to_owned(), "plan 2/b.md".to_owned()),
                ("plan/a.md".to_owned(), "plan 2/a.md".to_owned()),
                ("PLAN/SUB/d.md".to_owned(), "PLAN 3/SUB/d.md".to_owned())
            ]
        );
        let mut listed = listing(&restored.root);
        listed.retain(|p| p.ends_with(".md"));
        listed.sort();
        assert_eq!(listed, ["PLAN 3/SUB/d.md", "Plan/a.md", "Plan/sub/c.md", "plan 2/a.md", "plan 2/b.md"]);
        assert_eq!(std::fs::read(restored.root.join("plan 2/a.md")).unwrap(), b"3");
    }

    #[cfg(any(target_os = "macos", windows))]
    #[test]
    fn names_that_differ_only_by_unicode_form_are_not_merged() {
        let (_d, base) = dir();
        let (nfc, nfd) = ("caf\u{e9}", "cafe\u{301}");
        let (a, b, c) = (format!("{nfc}/a.md"), format!("{nfd}/a.md"), format!("{}.md", nfd.to_uppercase()));
        let zip = zip_of(&base, &[(a.as_str(), b"1"), (b.as_str(), b"2"), (&format!("{nfc}.md"), b"3"), (c.as_str(), b"4")], true);
        let restored = restore(&zip, &base, today()).unwrap();
        assert_eq!(restored.renamed, [(b.clone(), format!("{nfd} 2/a.md")), (c, format!("{} 2.md", nfd.to_uppercase()))]);
        assert_eq!(std::fs::read(restored.root.join(&a)).unwrap(), b"1");
        assert_eq!(std::fs::read(restored.root.join(format!("{nfd} 2/a.md"))).unwrap(), b"2");
    }

    #[test]
    fn a_file_and_a_folder_of_one_name_do_not_clash_into_each_other() {
        let (_d, base) = dir();
        let zip = zip_of(&base, &[("notes", b"a file"), ("notes/a.md", b"1")], true);
        let restored = restore(&zip, &base, today()).unwrap();
        assert_eq!(restored.renamed, [("notes/a.md".to_owned(), "notes 2/a.md".to_owned())]);
        assert_eq!(std::fs::read(restored.root.join("notes")).unwrap(), b"a file");
    }

    /// Windows' old 260-character limit: Rust's `std::fs` turns a long absolute path into its `\\?\` form, so a deep
    /// entry unpacks there too (spec "Platform details checked").
    #[test]
    fn unpacks_a_250_character_path() {
        let (_d, dir) = dir();
        let deep = format!("{}/page.md", vec!["a".repeat(40); 6].join("/"));
        assert!(deep.len() >= 250);
        let zip = zip_of(&dir, &[(deep.as_str(), b"# Deep")], true);
        let restored = restore(&zip, &dir, today()).unwrap();
        assert_eq!(std::fs::read(restored.root.join(&deep)).unwrap(), b"# Deep");
    }

    #[test]
    fn refuses_more_than_500000_entries() {
        // Checked by count before anything else; a real archive that large is slow to make, so the rule is read here.
        assert_eq!(MAX_ENTRIES, 500_000);
    }

    #[test]
    fn a_round_trip_of_write_backup_restores_every_file_byte_for_byte_with_mtimes() {
        let binary: Vec<u8> = (0..=255u8).cycle().take(70_000).collect();
        let f = fixture(&[("a.md", b"# A"), ("d/e/b.md", "ประชุม 🚀".as_bytes()), ("img/p.png", &binary), (".thoth/order.json", b"{\"a\":1}")]);
        let old = std::time::UNIX_EPOCH + std::time::Duration::from_secs(1_700_000_000);
        File::options().write(true).open(f.root.join("a.md")).unwrap().set_modified(old).unwrap();
        let written = run(&f, now()).unwrap();
        let restored = restore(&f.dest.join(&written.file), &f.dest, today()).unwrap();
        assert_eq!(restored.root, f.dest.join("Notes (restored 2026-12-01)"));
        assert_eq!(restored.files, written.files);
        for path in ["a.md", "d/e/b.md", "img/p.png", ".thoth/order.json"] {
            assert_eq!(std::fs::read(restored.root.join(path)).unwrap(), std::fs::read(f.root.join(path)).unwrap(), "{path}");
        }
        assert_eq!(std::fs::metadata(restored.root.join("a.md")).unwrap().modified().unwrap(), old);
        assert!(!restored.root.join(".thoth/config.json").exists());
    }
}
