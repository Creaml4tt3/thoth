//! Page history of a Private Space (ADR-0059): earlier versions of its Markdown pages, kept in the app data folder on
//! this computer, never in the notes folder. One SQLite database per Space (`store`), written only by the host with
//! fixed statements; no `sql.*` command reaches it.
pub mod store;

pub use store::{DeletedPage, Store, VersionSummary, Via, Writer};

const MINUTE: i64 = 60_000;

/// A page larger than this is not versioned (History says so).
pub const MAX_PAGE_BYTES: usize = 2 * 1024 * 1024;
/// Saves by one writer are one version while the last save is this recent…
pub const GROUP_IDLE_MS: i64 = 5 * MINUTE;
/// …and the version started this recently.
pub const GROUP_LONG_MS: i64 = 15 * MINUTE;
/// A new file outside Thoth with the `thoth_id` of a page deleted outside this recently is that page, moved.
pub const REVIVE_MS: i64 = 10 * MINUTE;
