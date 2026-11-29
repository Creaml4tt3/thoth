//! How many memories Claude Code and Codex keep in their own folders, so the Connected apps card can offer to bring them
//! into Thoth. Names only: no file is ever opened, and no name reaches a log or an error, only the count.
//!
//! - Claude Code: `*.md` other than `MEMORY.md` (its index) in `~/.claude/projects/*/memory/`.
//! - Codex: `*.md` in `<codex home>/memories_v2/extensions/ad_hoc/notes/`, plus 1 for `memories_v2/memory_summary.md`;
//!   `memories/` instead when `memories_v2/` is missing.
//!
//! Symlinks are never followed. A folder that cannot be listed, or more than `MAX_VISITED` entries, is `Unknown`: never 0.
use std::path::Path;

/// More than this many files is shown as "999+".
const MAX_COUNTED: u32 = 999;
/// Directory entries looked at before giving up.
const MAX_VISITED: u32 = 2000;

#[derive(Debug, PartialEq, Eq)]
pub enum Count {
    /// No folder, or no memories in it.
    None,
    Some(u32),
    /// More than `MAX_COUNTED`.
    Capped,
    /// A folder that could not be listed, or too many entries to look at.
    Unknown,
}

impl Count {
    /// What `mcp.setupStatus` says: null, a number, "999+" or "unknown".
    pub fn json(&self) -> serde_json::Value {
        match self {
            Count::None => serde_json::Value::Null,
            Count::Some(n) => (*n).into(),
            Count::Capped => "999+".into(),
            Count::Unknown => "unknown".into(),
        }
    }
}

/// The memories `app` (`claude-code` or `codex`) keeps; `codex_home` is `$CODEX_HOME` when set.
pub fn count(app: &str, home: &Path, codex_home: Option<&Path>) -> Count {
    let mut walk = Walk { files: 0, visited: 0 };
    let done = match app {
        "claude-code" => walk.claude_code(&home.join(".claude").join("projects")),
        "codex" => walk.codex(&codex_home.map(Path::to_path_buf).unwrap_or_else(|| home.join(".codex"))),
        _ => return Count::None,
    };
    match done {
        Err(Stop::Unknown) => Count::Unknown,
        Err(Stop::Capped) => Count::Capped,
        Ok(()) if walk.files == 0 => Count::None,
        Ok(()) => Count::Some(walk.files),
    }
}

enum Stop {
    Capped,
    Unknown,
}

struct Walk {
    files: u32,
    visited: u32,
}

impl Walk {
    fn claude_code(&mut self, projects: &Path) -> Result<(), Stop> {
        for project in self.list(projects)? {
            if project.is_dir {
                self.markdown(&projects.join(&project.name).join("memory"), &["MEMORY.md"])?;
            }
        }
        Ok(())
    }

    fn codex(&mut self, codex: &Path) -> Result<(), Stop> {
        let v2 = codex.join("memories_v2");
        let root = if kind(&v2)? == Kind::Dir { v2 } else { codex.join("memories") };
        self.markdown(&root.join("extensions").join("ad_hoc").join("notes"), &[])?;
        if kind(&root.join("memory_summary.md"))? == Kind::File {
            self.add()?;
        }
        Ok(())
    }

    /// Counts the `.md` files directly in `dir`, but not `skip`.
    fn markdown(&mut self, dir: &Path, skip: &[&str]) -> Result<(), Stop> {
        for entry in self.list(dir)? {
            if entry.is_file && entry.name.ends_with(".md") && !skip.contains(&entry.name.as_str()) {
                self.add()?;
            }
        }
        Ok(())
    }

    fn add(&mut self) -> Result<(), Stop> {
        self.files += 1;
        if self.files > MAX_COUNTED { Err(Stop::Capped) } else { Ok(()) }
    }

    /// The entries of `dir`, by type without following links; a missing folder (or a link) is empty.
    fn list(&mut self, dir: &Path) -> Result<Vec<Entry>, Stop> {
        if kind(dir)? != Kind::Dir {
            return Ok(vec![]);
        }
        let mut entries = vec![];
        for entry in std::fs::read_dir(dir).map_err(|_| Stop::Unknown)? {
            self.visited += 1;
            if self.visited > MAX_VISITED {
                return Err(Stop::Unknown);
            }
            let entry = entry.map_err(|_| Stop::Unknown)?;
            // `file_type` does not follow a symlink: a link is neither a file nor a folder here.
            let kind = entry.file_type().map_err(|_| Stop::Unknown)?;
            entries.push(Entry { name: entry.file_name().to_string_lossy().into_owned(), is_dir: kind.is_dir(), is_file: kind.is_file() });
        }
        Ok(entries)
    }
}

struct Entry {
    name: String,
    is_dir: bool,
    is_file: bool,
}

#[derive(PartialEq)]
enum Kind {
    /// Missing, a link (never followed) or something else.
    None,
    Dir,
    File,
}

/// What is at `path`, without following a link. Only "not there" is `None`: a path that cannot be checked (no
/// permission) is `Unknown`, never counted as empty.
fn kind(path: &Path) -> Result<Kind, Stop> {
    match std::fs::symlink_metadata(path) {
        Ok(m) if m.is_dir() => Ok(Kind::Dir),
        Ok(m) if m.is_file() => Ok(Kind::File),
        Ok(_) => Ok(Kind::None),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Kind::None),
        Err(_) => Err(Stop::Unknown),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn files(dir: &Path, names: &[&str]) {
        fs::create_dir_all(dir).unwrap();
        for name in names {
            // Not text: counting must never read them.
            fs::write(dir.join(name), [0xff, 0xfe, 0x00]).unwrap();
        }
    }

    #[test]
    fn claude_code_counts_md_but_not_memory_index() {
        let home = tempfile::tempdir().unwrap();
        files(&home.path().join(".claude/projects/a/memory"), &["MEMORY.md", "x.md", "y.md", "z.txt"]);
        files(&home.path().join(".claude/projects/b/memory"), &["w.md"]);
        files(&home.path().join(".claude/projects/c"), &["not-memory.md"]);
        assert_eq!(count("claude-code", home.path(), None), Count::Some(3));
    }

    #[test]
    fn codex_counts_notes_and_the_summary() {
        let codex = tempfile::tempdir().unwrap();
        files(&codex.path().join("memories_v2/extensions/ad_hoc/notes"), &["a.md", "b.md"]);
        files(&codex.path().join("memories_v2"), &["memory_summary.md"]);
        assert_eq!(count("codex", Path::new("/nowhere"), Some(codex.path())), Count::Some(3));
    }

    #[test]
    fn codex_falls_back_to_memories_when_v2_is_missing() {
        let home = tempfile::tempdir().unwrap();
        files(&home.path().join(".codex/memories/extensions/ad_hoc/notes"), &["a.md"]);
        assert_eq!(count("codex", home.path(), None), Count::Some(1));
    }

    #[test]
    fn no_folder_is_none() {
        let home = tempfile::tempdir().unwrap();
        assert_eq!(count("claude-code", home.path(), None), Count::None);
        assert_eq!(count("codex", home.path(), None), Count::None);
        assert_eq!(count("cursor", home.path(), None), Count::None);
    }

    #[test]
    fn stops_at_999() {
        let home = tempfile::tempdir().unwrap();
        let names: Vec<String> = (0..1000).map(|i| format!("{i}.md")).collect();
        files(&home.path().join(".claude/projects/a/memory"), &names.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(count("claude-code", home.path(), None), Count::Capped);
    }

    #[test]
    fn too_many_entries_is_unknown() {
        let home = tempfile::tempdir().unwrap();
        let names: Vec<String> = (0..2001).map(|i| format!("{i}.txt")).collect();
        files(&home.path().join(".claude/projects/a/memory"), &names.iter().map(String::as_str).collect::<Vec<_>>());
        assert_eq!(count("claude-code", home.path(), None), Count::Unknown);
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_are_not_followed() {
        let home = tempfile::tempdir().unwrap();
        let elsewhere = tempfile::tempdir().unwrap();
        files(elsewhere.path(), &["a.md", "b.md"]);
        fs::create_dir_all(home.path().join(".claude/projects/a")).unwrap();
        std::os::unix::fs::symlink(elsewhere.path(), home.path().join(".claude/projects/a/memory")).unwrap();
        fs::create_dir_all(home.path().join(".claude/projects/b/memory")).unwrap();
        std::os::unix::fs::symlink(elsewhere.path().join("a.md"), home.path().join(".claude/projects/b/memory/link.md")).unwrap();
        assert_eq!(count("claude-code", home.path(), None), Count::None);
    }

    #[cfg(unix)]
    #[test]
    fn an_unreadable_folder_is_unknown_not_zero() {
        use std::os::unix::fs::PermissionsExt;
        let home = tempfile::tempdir().unwrap();
        let memory = home.path().join(".claude/projects/a/memory");
        files(&memory, &["a.md"]);
        fs::set_permissions(&memory, fs::Permissions::from_mode(0o000)).unwrap();
        let counted = count("claude-code", home.path(), None);
        // Root lists anything (some CI containers): the test only means something for other users.
        let listable = fs::read_dir(&memory).is_ok();
        fs::set_permissions(&memory, fs::Permissions::from_mode(0o755)).unwrap();
        if !listable {
            assert_eq!(counted, Count::Unknown);
        }
    }

    #[cfg(unix)]
    #[test]
    fn a_project_folder_that_cannot_be_searched_is_unknown_not_fewer() {
        use std::os::unix::fs::PermissionsExt;
        let home = tempfile::tempdir().unwrap();
        files(&home.path().join(".claude/projects/a/memory"), &["a.md"]);
        files(&home.path().join(".claude/projects/b/memory"), &["b.md"]);
        let b = home.path().join(".claude/projects/b");
        fs::set_permissions(&b, fs::Permissions::from_mode(0o600)).unwrap();
        let counted = count("claude-code", home.path(), None);
        let checkable = fs::symlink_metadata(b.join("memory")).is_ok();
        fs::set_permissions(&b, fs::Permissions::from_mode(0o755)).unwrap();
        if !checkable {
            assert_eq!(counted, Count::Unknown);
        }
    }

    #[cfg(unix)]
    #[test]
    fn nothing_is_opened() {
        use std::os::unix::fs::PermissionsExt;
        let home = tempfile::tempdir().unwrap();
        let memory = home.path().join(".claude/projects/a/memory");
        files(&memory, &["a.md", "b.md"]);
        // Files no one may open still count: only their names were read.
        for name in ["a.md", "b.md"] {
            fs::set_permissions(memory.join(name), fs::Permissions::from_mode(0o000)).unwrap();
        }
        assert_eq!(count("claude-code", home.path(), None), Count::Some(2));
    }

    #[test]
    fn the_json_is_what_the_card_reads() {
        assert_eq!(Count::None.json(), serde_json::Value::Null);
        assert_eq!(Count::Some(14).json(), 14);
        assert_eq!(Count::Capped.json(), "999+");
        assert_eq!(Count::Unknown.json(), "unknown");
    }
}
