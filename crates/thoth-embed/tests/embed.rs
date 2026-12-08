//! The real program. The model tests are skipped unless THOTH_EMBED_MODEL_DIR (a folder with `model.onnx`, its
//! weights file and `tokenizer.json`; `config.json` is written for voyage-4-nano if missing) and ORT_DYLIB_PATH
//! (ONNX Runtime 1.28.0) are set. Reference vectors: tests/memory-bench/meaning/embed.py with ORT 1.28.0.

use serde_json::{Value, json};
use std::io::{BufRead, BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::time::Instant;

const REFERENCE: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/testdata/voyage-reference.json");
const BIN: &str = env!("CARGO_BIN_EXE_thoth-embed");

/// The owner's voyage-4-nano settings (plan Part B).
fn voyage_config() -> Value {
    json!({
        "queryPrefix": "Represent the query for retrieving supporting documents: ",
        "passagePrefix": "Represent the document for retrieval: ",
        "dims": 2048,
        "maxTokens": 1024,
        "pooling": "mean",
    })
}

fn scratch(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("thoth-embed-test-{}-{name}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// The model folder, with a config.json: the given folder if it has one, else a scratch folder linking its files.
fn model_dir() -> Option<PathBuf> {
    std::env::var_os("ORT_DYLIB_PATH")?;
    let dir = PathBuf::from(std::env::var_os("THOTH_EMBED_MODEL_DIR")?);
    if dir.join("config.json").exists() {
        return Some(dir);
    }
    let copy = scratch("model");
    for entry in std::fs::read_dir(&dir).unwrap() {
        let from = entry.unwrap().path();
        link(&from, &copy.join(from.file_name().unwrap()));
    }
    std::fs::write(copy.join("config.json"), voyage_config().to_string()).unwrap();
    Some(copy)
}

#[cfg(unix)]
fn link(from: &Path, to: &Path) {
    std::os::unix::fs::symlink(from, to).unwrap();
}

#[cfg(not(unix))]
fn link(from: &Path, to: &Path) {
    std::fs::copy(from, to).unwrap();
}

struct Program {
    child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
}

impl Program {
    fn start(dir: &Path) -> Program {
        let mut child = Command::new(BIN).arg(dir).stdin(Stdio::piped()).stdout(Stdio::piped()).spawn().unwrap();
        let stdin = child.stdin.take().unwrap();
        let stdout = BufReader::new(child.stdout.take().unwrap());
        Program { child, stdin, stdout }
    }

    fn ask(&mut self, line: &str) -> Value {
        self.stdin.write_all(format!("{line}\n").as_bytes()).unwrap();
        self.stdin.flush().unwrap();
        let mut reply = String::new();
        self.stdout.read_line(&mut reply).unwrap();
        serde_json::from_str(&reply).unwrap_or_else(|e| panic!("not a JSON line ({e}): {reply:?}"))
    }

    fn embed(&mut self, kind: &str, texts: &[&str]) -> Vec<Vec<f32>> {
        let reply = self.ask(&json!({"op": "embed", "kind": kind, "texts": texts}).to_string());
        serde_json::from_value(reply["vectors"].clone()).unwrap_or_else(|_| panic!("no vectors: {reply}"))
    }

    fn close(mut self) -> i32 {
        drop(self.stdin);
        self.child.wait().unwrap().code().unwrap()
    }
}

fn cosine(a: &[f32], b: &[f32]) -> f64 {
    let dot: f64 = a.iter().zip(b).map(|(x, y)| f64::from(*x) * f64::from(*y)).sum();
    let norm = |v: &[f32]| v.iter().map(|x| f64::from(*x).powi(2)).sum::<f64>().sqrt();
    dot / (norm(a) * norm(b))
}

#[test]
fn version_names_the_protocol() {
    let out = Command::new(BIN).arg("--version").output().unwrap();
    assert!(out.status.success());
    assert_eq!(String::from_utf8(out.stdout).unwrap(), "{\"protocol\":1}\n");
}

#[test]
fn a_folder_without_a_model_is_one_error_line_and_exit_1() {
    let dir = scratch("empty");
    let out = Command::new(BIN).arg(&dir).stdin(Stdio::null()).output().unwrap();
    assert_eq!(out.status.code(), Some(1));
    let text = String::from_utf8(out.stdout).unwrap();
    assert_eq!(text.lines().count(), 1);
    assert!(serde_json::from_str::<Value>(&text).unwrap()["error"].is_string());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn vectors_match_the_reference_and_bad_requests_do_not_stop_it() {
    let Some(dir) = model_dir() else { return eprintln!("skipped: set THOTH_EMBED_MODEL_DIR and ORT_DYLIB_PATH") };
    let reference: Value = serde_json::from_slice(&std::fs::read(REFERENCE).unwrap()).unwrap();
    let mut program = Program::start(&dir);
    let mut lowest = f64::MAX;
    let mut got = Vec::new();
    for kind in ["passage", "query"] {
        let items = reference[kind].as_array().unwrap();
        let texts: Vec<&str> = items.iter().map(|i| i["text"].as_str().unwrap()).collect();
        let vectors = program.embed(kind, &texts);
        assert_eq!(vectors.len(), texts.len());
        for (item, v) in items.iter().zip(&vectors) {
            let want: Vec<f32> = serde_json::from_value(item["vector"].clone()).unwrap();
            assert_eq!(v.len(), 2048);
            let c = cosine(v, &want);
            eprintln!("{kind} cosine {c:.6}");
            assert!(c >= 0.999, "{kind} {:?}: cosine {c}", item["text"]);
            lowest = lowest.min(c);
        }
        got.push(vectors);
    }
    eprintln!("lowest cosine {lowest:.6}");

    // The Thai query ("who looks after the sync server") lands nearest Jay, who set up the server.
    let thai = &got[1][1];
    let nearest = (0..got[0].len()).max_by(|&a, &b| cosine(thai, &got[0][a]).total_cmp(&cosine(thai, &got[0][b]))).unwrap();
    assert!(reference["passage"][nearest]["text"].as_str().unwrap().starts_with("Jay"), "nearest is passage {nearest}");

    // A bad request gets an error reply and the program serves on.
    assert!(program.ask(r#"{"op":"embed","kind":"query","texts":"#)["error"].is_string());
    assert!(program.ask(r#"{"op":"rerank","kind":"query","texts":["a"]}"#)["error"].is_string());
    let one = program.embed("query", &["ใครดูแลเซิร์ฟเวอร์ซิงก์"]); // REVIEW: Thai test string
    assert!(cosine(&one[0], thai) > 0.9999, "the same text gives the same vector");

    // Warm speed of one query, as recall would ask.
    let mut times: Vec<f64> = (0..10)
        .map(|_| {
            let t = Instant::now();
            program.embed("query", &["which typeface do titles use"]);
            t.elapsed().as_secs_f64() * 1000.0
        })
        .collect();
    times.sort_by(f64::total_cmp);
    eprintln!("warm query embed: median {:.1} ms, max {:.1} ms", times[5], times[9]);

    assert_eq!(program.close(), 0);
}
