//! Page history of a Private Space (ADR-0059): earlier versions of its Markdown pages, kept in the app data folder on
//! this computer, never in the notes folder. One SQLite database per Space (`store`), written only by the host with
//! fixed statements; no `sql.*` command reaches it.
pub mod prune;
pub mod store;

pub use store::{DeletedPage, Store, VersionSummary, Via, Writer};

const MINUTE: i64 = 60_000;
const DAY: i64 = 24 * 60 * MINUTE;

/// A page larger than this is not versioned (History says so).
pub const MAX_PAGE_BYTES: usize = 2 * 1024 * 1024;
/// Saves by one writer are one version while the last save is this recent…
pub const GROUP_IDLE_MS: i64 = 5 * MINUTE;
/// …and the version started this recently.
pub const GROUP_LONG_MS: i64 = 15 * MINUTE;
/// A new file outside Thoth with the `thoth_id` of a page deleted outside this recently is that page, moved.
pub const REVIVE_MS: i64 = 10 * MINUTE;
/// Every version saved this recently is kept…
pub const KEEP_ALL_MS: i64 = 7 * DAY;
/// …then the newest of each page for each UTC day, until this age.
pub const KEEP_DAILY_MS: i64 = 90 * DAY;
/// The most a Space's history holds (its blobs, compressed); a prune above it goes down to 90 % of it.
pub const CAP_BYTES: u64 = 1024 * 1024 * 1024;
