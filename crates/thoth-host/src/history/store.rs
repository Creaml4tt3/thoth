//! One Space's history database (spec §1.1): pages, versions, and the text of each version stored once by its SHA-256,
//! deflated. Times are milliseconds passed in by the caller, so tests set the clock.
use super::{GROUP_IDLE_MS, GROUP_LONG_MS, MAX_PAGE_BYTES, REVIVE_MS};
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
    App {
        app: String,
        via: Via,
    },
    Import,
    Transfer,
    /// `undo`: the Undo of a Bring back or Go back. Missing in rows written before it existed, and an older app ignores it.
    Restore {
        from: i64,
        at: i64,
        #[serde(default, skip_serializing_if = "is_false")]
        undo: bool,
    },
    Outside {
        closed: bool,
    },
    First,
    /// Your edits since a Bring back or Go back, kept by its Undo ("You, before Undo"). Only the host writes it; an older
    /// app reads it as `You` (`parse_writer`).
    #[serde(rename = "beforeUndo")]
    BeforeUndo,
}

fn is_false(value: &bool) -> bool {
    !*value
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

/// A deleted page that still has versions (the Deleted pages list).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeletedPage {
    pub page: i64,
    pub path: String,
    pub deleted_at: i64,
    pub deleted_by: Option<Writer>,
    pub versions: u64,
    pub newest: i64,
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
CREATE INDEX IF NOT EXISTS versions_hash ON versions(hash);
";

/// A page's size and mtime as the host last saw them on disk.
pub type Seen = (Option<i64>, Option<i64>);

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
        let conn = Connection::open_with_flags(path, flags).map_err(open_error)?;
        conn.busy_timeout(Duration::from_secs(5)).map_err(open_error)?;
        // auto_vacuum takes effect only before the first table exists, so set it first. synchronous = NORMAL: a power cut
        // may lose the last versions, never the database, and a save does not wait for a disk flush.
        conn.execute_batch("PRAGMA auto_vacuum = INCREMENTAL; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON;")
            .map_err(open_error)?;
        let check: String = conn.query_row("PRAGMA quick_check", [], |r| r.get(0)).map_err(open_error)?;
        if check != "ok" {
            return Err(HostError::new("CORRUPT", "The page history database is damaged"));
        }
        conn.execute_batch(SCHEMA).map_err(open_error)?;
        conn.execute("INSERT OR IGNORE INTO meta (key, value) VALUES ('format', '1'), ('created', ?1)", [now.to_string()]).map_err(sql_error)?;
        Ok(Store { conn })
    }

    pub fn meta(&self, key: &str) -> HostResult<Option<String>> {
        self.conn.query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0)).optional().map_err(sql_error)
    }

    pub fn set_meta(&self, key: &str, value: &str) -> HostResult<()> {
        self.conn.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?1, ?2)", [key, value]).map(drop).map_err(sql_error)
    }

    /// Records `bytes` as the newest text of the page at `path`, by `by`. Grouped into the newest version when the same
    /// writer saved it a moment ago (spec §1.2). None: the text is the newest already, or the file is too large.
    pub fn record(&self, path: &str, bytes: &[u8], by: &Writer, now: i64) -> HostResult<Option<i64>> {
        let hash = digest(bytes);
        let tx = self.conn.unchecked_transaction().map_err(sql_error)?;
        let page = self.page_for(path, bytes, by, now)?;
        tx.execute("UPDATE pages SET size = ?1, hash = ?2 WHERE id = ?3", params![bytes.len() as i64, hash, page]).map_err(sql_error)?;
        if bytes.len() > MAX_PAGE_BYTES {
            tx.commit().map_err(sql_error)?;
            return Ok(None);
        }
        let newest = self.newest(page)?;
        // Bring back and Go back mark a boundary even when their text is already current.
        if !matches!(by, Writer::Restore { undo: false, .. }) && newest.as_ref().is_some_and(|n| n.hash == hash) {
            tx.commit().map_err(sql_error)?;
            return Ok(None);
        }
        self.put_blob(&hash, bytes)?;
        let writer = serde_json::to_string(by).map_err(|e| HostError::internal(e.to_string()))?;
        let restore = matches!(by, Writer::Restore { .. });
        if let Writer::Restore { from, undo: true, .. } = by {
            self.label_before_undo(page, *from)?;
        }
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
        let page = self.page_for(path, bytes, &Writer::First, now)?;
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

    /// The page a write at `path` belongs to (spec §1.4): the live page there; else a deleted page with the same
    /// `thoth_id`, brought back at `path` when Thoth deleted it (from the system Trash, or Bring back) or it went missing
    /// outside Thoth a moment ago (a move); else a new page.
    fn page_for(&self, path: &str, bytes: &[u8], by: &Writer, now: i64) -> HostResult<i64> {
        let live = self.conn.query_row("SELECT id FROM pages WHERE path = ?1 AND deleted_at IS NULL", [path], |r| r.get(0)).optional().map_err(sql_error)?;
        if let Some(id) = live {
            return Ok(id);
        }
        let thoth_id = thoth_id_of(bytes);
        // The same text at the same path a moment after it went: put back (an undone delete, recovery), not a new page.
        let hash = digest(bytes);
        let put_back = self
            .conn
            .query_row(
                "SELECT p.id FROM pages p JOIN versions v ON v.page = p.id WHERE p.path = ?1 AND p.deleted_at > ?2 AND v.hash = ?3 ORDER BY p.deleted_at DESC LIMIT 1",
                params![path, now - REVIVE_MS, hash],
                |r| r.get::<_, i64>(0),
            )
            .optional()
            .map_err(sql_error)?;
        if let Some(id) = put_back {
            self.conn.execute("UPDATE pages SET deleted_at = NULL, deleted_by = NULL WHERE id = ?1", [id]).map_err(sql_error)?;
            return Ok(id);
        }
        // Bring back names the version it restores: that version's page, when it is deleted and this is its text.
        if let Writer::Restore { from, .. } = by {
            let page = self
                .conn
                .query_row(
                    "SELECT p.id FROM versions v JOIN pages p ON p.id = v.page WHERE v.id = ?1 AND v.hash = ?2 AND p.deleted_at IS NOT NULL",
                    params![from, hash],
                    |r| r.get::<_, i64>(0),
                )
                .optional()
                .map_err(sql_error)?;
            if let Some(id) = page {
                self.revive(id, path)?;
                return Ok(id);
            }
        }
        if let Some(thoth_id) = &thoth_id {
            let mut stmt = self
                .conn
                .prepare_cached("SELECT id, deleted_at, deleted_by FROM pages WHERE thoth_id = ?1 AND deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC")
                .map_err(sql_error)?;
            let rows = stmt
                .query_map([thoth_id], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?, r.get::<_, Option<String>>(2)?)))
                .map_err(sql_error)?
                .collect::<Result<Vec<_>, _>>()
                .map_err(sql_error)?;
            let revivable: Vec<i64> = rows
                .into_iter()
                .filter(|(_, at, deleted_by)| {
                    let outside = deleted_by.as_deref().map(parse_writer).is_some_and(|w| matches!(w, Writer::Outside { .. }));
                    !outside || now - at < REVIVE_MS || matches!(by, Writer::Restore { .. })
                })
                .map(|(id, _, _)| id)
                .collect();
            if let Some(id) = self.continues(bytes, &revivable)? {
                self.revive(id, path)?;
                return Ok(id);
            }
        }
        self.conn.execute("INSERT INTO pages (path, thoth_id) VALUES (?1, ?2)", params![path, thoth_id]).map_err(sql_error)?;
        Ok(self.conn.last_insert_rowid())
    }

    fn revive(&self, page: i64, path: &str) -> HostResult<()> {
        self.conn.execute("UPDATE pages SET path = ?1, deleted_at = NULL, deleted_by = NULL WHERE id = ?2", params![path, page]).map(drop).map_err(sql_error)
    }

    /// What the host last saw on disk for the page at `path` (made when there is none yet, as for a file too large to
    /// version), so the next sweep reads only files that changed.
    pub fn seen(&self, path: &str, size: u64, mtime: i64) -> HostResult<()> {
        let updated = self
            .conn
            .execute("UPDATE pages SET size = ?2, mtime = ?3 WHERE path = ?1 AND deleted_at IS NULL", params![path, size as i64, mtime])
            .map_err(sql_error)?;
        if updated == 0 {
            self.conn.execute("INSERT INTO pages (path, size, mtime) VALUES (?1, ?2, ?3)", params![path, size as i64, mtime]).map_err(sql_error)?;
        }
        Ok(())
    }

    /// Every live page's path with the size and mtime last seen.
    pub fn live_stats(&self) -> HostResult<std::collections::HashMap<String, Seen>> {
        let mut stmt = self.conn.prepare("SELECT path, size, mtime FROM pages WHERE deleted_at IS NULL").map_err(sql_error)?;
        let rows = stmt.query_map([], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?)))).map_err(sql_error)?;
        rows.collect::<Result<_, _>>().map_err(sql_error)
    }

    /// The numbers Settings shows: compressed bytes, pages with versions, versions; and when the cap last pruned early
    /// and the database was last found damaged.
    pub fn status(&self) -> HostResult<serde_json::Value> {
        let (bytes, pages, versions): (i64, i64, i64) = self
            .conn
            .query_row(
                "SELECT (SELECT COALESCE(SUM(length(data)), 0) FROM blobs), (SELECT COUNT(DISTINCT page) FROM versions), (SELECT COUNT(*) FROM versions)",
                [],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .map_err(sql_error)?;
        let at = |key: &str| -> HostResult<Option<i64>> { Ok(self.meta(key)?.and_then(|v| v.parse().ok())) };
        Ok(serde_json::json!({ "bytes": bytes, "pages": pages, "versions": versions, "capped": at("capped")?.is_some(), "brokenAt": at("broken")? }))
    }

    /// "Delete page history…": every version and its text, and every deleted page, gone from the file. What the host saw
    /// on disk stays, so the next sweep does not take every page for a change; the baseline is not repeated.
    pub fn clear(&self) -> HostResult<()> {
        self.conn
            .execute_batch(
                "BEGIN; DELETE FROM versions; DELETE FROM blobs; DELETE FROM pages WHERE deleted_at IS NOT NULL; DELETE FROM meta WHERE key IN ('capped', 'broken'); COMMIT;
                 VACUUM; PRAGMA wal_checkpoint(TRUNCATE);",
            )
            .map_err(sql_error)
    }

    /// Which of `candidates` (pages the file `bytes` could be, by where it appeared) it continues (spec §1.4); none
    /// means a new page. Its `thoth_id` is proof only when exactly one page row ever had it. Otherwise only its text is:
    /// the one row of any state (live, missing or deleted) whose last version is that exact text, when it is a candidate;
    /// a second row with the text (a live copy on disk among them) proves nothing.
    pub fn continues(&self, bytes: &[u8], candidates: &[i64]) -> HostResult<Option<i64>> {
        if candidates.is_empty() {
            return Ok(None);
        }
        let first_two = |sql: &str, key: &str| -> HostResult<Vec<i64>> {
            let mut stmt = self.conn.prepare_cached(sql).map_err(sql_error)?;
            let rows = stmt.query_map([key], |r| r.get(0)).map_err(sql_error)?;
            rows.collect::<Result<_, _>>().map_err(sql_error)
        };
        if let Some(id) = thoth_id_of(bytes)
            && let [only] = first_two("SELECT id FROM pages WHERE thoth_id = ?1 LIMIT 2", &id)?[..]
        {
            return Ok(candidates.contains(&only).then_some(only));
        }
        // The first condition only narrows the rows cheaply (`versions_hash`); the second is the rule.
        let same = first_two(
            "SELECT p.id FROM pages p WHERE (p.hash = ?1 OR p.id IN (SELECT page FROM versions WHERE hash = ?1))
             AND COALESCE((SELECT v.hash FROM versions v WHERE v.page = p.id ORDER BY v.saved DESC, v.id DESC LIMIT 1), p.hash) = ?1 LIMIT 2",
            &digest(bytes),
        )?;
        Ok(match same[..] {
            [only] if candidates.contains(&only) => Some(only),
            _ => None,
        })
    }

    /// The id of the live page at `path`.
    pub fn live_page(&self, path: &str) -> HostResult<Option<i64>> {
        self.conn.query_row("SELECT id FROM pages WHERE path = ?1 AND deleted_at IS NULL", [path], |r| r.get(0)).optional().map_err(sql_error)
    }

    /// The live pages with this `thoth_id`: each id and path, oldest page first.
    pub fn live_with_thoth_id(&self, thoth_id: &str) -> HostResult<Vec<(i64, String)>> {
        let mut stmt = self.conn.prepare_cached("SELECT id, path FROM pages WHERE thoth_id = ?1 AND deleted_at IS NULL ORDER BY id").map_err(sql_error)?;
        let rows = stmt.query_map([thoth_id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(sql_error)?;
        rows.collect::<Result<_, _>>().map_err(sql_error)
    }

    /// A rename or move inside Thoth: the page at `from`, or every page under the folder `from`, is now at `to`.
    pub fn moved(&self, from: &str, to: &str) -> HostResult<()> {
        let tx = self.conn.unchecked_transaction().map_err(sql_error)?;
        tx.execute("UPDATE pages SET path = ?2 WHERE path = ?1 AND deleted_at IS NULL", params![from, to]).map_err(sql_error)?;
        let prefix = format!("{from}/");
        tx.execute(
            "UPDATE pages SET path = ?3 || substr(path, ?2 + 1) WHERE deleted_at IS NULL AND substr(path, 1, ?2) = ?1",
            params![prefix, prefix.chars().count() as i64, format!("{to}/")],
        )
        .map_err(sql_error)?;
        tx.commit().map_err(sql_error)
    }

    /// The page at `path`, or every page under the folder `path`, was deleted by `by`. Its versions stay.
    pub fn deleted(&self, path: &str, by: &Writer, now: i64) -> HostResult<u64> {
        if let Writer::Restore { from, undo: true, .. } = by
            && let Some(page) = self.live_page(path)?
        {
            self.label_before_undo(page, *from)?;
        }
        let writer = serde_json::to_string(by).map_err(|e| HostError::internal(e.to_string()))?;
        let prefix = format!("{path}/");
        let n = self
            .conn
            .execute(
                "UPDATE pages SET deleted_at = ?4, deleted_by = ?5 WHERE deleted_at IS NULL AND (path = ?1 OR substr(path, 1, ?3) = ?2)",
                params![path, prefix, prefix.chars().count() as i64, now, writer],
            )
            .map_err(sql_error)?;
        Ok(n as u64)
    }

    /// Deleted pages that have versions, the most recently deleted first, at most `limit`.
    pub fn deleted_pages(&self, limit: usize) -> HostResult<Vec<DeletedPage>> {
        let mut stmt = self
            .conn
            .prepare_cached(
                "SELECT p.id, p.path, p.deleted_at, p.deleted_by, COUNT(v.id), MAX(v.saved) FROM pages p JOIN versions v ON v.page = p.id
                 WHERE p.deleted_at IS NOT NULL GROUP BY p.id ORDER BY p.deleted_at DESC, p.id DESC LIMIT ?1",
            )
            .map_err(sql_error)?;
        let rows = stmt
            .query_map([limit as i64], |r| {
                Ok(DeletedPage {
                    page: r.get(0)?,
                    path: r.get(1)?,
                    deleted_at: r.get(2)?,
                    deleted_by: r.get::<_, Option<String>>(3)?.as_deref().map(parse_writer),
                    versions: r.get::<_, i64>(4)? as u64,
                    newest: r.get(5)?,
                })
            })
            .map_err(sql_error)?;
        rows.collect::<Result<_, _>>().map_err(sql_error)
    }

    /// Page `page` (live or deleted): whether it is too large to version, and its versions newest first.
    pub fn list_page(&self, page: i64) -> HostResult<(Option<i64>, bool, Vec<VersionSummary>)> {
        let size = self.conn.query_row("SELECT size FROM pages WHERE id = ?1", [page], |r| r.get::<_, Option<i64>>(0)).optional().map_err(sql_error)?;
        let Some(size) = size else { return Ok((None, false, Vec::new())) };
        Ok((Some(page), size.is_some_and(|s| s as usize > MAX_PAGE_BYTES), self.versions(page)?))
    }

    /// An Undo is about to replace or delete `page`: its newest version, when it is your edits since the Bring back or Go
    /// back it takes back, becomes "You, before Undo", sealed, so the Undo's write is a version of its own after it.
    fn label_before_undo(&self, page: i64, from: i64) -> HostResult<()> {
        let Some(newest) = self.newest(page)? else { return Ok(()) };
        if newest.writer != r#"{"kind":"you"}"# {
            return Ok(());
        }
        // Undo names the version it goes back to. Its Bring back or Go back must be between that version and these
        // edits, and this must be the first Undo since that restore.
        let restore: Option<String> = self
            .conn
            .query_row(
                "SELECT writer FROM versions WHERE page = ?1 AND id > ?2 AND id < ?3
             AND CASE WHEN json_valid(writer) THEN json_extract(writer, '$.kind') END = 'restore'
             ORDER BY id DESC LIMIT 1",
                params![page, from, newest.id],
                |r| r.get(0),
            )
            .optional()
            .map_err(sql_error)?;
        if restore.is_some_and(|writer| matches!(parse_writer(&writer), Writer::Restore { undo: false, .. })) {
            let before = serde_json::to_string(&Writer::BeforeUndo).map_err(|e| HostError::internal(e.to_string()))?;
            self.conn.execute("UPDATE versions SET writer = ?1, sealed = 1 WHERE id = ?2", params![before, newest.id]).map_err(sql_error)?;
        }
        Ok(())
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

/// The `thoth_id` in a page's front matter.
fn thoth_id_of(bytes: &[u8]) -> Option<String> {
    std::str::from_utf8(bytes).ok().and_then(|text| crate::mcp::closed::frontmatter_string(text, "thoth_id"))
}

/// A damaged file or one that is not a database is `CORRUPT` (moved aside and started again); other errors as usual.
fn open_error(error: rusqlite::Error) -> HostError {
    match error.sqlite_error_code() {
        Some(rusqlite::ErrorCode::DatabaseCorrupt | rusqlite::ErrorCode::NotADatabase) => HostError::new("CORRUPT", "The page history database is damaged"),
        _ => sql_error(error),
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
        let restore = Writer::Restore { from: first, at: T0, undo: false };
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
            (Writer::Restore { from: 3, at: 9, undo: false }, r#"{"kind":"restore","from":3,"at":9}"#),
            (Writer::Restore { from: 3, at: 9, undo: true }, r#"{"kind":"restore","from":3,"at":9,"undo":true}"#),
            (Writer::Outside { closed: true }, r#"{"kind":"outside","closed":true}"#),
            (Writer::First, r#"{"kind":"first"}"#),
            (Writer::BeforeUndo, r#"{"kind":"beforeUndo"}"#),
        ];
        for (writer, json) in cases {
            assert_eq!(serde_json::to_string(&writer).unwrap(), json);
            assert_eq!(serde_json::from_str::<Writer>(json).unwrap(), writer);
        }
        assert_eq!(parse_writer("nonsense"), Writer::You);
    }

    #[test]
    fn rows_written_before_undo_existed_still_read() {
        let (_d, s) = store();
        s.record("a.md", b"1", &Writer::You, T0).unwrap();
        // Writers as an older Thoth stored them, and a kind this Thoth does not know.
        for (i, (writer, text)) in [(r#"{"kind":"restore","from":1,"at":5}"#, "2"), (r#"{"kind":"you"}"#, "3"), (r#"{"kind":"later"}"#, "4")].iter().enumerate()
        {
            let hash = digest(text.as_bytes());
            s.put_blob(&hash, text.as_bytes()).unwrap();
            s.conn
                .execute(
                    "INSERT INTO versions (page, hash, path, started, saved, writer, sealed) VALUES (1, ?1, 'a.md', ?2, ?2, ?3, 1)",
                    params![hash, T0 + (i as i64 + 1) * MIN, writer],
                )
                .unwrap();
        }
        let by: Vec<Writer> = s.list("a.md").unwrap().2.into_iter().map(|v| v.by).collect();
        assert_eq!(by, vec![Writer::You, Writer::You, Writer::Restore { from: 1, at: 5, undo: false }, Writer::You]);
    }

    #[test]
    fn an_undo_keeps_your_edits_since_as_you_before_undo() {
        let (_d, s) = store();
        let first = s.record("a.md", b"before", &Writer::You, T0).unwrap().unwrap();
        s.record("a.md", b"restored", &Writer::Restore { from: first, at: T0, undo: false }, T0 + MIN).unwrap();
        s.record("a.md", b"restored, then typed", &Writer::You, T0 + 2 * MIN).unwrap();
        let undo = Writer::Restore { from: first, at: T0, undo: true };
        s.record("a.md", b"before", &undo, T0 + 3 * MIN).unwrap();
        // Typing right after the Undo is a version of its own, not grouped into the kept edits.
        s.record("a.md", b"before, again", &Writer::You, T0 + 3 * MIN + 1_000).unwrap();
        let by: Vec<Writer> = s.list("a.md").unwrap().2.into_iter().map(|v| v.by).collect();
        assert_eq!(by, vec![Writer::You, undo, Writer::BeforeUndo, Writer::Restore { from: first, at: T0, undo: false }, Writer::You]);
        assert_eq!(s.read(s.list("a.md").unwrap().2[2].id).unwrap(), b"restored, then typed");
    }

    #[test]
    fn an_undo_with_no_edits_since_labels_nothing() {
        let (_d, s) = store();
        let first = s.record("a.md", b"before", &Writer::You, T0).unwrap().unwrap();
        let restore = Writer::Restore { from: first, at: T0, undo: false };
        s.record("a.md", b"restored", &restore, T0 + MIN).unwrap();
        s.record("a.md", b"before", &Writer::Restore { from: first, at: T0, undo: true }, T0 + 2 * MIN).unwrap();
        assert!(!s.list("a.md").unwrap().2.iter().any(|v| v.by == Writer::BeforeUndo));
        // A delete by Undo right after a Bring back leaves the brought-back version as it was.
        s.deleted("a.md", &Writer::Restore { from: first, at: T0, undo: true }, T0 + 3 * MIN).unwrap();
        let page = s.deleted_pages(10).unwrap()[0].page;
        assert!(!s.list_page(page).unwrap().2.iter().any(|v| v.by == Writer::BeforeUndo));
    }

    #[test]
    fn an_identical_bring_back_is_an_undo_boundary() {
        let (_d, s) = store();
        let first = s.record("a.md", b"same", &Writer::You, T0).unwrap().unwrap();
        let restore = Writer::Restore { from: first, at: T0, undo: false };
        s.record("a.md", b"same", &restore, T0 + MIN).unwrap();
        let undo = Writer::Restore { from: first, at: T0, undo: true };
        s.deleted("a.md", &undo, T0 + 2 * MIN).unwrap();
        let versions = s.list_page(s.deleted_pages(10).unwrap()[0].page).unwrap().2;
        assert_eq!(versions.into_iter().map(|v| v.by).collect::<Vec<_>>(), [restore, Writer::You]);
    }

    #[test]
    fn undo_of_a_bring_back_keeps_your_edits_before_the_page_goes() {
        let (_d, s) = store();
        let first = s.record("a.md", b"kept", &Writer::You, T0).unwrap().unwrap();
        s.deleted("a.md", &Writer::You, T0 + MIN).unwrap();
        s.record("a (restored).md", b"kept", &Writer::Restore { from: first, at: T0, undo: false }, T0 + 2 * MIN).unwrap();
        s.record("a (restored).md", b"kept, edited", &Writer::You, T0 + 3 * MIN).unwrap();
        s.deleted("a (restored).md", &Writer::Restore { from: first, at: T0, undo: true }, T0 + 4 * MIN).unwrap();
        let gone = s.deleted_pages(10).unwrap();
        assert_eq!((gone.len(), gone[0].path.as_str()), (1, "a (restored).md"));
        let versions = s.list_page(gone[0].page).unwrap().2;
        assert_eq!(versions[0].by, Writer::BeforeUndo);
        assert_eq!(s.read(versions[0].id).unwrap(), b"kept, edited");
    }

    fn with_id(id: &str, body: &str) -> Vec<u8> {
        format!("---\nthoth_id: {id}\n---\n{body}\n").into_bytes()
    }

    #[test]
    fn a_rename_keeps_the_versions() {
        let (_d, s) = store();
        s.record("a.md", b"1", &Writer::You, T0).unwrap();
        s.record("a.md", b"2", &Writer::You, T0 + 6 * MIN).unwrap();
        s.moved("a.md", "b.md").unwrap();
        assert_eq!(s.list("a.md").unwrap().0, None);
        assert_eq!(count(&s, "b.md"), 2);
        s.record("b.md", b"3", &Writer::You, T0 + 20 * MIN).unwrap();
        assert_eq!(count(&s, "b.md"), 3);
    }

    #[test]
    fn a_folder_move_moves_every_page_under_it() {
        let (_d, s) = store();
        for p in ["Notes/a.md", "Notes/deep/b.md", "Notes 2/c.md", "Notes.md"] {
            s.record(p, p.as_bytes(), &Writer::You, T0).unwrap();
        }
        s.moved("Notes", "Archive/Notes").unwrap();
        for p in ["Archive/Notes/a.md", "Archive/Notes/deep/b.md", "Notes 2/c.md", "Notes.md"] {
            assert_eq!(count(&s, p), 1, "{p}");
        }
        assert_eq!(s.list("Notes/a.md").unwrap().0, None);
    }

    #[test]
    fn a_case_only_rename_keeps_the_page() {
        let (_d, s) = store();
        s.record("plan.md", b"1", &Writer::You, T0).unwrap();
        s.moved("plan.md", "Plan.md").unwrap();
        assert_eq!(count(&s, "Plan.md"), 1);
        assert_eq!(s.list("plan.md").unwrap().0, None);
    }

    #[test]
    fn trash_marks_deleted_and_keeps_versions() {
        let (_d, s) = store();
        s.record("a.md", b"1", &Writer::You, T0).unwrap();
        assert_eq!(s.deleted("a.md", &Writer::You, T0 + MIN).unwrap(), 1);
        assert_eq!(s.list("a.md").unwrap().0, None);
        let gone = s.deleted_pages(500).unwrap();
        assert_eq!(gone.len(), 1);
        assert_eq!((gone[0].path.as_str(), gone[0].deleted_at, gone[0].versions), ("a.md", T0 + MIN, 1));
        assert_eq!(gone[0].deleted_by, Some(Writer::You));
        assert_eq!(s.list_page(gone[0].page).unwrap().2.len(), 1);
    }

    #[test]
    fn deleted_folder_marks_every_page() {
        let (_d, s) = store();
        for p in ["Old/a.md", "Old/b/c.md", "Older/d.md"] {
            s.record(p, p.as_bytes(), &Writer::You, T0).unwrap();
        }
        assert_eq!(s.deleted("Old", &Writer::Outside { closed: false }, T0).unwrap(), 2);
        assert_eq!(count(&s, "Older/d.md"), 1);
    }

    #[test]
    fn an_outside_move_with_thoth_id_within_10_minutes_revives() {
        let (_d, s) = store();
        s.record("a.md", &with_id("p1", "one"), &Writer::You, T0).unwrap();
        s.deleted("a.md", &Writer::Outside { closed: false }, T0 + MIN).unwrap();
        s.record("moved/a.md", &with_id("p1", "one"), &Writer::Outside { closed: false }, T0 + 5 * MIN).unwrap();
        assert_eq!(count(&s, "moved/a.md"), 1);
        assert!(s.deleted_pages(500).unwrap().is_empty());
    }

    #[test]
    fn after_10_minutes_it_is_a_new_page() {
        let (_d, s) = store();
        s.record("a.md", &with_id("p1", "one"), &Writer::You, T0).unwrap();
        s.deleted("a.md", &Writer::Outside { closed: false }, T0 + MIN).unwrap();
        s.record("moved/a.md", &with_id("p1", "two"), &Writer::Outside { closed: false }, T0 + 12 * MIN).unwrap();
        assert_eq!(count(&s, "moved/a.md"), 1);
        assert_eq!(s.deleted_pages(500).unwrap().len(), 1);
    }

    #[test]
    fn a_new_file_at_a_deleted_path_without_the_id_is_new() {
        let (_d, s) = store();
        s.record("a.md", &with_id("p1", "one"), &Writer::You, T0).unwrap();
        s.deleted("a.md", &Writer::You, T0 + MIN).unwrap();
        s.record("a.md", b"something else", &Writer::You, T0 + 2 * MIN).unwrap();
        assert_eq!(count(&s, "a.md"), 1);
        assert_eq!(s.deleted_pages(500).unwrap().len(), 1);
    }

    #[test]
    fn bring_back_with_the_same_thoth_id_continues_the_history() {
        let (_d, s) = store();
        let first = s.record("a.md", &with_id("p1", "one"), &Writer::You, T0).unwrap().unwrap();
        s.deleted("a.md", &Writer::You, T0 + MIN).unwrap();
        // Days later, from the system Trash (the watcher) or Bring back (a restore), at any path.
        let later = T0 + 30 * 24 * 60 * MIN;
        s.record("back.md", &with_id("p1", "one"), &Writer::Outside { closed: false }, later).unwrap();
        assert_eq!(s.list("back.md").unwrap().2[0].id, first);
        s.deleted("back.md", &Writer::Outside { closed: false }, later + MIN).unwrap();
        s.record("again.md", &with_id("p1", "one"), &Writer::Restore { from: first, at: T0, undo: false }, later + 60 * MIN).unwrap();
        assert_eq!(s.list("again.md").unwrap().2.last().unwrap().id, first);
    }

    #[test]
    fn a_thoth_id_on_more_than_one_page_continues_only_the_page_whose_text_it_is() {
        let (_d, s) = store();
        s.record("a.md", &with_id("p1", "a"), &Writer::You, T0).unwrap();
        // A duplicate of the page, with the same id, is live elsewhere.
        let dup = s.record("dup.md", &with_id("p1", "dup"), &Writer::You, T0).unwrap().unwrap();
        s.deleted("a.md", &Writer::You, T0 + MIN).unwrap();
        let page = |p: &str| s.list(p).unwrap().0.unwrap();
        s.record("new.md", &with_id("p1", "unrelated"), &Writer::You, T0 + 2 * MIN).unwrap();
        assert_eq!(s.versions(page("new.md")).unwrap().len(), 1);
        assert_eq!(s.deleted_pages(10).unwrap().len(), 1);
        // The deleted page's own text is proof.
        s.record("back.md", &with_id("p1", "a"), &Writer::You, T0 + 3 * MIN).unwrap();
        assert!(s.deleted_pages(10).unwrap().is_empty());
        assert_eq!(s.versions(page("back.md")).unwrap()[0].path, "a.md");
        assert_eq!(s.versions(page("dup.md")).unwrap()[0].id, dup);
    }

    #[test]
    fn two_deleted_pages_with_one_thoth_id_are_never_picked_between_by_chance() {
        let (_d, s) = store();
        // Two pages with one id (a duplicate), both deleted.
        s.record("a.md", &with_id("p1", "first"), &Writer::You, T0).unwrap();
        s.record("b.md", &with_id("p1", "second"), &Writer::You, T0).unwrap();
        s.deleted("a.md", &Writer::You, T0).unwrap();
        s.deleted("b.md", &Writer::You, T0 + MIN).unwrap();
        let a = s.deleted_pages(10).unwrap().into_iter().find(|d| d.path == "a.md").unwrap().page;
        s.record("x.md", &with_id("p1", "neither"), &Writer::You, T0 + 2 * MIN).unwrap();
        assert_eq!(s.deleted_pages(10).unwrap().len(), 2);
        // The older one, by its text, though the newer one was deleted last.
        s.record("y.md", &with_id("p1", "first"), &Writer::You, T0 + 3 * MIN).unwrap();
        assert_eq!(s.list("y.md").unwrap().0, Some(a));
    }

    #[test]
    fn a_thoth_id_on_two_pages_never_hands_history_to_a_copy_of_the_live_one() {
        let (_d, s) = store();
        // A and B share an id and a text (one is a copy of the other). A's file goes; B stays.
        s.record("a.md", &with_id("p1", "same"), &Writer::You, T0).unwrap();
        s.record("b.md", &with_id("p1", "same"), &Writer::You, T0).unwrap();
        s.deleted("a.md", &Writer::Outside { closed: false }, T0 + MIN).unwrap();
        // A new file with the id and that text could be a copy of B: a new history.
        s.record("c.md", &with_id("p1", "same"), &Writer::Outside { closed: false }, T0 + 2 * MIN).unwrap();
        assert_eq!(s.deleted_pages(10).unwrap().len(), 1);
        assert_eq!(s.versions(s.list("c.md").unwrap().0.unwrap()).unwrap()[0].path, "c.md");
    }

    #[test]
    fn bring_back_continues_the_page_of_the_version_it_restores() {
        let (_d, s) = store();
        let first = s.record("a.md", &with_id("p1", "first"), &Writer::You, T0).unwrap().unwrap();
        s.record("b.md", &with_id("p1", "second"), &Writer::You, T0).unwrap();
        s.deleted("a.md", &Writer::You, T0 + MIN).unwrap();
        s.deleted("b.md", &Writer::You, T0 + 2 * MIN).unwrap();
        s.record("a 2.md", &with_id("p1", "first"), &Writer::Restore { from: first, at: T0, undo: false }, T0 + 2 * MIN).unwrap();
        assert_eq!(s.list("a 2.md").unwrap().2.last().unwrap().id, first);
    }

    #[test]
    fn deleted_pages_lists_newest_first_capped() {
        let (_d, s) = store();
        for i in 0..5 {
            let p = format!("{i}.md");
            s.record(&p, p.as_bytes(), &Writer::You, T0).unwrap();
            s.deleted(&p, &Writer::You, T0 + i * MIN).unwrap();
        }
        let gone = s.deleted_pages(3).unwrap();
        assert_eq!(gone.iter().map(|g| g.path.as_str()).collect::<Vec<_>>(), ["4.md", "3.md", "2.md"]);
    }

    #[test]
    fn the_same_text_put_back_at_its_path_a_moment_later_is_the_same_page() {
        let (_d, s) = store();
        let first = s.record("a.md", b"no id", &Writer::You, T0).unwrap().unwrap();
        s.deleted("a.md", &Writer::You, T0 + MIN).unwrap();
        s.record("a.md", b"no id", &Writer::You, T0 + 2 * MIN).unwrap();
        assert_eq!(s.list("a.md").unwrap().2[0].id, first);
        assert!(s.deleted_pages(500).unwrap().is_empty());
    }

    #[test]
    fn clear_deletes_every_version_but_keeps_what_was_seen() {
        let (_d, s) = store();
        s.record("a.md", b"secret text", &Writer::You, T0).unwrap();
        s.seen("a.md", 11, 5).unwrap();
        s.record("b.md", b"gone", &Writer::You, T0).unwrap();
        s.deleted("b.md", &Writer::You, T0).unwrap();
        s.clear().unwrap();
        assert!(s.list("a.md").unwrap().2.is_empty());
        assert!(s.deleted_pages(10).unwrap().is_empty());
        assert_eq!(s.live_stats().unwrap().get("a.md"), Some(&(Some(11), Some(5))));
        assert_eq!(s.status().unwrap()["versions"], 0);
    }
}
