//! Backups of a Private Space (ADR-0059, spec §2): a dated ZIP of its files in a folder the user picked, the newest
//! 10 kept, made once a day while a window of the Space is open and on "Back up now".
pub mod names;
pub mod write;

/// Backups of one Space kept in its folder.
pub const KEEP: usize = 10;
