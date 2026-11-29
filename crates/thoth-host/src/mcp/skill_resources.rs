//! The Space's skills over the MCP Skills extension (`io.modelcontextprotocol/skills`, SEP-2640): what `thoth-mcp`
//! answers to `skills/list`, `skills/get` and `resources/read` for `skill://` URIs.
//!
//! - `thoth-mcp` reads the files itself, open or closed, so both give the same list and a skill's bytes never go through
//!   the app's 1 MB answers. Reads go through `VaultFs`, which never follows a link.
//! - Only for an app the user already allowed (no Allow prompt from here), from the shared Private Spaces, while
//!   Connected apps is on; with Thoth closed, only when the user let agents use Thoth then (ADR-0052 rule 9).
//! - A skill is `Skills/<name>/SKILL.md` whose folder name follows the Agent Skills naming rules and equals its
//!   frontmatter `name`, with at most 512 files and 16 MiB, and frontmatter this reader renders exactly as YAML parsers
//!   do (hosts compare it field by field with the file). Anything else is left out, never served approximately.
//! - URIs: `skill://<name>/<file>`, with the Space's label first (`skill://Notes%20%282%29/<name>/<file>`) when more than
//!   one Space is shared. A URI that is not exactly a file of a served skill is refused.
use super::closed::{self, Space};
use super::{SETTINGS_FILE, Settings, UNNAMED, app_name, log};
use crate::error::{HostError, HostResult};
use crate::vault_fs::VaultFs;
use base64::Engine;
use serde_json::{Map, Value, json};
use std::path::Path;

/// The most skills listed (what Claude Code shows of one server).
pub const MAX_LISTED: usize = 100;
/// The extension's limits per skill: files (`SKILL.md` included) and bytes.
pub const MAX_FILES: usize = 512;
pub const MAX_BYTES: u64 = 16 * 1024 * 1024;
/// How deep a skill's folder is walked; a deeper file leaves the skill out (its file list would not be complete).
const MAX_DEPTH: usize = 8;
const SKILL_FILE: &str = "SKILL.md";
const SCHEME: &str = "skill://";

/// A served skill: its frontmatter and files (`(relative path, path in the Space)`, `SKILL.md` first).
struct Skill {
    name: String,
    frontmatter: Map<String, Value>,
    files: Vec<(String, String)>,
}

/// The entries of `skills/list`: at most 100, Spaces in the order shared, skills by name.
pub fn list(dir: &Path, app: Option<&str>, running: bool) -> Vec<Value> {
    let Some((settings, app)) = settings(dir, app, running) else { return Vec::new() };
    let spaces = closed::shared(&settings);
    let mut logged = Logged::new(&app, "list_skills");
    if !allowed(&settings, &app) {
        logged.done(dir, Some("DENIED"));
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut left_out = Vec::new();
    for space in &spaces {
        if out.len() >= MAX_LISTED {
            break;
        }
        let Ok(fs) = closed::open(space) else { continue };
        logged.spaces.push(space.label.clone());
        for (name, folder, file) in closed::skills(&fs) {
            if out.len() >= MAX_LISTED {
                break;
            }
            match load(&fs, &name, &folder, &file).and_then(|skill| entry(&fs, &skill, &base(&spaces, space, &skill.name))) {
                Some(entry) => out.push(entry),
                None => left_out.push(format!("{folder}/")),
            }
        }
    }
    logged.paths.push(format!("{}/", super::tools::SKILLS_FOLDER));
    logged.left_out = left_out;
    logged.done(dir, None);
    out
}

/// The entry of `skills/get` for the URI of a skill's `SKILL.md`.
pub fn get(dir: &Path, app: Option<&str>, running: bool, uri: &str) -> HostResult<Value> {
    served(dir, app, running, uri, |fs, spaces, space, skill, relative| {
        if relative != SKILL_FILE {
            return None;
        }
        entry(fs, skill, &base(spaces, space, &skill.name))
    })
}

/// `resources/read` of one file of a served skill: `{ contents: [{ uri, mimeType, text | blob }] }`.
pub fn read(dir: &Path, app: Option<&str>, running: bool, uri: &str) -> HostResult<Value> {
    served(dir, app, running, uri, |fs, _, _, skill, relative| {
        let (_, path) = skill.files.iter().find(|(r, _)| r == relative)?;
        Some(match String::from_utf8(fs.read(path).ok()?) {
            Ok(text) => json!({ "contents": [{ "uri": uri, "mimeType": mime_type(relative, true), "text": text }] }),
            Err(e) => {
                let blob = base64::engine::general_purpose::STANDARD.encode(e.as_bytes());
                json!({ "contents": [{ "uri": uri, "mimeType": mime_type(relative, false), "blob": blob }] })
            }
        })
    })
}

/// Finds the served skill and file `uri` names and answers with `found`; an unknown URI (or an app that may not read)
/// is `BAD_ARGUMENT`, which `thoth-mcp` sends as -32602.
fn served(
    dir: &Path,
    app: Option<&str>,
    running: bool,
    uri: &str,
    found: impl FnOnce(&VaultFs, &[Space], &Space, &Skill, &str) -> Option<Value>,
) -> HostResult<Value> {
    let unknown = || HostError::bad_argument(format!("No skill file {uri} is served here"));
    let Some((settings, app)) = settings(dir, app, running) else { return Err(unknown()) };
    let mut logged = Logged::new(&app, "get_skill");
    if !allowed(&settings, &app) {
        logged.done(dir, Some("DENIED"));
        return Err(HostError::bad_argument(format!("{app} may not read your notes: allow it in Thoth, under Settings → Connected apps")));
    }
    let spaces = closed::shared(&settings);
    let answer = parse(uri, spaces.len() > 1).and_then(|(label, name, relative)| {
        let space = match label {
            Some(label) => spaces.iter().find(|s| s.label == label)?,
            None => spaces.first()?,
        };
        logged.spaces.push(space.label.clone());
        let fs = closed::open(space).ok()?;
        let (name, folder, file) = closed::skills(&fs).into_iter().find(|(n, _, _)| *n == name)?;
        let skill = load(&fs, &name, &folder, &file)?;
        if let Some((_, path)) = skill.files.iter().find(|(r, _)| *r == relative) {
            logged.paths.push(path.clone());
        }
        found(&fs, &spaces, space, &skill, &relative)
    });
    logged.done(dir, answer.is_none().then_some("NOT_FOUND"));
    answer.ok_or_else(unknown)
}

/// The settings and the app's name when skills may be read now: settings the app wrote, Connected apps on, and Thoth
/// running or the user's "while Thoth is closed" switch on.
fn settings(dir: &Path, app: Option<&str>, running: bool) -> Option<(Settings, String)> {
    if !closed::mine(dir, true) || !closed::mine(&dir.join(SETTINGS_FILE), false) {
        return None;
    }
    let settings = super::load(dir);
    (settings.enabled && (running || settings.closed)).then(|| (settings, app.and_then(app_name).unwrap_or_else(|| UNNAMED.to_owned())))
}

fn allowed(settings: &Settings, app: &str) -> bool {
    settings.apps.iter().any(|a| a.name == app && a.allowed)
}

/// What the request log keeps (`log.rs`): as a tool call, so the card names it; skills left out are named too.
struct Logged {
    app: String,
    tool: String,
    spaces: Vec<String>,
    paths: Vec<String>,
    left_out: Vec<String>,
}

impl Logged {
    fn new(app: &str, tool: &str) -> Self {
        Self { app: app.to_owned(), tool: tool.to_owned(), spaces: Vec::new(), paths: Vec::new(), left_out: Vec::new() }
    }

    fn done(self, dir: &Path, error: Option<&str>) {
        let mut entry =
            json!({ "time": log::timestamp(), "app": self.app, "tool": self.tool, "spaces": self.spaces, "paths": self.paths, "ok": error.is_none() });
        if let Some(error) = error {
            entry["error"] = json!(error);
        }
        if !self.left_out.is_empty() {
            entry["leftOut"] = json!(self.left_out);
        }
        log::Log::new(Some(dir)).append(&entry);
    }
}

/// The skill in `folder` when it can be served: a valid name equal to its frontmatter's, `SKILL.md` spelled so, every
/// file found (no link followed, no hidden name), within the limits.
fn load(fs: &VaultFs, name: &str, folder: &str, file: &str) -> Option<Skill> {
    if !valid_name(name) || *file != format!("{folder}/{SKILL_FILE}") {
        return None;
    }
    let mut found = Vec::new();
    if !walk(fs, folder, 1, &mut found) {
        return None;
    }
    let mut files: Vec<(String, String)> = found.into_iter().map(|path| (path[folder.len() + 1..].to_owned(), path)).collect();
    files.sort_by(|a, b| (a.0 != SKILL_FILE).cmp(&(b.0 != SKILL_FILE)).then_with(|| a.0.cmp(&b.0)));
    let mut total = 0;
    for (_, path) in &files {
        total += fs.stat(path).ok()?["size"].as_u64()?;
    }
    if total > MAX_BYTES || files.first().map(|f| f.0.as_str()) != Some(SKILL_FILE) {
        return None;
    }
    let source = String::from_utf8(fs.read(file).ok()?).ok()?;
    let frontmatter = frontmatter(&source)?;
    let named = frontmatter.get("name").and_then(Value::as_str) == Some(name);
    let described = frontmatter.get("description").and_then(Value::as_str).is_some_and(|d| !d.trim().is_empty());
    (named && described).then(|| Skill { name: name.to_owned(), frontmatter, files })
}

/// Every file under `dir`, no hidden names, links and other kinds left out; false when there are more than
/// `MAX_FILES` or a folder deeper than `MAX_DEPTH`.
fn walk(fs: &VaultFs, dir: &str, depth: usize, out: &mut Vec<String>) -> bool {
    let Ok(Value::Array(entries)) = fs.list(dir) else { return false };
    for entry in entries {
        let (Some(name), Some(kind)) = (entry["name"].as_str(), entry["kind"].as_str()) else { continue };
        if name.starts_with('.') {
            continue;
        }
        let path = format!("{dir}/{name}");
        match kind {
            "file" => out.push(path),
            "directory" if depth < MAX_DEPTH => {
                if !walk(fs, &path, depth + 1, out) {
                    return false;
                }
            }
            "directory" => return false,
            _ => {}
        }
        if out.len() > MAX_FILES {
            return false;
        }
    }
    true
}

/// The skill's entry, with each file's digest and size from the bytes read now.
// shortcut: every listing reads and hashes every file again; cache digests by size and mtime if big skills make it slow.
fn entry(fs: &VaultFs, skill: &Skill, base: &str) -> Option<Value> {
    let mut resources = Vec::new();
    let mut total = 0;
    for (relative, path) in &skill.files {
        let bytes = fs.read(path).ok()?;
        total += bytes.len() as u64;
        if total > MAX_BYTES {
            return None;
        }
        resources.push(json!({ "uri": uri(base, relative), "digest": format!("sha256:{}", crate::hex_digest(&bytes)), "size": bytes.len() }));
    }
    Some(json!({ "uri": uri(base, SKILL_FILE), "frontmatter": skill.frontmatter, "resources": resources }))
}

/// The Agent Skills naming rules: 1 to 64 lowercase letters, digits and hyphens, no hyphen first, last or twice.
fn valid_name(name: &str) -> bool {
    (1..=64).contains(&name.len())
        && name.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        && !name.starts_with('-')
        && !name.ends_with('-')
        && !name.contains("--")
}

/// `skill://<name>`, or `skill://<label>/<name>` when more than one Space is shared.
fn base(spaces: &[Space], space: &Space, name: &str) -> String {
    if spaces.len() > 1 { format!("{SCHEME}{}/{name}", encode(&space.label)) } else { format!("{SCHEME}{name}") }
}

fn uri(base: &str, relative: &str) -> String {
    let parts: Vec<String> = relative.split('/').map(encode).collect();
    format!("{base}/{}", parts.join("/"))
}

/// `(label, skill name, relative path)` of a `skill://` URI, every part decoded; `None` for anything else: another
/// scheme, a query, an empty, `.`, `..` or hidden part.
fn parse(uri: &str, labelled: bool) -> Option<(Option<String>, String, String)> {
    let rest = uri.strip_prefix(SCHEME)?;
    if rest.contains(['?', '#', '\\']) {
        return None;
    }
    let mut parts = rest.split('/').map(decode).collect::<Option<Vec<String>>>()?;
    if parts.iter().any(|p| p.is_empty() || p.starts_with('.') || p.contains(['/', '\\', '\0'])) {
        return None;
    }
    let label = if labelled { Some(parts.remove(0)) } else { None };
    if parts.len() < 2 {
        return None;
    }
    let name = parts.remove(0);
    Some((label, name, parts.join("/")))
}

/// Percent-encodes all but RFC 3986's unreserved characters, so a label or file name is one valid URI part.
fn encode(part: &str) -> String {
    let mut out = String::new();
    for b in part.bytes() {
        if b.is_ascii_alphanumeric() || b"-._~".contains(&b) {
            out.push(b as char);
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

fn decode(part: &str) -> Option<String> {
    let bytes = part.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

fn mime_type(path: &str, text: bool) -> &'static str {
    let extension = path.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match extension.as_str() {
        "md" | "markdown" => "text/markdown",
        "json" => "application/json",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "svg" => "image/svg+xml",
        "pdf" => "application/pdf",
        _ if text => "text/plain",
        _ => "application/octet-stream",
    }
}

// ------------------------------------------------------------------ frontmatter, exactly

/// The SKILL.md's frontmatter as JSON, as YAML parsers (1.2 core and 1.1 alike) read it: a map of strings, decimal
/// integers, booleans, null, one-line flow lists, block lists, `|`/`>` block scalars and one level of nested maps.
/// `None` for anything else (anchors, tags, floats, dates, `yes`/`no`, multi-line scalars …): such a skill is left out.
fn frontmatter(source: &str) -> Option<Map<String, Value>> {
    let rest = source.strip_prefix("---\n").or_else(|| source.strip_prefix("---\r\n"))?;
    let mut lines = Vec::new();
    for line in rest.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if line == "---" {
            return map(&lines, 0, false);
        }
        lines.push(line);
    }
    None
}

fn blank(line: &str) -> bool {
    line.trim_matches(' ').is_empty()
}

/// A line that is only a comment, outside a block scalar.
fn ignored(line: &str) -> bool {
    blank(line) || line.trim_start_matches(' ').starts_with('#')
}

/// Leading spaces; `None` when a tab is part of the indentation.
fn indentation(line: &str) -> Option<usize> {
    let n = line.len() - line.trim_start_matches(' ').len();
    (!line[n..].starts_with('\t')).then_some(n)
}

fn map(lines: &[&str], indent: usize, nested: bool) -> Option<Map<String, Value>> {
    let mut out = Map::new();
    let mut i = 0;
    while i < lines.len() {
        let line = lines[i];
        i += 1;
        if ignored(line) {
            continue;
        }
        if indentation(line)? != indent {
            return None;
        }
        let (key, rest) = key_value(&line[indent..])?;
        if out.contains_key(&key) {
            return None;
        }
        // The lines that belong to this key: deeper ones, blank ones, and a list's `- ` items at the key's indent.
        let start = i;
        while i < lines.len()
            && (blank(lines[i])
                || indentation(lines[i]).is_none_or(|n| n > indent)
                || (indentation(lines[i]) == Some(indent) && lines[i][indent..].starts_with("- ")))
        {
            i += 1;
        }
        let more = &lines[start..i];
        let content: Vec<&str> = more.iter().copied().filter(|l| !ignored(l)).collect();
        let value = if rest.starts_with(['|', '>']) {
            if nested {
                return None;
            }
            Value::String(block_scalar(rest, more, indent)?)
        } else if !rest.is_empty() {
            if !content.is_empty() {
                return None;
            }
            inline(rest)?
        } else if content.is_empty() {
            Value::Null
        } else if nested {
            return None;
        } else {
            let m = indentation(content[0])?;
            if content[0][m..].starts_with("- ") {
                let mut items = Vec::new();
                for l in &content {
                    let item = l.get(m..).filter(|_| indentation(l) == Some(m))?.strip_prefix("- ")?;
                    items.push(scalar(item, false)?);
                }
                Value::Array(items)
            } else if m > indent {
                Value::Object(map(more, m, true)?)
            } else {
                return None;
            }
        };
        out.insert(key, value);
    }
    Some(out)
}

/// `key: rest` with a plain key that every parser reads as that string; `rest` trimmed, without a comment alone.
fn key_value(line: &str) -> Option<(String, &str)> {
    let colon = line.char_indices().find(|(i, c)| *c == ':' && line[i + 1..].chars().next().is_none_or(|n| n == ' ' || n == '\t'))?.0;
    let key = &line[..colon];
    let plain = key.bytes().all(|b| b.is_ascii_alphanumeric() || b"_-.".contains(&b)) && !key.starts_with(['-', '.']);
    if !plain || resolve(key)? != Value::String(key.to_owned()) {
        return None;
    }
    let rest = line[colon + 1..].trim_matches([' ', '\t']);
    Some((key.to_owned(), if rest.starts_with('#') { "" } else { rest }))
}

/// A value on the key's line: a flow list or a scalar.
fn inline(raw: &str) -> Option<Value> {
    let Some(inner) = raw.strip_prefix('[') else { return scalar(raw, false) };
    let end = closing(inner, ']')?;
    if !comment_or_nothing(&inner[end + 1..]) {
        return None;
    }
    let mut items = Vec::new();
    let mut parts = split_flow(&inner[..end])?;
    // A trailing comma is allowed; an empty item elsewhere is not.
    if parts.last().is_some_and(|p| p.trim().is_empty()) {
        parts.pop();
    }
    for part in parts {
        items.push(scalar(part.trim_matches([' ', '\t']), true)?);
    }
    Some(Value::Array(items))
}

/// Where `close` ends what starts after an opening bracket, quotes respected.
fn closing(s: &str, close: char) -> Option<usize> {
    let mut quote = None;
    let mut escaped = false;
    for (i, c) in s.char_indices() {
        match quote {
            Some('"') if escaped => escaped = false,
            Some('"') if c == '\\' => escaped = true,
            Some(q) if c == q => quote = None,
            Some(_) => {}
            None if c == '"' || c == '\'' => quote = Some(c),
            None if c == close => return Some(i),
            None => {}
        }
    }
    None
}

fn split_flow(s: &str) -> Option<Vec<&str>> {
    let mut parts = Vec::new();
    let mut rest = s;
    loop {
        // A comma ends an item only outside quotes: `closing` finds it as it finds a bracket.
        match closing(rest, ',') {
            Some(i) => {
                parts.push(&rest[..i]);
                rest = &rest[i + 1..];
            }
            None => {
                parts.push(rest);
                return Some(parts);
            }
        }
    }
}

/// Nothing, or a comment after a space or tab.
fn comment_or_nothing(rest: &str) -> bool {
    let trimmed = rest.trim_start_matches([' ', '\t']);
    trimmed.is_empty() || (trimmed.starts_with('#') && trimmed.len() < rest.len())
}

/// One scalar on one line: double-quoted (JSON's escapes, which YAML reads the same), single-quoted, or plain.
fn scalar(raw: &str, flow: bool) -> Option<Value> {
    let raw = raw.trim_matches([' ', '\t']);
    if let Some(inner) = raw.strip_prefix('"') {
        let end = quoted_end(inner)?;
        let after = &inner[end + 1..];
        // JSON's escapes mean the same in YAML; a surrogate escape may not (parsers differ on pairs).
        let lower = inner[..end].to_ascii_lowercase();
        let surrogate = ["8", "9", "a", "b", "c", "d", "e", "f"].iter().any(|d| lower.contains(&format!("\\ud{d}")));
        if surrogate || !(if flow { after.trim().is_empty() } else { comment_or_nothing(after) }) {
            return None;
        }
        return serde_json::from_str::<String>(&raw[..end + 2]).ok().map(Value::String);
    }
    if let Some(inner) = raw.strip_prefix('\'') {
        let mut out = String::new();
        let mut chars = inner.char_indices().peekable();
        while let Some((i, c)) = chars.next() {
            if c != '\'' {
                out.push(c);
            } else if chars.peek().is_some_and(|(_, n)| *n == '\'') {
                chars.next();
                out.push('\'');
            } else {
                let after = &inner[i + 1..];
                return (if flow { after.trim().is_empty() } else { comment_or_nothing(after) }).then_some(Value::String(out));
            }
        }
        return None;
    }
    // A comment starts at `#` after a space or tab.
    let plain = raw.match_indices('#').find(|(i, _)| raw[..*i].ends_with([' ', '\t'])).map_or(raw, |(i, _)| &raw[..i]).trim_end_matches([' ', '\t']);
    if plain.is_empty() || plain.contains(": ") || plain.contains(":\t") || plain.ends_with(':') || (flow && plain.contains([',', '[', ']', '{', '}'])) {
        return None;
    }
    resolve(plain)
}

/// Where an opening `"`'s string ends (the index of the closing quote in `inner`).
fn quoted_end(inner: &str) -> Option<usize> {
    let mut escaped = false;
    for (i, c) in inner.char_indices() {
        match c {
            '\\' if !escaped => escaped = true,
            '"' if !escaped => return Some(i),
            _ => escaped = false,
        }
    }
    None
}

/// What a plain scalar is, when YAML 1.2 core and YAML 1.1 parsers agree: `None` when they may not (yes/no, floats,
/// dates, times, octal and hex, `.inf`) or when it starts with an indicator.
fn resolve(plain: &str) -> Option<Value> {
    match plain {
        "true" | "True" | "TRUE" => return Some(Value::Bool(true)),
        "false" | "False" | "FALSE" => return Some(Value::Bool(false)),
        "null" | "Null" | "NULL" | "~" => return Some(Value::Null),
        _ => {}
    }
    let digits = plain.strip_prefix('-').unwrap_or(plain);
    if (digits == "0" || (digits.len() <= 15 && digits.starts_with(|c: char| ('1'..='9').contains(&c)))) && digits.bytes().all(|b| b.is_ascii_digit()) {
        return plain.parse::<i64>().ok().map(Value::from);
    }
    let lower = plain.to_ascii_lowercase();
    if ["yes", "no", "on", "off", "y", "n", "<<", "="].contains(&lower.as_str()) || [".inf", ".nan"].contains(&lower.trim_start_matches(['+', '-'])) {
        return None;
    }
    if plain.starts_with(['-', '?', ':', ',', '[', ']', '{', '}', '#', '&', '*', '!', '|', '>', '\'', '"', '%', '@', '`']) {
        return None;
    }
    // A version like 2.1.0 is a string everywhere; anything else made of number characters may be a number or a date.
    let version = plain.split('.').count() >= 3 && plain.split('.').all(|p| !p.is_empty() && p.bytes().all(|b| b.is_ascii_digit()));
    let numberish = plain.starts_with(|c: char| c.is_ascii_digit() || "+-.".contains(c))
        && plain.chars().all(|c| c.is_ascii_hexdigit() || "xXoObB_.:+-eEtTzZ ".contains(c));
    if numberish && !version {
        return None;
    }
    Some(Value::String(plain.to_owned()))
}

/// A `|` or `>` block scalar (clip or `-` strip; no indentation indicator, no `+`), from the lines under its key.
fn block_scalar(header: &str, lines: &[&str], parent: usize) -> Option<String> {
    let literal = header.starts_with('|');
    let strip = match header[1..].chars().next() {
        Some('-') => true,
        None | Some(' ' | '\t' | '#') => false,
        _ => return None,
    };
    if !comment_or_nothing(&header[if strip { 2 } else { 1 }..]) {
        return None;
    }
    let n = match lines.iter().find(|l| !blank(l)) {
        Some(first) => indentation(first)?,
        None => return Some(String::new()),
    };
    if n <= parent {
        return None;
    }
    let mut body: Vec<&str> = Vec::new();
    for line in lines {
        if blank(line) {
            if line.len() > n {
                return None;
            }
            body.push("");
            continue;
        }
        if indentation(line).is_none_or(|i| i < n) {
            return None;
        }
        let content = &line[n..];
        if !literal && content.starts_with([' ', '\t']) {
            return None;
        }
        body.push(content);
    }
    while body.last() == Some(&"") {
        body.pop();
    }
    let mut text = String::new();
    if literal {
        text = body.join("\n");
    } else {
        let mut breaks = 0;
        let mut started = false;
        for line in &body {
            if line.is_empty() {
                breaks += 1;
                continue;
            }
            if started && breaks == 0 {
                text.push(' ');
            }
            text.push_str(&"\n".repeat(breaks));
            text.push_str(line);
            started = true;
            breaks = 0;
        }
    }
    if !strip && !body.is_empty() {
        text.push('\n');
    }
    Some(text)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fm(yaml: &str) -> Option<Value> {
        frontmatter(&format!("---\n{yaml}---\n# Body\n")).map(Value::Object)
    }

    #[test]
    fn frontmatter_is_read_exactly_or_not_at_all() {
        let thoth = "name: thoth-import-memories\ndescription: Copies what your agents remember (Claude Code, Codex) into Thoth.\nwhen_to_use: The user says \"import my memories\".\nmetadata:\n  thoth-version: 1\n";
        assert_eq!(
            fm(thoth),
            Some(json!({
                "name": "thoth-import-memories",
                "description": "Copies what your agents remember (Claude Code, Codex) into Thoth.",
                "when_to_use": "The user says \"import my memories\".",
                "metadata": { "thoth-version": 1 },
            }))
        );
        let various = "a: 'It''s' # c\nb: \"q\\\"x\\u00e9\"\nc: [x, \"y, z\", 3, true, ]\nd:\n  - one\n  - 2\ne:\n- f\ng: ~\nh:\ni: -7\nj: 2.1.0\nk: C# tips\nl: แผนงาน\n";
        assert_eq!(
            fm(various),
            Some(
                json!({ "a": "It's", "b": "q\"xé", "c": ["x", "y, z", 3, true], "d": ["one", 2], "e": ["f"], "g": null, "h": null, "i": -7, "j": "2.1.0", "k": "C# tips", "l": "แผนงาน" })
            )
        );
        assert_eq!(fm("a: |\n  one\n    two\n\n  three\n\nb: x\n"), Some(json!({ "a": "one\n  two\n\nthree\n", "b": "x" })));
        assert_eq!(fm("a: >-\n  one\n  two\n\n  three\n"), Some(json!({ "a": "one two\nthree" })));
        assert_eq!(fm("a: >\n  one\n  two\n"), Some(json!({ "a": "one two\n" })));
        // What parsers read differently, or this reader cannot render exactly, is refused.
        for bad in [
            "a: 1.0\n",
            "a: 010\n",
            "a: 1e3\n",
            "a: 2026-11-07\n",
            "a: 12:30\n",
            "a: yes\n",
            "a: Off\n",
            "a: 0x1F\n",
            "a: .inf\n",
            "a: &x b\n",
            "a: *x\n",
            "a: !tag b\n",
            "a: {b: c}\n",
            "a: [b, [c]]\n",
            "a: [b,\n  c]\n",
            "a: b\n  continued\n",
            "a: |+\n  x\n",
            "a: |2\n  x\n",
            "a: b: c\n",
            "a: x\na: y\n",
            "yes: x\n",
            "\"a\": x\n",
            "a:\n  b:\n    c: d\n",
            "a:\n  - - b\n",
            "a: >\n  one\n    two\n",
            "\ta: x\n",
            "a: \"\\x41\"\n",
            "a: \"open\n",
        ] {
            assert_eq!(fm(bad), None, "{bad:?}");
        }
        assert_eq!(frontmatter("no frontmatter"), None);
        assert_eq!(frontmatter("---\nname: x\n"), None);
        assert_eq!(frontmatter("\u{feff}---\nname: x\n---\n"), None);
    }

    #[test]
    fn uris_round_trip_and_nothing_else_parses() {
        assert_eq!(encode("Notes (2)"), "Notes%20%282%29");
        assert_eq!(decode(&encode("แผน งาน")), Some("แผน งาน".to_owned()));
        assert_eq!(parse("skill://release/SKILL.md", false), Some((None, "release".into(), "SKILL.md".into())));
        assert_eq!(parse("skill://Notes%20%282%29/release/a%20b/c.md", true), Some((Some("Notes (2)".into()), "release".into(), "a b/c.md".into())));
        for bad in [
            "skill://x/../y",
            "skill://release/./SKILL.md",
            "skill://release/.git/config",
            "skill://release//SKILL.md",
            "skill://release",
            "file:///etc/passwd",
            "skill://release/%2e%2e/x",
            "skill://release/a%2Fb",
            "skill://release/SKILL.md?x",
            "skill://release/%zz",
        ] {
            assert_eq!(parse(bad, false), None, "{bad}");
        }
        assert!(valid_name("thoth-import-memories") && valid_name("a1"));
        for bad in ["", "Release", "a_b", "-a", "a-", "a--b", &"a".repeat(65)] {
            assert!(!valid_name(bad), "{bad}");
        }
    }
}
