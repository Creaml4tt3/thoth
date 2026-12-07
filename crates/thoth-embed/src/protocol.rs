//! Protocol 1: one JSON request line in, one JSON reply line out, until stdin closes.
//!
//! Request: `{"op":"embed","kind":"query"|"passage","texts":[...]}`. Reply: `{"vectors":[[...]...]}` or `{"error":"..."}`.

use serde::{Deserialize, Serialize};
use std::io::BufRead;

pub const MAX_TEXTS: usize = 64;
pub const MAX_TEXT_CHARS: usize = 8_000;
/// A request line longer than this is refused unread (and skipped up to its newline).
pub const MAX_LINE: usize = 1_000_000;

#[derive(Debug, PartialEq, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Query,
    Passage,
}

#[derive(Debug, PartialEq)]
pub struct Request {
    pub kind: Kind,
    pub texts: Vec<String>,
}

#[derive(Debug, PartialEq)]
pub struct BadRequest(pub String);

#[derive(Deserialize)]
#[serde(tag = "op", rename_all = "lowercase", deny_unknown_fields)]
enum Line {
    Embed { kind: Kind, texts: Vec<String> },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Reply {
    Vectors(Vec<Vec<f32>>),
    Error(String),
}

impl Reply {
    /// Exactly one line: JSON escapes every newline inside a string.
    pub fn to_line(&self) -> String {
        let mut s = serde_json::to_string(self).expect("a reply always serialises");
        s.push('\n');
        s
    }
}

/// The next request, or None when stdin has closed. A bad line is `Some(Err)`; the caller replies and reads on.
pub fn next_request(r: &mut impl BufRead) -> Option<Result<Request, BadRequest>> {
    let bad = |m: &str| Some(Err(BadRequest(m.to_string())));
    let mut line = Vec::new();
    let mut too_long = false;
    loop {
        let buf = match r.fill_buf() {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::Interrupted => continue,
            Err(e) => return bad(&e.to_string()),
        };
        if buf.is_empty() {
            // EOF: nothing pending is a clean close; a partial line was never finished.
            return if line.is_empty() && !too_long { None } else { bad("the request has no final newline") };
        }
        let (chunk, done) = match buf.iter().position(|&b| b == b'\n') {
            Some(i) => (&buf[..i], i + 1),
            None => (buf, buf.len()),
        };
        let found = done > chunk.len();
        if !too_long {
            if line.len() + chunk.len() > MAX_LINE {
                too_long = true;
                line = Vec::new();
            } else {
                line.extend_from_slice(chunk);
            }
        }
        r.consume(done);
        if found {
            break;
        }
    }
    if too_long {
        return bad("the request line is over 1 MB");
    }
    Some(parse(&line))
}

fn parse(line: &[u8]) -> Result<Request, BadRequest> {
    let bad = |m: String| Err(BadRequest(m));
    let Line::Embed { kind, texts } = match serde_json::from_slice(line) {
        Ok(l) => l,
        Err(e) => return bad(e.to_string()),
    };
    if texts.len() > MAX_TEXTS {
        return bad(format!("at most {MAX_TEXTS} texts"));
    }
    if let Some(i) = texts.iter().position(|t| t.chars().count() > MAX_TEXT_CHARS) {
        return bad(format!("text {i} is over {MAX_TEXT_CHARS} characters"));
    }
    Ok(Request { kind, texts })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read_all(input: &[u8]) -> Vec<Result<Request, BadRequest>> {
        let mut r = std::io::BufReader::with_capacity(16, input);
        std::iter::from_fn(|| next_request(&mut r)).collect()
    }

    fn one(line: &str) -> Result<Request, BadRequest> {
        let mut all = read_all(format!("{line}\n").as_bytes());
        assert_eq!(all.len(), 1);
        all.pop().unwrap()
    }

    fn texts(n: usize, len: usize) -> String {
        serde_json::to_string(&vec!["a".repeat(len); n]).unwrap()
    }

    #[test]
    fn a_valid_request_parses() {
        let got = one(r#"{"op":"embed","kind":"query","texts":["which font","ไทย"]}"#); // REVIEW: Thai test string
        assert_eq!(got, Ok(Request { kind: Kind::Query, texts: vec!["which font".into(), "ไทย".into()] }));
        let got = one(r#"{"op":"embed","kind":"passage","texts":[]}"#);
        assert_eq!(got, Ok(Request { kind: Kind::Passage, texts: vec![] }));
    }

    #[test]
    fn requests_follow_one_another_until_stdin_closes() {
        let input = b"{\"op\":\"embed\",\"kind\":\"query\",\"texts\":[\"a\"]}\nnot json\n{\"op\":\"embed\",\"kind\":\"passage\",\"texts\":[\"b\"]}\n";
        let all = read_all(input);
        assert_eq!(all.len(), 3);
        assert!(all[0].is_ok() && all[1].is_err() && all[2].is_ok());
    }

    #[test]
    fn limits_are_bad_requests() {
        assert!(one(&format!(r#"{{"op":"embed","kind":"query","texts":{}}}"#, texts(64, 1))).is_ok());
        assert!(one(&format!(r#"{{"op":"embed","kind":"query","texts":{}}}"#, texts(65, 1))).is_err());
        // Characters, not bytes: 8,000 Thai letters (24,000 bytes) are allowed, 8,001 are not.
        let thai = |n| serde_json::to_string(&vec!["ก".repeat(n)]).unwrap(); // REVIEW: Thai test string
        assert!(one(&format!(r#"{{"op":"embed","kind":"query","texts":{}}}"#, thai(8000))).is_ok());
        assert!(one(&format!(r#"{{"op":"embed","kind":"query","texts":{}}}"#, thai(8001))).is_err());
    }

    #[test]
    fn an_unknown_op_kind_or_field_is_a_bad_request() {
        assert!(one(r#"{"op":"rerank","kind":"query","texts":["a"]}"#).is_err());
        assert!(one(r#"{"op":"embed","kind":"title","texts":["a"]}"#).is_err());
        assert!(one(r#"{"op":"embed","kind":"query","texts":["a"],"extra":1}"#).is_err());
        assert!(one(r#"{"op":"embed","kind":"query"}"#).is_err());
    }

    #[test]
    fn a_missing_final_newline_is_a_bad_request() {
        let all = read_all(br#"{"op":"embed","kind":"query","texts":["a"]}"#);
        assert_eq!(all.len(), 1);
        assert!(all[0].is_err());
        assert!(read_all(b"").is_empty());
    }

    #[test]
    fn an_over_long_line_is_a_bad_request_and_the_next_line_still_reads() {
        let long = format!(r#"{{"op":"embed","kind":"query","texts":["{}"]}}"#, "a".repeat(MAX_LINE));
        let input = format!("{long}\n{{\"op\":\"embed\",\"kind\":\"query\",\"texts\":[\"b\"]}}\n");
        let all = read_all(input.as_bytes());
        assert_eq!(all.len(), 2);
        assert_eq!(all[0], Err(BadRequest("the request line is over 1 MB".into())));
        assert_eq!(all[1], Ok(Request { kind: Kind::Query, texts: vec!["b".into()] }));
    }

    #[test]
    fn a_reply_is_exactly_one_line() {
        let line = Reply::Vectors(vec![vec![0.5, -0.25], vec![]]).to_line();
        assert_eq!(line, "{\"vectors\":[[0.5,-0.25],[]]}\n");
        let line = Reply::Error("two\nlines".into()).to_line();
        assert_eq!(line.matches('\n').count(), 1);
        assert!(line.ends_with('\n'));
        assert_eq!(serde_json::from_str::<serde_json::Value>(&line).unwrap(), serde_json::json!({"error": "two\nlines"}));
    }
}
