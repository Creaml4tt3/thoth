//! Backup file names (spec §2.1): `<Space> - Thoth backup YYYY-MM-DD HHmm (abcdef).zip`. The 6 hex characters are the
//! Space key's, so two Spaces with one name never rotate each other's files; rotation deletes only names that parse
//! back here with this Space's key.
use chrono::{DateTime, Local, NaiveDateTime};

const MARK: &str = " - Thoth backup ";
const TIME: &str = "%Y-%m-%d %H%M";

/// A folder name a file name can start with on every system: no `< > : " / \ | ? *` or control characters, no trailing
/// dot or space, at most 80 characters.
pub fn safe_name(name: &str) -> String {
    let cleaned: String = name.chars().map(|c| if c.is_control() || "<>:\"/\\|?*".contains(c) { '_' } else { c }).take(80).collect();
    let trimmed = cleaned.trim().trim_end_matches(['.', ' ']);
    if trimmed.is_empty() { "Private Space".to_owned() } else { trimmed.to_owned() }
}

/// The first 6 hex characters of a Space key.
fn short(key_hex: &str) -> &str {
    &key_hex[..key_hex.len().min(6)]
}

pub fn backup_name(space: &str, key_hex: &str, at: DateTime<Local>) -> String {
    format!("{}{MARK}{} ({}).zip", safe_name(space), at.format(TIME), short(key_hex))
}

/// When a file of this Space's backups was made, by its name; None for any other file (another Space's, the user's).
pub fn is_ours(name: &str, key_hex: &str) -> Option<NaiveDateTime> {
    let rest = name.strip_suffix(&format!(" ({}).zip", short(key_hex)))?;
    let (_, time) = rest.rsplit_once(MARK)?;
    NaiveDateTime::parse_from_str(time, TIME).ok()
}

/// The same for an unfinished backup (`….zip.part`).
pub fn is_our_part(name: &str, key_hex: &str) -> bool {
    name.strip_suffix(".part").is_some_and(|zip| is_ours(zip, key_hex).is_some())
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    const KEY: &str = "3fa2c1d0e9";

    #[test]
    fn the_name_has_no_colon_and_parses_back() {
        let at = Local.with_ymd_and_hms(2026, 12, 1, 9, 30, 0).unwrap();
        let name = backup_name("Notes", KEY, at);
        assert_eq!(name, "Notes - Thoth backup 2026-12-01 0930 (3fa2c1).zip");
        assert!(!name.contains(':'));
        assert_eq!(is_ours(&name, KEY), Some(at.naive_local()));
        assert!(is_our_part(&format!("{name}.part"), KEY));
        assert_eq!(backup_name("a/b: c?. ", KEY, at), "a_b_ c_ - Thoth backup 2026-12-01 0930 (3fa2c1).zip");
        assert_eq!(safe_name(" .. "), "Private Space");
    }

    #[test]
    fn is_ours_rejects_another_spaces_name_and_other_files() {
        let at = Local.with_ymd_and_hms(2026, 12, 1, 9, 30, 0).unwrap();
        assert_eq!(is_ours(&backup_name("Notes", "abcdef12", at), KEY), None);
        for other in ["Notes.zip", "Notes - Thoth backup soon (3fa2c1).zip", "photo.jpg", "Notes - Thoth backup 2026-12-01 0930 (3fa2c1).zip.part"] {
            assert_eq!(is_ours(other, KEY), None, "{other}");
        }
    }
}
