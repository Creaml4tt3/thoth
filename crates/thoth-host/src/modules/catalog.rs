//! What the modules can install. OCR: the program for this target (`runtime.json`, compiled in) and the models (the
//! signed model list, or its compiled-in copy). Meaning search: its own signed list, `meaning.json` (`MeaningList`),
//! with the program and the model; ONNX Runtime is the one in `runtime.json`, shared with OCR. Every URL is under
//! `https://download.thothnotes.com/modules/`, every file name is a plain name and every version a plain folder name,
//! whatever list they come from.
use super::TARGET;
use crate::error::{HostError, HostResult};
use crate::updates::Version;
use serde::Deserialize;

pub const BASE: &str = "https://download.thothnotes.com/modules/";
/// Where the signed list is read (`models.json.sig` next to it).
pub const LIST_URL: &str = "https://download.thothnotes.com/modules/models.json";
const RUNTIME_JSON: &str = include_str!("runtime.json");
const MODELS_JSON: &str = include_str!("models.json");
/// Where the meaning search list is read (`meaning.json.sig` next to it).
pub const MEANING_URL: &str = "https://download.thothnotes.com/modules/meaning.json";
const MEANING_JSON: &str = include_str!("meaning.json");
/// The minisign public key of both signed lists (Tauri's format: base64 of the `.pub` file's text).
pub(crate) const PUBLIC_KEY: &str = include_str!("modules.pub");

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ModelId {
    Fast,
    Second,
}

impl ModelId {
    pub const ALL: [ModelId; 2] = [ModelId::Fast, ModelId::Second];
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Fast => "fast",
            Self::Second => "second",
        }
    }
    pub fn parse(text: &str) -> Option<Self> {
        Self::ALL.into_iter().find(|m| m.as_str() == text)
    }
}

/// One file to download: gzip at `url`, `size` and `sha256` of the `.gz`; saved as `name`.
#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct ModuleFile {
    pub name: String,
    pub url: String,
    pub size: u64,
    pub sha256: String,
    #[serde(default)]
    pub targets: Option<Vec<String>>,
    #[serde(default)]
    pub executable: bool,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelEntry {
    pub id: ModelId,
    pub version: String,
    pub preset: String,
    pub min_app: String,
    pub protocol: u32,
    pub files: Vec<ModuleFile>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct TestImage {
    pub file: ModuleFile,
    pub expect: Vec<String>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct List {
    pub serial: u64,
    pub models: Vec<ModelEntry>,
    pub test: TestImage,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct Runtime {
    pub version: String,
    pub protocol: u32,
    pub onnxruntime: String,
    pub targets: std::collections::BTreeMap<String, Vec<ModuleFile>>,
}

#[derive(Clone, Debug)]
pub struct Catalog {
    pub runtime: Runtime,
    pub list: List,
}

impl Catalog {
    /// The app's own copy: `runtime.json` and the fallback list.
    pub fn compiled() -> Catalog {
        // Both are checked by tests (`the_compiled_list_is_good...`); a broken copy is a build that can't ship.
        let runtime = serde_json::from_str(RUNTIME_JSON).expect("runtime.json");
        Catalog { runtime, list: parse_list(MODELS_JSON.as_bytes()).expect("models.json") }
    }

    /// The signed list, checked with the compiled-in key: `serial` not below `last_serial` (the same list is read again
    /// after every restart; an older one is a rollback), every URL under `BASE`.
    pub fn from_signed(json: &[u8], sig: &str, last_serial: u64) -> HostResult<Catalog> {
        Self::from_signed_with(json, sig, last_serial, PUBLIC_KEY)
    }

    pub(crate) fn from_signed_with(json: &[u8], sig: &str, last_serial: u64, key: &str) -> HostResult<Catalog> {
        verify(json, sig, key)?;
        let list = parse_list(json)?;
        if list.serial < last_serial {
            return Err(HostError::not_allowed(format!("the model list's serial {} is below {last_serial}", list.serial)));
        }
        Ok(Catalog { runtime: Self::compiled().runtime, list })
    }

    /// The program files for this target; `None`: OCR isn't available in this build.
    pub fn runtime_files(&self) -> Option<&[ModuleFile]> {
        self.runtime.targets.get(TARGET).map(Vec::as_slice).filter(|f| !f.is_empty())
    }

    /// The newest entry for `id` this app can run: `minApp` <= `app` and the runtime's protocol.
    pub fn model(&self, id: ModelId, app: &Version) -> Option<&ModelEntry> {
        let runnable = |m: &&ModelEntry| m.id == id && m.protocol == self.runtime.protocol && Version::parse(&m.min_app).is_some_and(|min| min <= *app);
        // The list names a model once (its newest), but a list with several is read the same way: the last one wins.
        self.list.models.iter().rfind(runnable)
    }
}

/// The meaning search list, `meaning.json`, signed as `models.json` (`meaning.json.sig`, the same key and scheme). Its own
/// list because apps already shipped accept only `fast` and `second` in `models.json` and would refuse the whole list,
/// OCR updates included, for an unknown id. The layout (every field required unless marked):
///
/// ```json
/// {
///   "serial": 1,                         // never lower than the last one this app read (a rollback otherwise)
///   "program": {                         // thoth-embed, the same version on every target
///     "version": "0.1.0",                // a plain folder name: <app-data>/modules/ocr/meaning/program/<version>/
///     "protocol": 1,                     // thoth-embed --version; this app speaks meaning::PROTOCOL
///     "targets": {                       // a target missing here is not offered meaning search
///       "aarch64-apple-darwin": [
///         { "name": "thoth-embed", "url": "https://download.thothnotes.com/modules/meaning/program/0.1.0/aarch64-apple-darwin/thoth-embed.gz",
///           "size": 1234567, "sha256": "<sha256 of the .gz>", "executable": true },
///         { "name": "NOTICE.txt", "url": "…/NOTICE.txt.gz", "size": 1234, "sha256": "…" }
///       ],
///       "x86_64-pc-windows-msvc": [ { "name": "thoth-embed.exe", …, "executable": true }, … ],
///       "x86_64-unknown-linux-gnu": [ … ]
///     }
///   },
///   "models": [                          // the newest runnable entry wins (minApp, protocol)
///     {
///       "id": "voyage-4-nano",           // [a-z0-9-]; with the version, the key of every stored vector
///       "version": "q4-20261207",        // folder <app-data>/modules/ocr/meaning/models/<id>.<version>/
///       "minApp": "0.13.0",
///       "protocol": 1,                   // must equal the program's
///       "files": [                       // model.onnx, its weights, tokenizer.json, config.json, NOTICE; `targets` optional
///         { "name": "model.onnx", "url": "https://download.thothnotes.com/modules/meaning/models/voyage-4-nano/q4-20261207/model.onnx.gz",
///           "size": 123, "sha256": "…" },
///         { "name": "model_q4.onnx_data", … }, { "name": "tokenizer.json", … }, { "name": "config.json", … }
///       ],
///       "testQuery": "Which typeface do the headings use?",                          // embedded as a query and a
///       "testPassage": "Titles are set in Inter Bold; body text uses Source Serif.", // passage before a new model
///       "testMin": 0.45,                 // is switched in: their cosine must be at least this, else the old one stays
///                                        // (voyage-4-nano: 0.589; an off-topic passage 0.135; tests/meaning.rs)
///       "floor": 0.30, "sure": 0.56,     // below floor: no meaning match; floor..sure: a weak match (spec part 5)
///       "k": 60                          // the reciprocal rank fusion constant
///     }
///   ]
/// }
/// ```
///
/// ONNX Runtime is not in this list: it is `runtime.json`'s, the one OCR uses, downloaded once for both.
#[derive(Clone, Debug, PartialEq, Deserialize)]
pub struct MeaningList {
    pub serial: u64,
    pub program: MeaningProgram,
    pub models: Vec<MeaningEntry>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize)]
pub struct MeaningProgram {
    pub version: String,
    pub protocol: u32,
    pub targets: std::collections::BTreeMap<String, Vec<ModuleFile>>,
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MeaningEntry {
    pub id: String,
    pub version: String,
    pub min_app: String,
    pub protocol: u32,
    pub files: Vec<ModuleFile>,
    pub test_query: String,
    pub test_passage: String,
    pub test_min: f32,
    pub floor: f32,
    pub sure: f32,
    pub k: u32,
}

impl MeaningEntry {
    /// Its folder in the store: `<id>.<version>`, so the folder alone names the model (`ModelKey::installed`).
    pub fn folder(&self) -> String {
        format!("{}.{}", self.id, self.version)
    }
}

impl MeaningList {
    /// The app's own copy. Empty until the module is published: nothing is offered before the signed list is read.
    pub fn compiled() -> MeaningList {
        // Checked by `the_compiled_meaning_list_is_good`: a broken copy is a build that can't ship.
        parse_meaning(MEANING_JSON.as_bytes()).expect("meaning.json")
    }

    /// The signed list, checked as `Catalog::from_signed`: the compiled-in key, a serial not below `last_serial`.
    pub fn from_signed(json: &[u8], sig: &str, last_serial: u64) -> HostResult<MeaningList> {
        Self::from_signed_with(json, sig, last_serial, PUBLIC_KEY)
    }

    pub(crate) fn from_signed_with(json: &[u8], sig: &str, last_serial: u64, key: &str) -> HostResult<MeaningList> {
        verify(json, sig, key)?;
        let list = parse_meaning(json)?;
        if list.serial < last_serial {
            return Err(HostError::not_allowed(format!("the meaning list's serial {} is below {last_serial}", list.serial)));
        }
        Ok(list)
    }

    /// thoth-embed's files for this target; `None`: not offered here.
    pub fn program_files(&self) -> Option<&[ModuleFile]> {
        self.program.targets.get(TARGET).map(Vec::as_slice).filter(|f| !f.is_empty())
    }

    /// The newest model this app can run: `minApp` <= `app`, and the program and the model speak this app's protocol.
    pub fn model(&self, app: &Version) -> Option<&MeaningEntry> {
        if self.program.protocol != crate::meaning::PROTOCOL {
            return None;
        }
        self.models.iter().rfind(|m| m.protocol == self.program.protocol && Version::parse(&m.min_app).is_some_and(|min| min <= *app))
    }
}

/// Reads a meaning list strictly: as `parse_list`, and thresholds that make sense.
pub fn parse_meaning(json: &[u8]) -> HostResult<MeaningList> {
    let list: MeaningList = serde_json::from_slice(json).map_err(|e| HostError::bad_argument(format!("the meaning list is not valid: {e}")))?;
    plain_name(&list.program.version)?;
    for f in list.program.targets.values().flatten().chain(list.models.iter().flat_map(|m| &m.files)) {
        check_file(f)?;
    }
    for m in &list.models {
        let id_ok = !m.id.is_empty() && m.id.len() <= 40 && m.id.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-');
        let sensible = (-1.0..=1.0).contains(&m.floor) && m.floor <= m.sure && m.sure <= 1.0 && (-1.0..=1.0).contains(&m.test_min) && m.k >= 1;
        if !id_ok || !sensible {
            return Err(HostError::bad_argument(format!("the meaning model {:?} {:?} is not valid", m.id, m.version)));
        }
        plain_name(&m.version)?;
        plain_name(&m.folder())?;
    }
    Ok(list)
}

/// Reads a list strictly: every URL under `BASE`, every name and version a plain file name.
pub fn parse_list(json: &[u8]) -> HostResult<List> {
    let list: List = serde_json::from_slice(json).map_err(|e| HostError::bad_argument(format!("the model list is not valid: {e}")))?;
    let files = list.models.iter().flat_map(|m| &m.files).chain(std::iter::once(&list.test.file));
    for f in files {
        check_file(f)?;
    }
    for m in &list.models {
        plain_name(&m.version)?;
    }
    Ok(list)
}

fn check_file(f: &ModuleFile) -> HostResult<()> {
    plain_name(&f.name)?;
    let url = url::Url::parse(&f.url).map_err(|_| HostError::not_allowed(format!("{} is not an address", f.url)))?;
    // The parsed form must be the text itself: no `..`, no escapes, no credentials, nothing the parser rewrote.
    if url.as_str() != f.url || !f.url.starts_with(BASE) {
        return Err(HostError::not_allowed(format!("{} is not under {BASE}", f.url)));
    }
    // A wrong sha256 or size needs no check here: the download fails on it.
    Ok(())
}

/// A file or folder name: no separators, no leading dot, no `..`, short.
pub fn plain_name(name: &str) -> HostResult<()> {
    let ok =
        !name.is_empty() && name.len() <= 100 && !name.starts_with('.') && name.bytes().all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'));
    if ok { Ok(()) } else { Err(HostError::bad_argument(format!("{name:?} is not a plain file name"))) }
}

/// The list's signature (Tauri's `.sig`: base64 of minisign's text) against `key` (base64 of the `.pub` file's text).
fn verify(json: &[u8], sig: &str, key: &str) -> HostResult<()> {
    use base64::Engine;
    let bad = || HostError::not_allowed("the model list's signature is not valid");
    let text = |b64: &str| base64::engine::general_purpose::STANDARD.decode(b64.trim()).ok().and_then(|b| String::from_utf8(b).ok());
    let key = minisign_verify::PublicKey::decode(&text(key).ok_or_else(bad)?).map_err(|_| bad())?;
    let signature = minisign_verify::Signature::decode(&text(sig).ok_or_else(bad)?).map_err(|_| bad())?;
    key.verify(json, &signature, false).map_err(|_| bad())
}

/// The files of `files` meant for this target.
pub fn for_target(files: &[ModuleFile]) -> Vec<ModuleFile> {
    files.iter().filter(|f| f.targets.as_ref().is_none_or(|t| t.iter().any(|t| t == TARGET))).cloned().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    const LIST: &[u8] = include_bytes!("testdata/list.json");
    const LIST_SIG: &str = include_str!("testdata/list.json.sig");
    const FOREIGN: &[u8] = include_bytes!("testdata/foreign.json");
    const FOREIGN_SIG: &str = include_str!("testdata/foreign.json.sig");
    const TEST_KEY: &str = include_str!("testdata/test.pub");

    fn v(s: &str) -> Version {
        Version::parse(s).unwrap()
    }

    #[test]
    fn reads_a_good_signed_list() {
        let c = Catalog::from_signed_with(LIST, LIST_SIG, 4, TEST_KEY).unwrap();
        assert_eq!(c.list.serial, 5);
    }

    #[test]
    fn refuses_a_bad_signature() {
        let tampered = String::from_utf8(LIST.to_vec()).unwrap().replace("\"Q4\"", "\"Q5\"");
        assert!(Catalog::from_signed_with(tampered.as_bytes(), LIST_SIG, 0, TEST_KEY).is_err());
        // The right list, but the app's own key did not sign it.
        assert!(Catalog::from_signed(LIST, LIST_SIG, 0).is_err());
        assert!(Catalog::from_signed_with(LIST, "not a signature", 0, TEST_KEY).is_err());
    }

    #[test]
    fn refuses_a_lower_serial_and_takes_the_same_list_again() {
        assert!(Catalog::from_signed_with(LIST, LIST_SIG, 9, TEST_KEY).is_err());
        assert!(Catalog::from_signed_with(LIST, LIST_SIG, 6, TEST_KEY).is_err());
        // After a restart the app reads the list it already accepted: the same serial, not a rollback.
        assert_eq!(Catalog::from_signed_with(LIST, LIST_SIG, 5, TEST_KEY).unwrap().list.serial, 5);
    }

    #[test]
    fn refuses_a_file_on_another_host() {
        let err = Catalog::from_signed_with(FOREIGN, FOREIGN_SIG, 0, TEST_KEY).unwrap_err();
        assert!(err.to_string().contains("download.example.com"), "{err}");
    }

    #[test]
    fn skips_a_model_for_a_newer_app() {
        let c = Catalog::from_signed_with(LIST, LIST_SIG, 0, TEST_KEY).unwrap();
        assert_eq!(c.model(ModelId::Fast, &v("0.12.0")).map(|m| m.version.as_str()), Some("f1"));
        assert_eq!(c.model(ModelId::Fast, &v("99.0.0")).map(|m| m.version.as_str()), Some("f2"));
        assert_eq!(c.model(ModelId::Fast, &v("0.11.0")), None);
        assert_eq!(c.model(ModelId::Second, &v("99.0.0")), None);
    }

    #[test]
    fn the_compiled_list_is_good_and_names_every_file_once_per_target() {
        let c = Catalog::compiled();
        for id in ModelId::ALL {
            let m = c.model(id, &v("0.12.0")).unwrap();
            for t in ["aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu"] {
                let names: Vec<&str> =
                    m.files.iter().filter(|f| f.targets.as_ref().is_none_or(|ts| ts.iter().any(|x| x == t))).map(|f| f.name.as_str()).collect();
                let mut unique = names.clone();
                unique.sort();
                unique.dedup();
                assert_eq!(names.len(), unique.len(), "{id:?} on {t}: {names:?}");
                assert!(names.contains(&"det.onnx") && names.contains(&"rec.onnx"), "{id:?} on {t}");
            }
        }
        // runtime.json is the published ocr-v0.1.0: every target has its program, under BASE, with a hash.
        for t in ["aarch64-apple-darwin", "x86_64-apple-darwin", "x86_64-pc-windows-msvc", "x86_64-unknown-linux-gnu"] {
            let files = &c.runtime.targets[t];
            assert!(files.iter().any(|f| f.name.starts_with("thoth-ocr") && f.executable), "{t}");
            for f in files {
                check_file(f).unwrap();
                assert!(f.size > 0 && f.sha256.len() == 64, "{t}: {}", f.name);
            }
        }
        assert!(c.runtime_files().is_some());
    }

    const MEANING: &[u8] = include_bytes!("testdata/meaning.json");
    const MEANING_SIG: &str = include_str!("testdata/meaning.json.sig");
    const LIST_TEST2_SIG: &str = include_str!("testdata/list.json.test2.sig");
    const TEST2_KEY: &str = include_str!("testdata/test2.pub");

    #[test]
    fn reads_a_good_signed_meaning_list() {
        let m = MeaningList::from_signed_with(MEANING, MEANING_SIG, 2, TEST2_KEY).unwrap();
        assert_eq!(m.serial, 3);
        assert_eq!(m.program.version, "0.1.0");
        let entry = m.model(&v("0.12.0")).unwrap();
        assert_eq!((entry.id.as_str(), entry.version.as_str(), entry.folder()), ("voyage-4-nano", "q4-1", "voyage-4-nano.q4-1".to_owned()));
        assert_eq!((entry.floor, entry.sure, entry.k, entry.test_min), (0.30, 0.56, 60, 0.5));
        assert_eq!(m.model(&v("99.0.0")).unwrap().version, "q4-2");
        assert!(m.model(&v("0.11.0")).is_none());
        assert!(MeaningList::from_signed_with(MEANING, MEANING_SIG, 4, TEST2_KEY).is_err(), "a rollback");
    }

    #[test]
    fn a_bad_meaning_signature_is_refused_and_the_ocr_list_still_loads() {
        let tampered = String::from_utf8(MEANING.to_vec()).unwrap().replace("0.30", "0.10");
        assert!(MeaningList::from_signed_with(tampered.as_bytes(), MEANING_SIG, 0, TEST2_KEY).is_err());
        assert!(MeaningList::from_signed_with(MEANING, MEANING_SIG, 0, TEST_KEY).is_err(), "another key");
        assert!(MeaningList::from_signed(MEANING, MEANING_SIG, 0).is_err(), "the app's key did not sign it");
        // The two lists are checked apart: one failing says nothing about the other.
        assert_eq!(Catalog::from_signed_with(LIST, LIST_TEST2_SIG, 0, TEST2_KEY).unwrap().list.serial, 5);
        // And models.json, read as a meaning list, is not one.
        assert!(MeaningList::from_signed_with(LIST, LIST_TEST2_SIG, 0, TEST2_KEY).is_err());
    }

    #[test]
    fn refuses_unsafe_or_senseless_meaning_entries() {
        let base = String::from_utf8(MEANING.to_vec()).unwrap();
        for (from, to) in [
            ("https://download.thothnotes.com/modules/meaning/models", "https://download.example.com/modules/meaning/models"),
            ("\"model.onnx\"", "\"../model.onnx\""),
            ("\"thoth-embed\"", "\"a/thoth-embed\""),
            ("\"q4-1\"", "\"..\""),
            ("\"0.1.0\"", "\"../0.1.0\""),
            ("\"voyage-4-nano\"", "\"voyage.4\""),
            ("\"floor\": 0.30", "\"floor\": 0.60"),
            ("\"k\": 60", "\"k\": 0"),
            ("\"testMin\": 0.5", "\"testMin\": 1.5"),
        ] {
            let bad = base.replacen(from, to, 1);
            assert_ne!(bad, base, "{from}");
            assert!(parse_meaning(bad.as_bytes()).is_err(), "{to}");
        }
        assert!(parse_meaning(MEANING).is_ok());
    }

    #[test]
    fn a_meaning_model_for_another_protocol_is_not_offered() {
        let other = String::from_utf8(MEANING.to_vec()).unwrap().replace("\"protocol\": 1,\n      \"files\"", "\"protocol\": 2,\n      \"files\"");
        let m = parse_meaning(other.as_bytes()).unwrap();
        assert!(m.model(&v("99.0.0")).is_none());
        // A program of another protocol offers nothing either.
        let m = parse_meaning(String::from_utf8(MEANING.to_vec()).unwrap().replacen("\"protocol\": 1", "\"protocol\": 2", 1).as_bytes()).unwrap();
        assert!(m.model(&v("0.12.0")).is_none());
    }

    #[test]
    fn the_compiled_meaning_list_is_good() {
        let m = MeaningList::compiled();
        assert_eq!(m.program.protocol, crate::meaning::PROTOCOL);
        for f in m.program.targets.values().flatten().chain(m.models.iter().flat_map(|e| &e.files)) {
            check_file(f).unwrap();
        }
    }

    #[test]
    fn refuses_unsafe_names_and_versions_even_in_a_trusted_list() {
        let base = String::from_utf8(LIST.to_vec()).unwrap();
        for (from, to) in [("\"det.onnx\"", "\"../det.onnx\""), ("\"det.onnx\"", "\"a/b\""), ("\"f1\"", "\"..\""), ("\"f1\"", "\".hidden\"")] {
            let bad = base.replacen(from, to, 1);
            assert!(parse_list(bad.as_bytes()).is_err(), "{to}");
        }
    }
}
