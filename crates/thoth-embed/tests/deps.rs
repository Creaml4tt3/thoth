//! Spec part 8: the program has no network code. No HTTP or async-network crate may enter its dependency tree.

use std::process::Command;

#[test]
fn no_network_crate_in_the_tree() {
    let cargo = std::env::var_os("CARGO").unwrap_or_else(|| "cargo".into());
    let out = Command::new(cargo)
        .args(["tree", "--offline", "--prefix", "none", "--format", "{p}", "-e", "normal,build", "--manifest-path"])
        .arg(concat!(env!("CARGO_MANIFEST_DIR"), "/Cargo.toml"))
        .output()
        .unwrap();
    assert!(out.status.success(), "cargo tree failed: {}", String::from_utf8_lossy(&out.stderr));
    let tree = String::from_utf8(out.stdout).unwrap();
    assert!(tree.lines().any(|l| l.starts_with("ort ")), "cargo tree gave no ort line:\n{tree}");
    for name in ["reqwest", "hyper", "ureq", "tokio"] {
        let found: Vec<&str> = tree.lines().filter(|l| l.split(' ').next() == Some(name)).collect();
        assert!(found.is_empty(), "{name} is in the tree: {found:?}");
    }
}
