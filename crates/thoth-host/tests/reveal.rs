//! `vault.reveal`: shows an open vault's folder in the file manager, or an entry in it selected. The webview names the
//! vault by its handle, so it can only ever reveal a folder the user opened, and an entry by a vault-relative path the
//! host checks itself: never a path it makes up, nothing outside the root, no symlink, nothing in `.thoth/`.
//! `vault.trash` (Delete… in the Private Space) takes the same checks, and never the root itself.
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use thoth_host::{Browser, FileManager, Host, HostConfig, HostResult, MemorySecretStore, Picker};

struct NoPicker;
impl Picker for NoPicker {
    fn pick_vault(&self) -> Option<PathBuf> {
        None
    }
    fn pick_source(&self, _: bool) -> Option<PathBuf> {
        None
    }
}

struct NoBrowser;
impl Browser for NoBrowser {
    fn open(&self, _: &str) -> HostResult<()> {
        Ok(())
    }
}

/// Records what it was asked to reveal instead of launching anything: the root, and the entry when there is one.
/// `trash` records the entry with no root entry of its own (`None` in the second place is never a reveal of an entry).
#[derive(Default)]
struct Recorder(Mutex<Vec<(PathBuf, Option<PathBuf>)>>, Mutex<Vec<PathBuf>>);
impl FileManager for Recorder {
    fn reveal(&self, root: &Path, entry: Option<&Path>) -> HostResult<()> {
        self.0.lock().unwrap().push((root.to_owned(), entry.map(Path::to_owned)));
        Ok(())
    }
    fn trash(&self, _root: &Path, entry: &Path) -> HostResult<()> {
        self.1.lock().unwrap().push(entry.to_owned());
        Ok(())
    }
}

fn host(allow: &Path, data: &Path, recorder: Arc<Recorder>) -> Host {
    Host::new(HostConfig {
        data_dir: Some(data.to_owned()),
        allow_roots: vec![allow.to_owned()],
        picker: Arc::new(NoPicker),
        events: Arc::new(|_, _| {}),
        disable_hardlink: false,
        secrets: Arc::new(MemorySecretStore::default()),
        browser: Arc::new(NoBrowser),
        file_manager: recorder,
        agent_search_dirs: None,
        link_preview_loopback: false,
    })
}

#[test]
fn reveals_only_the_root_of_an_open_vault_named_by_its_handle() {
    let base = tempfile::tempdir().unwrap();
    let vault = base.path().join("Notes");
    std::fs::create_dir(&vault).unwrap();
    let data = tempfile::tempdir().unwrap();
    let recorder = Arc::new(Recorder::default());
    let host = host(&vault, data.path(), recorder.clone());

    let opened = host.call("vault.open", &json!({ "root": vault.to_string_lossy() }), None).unwrap().0;
    let handle = opened["vault"].as_str().unwrap().to_owned();
    assert_eq!(host.call("vault.reveal", &json!({ "vault": handle }), None).unwrap().0, Value::Null);
    assert_eq!(*recorder.0.lock().unwrap(), vec![(thoth_host::paths::canonicalize_path(&vault).unwrap(), None)]);

    // A path, an unknown handle, a missing argument or request bytes reveal nothing.
    let refused =
        [json!({ "vault": vault.to_string_lossy() }), json!({ "vault": "vault_0000" }), json!({ "root": vault.to_string_lossy() }), json!({ "vault": 1 })];
    for args in refused {
        let code = host.call("vault.reveal", &args, None).unwrap_err().code;
        assert!(code == "BAD_HANDLE" || code == "BAD_ARGUMENT", "{args}: {code}");
    }
    assert_eq!(host.call("vault.reveal", &json!({ "vault": handle }), Some(b"x")).unwrap_err().code, "BAD_ARGUMENT");

    // A closed vault cannot be revealed.
    host.call("vault.close", &json!({ "vault": handle }), None).unwrap();
    assert_eq!(host.call("vault.reveal", &json!({ "vault": handle }), None).unwrap_err().code, "BAD_HANDLE");
    assert_eq!(recorder.0.lock().unwrap().len(), 1);
}

#[test]
fn reveals_a_file_or_folder_inside_the_vault_selected_and_nothing_else() {
    let base = tempfile::tempdir().unwrap();
    let vault = base.path().join("Notes");
    std::fs::create_dir_all(vault.join("Plans/Deep")).unwrap();
    std::fs::create_dir_all(vault.join(".thoth")).unwrap();
    std::fs::write(vault.join("Plans/Deep/Q3.md"), "# Q3\n").unwrap();
    std::fs::write(vault.join(".thoth/order.json"), "{}").unwrap();
    std::fs::write(base.path().join("Outside.md"), "# Outside\n").unwrap();
    #[cfg(unix)]
    {
        std::os::unix::fs::symlink(base.path().join("Outside.md"), vault.join("Link.md")).unwrap();
        std::os::unix::fs::symlink(base.path(), vault.join("LinkDir")).unwrap();
    }
    let data = tempfile::tempdir().unwrap();
    let recorder = Arc::new(Recorder::default());
    let host = host(&vault, data.path(), recorder.clone());
    let opened = host.call("vault.open", &json!({ "root": vault.to_string_lossy() }), None).unwrap().0;
    let handle = opened["vault"].as_str().unwrap().to_owned();
    let root = thoth_host::paths::canonicalize_path(&vault).unwrap();

    // A page and a folder go to the file manager as the entry, under the canonical root.
    for (path, entry) in [("Plans/Deep/Q3.md", root.join("Plans").join("Deep").join("Q3.md")), ("Plans", root.join("Plans"))] {
        assert_eq!(host.call("vault.reveal", &json!({ "vault": handle, "path": path }), None).unwrap().0, Value::Null, "{path}");
        assert_eq!(recorder.0.lock().unwrap().last().cloned(), Some((root.clone(), Some(entry))), "{path}");
    }
    // A null path is the root, as before.
    host.call("vault.reveal", &json!({ "vault": handle, "path": null }), None).unwrap();
    assert_eq!(recorder.0.lock().unwrap().last().cloned(), Some((root.clone(), None)));
    let shown = recorder.0.lock().unwrap().len();

    // Outside the root, a parent segment, an absolute path, a missing entry, the reserved folder, a symlink (to a file
    // or through a folder): refused, and nothing is launched.
    let mut refused = vec![
        ("../Outside.md", "UNSAFE_PATH"),
        ("Plans/../../Outside.md", "UNSAFE_PATH"),
        ("/etc/passwd", "UNSAFE_PATH"),
        ("", "UNSAFE_PATH"),
        ("Plans\\Deep", "UNSAFE_PATH"),
        ("Nope.md", "ENOENT"),
        (".thoth", "NOT_ALLOWED"),
        (".thoth/order.json", "NOT_ALLOWED"),
        (".THOTH/order.json", "NOT_ALLOWED"),
    ];
    if cfg!(unix) {
        refused.push(("Link.md", "UNSAFE_PATH"));
        refused.push(("LinkDir/Outside.md", "UNSAFE_PATH"));
    }
    for (path, code) in refused {
        let error = host.call("vault.reveal", &json!({ "vault": handle, "path": path }), None).unwrap_err();
        assert_eq!(error.code, code, "{path}: {}", error.message);
    }
    assert_eq!(host.call("vault.reveal", &json!({ "vault": handle, "path": 7 }), None).unwrap_err().code, "BAD_ARGUMENT");
    assert_eq!(recorder.0.lock().unwrap().len(), shown);
}

#[test]
fn trashes_a_file_or_folder_inside_the_vault_and_nothing_else() {
    let base = tempfile::tempdir().unwrap();
    let vault = base.path().join("Notes");
    std::fs::create_dir_all(vault.join("Plans")).unwrap();
    std::fs::create_dir_all(vault.join(".thoth")).unwrap();
    std::fs::write(vault.join("Plans/Q3.md"), "# Q3\n").unwrap();
    std::fs::write(base.path().join("Outside.md"), "# Outside\n").unwrap();
    #[cfg(unix)]
    std::os::unix::fs::symlink(base.path().join("Outside.md"), vault.join("Link.md")).unwrap();
    let data = tempfile::tempdir().unwrap();
    let recorder = Arc::new(Recorder::default());
    let host = host(&vault, data.path(), recorder.clone());
    let opened = host.call("vault.open", &json!({ "root": vault.to_string_lossy() }), None).unwrap().0;
    let handle = opened["vault"].as_str().unwrap().to_owned();
    let root = thoth_host::paths::canonicalize_path(&vault).unwrap();

    host.call("vault.trash", &json!({ "vault": handle, "path": "Plans/Q3.md" }), None).unwrap();
    host.call("vault.trash", &json!({ "vault": handle, "path": "Plans" }), None).unwrap();
    assert_eq!(*recorder.1.lock().unwrap(), vec![root.join("Plans").join("Q3.md"), root.join("Plans")]);

    let mut refused = vec![
        json!({ "vault": handle, "path": "" }),
        json!({ "vault": handle, "path": "../Outside.md" }),
        json!({ "vault": handle, "path": "/etc/passwd" }),
        json!({ "vault": handle, "path": ".thoth" }),
        json!({ "vault": handle, "path": "Nope.md" }),
        json!({ "vault": handle }),
        json!({ "vault": vault.to_string_lossy(), "path": "Plans" }),
    ];
    if cfg!(unix) {
        refused.push(json!({ "vault": handle, "path": "Link.md" }));
    }
    for args in refused {
        assert!(host.call("vault.trash", &args, None).is_err(), "{args}");
    }
    assert_eq!(recorder.1.lock().unwrap().len(), 2);
}

/// ADR-0051 rule 5: Obsidian's settings folder can be read through the file API but never written, renamed into or out
/// of, removed or created, in any letter case.
#[test]
fn the_file_api_reads_obsidian_settings_and_never_writes_them() {
    let base = tempfile::tempdir().unwrap();
    let vault = base.path().join("Notes");
    std::fs::create_dir_all(vault.join(".obsidian")).unwrap();
    std::fs::write(vault.join(".obsidian/daily-notes.json"), r#"{"folder":"Daily"}"#).unwrap();
    std::fs::write(vault.join("Page.md"), "# Page\n").unwrap();
    let data = tempfile::tempdir().unwrap();
    let host = host(&vault, data.path(), Arc::new(Recorder::default()));
    let handle = host.call("vault.open", &json!({ "root": vault.to_string_lossy() }), None).unwrap().0["vault"].as_str().unwrap().to_owned();

    let read = host.call("fs.read", &json!({ "vault": handle, "path": ".obsidian/daily-notes.json" }), None).unwrap().1.unwrap();
    assert_eq!(read, br#"{"folder":"Daily"}"#);

    let refused = [
        ("fs.write", json!({ "vault": handle, "path": ".obsidian/daily-notes.json", "exclusive": false })),
        ("fs.write", json!({ "vault": handle, "path": ".Obsidian/new.json", "exclusive": true })),
        ("fs.mkdirp", json!({ "vault": handle, "dir": ".obsidian/plugins" })),
        ("fs.rename", json!({ "vault": handle, "from": "Page.md", "to": ".obsidian/Page.md", "noReplace": true })),
        ("fs.rename", json!({ "vault": handle, "from": ".obsidian/daily-notes.json", "to": "x.json", "noReplace": true })),
        ("fs.remove", json!({ "vault": handle, "path": ".OBSIDIAN" })),
    ];
    for (command, args) in refused {
        let bytes: Option<&[u8]> = if command == "fs.write" { Some(b"{}") } else { None };
        assert_eq!(host.call(command, &args, bytes).unwrap_err().code, "NOT_ALLOWED", "{command} {args}");
    }
    assert_eq!(std::fs::read_to_string(vault.join(".obsidian/daily-notes.json")).unwrap(), r#"{"folder":"Daily"}"#);
    assert!(vault.join("Page.md").exists());
}

/// ADR-0051 rule 4: before a picked folder is opened, the host says what it holds (Markdown anywhere the index walks,
/// Obsidian's settings, Thoth's folder) and writes nothing, not even `.thoth/`.
#[test]
fn inspects_a_folder_before_it_is_opened_and_writes_nothing() {
    let base = tempfile::tempdir().unwrap();
    let data = tempfile::tempdir().unwrap();
    let host = host(base.path(), data.path(), Arc::new(Recorder::default()));
    let inspect = |dir: &Path| host.call("vault.inspect", &json!({ "root": dir.to_string_lossy() }), None).map(|r| r.0);

    let empty = base.path().join("Empty");
    std::fs::create_dir_all(empty.join(".obsidian")).unwrap();
    std::fs::write(empty.join(".obsidian/Hidden.md"), "# not a page\n").unwrap();
    std::fs::write(empty.join("photo.png"), b"png").unwrap();
    assert_eq!(inspect(&empty).unwrap(), json!({ "markdown": false, "obsidian": true, "thoth": false }));
    assert!(!empty.join(".thoth").exists());

    let notes = base.path().join("Notes");
    std::fs::create_dir_all(notes.join("Deep/Deeper")).unwrap();
    std::fs::write(notes.join("Deep/Deeper/Idea.MD"), "# Idea\n").unwrap();
    assert_eq!(inspect(&notes).unwrap(), json!({ "markdown": true, "obsidian": false, "thoth": false }));
    assert!(!notes.join(".thoth").exists());

    // Outside what the user picked or the embedder trusts: refused, like `vault.open`.
    let other = tempfile::tempdir().unwrap();
    assert_eq!(inspect(other.path()).unwrap_err().code, "NOT_ALLOWED");
}

/// `fs.readMany` (the memory folder's batched read): each file as `fs.read` reads it, never one outside the root, and
/// limits on paths and bytes.
#[test]
fn read_many_reads_in_order_and_keeps_its_limits() {
    use base64::Engine;
    let base = tempfile::tempdir().unwrap();
    let vault = base.path().join("Notes");
    std::fs::create_dir(&vault).unwrap();
    std::fs::write(vault.join("a.md"), "alpha").unwrap();
    std::fs::write(base.path().join("outside.md"), "secret").unwrap();
    let data = tempfile::tempdir().unwrap();
    let host = host(&vault, data.path(), Arc::new(Recorder::default()));
    let handle = host.call("vault.open", &json!({ "root": vault.to_string_lossy() }), None).unwrap().0["vault"].as_str().unwrap().to_owned();

    let got = host.call("fs.readMany", &json!({ "vault": handle, "paths": ["a.md", "../outside.md", "gone.md"] }), None).unwrap().0;
    assert_eq!(got, json!([base64::engine::general_purpose::STANDARD.encode("alpha"), null, null]));

    let many: Vec<String> = (0..257).map(|i| format!("{i}.md")).collect();
    let err = host.call("fs.readMany", &json!({ "vault": handle, "paths": many }), None).unwrap_err();
    assert_eq!(err.code, "BAD_ARGUMENT");

    let big = vec![b'x'; 12 * 1024 * 1024];
    for name in ["b1.md", "b2.md", "b3.md"] {
        std::fs::write(vault.join(name), &big).unwrap();
    }
    let err = host.call("fs.readMany", &json!({ "vault": handle, "paths": ["b1.md", "b2.md", "b3.md"] }), None).unwrap_err();
    assert_eq!(err.code, "TOO_LARGE");
}

/// Undo of a memory an agent saved: `vault.trash` with `expectedHash` moves the file only while it still has that hash.
#[test]
fn trash_with_an_expected_hash_moves_only_an_unchanged_file() {
    use sha2::{Digest, Sha256};
    let base = tempfile::tempdir().unwrap();
    let vault = base.path().join("Notes");
    std::fs::create_dir_all(vault.join("Memory")).unwrap();
    std::fs::write(vault.join("Memory/a.md"), "saved").unwrap();
    let data = tempfile::tempdir().unwrap();
    let recorder = Arc::new(Recorder::default());
    let host = host(&vault, data.path(), recorder.clone());
    let handle = host.call("vault.open", &json!({ "root": vault.to_string_lossy() }), None).unwrap().0["vault"].as_str().unwrap().to_owned();
    let saved: String = Sha256::digest(b"saved").iter().map(|b| format!("{b:02x}")).collect();

    std::fs::write(vault.join("Memory/a.md"), "edited").unwrap();
    let err = host.call("vault.trash", &json!({ "vault": handle, "path": "Memory/a.md", "expectedHash": saved }), None).unwrap_err();
    assert_eq!(err.code, "CONFLICT");
    assert!(recorder.1.lock().unwrap().is_empty());

    std::fs::write(vault.join("Memory/a.md"), "saved").unwrap();
    host.call("vault.trash", &json!({ "vault": handle, "path": "Memory/a.md", "expectedHash": saved }), None).unwrap();
    assert_eq!(recorder.1.lock().unwrap().len(), 1);
}
