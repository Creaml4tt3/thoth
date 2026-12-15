//! Making a backup (spec §2.1, §2.2): every file the vault walk reaches, the tree order and favorites, and a manifest,
//! written as `<name>.zip.part` in the picked folder, read back in full, and only then renamed to `<name>.zip`.
use super::names::{backup_name, is_our_part, is_ours, part_name};
use crate::history::sweep::IGNORED_DIRS;
use crate::paths::is_reserved_first_segment;
use crate::vault_fs::VaultFs;
use chrono::{DateTime, Datelike, Local, TimeZone, Timelike};
use serde_json::{Value, json};
use std::fs::File;
use std::io::{BufWriter, Read, Seek, SeekFrom, Write};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use zip::write::{FullFileOptions, ZipWriter};
use zip::{CompressionMethod, ZipArchive};

/// The manifest inside every backup; a ZIP without it is not a Thoth backup. Thoth writes it first and stored, so
/// rotation reads it from the start of the file (`read_manifest`).
pub const MANIFEST: &str = ".thoth/backup.json";
/// The most a manifest may be.
const MANIFEST_MAX: u32 = 64 * 1024;
/// The `.thoth/` records a backup keeps: the tree's order and the starred pages and folders (ADR-0016, ADR-0027).
pub const RECORDS: [&str; 3] = [".thoth/order.json", ".thoth/favorites.json", ".thoth/folder-favorites.json"];
/// Files already compressed: stored as they are.
const STORED: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "avif", "heic", "pdf", "zip", "gz", "tgz", "7z", "rar", "xz", "bz2", "zst", "mp3", "m4a", "aac", "ogg", "opus",
    "flac", "mp4", "m4v", "mov", "webm", "mkv", "docx", "xlsx", "pptx", "epub",
];
/// The extended timestamp extra field (Info-ZIP `UT`): exact modification times where the reader supports it.
const EXTENDED_TIMESTAMP: u16 = 0x5455;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Written {
    /// The backup's file name in the folder.
    pub file: String,
    /// Files in it (the manifest not counted), and their bytes before compression.
    pub files: u64,
    pub bytes: u64,
    /// Links met on the walk: counted, never followed.
    pub links: u64,
    /// Files that could not be read (gone meanwhile, or over the vault's 1 GiB read limit).
    pub skipped: u64,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Failure {
    /// The folder is not there (an unplugged drive).
    Missing,
    /// Its disk is full.
    Full,
    /// Thoth may not write there.
    Denied,
    /// The folder is inside the Private Space or the app's data folder.
    Inside,
    Cancelled,
    /// Anything else; the code only, never a path.
    Failed(String),
}

impl Failure {
    pub fn of(error: &std::io::Error) -> Failure {
        use std::io::ErrorKind;
        match error.kind() {
            ErrorKind::NotFound => Failure::Missing,
            ErrorKind::StorageFull | ErrorKind::QuotaExceeded => Failure::Full,
            ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => Failure::Denied,
            kind => Failure::Failed(format!("{kind:?}")),
        }
    }

    /// The reason Settings names (`BackupStatus.last.reason`).
    pub fn reason(&self) -> &'static str {
        match self {
            Failure::Missing => "missing",
            Failure::Full => "full",
            Failure::Denied | Failure::Inside => "denied",
            Failure::Cancelled | Failure::Failed(_) => "failed",
        }
    }
}

fn zip_failure(error: zip::result::ZipError) -> Failure {
    match error {
        zip::result::ZipError::Io(e) => Failure::of(&e),
        other => Failure::Failed(format!("zip: {other}")),
    }
}

/// A file to back up: its vault-relative path, size and mtime (ms).
type Entry = (String, u64, f64);

/// What the walk found: the files to back up, and the links it counted.
fn walk(fs: &VaultFs) -> Result<(Vec<Entry>, u64), Failure> {
    let skip: Vec<String> = IGNORED_DIRS.iter().map(|s| (*s).to_owned()).collect();
    let scanned = fs.scan(&skip, true).map_err(|e| Failure::Failed(e.code.to_owned()))?;
    let mut files = Vec::new();
    let mut links = 0;
    for entry in scanned.as_array().map(Vec::as_slice).unwrap_or_default() {
        let Some(path) = entry.get("path").and_then(Value::as_str) else { continue };
        let segments: Vec<&str> = path.split('/').collect();
        if segments[..segments.len() - 1].iter().any(|s| IGNORED_DIRS.contains(s) || is_reserved_first_segment(s)) {
            continue;
        }
        match entry.get("kind").and_then(Value::as_str) {
            Some("file") if *segments.last().unwrap_or(&"") != ".DS_Store" => {
                files.push((
                    path.to_owned(),
                    entry.get("size").and_then(Value::as_u64).unwrap_or(0),
                    entry.get("mtimeMs").and_then(Value::as_f64).unwrap_or(0.0),
                ));
            }
            Some("symlink") => links += 1,
            _ => {}
        }
    }
    for record in RECORDS {
        if let Ok(stat) = fs.stat(record)
            && stat.get("kind").and_then(Value::as_str) == Some("file")
        {
            files.push((record.to_owned(), stat.get("size").and_then(Value::as_u64).unwrap_or(0), stat.get("mtimeMs").and_then(Value::as_f64).unwrap_or(0.0)));
        }
    }
    Ok((files, links))
}

fn options(path: &str, mtime_ms: f64) -> FullFileOptions<'static, 'static> {
    let ext = path.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    let method = if STORED.contains(&ext.as_str()) { CompressionMethod::Stored } else { CompressionMethod::Deflated };
    let secs = (mtime_ms / 1000.0).floor() as i64;
    let local = Local.timestamp_opt(secs, 0).single();
    let dos = local
        .and_then(|t| {
            zip::DateTime::from_date_and_time(
                t.year().clamp(1980, 2107) as u16,
                t.month() as u8,
                t.day() as u8,
                t.hour() as u8,
                t.minute() as u8,
                t.second() as u8,
            )
            .ok()
        })
        .unwrap_or_default();
    let mut options = FullFileOptions::default().compression_method(method).last_modified_time(dos).unix_permissions(0o644);
    if let Ok(secs) = u32::try_from(secs) {
        let mut field = vec![0x01];
        field.extend_from_slice(&secs.to_le_bytes());
        let _ = options.add_extra_field(EXTENDED_TIMESTAMP, field, false);
    }
    options
}

/// Writes a backup of the Space whose files `fs` reaches into `dest`, named for `space` and its key, then checks it.
/// `root` and `data` are the Space's and the app's folders, which a backup never goes into.
#[allow(clippy::too_many_arguments)]
pub fn write_backup(
    fs: &VaultFs,
    root: &Path,
    data: Option<&Path>,
    space: &str,
    dest: &Path,
    key_hex: &str,
    app: &str,
    now: DateTime<Local>,
    progress: &mut dyn FnMut(u64, u64),
    cancel: &AtomicBool,
) -> Result<Written, Failure> {
    let meta = std::fs::metadata(dest).map_err(|e| Failure::of(&e))?;
    if !meta.is_dir() {
        return Err(Failure::Missing);
    }
    let dest = crate::paths::canonicalize_path(dest).map_err(|e| Failure::of(&e))?;
    if crate::paths::is_within(&dest, root) || data.is_some_and(|d| crate::paths::is_within(&dest, d)) {
        return Err(Failure::Inside);
    }
    let file = backup_name(space, key_hex, now);
    let part = dest.join(part_name(&file, key_hex));
    let result = (|| {
        let out = std::fs::OpenOptions::new().write(true).create_new(true).open(&part).map_err(|e| Failure::of(&e))?;
        let written = write_zip(out, fs, space, key_hex, app, now, progress, cancel)?;
        verify(&part, written.files, written.bytes)?;
        std::fs::rename(&part, dest.join(&file)).map_err(|e| Failure::of(&e))?;
        Ok(Written { file: file.clone(), ..written })
    })();
    if result.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    result
}

#[allow(clippy::too_many_arguments)]
fn write_zip(
    out: File,
    fs: &VaultFs,
    space: &str,
    key_hex: &str,
    app: &str,
    now: DateTime<Local>,
    progress: &mut dyn FnMut(u64, u64),
    cancel: &AtomicBool,
) -> Result<Written, Failure> {
    let (files, links) = walk(fs)?;
    let total = files.len() as u64;
    let mut zip = ZipWriter::new(BufWriter::new(Failing::new(out)));
    // First and stored, so it can be read without the central directory; the counts, known only at the end, go in the
    // archive comment.
    let manifest = json!({ "format": 1, "app": app, "created": now.to_rfc3339(), "space": space, "key": key_hex });
    zip.start_file(MANIFEST, options(MANIFEST, now.timestamp_millis() as f64).compression_method(CompressionMethod::Stored)).map_err(zip_failure)?;
    zip.write_all(manifest.to_string().as_bytes()).map_err(|e| Failure::of(&e))?;
    let (mut count, mut bytes, mut skipped) = (0u64, 0u64, 0u64);
    for (done, (path, _, mtime)) in files.iter().enumerate() {
        if cancel.load(Ordering::Relaxed) {
            return Err(Failure::Cancelled);
        }
        // Each file is whole: Thoth writes by rename, so a read sees one version or the next.
        let Ok(data) = fs.read(path) else {
            skipped += 1;
            continue;
        };
        zip.start_file(path.as_str(), options(path, *mtime)).map_err(zip_failure)?;
        zip.write_all(&data).map_err(|e| Failure::of(&e))?;
        count += 1;
        bytes += data.len() as u64;
        progress(done as u64 + 1, total);
    }
    zip.set_comment(json!({ "files": count, "bytes": bytes }).to_string()).map_err(zip_failure)?;
    let buffered = zip.finish().map_err(zip_failure)?;
    let file = buffered.into_inner().map_err(|e| Failure::of(e.error()))?.into_inner();
    file.sync_all().map_err(|e| Failure::of(&e))?;
    Ok(Written { file: String::new(), files: count, bytes, links, skipped })
}

/// Reads the whole archive back: every entry's CRC (checked by the reader at each entry's end), the count and the bytes
/// against what was written and the archive comment, and the manifest where rotation reads it.
pub fn verify(path: &Path, files: u64, bytes: u64) -> Result<(), Failure> {
    let mut archive = ZipArchive::new(File::open(path).map_err(|e| Failure::of(&e))?).map_err(zip_failure)?;
    if archive.len() as u64 != files + 1 {
        return Err(Failure::Failed("entry count".into()));
    }
    let (mut sink, mut read) = (Vec::new(), 0u64);
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(zip_failure)?;
        sink.clear();
        entry.read_to_end(&mut sink).map_err(|_| Failure::Failed("crc".into()))?;
        // The manifest is the first entry and not counted.
        if i > 0 {
            read += sink.len() as u64;
        }
    }
    let counts = serde_json::from_slice::<Value>(archive.comment()).ok();
    let count = |key: &str| counts.as_ref().and_then(|c| c.get(key)?.as_u64());
    if read != bytes || count("files") != Some(files) || count("bytes") != Some(bytes) || manifest_key(path).is_none() {
        return Err(Failure::Failed("manifest".into()));
    }
    Ok(())
}

/// The full Space key in a backup's manifest; None for a file that is not a readable Thoth backup.
pub fn manifest_key(path: &Path) -> Option<String> {
    read_manifest(path)?.get("key")?.as_str().map(str::to_owned)
}

/// The manifest as Thoth writes it: the archive's first entry, stored, at most 64 KiB, read from its local header with
/// its CRC checked. The central directory is never parsed, so looking at any file in the folder costs at most 64 KiB
/// and a few reads, however large it is or however many entries it claims. A file laid out any other way: None.
fn read_manifest(path: &Path) -> Option<Value> {
    let mut file = File::open(path).ok()?;
    let mut head = [0u8; 30];
    file.read_exact(&mut head).ok()?;
    let u16_at = |i: usize| u16::from_le_bytes([head[i], head[i + 1]]);
    let u32_at = |i: usize| u32::from_le_bytes([head[i], head[i + 1], head[i + 2], head[i + 3]]);
    // A local header; not encrypted (bit 0), sizes in the header (bit 3), stored.
    if u32_at(0) != 0x0403_4b50 || u16_at(6) & 0b1001 != 0 || u16_at(8) != 0 {
        return None;
    }
    let (crc, size) = (u32_at(14), u32_at(18));
    if size != u32_at(22) || size > MANIFEST_MAX || usize::from(u16_at(26)) != MANIFEST.len() {
        return None;
    }
    let mut name = [0u8; MANIFEST.len()];
    file.read_exact(&mut name).ok()?;
    if name != MANIFEST.as_bytes() {
        return None;
    }
    file.seek(SeekFrom::Current(i64::from(u16_at(28)))).ok()?;
    let mut data = vec![0u8; size as usize];
    file.read_exact(&mut data).ok()?;
    let mut sum = flate2::Crc::new();
    sum.update(&data);
    (sum.sum() == crc).then(|| serde_json::from_slice(&data).ok()).flatten()
}

/// Deletes this Space's backups beyond the newest `keep` (by the time in their names), never `just_made`, and its
/// unfinished `.part` files older than a day. A ZIP counts as this Space's only when its name matches and its manifest
/// carries this Space's full key; a file that cannot be opened or carries another key is left alone and not counted.
/// A file a run left under its hidden name (it stopped between the rename and the delete) is put back first, so it is
/// counted again. Nothing else in the folder is touched. Returns how many went.
pub fn rotate(dest: &Path, key_hex: &str, keep: usize, just_made: &str) -> std::io::Result<u32> {
    for entry in std::fs::read_dir(dest)? {
        let entry = entry?;
        if let Some(name) = entry.file_name().to_str().and_then(|n| stranded(n, key_hex))
            && entry.file_type()?.is_file()
        {
            put_back(&entry.path(), dest, name)?;
        }
    }
    let mut ours = Vec::new();
    let mut removed = 0;
    let day_ago = std::time::SystemTime::now() - std::time::Duration::from_secs(24 * 3600);
    for entry in std::fs::read_dir(dest)? {
        let entry = entry?;
        let Ok(name) = entry.file_name().into_string() else { continue };
        if !entry.file_type()?.is_file() {
            continue;
        }
        if let Some(at) = is_ours(&name, key_hex) {
            if name == just_made || manifest_key(&entry.path()).as_deref() == Some(key_hex) {
                ours.push((at, name));
            }
        } else if is_our_part(&name, key_hex) && entry.metadata()?.modified()? < day_ago {
            std::fs::remove_file(entry.path())?;
            removed += 1;
        }
    }
    ours.sort_by(|a, b| b.cmp(a));
    let others = if ours.iter().any(|(_, n)| n == just_made) { keep.saturating_sub(1) } else { keep };
    #[cfg(test)]
    BEFORE_DELETE.with(|hook| hook.borrow_mut().as_mut().map(|f| f(dest)));
    for (_, name) in ours.iter().filter(|(_, n)| n != just_made).skip(others) {
        if remove_if_ours(dest, name, key_hex)? {
            removed += 1;
        }
    }
    Ok(removed)
}

/// Deletes `dest/name` only when the file deleted is the one checked: it is first renamed to a hidden name only this
/// run knows, checked there, and then deleted or put back. A sync client that replaced the file after the count above
/// replaced it before the rename, so the check sees its file. What is left: another program would have to replace the
/// file under the hidden name between the check and the delete, a name it was never given.
fn remove_if_ours(dest: &Path, name: &str, key_hex: &str) -> std::io::Result<bool> {
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or_default();
    let hidden = dest.join(format!(".{name}.{key_hex}.{}-{nanos}.rotating", std::process::id()));
    match std::fs::rename(dest.join(name), &hidden) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        other => other?,
    }
    if manifest_key(&hidden).as_deref() == Some(key_hex) {
        std::fs::remove_file(&hidden)?;
        return Ok(true);
    }
    put_back(&hidden, dest, name)?;
    Ok(false)
}

/// The name of this Space's backup that the hidden name `hidden` (`.<name>.<full key>.<pid>-<ns>.rotating`) holds.
fn stranded<'a>(hidden: &'a str, key_hex: &str) -> Option<&'a str> {
    let (rest, _run) = hidden.strip_prefix('.')?.strip_suffix(".rotating")?.rsplit_once('.')?;
    let name = rest.strip_suffix(key_hex)?.strip_suffix('.')?;
    is_ours(name, key_hex).map(|_| name)
}

/// Puts a hidden file back under its name, never over a file made there meanwhile: then under `<name> (1).zip` and so
/// on. Only a hard link is used, as it fails when the name is taken. A disk without hard links (FAT, exFAT) leaves the
/// file under its hidden name, logged and never deleted; the next rotation tries again.
fn put_back(hidden: &Path, dest: &Path, name: &str) -> std::io::Result<()> {
    let stem = name.strip_suffix(".zip").unwrap_or(name);
    for n in 0..100 {
        let to = if n == 0 { dest.join(name) } else { dest.join(format!("{stem} ({n}).zip")) };
        match hard_link(hidden, &to) {
            Ok(()) => return std::fs::remove_file(hidden),
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => continue,
            Err(e) => {
                log::warn!("A backup could not be put back under its name and stays hidden ({:?})", e.kind());
                return Ok(());
            }
        }
    }
    // 100 names taken: the file stays under its hidden name, never deleted.
    Ok(())
}

fn hard_link(from: &Path, to: &Path) -> std::io::Result<()> {
    #[cfg(test)]
    if NO_HARD_LINKS.with(std::cell::Cell::get) {
        return Err(std::io::Error::from(std::io::ErrorKind::Unsupported));
    }
    std::fs::hard_link(from, to)
}

/// The backup's file, which a test can make fail after a number of bytes (a disk that fills up mid-run).
struct Failing {
    file: File,
    #[cfg(test)]
    left: Option<u64>,
}

impl Failing {
    fn new(file: File) -> Self {
        Failing {
            file,
            #[cfg(test)]
            left: FAIL_AFTER.with(|f| f.get()),
        }
    }
    fn into_inner(self) -> File {
        self.file
    }
}

#[cfg(test)]
type Hook = Box<dyn FnMut(&Path)>;

#[cfg(test)]
thread_local! {
    static FAIL_AFTER: std::cell::Cell<Option<u64>> = const { std::cell::Cell::new(None) };
    /// Runs in `rotate` after the files are counted and before any is deleted (a sync client changing the folder).
    static BEFORE_DELETE: std::cell::RefCell<Option<Hook>> = const { std::cell::RefCell::new(None) };
    /// A disk without hard links.
    static NO_HARD_LINKS: std::cell::Cell<bool> = const { std::cell::Cell::new(false) };
}

impl Write for Failing {
    fn write(&mut self, buf: &[u8]) -> std::io::Result<usize> {
        #[cfg(test)]
        if let Some(left) = self.left.as_mut() {
            if *left < buf.len() as u64 {
                return Err(std::io::Error::from(std::io::ErrorKind::StorageFull));
            }
            *left -= buf.len() as u64;
        }
        self.file.write(buf)
    }
    fn flush(&mut self) -> std::io::Result<()> {
        self.file.flush()
    }
}

impl std::io::Seek for Failing {
    fn seek(&mut self, pos: std::io::SeekFrom) -> std::io::Result<u64> {
        self.file.seek(pos)
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::path::PathBuf;

    pub const KEY: &str = "3fa2c1d0e9f8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d2e1f0a9b8c7d6e5f4a3b2";
    /// Another Space's key with the same first 6 hex characters.
    pub const TWIN: &str = "3fa2c1ffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

    /// A ZIP at `dest/name` with a manifest carrying `key` (None: no key in it).
    pub fn fake_backup(dest: &Path, name: &str, key: Option<&str>) {
        let mut zip = ZipWriter::new(File::create(dest.join(name)).unwrap());
        zip.start_file(MANIFEST, FullFileOptions::default().compression_method(CompressionMethod::Stored)).unwrap();
        let mut manifest = json!({ "format": 1 });
        if let Some(key) = key {
            manifest["key"] = json!(key);
        }
        zip.write_all(manifest.to_string().as_bytes()).unwrap();
        zip.finish().unwrap();
    }

    pub struct Fixture {
        pub _dirs: tempfile::TempDir,
        pub root: PathBuf,
        pub dest: PathBuf,
        pub fs: VaultFs,
    }

    pub fn fixture(files: &[(&str, &[u8])]) -> Fixture {
        let dirs = tempfile::tempdir().unwrap();
        let base = dirs.path().canonicalize().unwrap();
        let (root, dest) = (base.join("Notes"), base.join("Backups"));
        std::fs::create_dir_all(root.join(".thoth")).unwrap();
        std::fs::create_dir_all(&dest).unwrap();
        for (path, data) in files {
            let full = root.join(path);
            std::fs::create_dir_all(full.parent().unwrap()).unwrap();
            std::fs::write(full, data).unwrap();
        }
        let fs = VaultFs::new(crate::open_root_dir(&root).unwrap(), false);
        Fixture { _dirs: dirs, root, dest, fs }
    }

    pub fn now() -> DateTime<Local> {
        Local.with_ymd_and_hms(2026, 12, 1, 9, 30, 0).unwrap()
    }

    pub fn run(f: &Fixture, at: DateTime<Local>) -> Result<Written, Failure> {
        write_backup(&f.fs, &f.root, None, "Notes", &f.dest, KEY, "0.14.0", at, &mut |_, _| {}, &AtomicBool::new(false))
    }

    fn entries(path: &Path) -> Vec<(String, CompressionMethod)> {
        let mut archive = ZipArchive::new(File::open(path).unwrap()).unwrap();
        let mut out: Vec<_> = (0..archive.len()).map(|i| archive.by_index(i).map(|e| (e.name().unwrap().into_owned(), e.compression())).unwrap()).collect();
        out.sort_by(|a, b| a.0.cmp(&b.0));
        out
    }

    fn names(dir: &Path) -> Vec<String> {
        let mut out: Vec<String> = std::fs::read_dir(dir).unwrap().map(|e| e.unwrap().file_name().into_string().unwrap()).collect();
        out.sort();
        out
    }

    #[test]
    fn the_zip_has_every_walked_file_and_the_three_records_and_backup_json() {
        let f = fixture(&[
            ("a.md", b"# A"),
            ("d/b.md", b"# B"),
            (".thoth/order.json", b"{}"),
            (".thoth/favorites.json", b"{}"),
            (".thoth/folder-favorites.json", b"{}"),
            (".thoth/config.json", b"{\"vaultId\":\"x\"}"),
        ]);
        let written = run(&f, now()).unwrap();
        assert_eq!((written.files, written.bytes), (5, 12));
        let zip = f.dest.join(&written.file);
        let listed: Vec<String> = entries(&zip).into_iter().map(|(n, _)| n).collect();
        assert_eq!(listed, [".thoth/backup.json", ".thoth/favorites.json", ".thoth/folder-favorites.json", ".thoth/order.json", "a.md", "d/b.md"]);
        let mut archive = ZipArchive::new(File::open(&zip).unwrap()).unwrap();
        assert_eq!(archive.by_index(0).unwrap().name().unwrap(), MANIFEST);
        let manifest = read_manifest(&zip).unwrap();
        assert_eq!((manifest["format"].clone(), manifest["space"].clone(), manifest["key"].clone()), (json!(1), json!("Notes"), json!(KEY)));
        let counts: Value = serde_json::from_slice(archive.comment()).unwrap();
        assert_eq!((counts["files"].clone(), counts["bytes"].clone()), (json!(5), json!(12)));
        assert_eq!(names(&f.dest), [written.file]);
    }

    #[test]
    fn it_skips_ignored_dirs_and_links() {
        let f = fixture(&[("a.md", b"x"), (".git/HEAD", b"x"), ("node_modules/m/i.js", b"x"), (".obsidian/app.json", b"x"), (".trash/old.md", b"x")]);
        #[cfg(unix)]
        std::os::unix::fs::symlink("/etc", f.root.join("etc")).unwrap();
        let written = run(&f, now()).unwrap();
        assert_eq!(written.files, 1);
        #[cfg(unix)]
        assert_eq!(written.links, 1);
    }

    #[test]
    fn text_is_deflated_and_images_are_stored() {
        let f = fixture(&[("a.md", b"text text text"), ("p.PNG", b"\x89PNG....")]);
        let zip = f.dest.join(run(&f, now()).unwrap().file);
        let found = entries(&zip);
        assert!(found.contains(&("a.md".into(), CompressionMethod::Deflated)));
        assert!(found.contains(&("p.PNG".into(), CompressionMethod::Stored)));
    }

    #[test]
    fn a_failure_leaves_no_part_file_and_cancel_too() {
        let f = fixture(&[("a.md", &[7u8; 50_000]), ("b.md", b"b")]);
        FAIL_AFTER.with(|c| c.set(Some(100)));
        let failed = run(&f, now());
        FAIL_AFTER.with(|c| c.set(None));
        assert_eq!(failed, Err(Failure::Full));
        assert!(names(&f.dest).is_empty());
        let cancel = AtomicBool::new(false);
        let cancelled = write_backup(&f.fs, &f.root, None, "Notes", &f.dest, KEY, "0", now(), &mut |_, _| cancel.store(true, Ordering::Relaxed), &cancel);
        assert_eq!(cancelled, Err(Failure::Cancelled));
        assert!(names(&f.dest).is_empty());
    }

    #[test]
    fn the_read_back_catches_a_bad_crc() {
        let f = fixture(&[("a.md", b"hello hello hello hello hello")]);
        let written = run(&f, now()).unwrap();
        let zip = f.dest.join(&written.file);
        verify(&zip, written.files, written.bytes).unwrap();
        assert!(verify(&zip, written.files, written.bytes + 1).is_err());
        let at = ZipArchive::new(File::open(&zip).unwrap()).unwrap().by_name("a.md").unwrap().data_start().unwrap() as usize;
        let mut bytes = std::fs::read(&zip).unwrap();
        bytes[at + 2] ^= 0xff;
        std::fs::write(&zip, bytes).unwrap();
        assert!(verify(&zip, written.files, written.bytes).is_err());
        assert!(verify(&f.dest.join(&written.file), written.files + 1, written.bytes).is_err());
    }

    #[test]
    fn a_dest_inside_the_space_is_refused_and_a_missing_one_is_missing() {
        let f = fixture(&[("a.md", b"x")]);
        std::fs::create_dir(f.root.join("Backups")).unwrap();
        let inside = write_backup(&f.fs, &f.root, None, "Notes", &f.root.join("Backups"), KEY, "0", now(), &mut |_, _| {}, &AtomicBool::new(false));
        assert_eq!(inside, Err(Failure::Inside));
        let data = f.dest.clone();
        let in_data = write_backup(&f.fs, &f.root, Some(&data), "Notes", &f.dest, KEY, "0", now(), &mut |_, _| {}, &AtomicBool::new(false));
        assert_eq!(in_data, Err(Failure::Inside));
        let missing = write_backup(&f.fs, &f.root, None, "Notes", &f.dest.join("unplugged"), KEY, "0", now(), &mut |_, _| {}, &AtomicBool::new(false));
        assert_eq!(missing, Err(Failure::Missing));
    }

    #[test]
    #[ignore = "slow: 70,000 entries; run with -- --ignored zip64"]
    fn zip64_above_65535_entries() {
        let f = fixture(&[]);
        for i in 0..70_000 {
            let dir = f.root.join(format!("d{}", i / 1000));
            std::fs::create_dir_all(&dir).unwrap();
            std::fs::write(dir.join(format!("{i}.md")), "x").unwrap();
        }
        let written = run(&f, now()).unwrap();
        assert_eq!(written.files, 70_000);
        assert_eq!(ZipArchive::new(File::open(f.dest.join(written.file)).unwrap()).unwrap().len(), 70_001);
    }

    #[test]
    fn rotate_keeps_10_newest_by_the_name_date_and_touches_nothing_else() {
        let f = fixture(&[("a.md", b"x")]);
        let mut made = Vec::new();
        for day in 1..=12 {
            let name = backup_name("Notes", KEY, Local.with_ymd_and_hms(2026, 11, day, 9, 0, 0).unwrap());
            fake_backup(&f.dest, &name, Some(KEY));
            made.push(name);
        }
        let other = backup_name("Notes", "abcdef00", Local.with_ymd_and_hms(2026, 1, 1, 9, 0, 0).unwrap());
        for keep in [other.as_str(), "mine.zip", "Notes.zip"] {
            std::fs::write(f.dest.join(keep), "z").unwrap();
        }
        assert_eq!(rotate(&f.dest, KEY, 10, &made[11]).unwrap(), 2);
        let left = names(&f.dest);
        assert!(!left.contains(&made[0]) && !left.contains(&made[1]));
        assert!(made[2..].iter().all(|m| left.contains(m)));
        assert!(left.contains(&other) && left.contains(&"mine.zip".to_owned()) && left.contains(&"Notes.zip".to_owned()));
    }

    #[test]
    fn rotate_never_deletes_a_file_it_cannot_prove_is_this_spaces_backup() {
        let f = fixture(&[]);
        let at = |m, d| Local.with_ymd_and_hms(2026, m, d, 9, 0, 0).unwrap();
        let mine: Vec<String> = (1..=11).map(|d| backup_name("Notes", KEY, at(11, d))).collect();
        for name in &mine {
            fake_backup(&f.dest, name, Some(KEY));
        }
        // Older than all of mine, so name-only rotation would delete them first.
        let users = backup_name("Taxes", KEY, at(1, 1));
        std::fs::write(f.dest.join(&users), "the user's own file").unwrap();
        let twin = backup_name("Notes", TWIN, at(1, 2));
        fake_backup(&f.dest, &twin, Some(TWIN));
        let keyless = backup_name("Notes", KEY, at(1, 3));
        fake_backup(&f.dest, &keyless, None);
        assert_eq!(rotate(&f.dest, KEY, 10, &mine[10]).unwrap(), 1);
        let left = names(&f.dest);
        assert!(!left.contains(&mine[0]));
        for kept in [&users, &twin, &keyless] {
            assert!(left.contains(kept), "{kept}");
        }
        assert_eq!(left.len(), 13);
    }

    #[test]
    fn rotate_deletes_only_the_file_it_checked_when_one_is_replaced_meanwhile() {
        let f = fixture(&[]);
        let mine: Vec<String> = (1..=11).map(|d| backup_name("Notes", KEY, Local.with_ymd_and_hms(2026, 11, d, 9, 0, 0).unwrap())).collect();
        for name in &mine {
            fake_backup(&f.dest, name, Some(KEY));
        }
        // After the count, a sync client puts the user's own file where the oldest backup was.
        let oldest = mine[0].clone();
        BEFORE_DELETE.with(|h| *h.borrow_mut() = Some(Box::new(move |dest: &Path| std::fs::write(dest.join(&oldest), "the user's file").unwrap())));
        let removed = rotate(&f.dest, KEY, 10, &mine[10]);
        BEFORE_DELETE.with(|h| *h.borrow_mut() = None);
        assert_eq!(removed.unwrap(), 0);
        assert_eq!(std::fs::read(f.dest.join(&mine[0])).unwrap(), b"the user's file");
        assert_eq!(names(&f.dest), mine);
    }

    #[test]
    fn a_file_put_back_never_replaces_one_made_meanwhile() {
        let f = fixture(&[]);
        let hidden = f.dest.join(".x.rotating");
        std::fs::write(&hidden, "checked").unwrap();
        std::fs::write(f.dest.join("a (abc123).zip"), "new").unwrap();
        put_back(&hidden, &f.dest, "a (abc123).zip").unwrap();
        assert_eq!(names(&f.dest), ["a (abc123) (1).zip", "a (abc123).zip"]);
        assert_eq!(std::fs::read(f.dest.join("a (abc123) (1).zip")).unwrap(), b"checked");
        assert_eq!(std::fs::read(f.dest.join("a (abc123).zip")).unwrap(), b"new");
    }

    #[test]
    fn a_backup_left_under_its_hidden_name_is_put_back_and_counted() {
        let f = fixture(&[]);
        let mine: Vec<String> = (1..=11).map(|d| backup_name("Notes", KEY, Local.with_ymd_and_hms(2026, 11, d, 9, 0, 0).unwrap())).collect();
        for name in &mine[1..] {
            fake_backup(&f.dest, name, Some(KEY));
        }
        // A run stopped after hiding the oldest; another Space's hidden file is not this Space's to put back.
        let hidden = format!(".{}.{KEY}.1-2.rotating", mine[0]);
        fake_backup(&f.dest, &hidden, Some(KEY));
        let twin = format!(".{}.{TWIN}.1-2.rotating", backup_name("Notes", TWIN, Local.with_ymd_and_hms(2026, 1, 1, 9, 0, 0).unwrap()));
        fake_backup(&f.dest, &twin, Some(TWIN));
        assert_eq!(rotate(&f.dest, KEY, 10, &mine[10]).unwrap(), 1);
        let mut left = mine[1..].to_vec();
        left.push(twin);
        left.sort();
        assert_eq!(names(&f.dest), left);
    }

    #[test]
    fn without_hard_links_a_file_put_back_stays_hidden_and_never_replaces_one() {
        let f = fixture(&[]);
        let hidden = f.dest.join(".x.rotating");
        std::fs::write(&hidden, "checked").unwrap();
        std::fs::write(f.dest.join("a (abc123).zip"), "new").unwrap();
        NO_HARD_LINKS.with(|n| n.set(true));
        let result = put_back(&hidden, &f.dest, "a (abc123).zip");
        NO_HARD_LINKS.with(|n| n.set(false));
        result.unwrap();
        assert_eq!(names(&f.dest), [".x.rotating", "a (abc123).zip"]);
        assert_eq!(std::fs::read(f.dest.join("a (abc123).zip")).unwrap(), b"new");
    }

    #[test]
    fn rotation_reads_only_a_first_stored_manifest_and_never_the_central_directory() {
        let f = fixture(&[]);
        let at = |d| Local.with_ymd_and_hms(2026, 11, d, 9, 0, 0).unwrap();
        let mine: Vec<String> = (2..=11).map(|d| backup_name("Notes", KEY, at(d))).collect();
        for name in &mine {
            fake_backup(&f.dest, name, Some(KEY));
        }
        // This Space's key, but the manifest is last and deflated: reading it needs the central directory. Left alone.
        let last = backup_name("Notes", KEY, at(1));
        let mut zip = ZipWriter::new(File::create(f.dest.join(&last)).unwrap());
        zip.start_file("a.md", FullFileOptions::default()).unwrap();
        zip.write_all(b"x").unwrap();
        zip.start_file(MANIFEST, FullFileOptions::default()).unwrap();
        zip.write_all(json!({ "format": 1, "key": KEY }).to_string().as_bytes()).unwrap();
        zip.finish().unwrap();
        assert_eq!(manifest_key(&f.dest.join(&last)), None);
        // A manifest first, then a central directory that cannot be parsed: the key is read all the same.
        let cut = f.dest.join(&mine[0]);
        let bytes = std::fs::read(&cut).unwrap();
        let mut junk = bytes[..bytes.len() - 22].to_vec();
        junk.extend(std::iter::repeat_n(0xffu8, 1 << 20));
        std::fs::write(&cut, junk).unwrap();
        assert!(ZipArchive::new(File::open(&cut).unwrap()).is_err());
        assert_eq!(manifest_key(&cut).as_deref(), Some(KEY));
        let just = backup_name("Notes", KEY, at(12));
        fake_backup(&f.dest, &just, Some(KEY));
        assert_eq!(rotate(&f.dest, KEY, 10, &just).unwrap(), 1);
        let left = names(&f.dest);
        assert!(left.contains(&last) && !left.contains(&mine[0]));
    }

    #[test]
    fn a_backup_carries_the_full_key_and_its_part_name_too() {
        let f = fixture(&[("a.md", b"x")]);
        let written = run(&f, now()).unwrap();
        assert_eq!(manifest_key(&f.dest.join(&written.file)).as_deref(), Some(KEY));
        assert!(is_our_part(&part_name(&written.file, KEY), KEY));
    }

    #[test]
    fn rotate_never_deletes_the_one_just_made() {
        let f = fixture(&[]);
        let old = backup_name("Notes", KEY, Local.with_ymd_and_hms(2020, 1, 1, 9, 0, 0).unwrap());
        let newer: Vec<String> = (1..=10).map(|d| backup_name("Notes", KEY, Local.with_ymd_and_hms(2026, 11, d, 9, 0, 0).unwrap())).collect();
        for name in newer.iter().chain([&old]) {
            fake_backup(&f.dest, name, Some(KEY));
        }
        // A clock set back: the one just made has the oldest name, and stays.
        rotate(&f.dest, KEY, 10, &old).unwrap();
        let left = names(&f.dest);
        assert!(left.contains(&old));
        assert_eq!(left.len(), 10);
    }

    #[test]
    fn stray_part_files_of_this_space_older_than_a_day_are_removed() {
        let f = fixture(&[]);
        let part = part_name(&backup_name("Notes", KEY, now()), KEY);
        let fresh = part_name(&backup_name("Notes", KEY, Local.with_ymd_and_hms(2026, 12, 1, 10, 0, 0).unwrap()), KEY);
        let theirs = part_name(&backup_name("Notes", TWIN, now()), TWIN);
        // A user's file named like an unfinished backup of this Space, without the full key.
        let users = format!("{}.part", backup_name("Notes", KEY, now()));
        for name in [&part, &fresh, &theirs, &users] {
            std::fs::write(f.dest.join(name), "z").unwrap();
        }
        let old = std::time::SystemTime::now() - std::time::Duration::from_secs(3 * 24 * 3600);
        for name in [&part, &theirs, &users] {
            File::options().write(true).open(f.dest.join(name)).unwrap().set_modified(old).unwrap();
        }
        rotate(&f.dest, KEY, 10, "none").unwrap();
        assert_eq!(names(&f.dest), {
            let mut v = vec![fresh, theirs, users];
            v.sort();
            v
        });
    }
}
