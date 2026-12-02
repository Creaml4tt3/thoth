//! How long versions are kept, and the size cap (spec §1.6). Days are UTC days, so a time zone change never reshuffles
//! what is kept.
use super::store::Store;
use super::{DAY, KEEP_ALL_MS, KEEP_DAILY_MS};
use crate::error::HostResult;
use crate::sql::sql_error;
use rusqlite::{OptionalExtension, params};

#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct PruneReport {
    pub versions_deleted: u64,
    pub pages_deleted: u64,
    pub blobs_deleted: u64,
    pub capped: bool,
}

/// Every version with its rank in its page (1 = newest) and in its page's UTC day, the page's newest save, and whether
/// the page is deleted.
const RANKED: &str = "WITH ranked AS (
  SELECT v.id, v.saved, p.deleted_at,
    ROW_NUMBER() OVER (PARTITION BY v.page, v.saved / ?1 ORDER BY v.saved DESC, v.id DESC) AS day_rank,
    ROW_NUMBER() OVER (PARTITION BY v.page ORDER BY v.saved DESC, v.id DESC) AS page_rank,
    MAX(v.saved) OVER (PARTITION BY v.page) AS page_newest
  FROM versions v JOIN pages p ON p.id = v.page)";

/// Deletes what the retention rules no longer keep, then, while the blobs are over `cap`, more in the cap's order until
/// they are under 90 % of it.
pub fn prune(store: &Store, now: i64, cap: u64) -> HostResult<PruneReport> {
    let c = &store.conn;
    let (week, quarter) = (now - KEEP_ALL_MS, now - KEEP_DAILY_MS);
    let mut report = PruneReport::default();
    let tx = c.unchecked_transaction().map_err(sql_error)?;
    // A page deleted more than 90 days ago goes with its versions.
    report.versions_deleted +=
        tx.execute("DELETE FROM versions WHERE page IN (SELECT id FROM pages WHERE deleted_at < ?1)", [quarter]).map_err(sql_error)? as u64;
    report.pages_deleted += tx.execute("DELETE FROM pages WHERE deleted_at < ?1", [quarter]).map_err(sql_error)? as u64;
    // 7 to 90 days: the newest of each day. Older: none, except each page's newest (the page as it is now, or as it was
    // when it was deleted, which Deleted pages keeps for 90 days).
    let retention = format!(
        "{RANKED} DELETE FROM versions WHERE id IN (SELECT id FROM ranked WHERE (saved < ?2 AND saved >= ?3 AND day_rank > 1) OR (saved < ?3 AND page_rank > 1))"
    );
    report.versions_deleted += tx.execute(&retention, params![DAY, week, quarter]).map_err(sql_error)? as u64;
    report.blobs_deleted += tx.execute("DELETE FROM blobs WHERE hash NOT IN (SELECT hash FROM versions)", []).map_err(sql_error)? as u64;

    let mut total: i64 = tx.query_row("SELECT COALESCE(SUM(length(data)), 0) FROM blobs", [], |r| r.get(0)).map_err(sql_error)?;
    if total as u64 > cap {
        report.capped = true;
        let target = (cap - cap / 10) as i64;
        let stages = [
            // Versions of deleted pages, the oldest deletion first.
            format!("{RANKED} SELECT id FROM ranked WHERE deleted_at IS NOT NULL ORDER BY deleted_at, saved"),
            // Day versions, oldest first; each page's newest stays, and the two newest of a page changed this week.
            format!("{RANKED} SELECT id FROM ranked WHERE saved < ?2 AND page_rank > 1 AND NOT (page_newest >= ?2 AND page_rank <= 2) ORDER BY saved"),
            // Week versions, oldest first, keeping each page's two newest.
            format!("{RANKED} SELECT id FROM ranked WHERE saved >= ?2 AND page_rank > 2 ORDER BY saved"),
            // The newest version of pages unchanged for 90 days: it is what the file holds.
            format!("{RANKED} SELECT id FROM ranked WHERE page_rank = 1 AND saved < ?3 ORDER BY saved"),
        ];
        'stages: for stage in &stages {
            let ids: Vec<i64> = {
                let mut stmt = tx.prepare(stage).map_err(sql_error)?;
                for (i, value) in [DAY, week, quarter].into_iter().enumerate().take(stmt.parameter_count()) {
                    stmt.raw_bind_parameter(i + 1, value).map_err(sql_error)?;
                }
                let mut rows = stmt.raw_query();
                let mut ids = Vec::new();
                while let Some(row) = rows.next().map_err(sql_error)? {
                    ids.push(row.get(0).map_err(sql_error)?);
                }
                ids
            };
            for id in ids {
                if total <= target {
                    break 'stages;
                }
                let hash: Option<String> =
                    tx.query_row("DELETE FROM versions WHERE id = ?1 RETURNING hash", [id], |r| r.get(0)).optional().map_err(sql_error)?;
                report.versions_deleted += 1;
                let Some(hash) = hash else { continue };
                let freed: Option<i64> = tx
                    .query_row(
                        "DELETE FROM blobs WHERE hash = ?1 AND NOT EXISTS (SELECT 1 FROM versions WHERE hash = ?1) RETURNING length(data)",
                        [&hash],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(sql_error)?;
                if let Some(freed) = freed {
                    total -= freed;
                    report.blobs_deleted += 1;
                }
            }
        }
        report.pages_deleted +=
            tx.execute("DELETE FROM pages WHERE deleted_at IS NOT NULL AND id NOT IN (SELECT page FROM versions)", []).map_err(sql_error)? as u64;
        tx.execute("INSERT OR REPLACE INTO meta (key, value) VALUES ('capped', ?1)", [now.to_string()]).map_err(sql_error)?;
    }
    tx.commit().map_err(sql_error)?;
    c.execute_batch("PRAGMA incremental_vacuum").map_err(sql_error)?;
    Ok(report)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::Writer;
    use crate::history::store::tests::{MIN, store};

    /// A UTC midnight, so tests can put versions either side of one.
    const NOW: i64 = 20_000 * DAY + 12 * 60 * MIN;
    const NO_CAP: u64 = u64::MAX;

    fn noise(seed: u64, n: usize) -> Vec<u8> {
        let mut x = seed.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1);
        (0..n)
            .map(|_| {
                x = x.wrapping_mul(6_364_136_223_846_793_005).wrapping_add(1_442_695_040_888_963_407);
                (x >> 33) as u8
            })
            .collect()
    }

    /// Versions of `path` at each time (oldest first), each with text of its own.
    fn put(s: &Store, path: &str, times: &[i64]) {
        for t in times {
            s.record(path, &noise((*t as u64) ^ path.len() as u64 ^ path.as_bytes()[0] as u64, 1000), &Writer::You, *t).unwrap();
        }
    }

    fn saved(s: &Store, path: &str) -> Vec<i64> {
        s.list(path).unwrap().2.iter().map(|v| v.saved).collect()
    }

    fn total(s: &Store) -> u64 {
        s.conn.query_row("SELECT SUM(length(data)) FROM blobs", [], |r| r.get::<_, i64>(0)).unwrap() as u64
    }

    /// A cap that makes the prune delete exactly `k` blobs of about `size` bytes each.
    fn cap_removing(s: &Store, k: u64) -> u64 {
        let size = s.conn.query_row("SELECT MAX(length(data)) FROM blobs", [], |r| r.get::<_, i64>(0)).unwrap() as u64;
        let target = total(s) - k * size + size / 2;
        let cap = target * 10 / 9;
        assert!(cap < total(s));
        cap
    }

    #[test]
    fn keeps_every_version_of_the_last_7_days() {
        let (_d, s) = store();
        let times: Vec<i64> = (0..10).map(|i| NOW - 6 * DAY + i * 20 * MIN).collect();
        put(&s, "a.md", &times);
        assert_eq!(prune(&s, NOW, NO_CAP).unwrap(), PruneReport::default());
        assert_eq!(saved(&s, "a.md").len(), 10);
    }

    #[test]
    fn keeps_the_newest_per_utc_day_from_7_to_90_days() {
        let (_d, s) = store();
        let midnight = NOW - 12 * 60 * MIN - 20 * DAY;
        put(&s, "a.md", &[midnight - 120 * MIN, midnight - 60 * MIN, midnight + 60 * MIN, midnight + 120 * MIN, NOW - MIN]);
        let report = prune(&s, NOW, NO_CAP).unwrap();
        assert_eq!(report.versions_deleted, 2);
        assert_eq!(saved(&s, "a.md"), vec![NOW - MIN, midnight + 120 * MIN, midnight - 60 * MIN]);
    }

    #[test]
    fn deletes_older_than_90_days_except_the_newest_of_a_live_page() {
        let (_d, s) = store();
        put(&s, "old.md", &[NOW - 100 * DAY, NOW - 95 * DAY]);
        put(&s, "busy.md", &[NOW - 100 * DAY, NOW - DAY]);
        prune(&s, NOW, NO_CAP).unwrap();
        assert_eq!(saved(&s, "old.md"), vec![NOW - 95 * DAY]);
        assert_eq!(saved(&s, "busy.md"), vec![NOW - DAY]);
    }

    #[test]
    fn removes_a_page_deleted_more_than_90_days_ago() {
        let (_d, s) = store();
        put(&s, "gone.md", &[NOW - 120 * DAY]);
        s.deleted("gone.md", &Writer::You, NOW - 91 * DAY).unwrap();
        put(&s, "recent.md", &[NOW - 120 * DAY]);
        s.deleted("recent.md", &Writer::You, NOW - 30 * DAY).unwrap();
        let report = prune(&s, NOW, NO_CAP).unwrap();
        assert_eq!(report.pages_deleted, 1);
        let left = s.deleted_pages(500).unwrap();
        assert_eq!(left.iter().map(|p| p.path.as_str()).collect::<Vec<_>>(), ["recent.md"]);
    }

    #[test]
    fn deletes_blobs_nothing_points_at() {
        let (_d, s) = store();
        s.record("a.md", b"draft", &Writer::You, NOW).unwrap();
        s.record("a.md", b"draft, grouped", &Writer::You, NOW + MIN).unwrap();
        let report = prune(&s, NOW + 2 * MIN, NO_CAP).unwrap();
        assert_eq!(report.blobs_deleted, 1);
        assert_eq!(s.read(s.list("a.md").unwrap().2[0].id).unwrap(), b"draft, grouped");
    }

    #[test]
    fn the_cap_prunes_deleted_pages_first() {
        let (_d, s) = store();
        put(&s, "live.md", &[NOW - 3 * DAY, NOW - 2 * DAY, NOW - DAY, NOW - MIN]);
        put(&s, "b.md", &[NOW - 3 * DAY, NOW - 2 * DAY]);
        put(&s, "c.md", &[NOW - 3 * DAY, NOW - 2 * DAY]);
        s.deleted("c.md", &Writer::You, NOW - 2 * MIN).unwrap();
        s.deleted("b.md", &Writer::You, NOW - 3 * MIN).unwrap();
        let cap = cap_removing(&s, 3);
        let report = prune(&s, NOW, cap).unwrap();
        assert!(report.capped);
        assert_eq!(saved(&s, "live.md").len(), 4);
        let left = s.deleted_pages(500).unwrap();
        assert_eq!(left.len(), 1);
        assert_eq!((left[0].path.as_str(), left[0].versions), ("c.md", 1));
    }

    #[test]
    fn then_day_versions_oldest_first() {
        let (_d, s) = store();
        put(&s, "a.md", &[NOW - 40 * DAY, NOW - 30 * DAY, NOW - 20 * DAY, NOW - 10 * DAY, NOW - DAY, NOW - MIN]);
        put(&s, "b.md", &[NOW - 35 * DAY, NOW - 25 * DAY, NOW - 15 * DAY]);
        prune(&s, NOW, cap_removing(&s, 3)).unwrap();
        assert_eq!(saved(&s, "a.md"), vec![NOW - MIN, NOW - DAY, NOW - 10 * DAY, NOW - 20 * DAY]);
        assert_eq!(saved(&s, "b.md"), vec![NOW - 15 * DAY, NOW - 25 * DAY]);
    }

    #[test]
    fn then_week_versions_keeping_each_pages_two_newest() {
        let (_d, s) = store();
        put(&s, "a.md", &[NOW - 6 * DAY, NOW - 5 * DAY, NOW - 4 * DAY, NOW - 3 * DAY, NOW - 2 * DAY]);
        put(&s, "b.md", &[NOW - 6 * DAY + MIN, NOW - DAY]);
        prune(&s, NOW, cap_removing(&s, 4)).unwrap();
        // Only three of a's are not its two newest; b keeps both.
        assert_eq!(saved(&s, "a.md"), vec![NOW - 2 * DAY, NOW - 3 * DAY]);
        assert_eq!(saved(&s, "b.md").len(), 2);
    }

    #[test]
    fn then_newest_of_pages_unchanged_for_90_days() {
        let (_d, s) = store();
        put(&s, "old1.md", &[NOW - 200 * DAY]);
        put(&s, "old2.md", &[NOW - 100 * DAY]);
        put(&s, "new.md", &[NOW - 2 * DAY, NOW - DAY]);
        prune(&s, NOW, cap_removing(&s, 2)).unwrap();
        assert!(saved(&s, "old1.md").is_empty());
        assert!(saved(&s, "old2.md").is_empty());
        assert_eq!(saved(&s, "new.md").len(), 2);
    }

    #[test]
    fn stops_under_900_of_1000() {
        let (_d, s) = store();
        put(&s, "a.md", &(1..=10).map(|i| NOW - i * DAY / 2).rev().collect::<Vec<_>>());
        let before = total(&s);
        let cap = before - 1;
        prune(&s, NOW, cap).unwrap();
        let after = total(&s);
        assert!(after <= cap - cap / 10, "{after}");
        assert!(after > cap - cap / 10 - 1100, "deleted more than it needed: {after}");
    }

    #[test]
    fn never_deletes_the_two_newest_of_a_page_changed_this_week() {
        let (_d, s) = store();
        put(&s, "a.md", &[NOW - 30 * DAY, NOW - 20 * DAY, NOW - MIN]);
        put(&s, "b.md", &[NOW - 2 * DAY, NOW - DAY]);
        prune(&s, NOW, 1).unwrap();
        assert_eq!(saved(&s, "a.md"), vec![NOW - MIN, NOW - 20 * DAY]);
        assert_eq!(saved(&s, "b.md").len(), 2);
    }

    #[test]
    fn reports_capped() {
        let (_d, s) = store();
        put(&s, "a.md", &[NOW - MIN]);
        assert!(!prune(&s, NOW, NO_CAP).unwrap().capped);
        assert!(prune(&s, NOW, 1).unwrap().capped);
        let at: String = s.conn.query_row("SELECT value FROM meta WHERE key = 'capped'", [], |r| r.get(0)).unwrap();
        assert_eq!(at, NOW.to_string());
    }
}
