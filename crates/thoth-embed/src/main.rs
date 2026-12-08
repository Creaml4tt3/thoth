//! thoth-embed: turns text into vectors for meaning search (spec 2026-12-07 part 1, protocol 1).
//!
//! thoth-embed <model-dir>    serve: one JSON request line on stdin, one JSON reply line on stdout, until stdin closes
//! thoth-embed --version      prints {"protocol":1}
//!
//! <model-dir> holds `model.onnx` (its external weights, e.g. `model_q4.onnx_data`, beside it), `tokenizer.json` and
//! `config.json` (`{"queryPrefix","passagePrefix","dims","maxTokens","pooling":"mean"|"cls"}`). ONNX Runtime is loaded
//! from ORT_DYLIB_PATH. The model loads once at start; a bad request gets an error reply and the program serves on.
//! If the model can't load, the program writes one error line and exits 1. It has no network code (spec part 8).

mod protocol;

use ort::session::Session;
use ort::value::Tensor;
use protocol::{Kind, Reply, Request};
use serde::Deserialize;
use std::io::{BufRead, Write};
use std::path::Path;
use tokenizers::{Tokenizer, TruncationParams};

const PROTOCOL: u32 = 1;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Config {
    query_prefix: String,
    passage_prefix: String,
    dims: usize,
    max_tokens: usize,
    pooling: Pooling,
}

#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "lowercase")]
enum Pooling {
    /// The mask-weighted mean of `last_hidden_state`.
    Mean,
    /// The first token of `last_hidden_state`.
    Cls,
}

struct Model {
    config: Config,
    tokenizer: Tokenizer,
    session: Session,
}

fn main() {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let code = match args.iter().map(String::as_str).collect::<Vec<_>>().as_slice() {
        ["--version"] => {
            println!("{}", serde_json::json!({"protocol": PROTOCOL}));
            0
        }
        [dir] if !dir.starts_with('-') => {
            let mut out = std::io::stdout().lock();
            match Model::load(Path::new(dir)) {
                Ok(mut model) => {
                    serve(&mut model, &mut std::io::stdin().lock(), &mut out);
                    0
                }
                Err(e) => {
                    let _ = out.write_all(Reply::Error(format!("the model can't load: {e}")).to_line().as_bytes());
                    1
                }
            }
        }
        _ => {
            eprintln!("usage: thoth-embed <model-dir> | thoth-embed --version");
            2
        }
    };
    std::process::exit(code);
}

fn serve(model: &mut Model, input: &mut impl BufRead, out: &mut impl Write) {
    while let Some(request) = protocol::next_request(input) {
        let reply = match request {
            Ok(r) => model.embed(&r).map_or_else(Reply::Error, Reply::Vectors),
            Err(protocol::BadRequest(m)) => Reply::Error(m),
        };
        // The host is gone if stdout is closed: nothing left to serve.
        if out.write_all(reply.to_line().as_bytes()).and_then(|_| out.flush()).is_err() {
            return;
        }
    }
}

impl Model {
    fn load(dir: &Path) -> Result<Model, String> {
        let s = |e: &dyn std::fmt::Display| e.to_string();
        let config: Config = serde_json::from_slice(&std::fs::read(dir.join("config.json")).map_err(|e| s(&e))?).map_err(|e| s(&e))?;
        let mut tokenizer = Tokenizer::from_file(dir.join("tokenizer.json")).map_err(|e| s(&e))?;
        tokenizer.with_truncation(Some(TruncationParams { max_length: config.max_tokens, ..Default::default() })).map_err(|e| s(&e))?;
        // Loaded explicitly so a missing or wrong library is a plain error, not a panic inside ort.
        let lib = std::env::var_os("ORT_DYLIB_PATH").ok_or("ORT_DYLIB_PATH is not set")?;
        ort::init_from(lib).map_err(|e| s(&e))?.commit();
        let session = Session::builder().map_err(|e| s(&e))?.commit_from_file(dir.join("model.onnx")).map_err(|e| s(&e))?;
        Ok(Model { config, tokenizer, session })
    }

    /// One text at a time: no padding, so each vector is exactly the one the model gives that text alone.
    fn embed(&mut self, request: &Request) -> Result<Vec<Vec<f32>>, String> {
        let prefix = match request.kind {
            Kind::Query => self.config.query_prefix.clone(),
            Kind::Passage => self.config.passage_prefix.clone(),
        };
        request.texts.iter().map(|t| self.one(&format!("{prefix}{t}"))).collect()
    }

    fn one(&mut self, text: &str) -> Result<Vec<f32>, String> {
        let s = |e: &dyn std::fmt::Display| e.to_string();
        let enc = self.tokenizer.encode(text, true).map_err(|e| s(&e))?;
        let ids: Vec<i64> = enc.get_ids().iter().map(|&i| i64::from(i)).collect();
        let mask: Vec<i64> = enc.get_attention_mask().iter().map(|&m| i64::from(m)).collect();
        let len = ids.len();
        let outputs = self
            .session
            .run(ort::inputs![
                "input_ids" => Tensor::from_array(([1, len], ids)).map_err(|e| s(&e))?,
                "attention_mask" => Tensor::from_array(([1, len], mask.clone())).map_err(|e| s(&e))?,
            ])
            .map_err(|e| s(&e))?;
        let (shape, hidden) = outputs["last_hidden_state"].try_extract_tensor::<f32>().map_err(|e| s(&e))?;
        let dims = self.config.dims;
        if shape.len() != 3 || shape[1] as usize != len || shape[2] as usize != dims {
            return Err(format!("last_hidden_state has shape {shape:?}, expected [1, {len}, {dims}]"));
        }
        let v = pool(hidden, &mask, dims, self.config.pooling);
        normalise(v)
    }
}

/// `hidden` is one text's `[seq, dims]`, row-major.
fn pool(hidden: &[f32], mask: &[i64], dims: usize, pooling: Pooling) -> Vec<f32> {
    match pooling {
        Pooling::Cls => hidden[..dims].to_vec(),
        Pooling::Mean => {
            let mut sum = vec![0f32; dims];
            for (row, &m) in hidden.chunks_exact(dims).zip(mask) {
                if m != 0 {
                    sum.iter_mut().zip(row).for_each(|(s, h)| *s += h * m as f32);
                }
            }
            let n = mask.iter().sum::<i64>().max(1) as f32;
            sum.iter_mut().for_each(|s| *s /= n);
            sum
        }
    }
}

fn normalise(mut v: Vec<f32>) -> Result<Vec<f32>, String> {
    let norm = v.iter().map(|x| x * x).sum::<f32>().sqrt();
    if !norm.is_finite() || norm == 0.0 {
        return Err("the model gave a zero or broken vector".into());
    }
    v.iter_mut().for_each(|x| *x /= norm);
    Ok(v)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mean_pooling_skips_masked_tokens_and_normalises() {
        let hidden = [1.0, 0.0, 3.0, 4.0, 100.0, 100.0];
        let v = normalise(pool(&hidden, &[1, 1, 0], 2, Pooling::Mean)).unwrap();
        // mean of (1,0) and (3,4) is (2,2): unit length (0.7071, 0.7071)
        assert!((v[0] - 0.70710677).abs() < 1e-6 && (v[1] - 0.70710677).abs() < 1e-6);
        assert_eq!(pool(&hidden, &[1, 1, 0], 2, Pooling::Cls), vec![1.0, 0.0]);
        assert!(normalise(vec![0.0, 0.0]).is_err());
    }
}
