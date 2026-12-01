//! One Space's history database (spec §1.1): pages, versions, and the text of each version stored once by its SHA-256,
//! deflated. Times are milliseconds passed in by the caller, so tests set the clock.
use super::{GROUP_IDLE_MS, GROUP_LONG_MS, MAX_PAGE_BYTES};
use crate::error::{HostError, HostResult};
use crate::sql::sql_error;
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::io::{Read, Write};
use std::path::Path;
use std::time::Duration;

/// Who wrote a version (spec §1.3). The JSON is the wire form (`Writer` in ipc.ts) and the stored form.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum Writer {
    You,
    App { app: String, via: Via },
    Import,
    Transfer,
    Restore { from: i64, at: i64 },
    Outside { closed: bool },
    First,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Via {
    Memory,
    Proposal,
    Assistant,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VersionSummary {
    pub id: i64,
    pub path: String,
    pub started: i64,
    pub saved: i64,
    pub size: u64,
    pub hash: String,
    pub by: Writer,
}

const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thoth_id TEXT,
  path TEXT NOT NULL,
  deleted_at INTEGER,
  deleted_by TEXT,
  size INTEGER, mtime INTEGER, hash TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS pages_live ON pages(path) WHERE deleted_at IS NULL;
CREATE INDEX IF NOT EXISTS pages_id ON pages(thoth_id) WHERE thoth_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS blobs (hash TEXT PRIMARY KEY, size INTEGER NOT NULL, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page INTEGER NOT NULL REFERENCES pages(id),
  hash TEXT NOT NULL REFERENCES blobs(hash),
  path TEXT NOT NULL,
  started INTEGER NOT NULL,
  saved INTEGER NOT NULL,
  writer TEXT NOT NULL,
  sealed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS versions_page ON versions(page, saved DESC);
";

pub struct Store {
    pub(super) conn: Connection,
}

/// The newest version of a page, as grouping needs it.
struct Newest {
    id: i64,
    hash: String,
    started: i64,
    saved: i64,
    writer: String,
    sealed: bool,
}

impl Store {
    /// Opens (or makes, as format 1) the database at `path`. A link at the file is refused (`NOFOLLOW`).
    pub fn open(path: &Path, now: i64) -> HostResult<Store> {
        let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE | OpenFlags::SQLITE_OPEN_NO_MUTEX | OpenFlags::SQLITE_OPEN_NOFOLLOW;
        let conn = Connection::open_with_flags(path, flags).map_err(sql_error)?;
        conn.busy_timeout(Duration::from_secs(5)).map_err(sql_error)?;
        // auto_vacuum takes effect only before the first table exists, so set it first.
        conn.execute_batch("PRAGMA auto_vacuum = INCREMENTAL; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;").map_err(sql_error)?;
        conn.execute_batch(SCHEMA).map_err(sql_error)?;
        conn.execute("INSERT OR IGNORE INTO meta (key, value) VALUES ('format', '1'), ('created', ?1)", [now.to_string()]).map_err(sql_error)?;
        Ok(Store { conn })
    }

    /// Records `bytes` as the newest text of the page at `path`, by `by`. Grouped into the newest version when the same
    /// writer saved it a moment ago (spec §1.2). None: the text is the newest already, or the file is too large.
    pub fn record(&self, path: &str, bytes: &[u8], by: &Writer, now: i64) -> HostResult<Option<i64>> {
        let hash = digest(bytes);
        let tx = self.conn.unchecked_transaction().map_err(sql_error)?;
        let page = self.live_or_new(path)?;
        tx.execute("UPDATE pages SET size = ?1, hash = ?2 WHERE id = ?3", params![bytes.len() as i64, hash, page]).map_err(sql_error)?;
        if bytes.len() > MAX_PAGE_BYTES {
            tx.commit().map_err(sql_error)?;
            return Ok(None);
        }
        let newest = self.newest(page)?;
        if newest.as_ref().is_some_and(|n| n.hash == hash) {
            tx.commit().map_err(sql_error)?;
            return Ok(None);
        }
        self.put_blob(&hash, bytes)?;
        let writer = serde_json::to_string(by).map_err(|e| HostError::internal(e.to_string()))?;
        let restore = matches!(by, Writer::Restore { .. });
        if let Some(n) = newest.filter(|n| !restore && !n.sealed && n.writer == writer && now - n.saved < GROUP_IDLE_MS && now - n.started < GROUP_LONG_MS) {
            tx.execute("UPDATE versions SET hash = ?1, saved = ?2, path = ?3 WHERE id = ?4", params![hash, now, path, n.id]).map_err(sql_error)?;
            tx.commit().map_err(sql_error)?;
            return Ok(Some(n.id));
        }
        let id = self.insert(page, &hash, path, now, &writer, restore)?;
        tx.commit().map_err(sql_error)?;
        Ok(Some(id))
    }

    /// Keeps the text a page had before a write, read for the compare-and-swap, when it is not the page's newest version
    /// (it changed outside Thoth since, or Thoth never saw it). Sealed, so the write after it is a version of its own.
    pub fn record_before(&self, path: &str, bytes: &[u8], now: i64) -> HostResult<()> {
        if bytes.len() > MAX_PAGE_BYTES {
            return Ok(());
        }
        let hash = digest(bytes);
        let tx = self.conn.unchecked_transaction().map_err(sql_error)?;
        let page = self.live_or_new(path)?;
        let newest = self.newest(page)?;
        if newest.as_ref().is_some_and(|n| n.hash == hash) {
            return Ok(());
        }
        // Text that was never seen is the first; text that differs from a known newest was changed outside Thoth.
        let by = if newest.is_some() { Writer::Outside { closed: false } } else { Writer::First };
        self.put_blob(&hash, bytes)?;
        let writer = serde_json::to_string(&by).map_err(|e| HostError::internal(e.to_string()))?;
        self.insert(page, &hash, path, now, &writer, true)?;
        tx.commit().map_err(sql_error)
    }

    /// The live page at `path`: its id, whether it is too large to version, and its versions newest first.
    pub fn list(&self, path: &str) -> HostResult<(Option<i64>, bool, Vec<VersionSummary>)> {
        let Some((page, size)) = self
            .conn
            .query_row("SELECT id, size FROM pages WHERE path = ?1 AND deleted_at IS NULL", [path], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, Option<i64>>(1)?)))
            .optional()
            .map_err(sql_error)?
        else {
            return Ok((None, false, Vec::new()));
        };
        let too_large = size.is_some_and(|s| s as usize > MAX_PAGE_BYTES);
        Ok((Some(page), too_large, self.versions(page)?))
    }

    /// The versions of page `page`, newest first.
    pub fn versions(&self, page: i64) -> HostResult<Vec<VersionSummary>> {
        let mut stmt = self
            .conn
            .prepare_cached("SELECT v.id, v.path, v.started, v.saved, b.size, v.hash, v.writer FROM versions v JOIN blobs b ON b.hash = v.hash WHERE v.page = ?1 ORDER BY v.saved DESC, v.id DESC")
            .map_err(sql_error)?;
        let rows = stmt
            .query_map([page], |r| {
                Ok(VersionSummary {
                    id: r.get(0)?,
                    path: r.get(1)?,
                    started: r.get(2)?,
                    saved: r.get(3)?,
                    size: r.get::<_, i64>(4)? as u64,
                    hash: r.get(5)?,
                    by: parse_writer(&r.get::<_, String>(6)?),
                })
            })
            .map_err(sql_error)?;
        rows.collect::<Result<_, _>>().map_err(sql_error)
    }

    /// The exact bytes of one version.
    pub fn read(&self, version: i64) -> HostResult<Vec<u8>> {
        let data: Vec<u8> = self
            .conn
            .query_row("SELECT b.data FROM versions v JOIN blobs b ON b.hash = v.hash WHERE v.id = ?1", [version], |r| r.get(0))
            .optional()
            .map_err(sql_error)?
            .ok_or_else(|| HostError::new("ENOENT", "There is no such version"))?;
        let mut out = Vec::new();
        flate2::read::DeflateDecoder::new(&data[..]).read_to_end(&mut out).map_err(|e| HostError::io(&e, "inflate", "history"))?;
        Ok(out)
    }

    fn live_or_new(&self, path: &str) -> HostResult<i64> {
        let live = self.conn.query_row("SELECT id FROM pages WHERE path = ?1 AND deleted_at IS NULL", [path], |r| r.get(0)).optional().map_err(sql_error)?;
        if let Some(id) = live {
            return Ok(id);
        }
        self.conn.execute("INSERT INTO pages (path) VALUES (?1)", [path]).map_err(sql_error)?;
        Ok(self.conn.last_insert_rowid())
    }

    fn newest(&self, page: i64) -> HostResult<Option<Newest>> {
        self.conn
            .query_row("SELECT id, hash, started, saved, writer, sealed FROM versions WHERE page = ?1 ORDER BY saved DESC, id DESC LIMIT 1", [page], |r| {
                Ok(Newest { id: r.get(0)?, hash: r.get(1)?, started: r.get(2)?, saved: r.get(3)?, writer: r.get(4)?, sealed: r.get::<_, i64>(5)? != 0 })
            })
            .optional()
            .map_err(sql_error)
    }

    fn put_blob(&self, hash: &str, bytes: &[u8]) -> HostResult<()> {
        let known: bool = self.conn.query_row("SELECT EXISTS (SELECT 1 FROM blobs WHERE hash = ?1)", [hash], |r| r.get(0)).map_err(sql_error)?;
        if known {
            return Ok(());
        }
        let mut deflate = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
        let data = deflate.write_all(bytes).and_then(|()| deflate.finish()).map_err(|e| HostError::io(&e, "deflate", "history"))?;
        self.conn.execute("INSERT INTO blobs (hash, size, data) VALUES (?1, ?2, ?3)", params![hash, bytes.len() as i64, data]).map_err(sql_error)?;
        Ok(())
    }

    /// A new newest version of `page`; the one before it is sealed (it is no longer the one saves group into).
    fn insert(&self, page: i64, hash: &str, path: &str, now: i64, writer: &str, sealed: bool) -> HostResult<i64> {
        self.conn.execute("UPDATE versions SET sealed = 1 WHERE page = ?1 AND sealed = 0", [page]).map_err(sql_error)?;
        self.conn
            .execute(
                "INSERT INTO versions (page, hash, path, started, saved, writer, sealed) VALUES (?1, ?2, ?3, ?4, ?4, ?5, ?6)",
                params![page, hash, path, now, writer, i64::from(sealed)],
            )
            .map_err(sql_error)?;
        Ok(self.conn.last_insert_rowid())
    }
}

/// A stored writer; one this version cannot read shows as "You" rather than failing the list.
pub(super) fn parse_writer(text: &str) -> Writer {
    serde_json::from_str(text).unwrap_or(Writer::You)
}

/// The SHA-256 of `bytes` as lowercase hex, the hash compare-and-swap uses.
pub fn digest(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

#[cfg(test)]
pub(super) mod tests {
    use super::*;

    pub const MIN: i64 = 60_000;
    pub const T0: i64 = 1_800_000_000_000;

    pub fn store() -> (tempfile::TempDir, Store) {
        let dir = tempfile::tempdir().unwrap();
        // NOFOLLOW refuses a link anywhere on the way (macOS's /var is one).
        let store = Store::open(&dir.path().canonicalize().unwrap().join("history.sqlite"), T0).unwrap();
        (dir, store)
    }

    fn count(store: &Store, path: &str) -> usize {
        store.list(path).unwrap().2.len()
    }

    fn app(name: &str) -> Writer {
        Writer::App { app: name.into(), via: Via::Proposal }
    }

    #[test]
    fn records_a_first_version() {
        let (_d, s) = store();
        let id = s.record("a.md", b"one", &Writer::You, T0).unwrap();
        let (page, too_large, versions) = s.list("a.md").unwrap();
        assert!(page.is_some() && !too_large);
        assert_eq!(versions.len(), 1);
        assert_eq!(Some(versions[0].id), id);
        assert_eq!(versions[0].by, Writer::You);
        assert_eq!(versions[0].size, 3);
        assert_eq!(versions[0].hash, digest(b"one"));
        assert_eq!(s.list("b.md").unwrap(), (None, false, vec![]));
    }

    #[test]
    fn same_bytes_twice_is_one_version() {
        let (_d, s) = store();
        s.record("a.md", b"one", &Writer::You, T0).unwrap();
        assert_eq!(s.record("a.md", b"one", &app("Codex"), T0 + 20 * MIN).unwrap(), None);
        assert_eq!(count(&s, "a.md"), 1);
    }

    #[test]
    fn two_pages_with_the_same_text_share_one_blob() {
        let (_d, s) = store();
        s.record("a.md", b"same", &Writer::You, T0).unwrap();
        s.record("b.md", b"same", &Writer::You, T0).unwrap();
        let blobs: i64 = s.conn.query_row("SELECT COUNT(*) FROM blobs", [], |r| r.get(0)).unwrap();
        assert_eq!(blobs, 1);
    }

    #[test]
    fn a_save_within_5_minutes_by_the_same_writer_updates_the_newest() {
        let (_d, s) = store();
        let first = s.record("a.md", b"1", &Writer::You, T0).unwrap();
        let t1 = T0 + 5 * MIN - 1_000;
        assert_eq!(s.record("a.md", b"2", &Writer::You, t1).unwrap(), first);
        assert_eq!(count(&s, "a.md"), 1);
        let v = &s.list("a.md").unwrap().2[0];
        assert_eq!((v.started, v.saved, v.hash.clone()), (T0, t1, digest(b"2")));
        assert_ne!(s.record("a.md", b"3", &Writer::You, t1 + 5 * MIN + 1_000).unwrap(), first);
        assert_eq!(count(&s, "a.md"), 2);
    }

    #[test]
    fn a_burst_longer_than_15_minutes_starts_a_new_version() {
        let (_d, s) = store();
        for (i, minute) in [0, 4, 8, 12].iter().enumerate() {
            s.record("a.md", i.to_string().as_bytes(), &Writer::You, T0 + minute * MIN).unwrap();
        }
        assert_eq!(count(&s, "a.md"), 1);
        s.record("a.md", b"x", &Writer::You, T0 + 15 * MIN).unwrap();
        assert_eq!(count(&s, "a.md"), 2);
    }

    #[test]
    fn another_writer_seals_the_version() {
        let (_d, s) = store();
        s.record("a.md", b"1", &Writer::You, T0).unwrap();
        s.record("a.md", b"2", &app("Codex"), T0 + MIN).unwrap();
        s.record("a.md", b"3", &Writer::You, T0 + 2 * MIN).unwrap();
        let versions = s.list("a.md").unwrap().2;
        assert_eq!(versions.iter().map(|v| v.by.clone()).collect::<Vec<_>>(), vec![Writer::You, app("Codex"), Writer::You]);
        // Two apps are two writers.
        s.record("b.md", b"1", &app("Codex"), T0).unwrap();
        s.record("b.md", b"2", &app("Claude"), T0 + MIN).unwrap();
        assert_eq!(count(&s, "b.md"), 2);
    }

    #[test]
    fn restore_seals_before_and_after() {
        let (_d, s) = store();
        let first = s.record("a.md", b"1", &Writer::You, T0).unwrap().unwrap();
        s.record("a.md", b"2", &Writer::You, T0 + 6 * MIN).unwrap();
        let restore = Writer::Restore { from: first, at: T0 };
        s.record("a.md", b"1", &restore, T0 + 7 * MIN).unwrap();
        s.record("a.md", b"1b", &Writer::You, T0 + 7 * MIN + 1_000).unwrap();
        let versions = s.list("a.md").unwrap().2;
        assert_eq!(versions.len(), 4);
        assert_eq!(versions[1].by, restore);
    }

    #[test]
    fn record_before_keeps_text_thoth_never_saw() {
        let (_d, s) = store();
        s.record_before("a.md", b"made elsewhere", T0).unwrap();
        s.record("a.md", b"edited", &Writer::You, T0 + 1_000).unwrap();
        let versions = s.list("a.md").unwrap().2;
        assert_eq!(versions.len(), 2);
        assert_eq!(versions[1].by, Writer::First);
        assert_eq!(s.read(versions[1].id).unwrap(), b"made elsewhere");
        // Already the newest: nothing new.
        s.record_before("a.md", b"edited", T0 + 2_000).unwrap();
        assert_eq!(count(&s, "a.md"), 2);
        // Changed outside since: kept as that, and the next save is a version of its own.
        s.record_before("a.md", b"synced in", T0 + 3_000).unwrap();
        s.record("a.md", b"edited again", &Writer::You, T0 + 4_000).unwrap();
        let versions = s.list("a.md").unwrap().2;
        assert_eq!(versions.len(), 4);
        assert_eq!(versions[1].by, Writer::Outside { closed: false });
    }

    #[test]
    fn a_file_over_2_mib_is_not_versioned() {
        let (_d, s) = store();
        let big = vec![b'x'; MAX_PAGE_BYTES + 1];
        assert_eq!(s.record("big.md", &big, &Writer::You, T0).unwrap(), None);
        let (page, too_large, versions) = s.list("big.md").unwrap();
        assert!(page.is_some() && too_large && versions.is_empty());
        s.record_before("big.md", &big, T0).unwrap();
        assert_eq!(count(&s, "big.md"), 0);
    }

    #[test]
    fn read_returns_the_exact_bytes() {
        let (_d, s) = store();
        let bytes: Vec<u8> = (0..=255u8).cycle().take(10_000).collect();
        let id = s.record("a.md", &bytes, &Writer::You, T0).unwrap().unwrap();
        assert_eq!(s.read(id).unwrap(), bytes);
        assert_eq!(s.read(id + 100).unwrap_err().code, "ENOENT");
    }

    #[test]
    fn writer_json_round_trips() {
        let cases = [
            (Writer::You, r#"{"kind":"you"}"#),
            (app("Codex"), r#"{"kind":"app","app":"Codex","via":"proposal"}"#),
            (Writer::Import, r#"{"kind":"import"}"#),
            (Writer::Transfer, r#"{"kind":"transfer"}"#),
            (Writer::Restore { from: 3, at: 9 }, r#"{"kind":"restore","from":3,"at":9}"#),
            (Writer::Outside { closed: true }, r#"{"kind":"outside","closed":true}"#),
            (Writer::First, r#"{"kind":"first"}"#),
        ];
        for (writer, json) in cases {
            assert_eq!(serde_json::to_string(&writer).unwrap(), json);
            assert_eq!(serde_json::from_str::<Writer>(json).unwrap(), writer);
        }
        assert_eq!(parse_writer("nonsense"), Writer::You);
    }
}
