//! Meaning search with the real program and model. Skipped unless THOTH_EMBED_MODEL_DIR (voyage-4-nano's folder;
//! `config.json` is added in a scratch copy if missing) and ORT_DYLIB_PATH (ONNX Runtime 1.28.0) are set. The program
//! is THOTH_EMBED_BIN, else `crates/thoth-embed/target/release/thoth-embed` (`cargo build --release` there).
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use thoth_host::meaning::{EmbedKind, EmbedProgram, Embedder, MeaningIndex, ModelKey, Program, cosine};

/// The owner's voyage-4-nano settings (plan Part B), as thoth-embed's own test writes them.
const CONFIG: &str = r#"{"queryPrefix":"Represent the query for retrieving supporting documents: ","passagePrefix":"Represent the document for retrieval: ","dims":2048,"maxTokens":1024,"pooling":"mean"}"#;

/// The test sentences proposed for `meaning.json` (`testQuery`, `testPassage`), and one off-topic passage.
const QUERY: &str = "Which typeface do the headings use?";
const PASSAGE: &str = "Titles are set in Inter Bold; body text uses Source Serif.";
const OFF_TOPIC: &str = "The invoice for the plumber is due on Friday.";

fn program(scratch: &Path) -> Option<Program> {
    let ort = PathBuf::from(std::env::var_os("ORT_DYLIB_PATH")?);
    let model = PathBuf::from(std::env::var_os("THOTH_EMBED_MODEL_DIR")?);
    let exe = std::env::var_os("THOTH_EMBED_BIN")
        .map(PathBuf::from)
        .unwrap_or_else(|| Path::new(env!("CARGO_MANIFEST_DIR")).join("../thoth-embed/target/release/thoth-embed"));
    assert!(exe.is_file(), "build thoth-embed first: {}", exe.display());
    let model = if model.join("config.json").exists() {
        model
    } else {
        for entry in std::fs::read_dir(&model).unwrap() {
            let from = entry.unwrap().path();
            #[cfg(unix)]
            std::os::unix::fs::symlink(&from, scratch.join(from.file_name().unwrap())).unwrap();
            #[cfg(not(unix))]
            std::fs::copy(&from, scratch.join(from.file_name().unwrap())).unwrap();
        }
        std::fs::write(scratch.join("config.json"), CONFIG).unwrap();
        scratch.to_path_buf()
    };
    Some(Program { exe, ort: Some(ort), model })
}

#[test]
fn the_real_model_places_a_paraphrase_near_its_passage_and_the_index_keeps_it() {
    let scratch = tempfile::tempdir().unwrap();
    let Some(p) = program(scratch.path()) else {
        eprintln!("skipped: THOTH_EMBED_MODEL_DIR and ORT_DYLIB_PATH are not set");
        return;
    };
    let e = Embedder::new(EmbedProgram::new(move || Ok(p.clone())), Duration::from_secs(60));
    let t = Instant::now();
    let query = e.embed(EmbedKind::Query, &[QUERY.into()], Duration::from_secs(120)).unwrap().remove(0);
    let first = t.elapsed();
    let t = Instant::now();
    let passages = e.embed(EmbedKind::Passage, &[PASSAGE.into(), OFF_TOPIC.into()], Duration::from_secs(60)).unwrap();
    let warm = t.elapsed();
    assert_eq!(query.len(), 2048);
    let (near, far) = (cosine(&query, &passages[0]), cosine(&query, &passages[1]));
    eprintln!("near {near:.3}, far {far:.3}; first call {first:?} (loads the model), warm call {warm:?}");
    // `testMin` 0.45 sits between them with room: a broken model, wrong prefixes or garbage vectors land far below.
    assert!(near >= 0.45 && far < 0.45, "near {near}, far {far}");

    std::fs::create_dir(scratch.path().join("index")).unwrap();
    // Canonical, as index_home gives it: SQLite refuses a link in the path.
    let index_dir = scratch.path().join("index").canonicalize().unwrap();
    let key = ModelKey { id: "voyage-4-nano".into(), version: "q4-test".into() };
    let index = MeaningIndex::open(&index_dir, &key).unwrap();
    index.put(&[("memory:fonts.md".into(), "h".into(), passages[0].clone())]).unwrap();
    let back = index.get(&[("memory:fonts.md".into(), "h".into())]).unwrap();
    assert_eq!(back["memory:fonts.md"], passages[0]);
    e.stop();
    assert!(!e.running());
}
