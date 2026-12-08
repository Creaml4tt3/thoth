# /// script
# requires-python = ">=3.11"
# dependencies = ["onnxruntime==1.28.0", "tokenizers==0.21.4", "huggingface_hub==0.34.4", "numpy==2.3.2"]
# ///
"""Phase 2 spike (plan Task 3), throwaway tooling: embeds the benchmark set and questions with one candidate model's
ONNX export, the way thoth-embed would, and writes cache/<name>.json for `THOTH_BENCH_MEANING`. Not shipped.

    uv run tests/memory-bench/meaning/embed.py e5-small [--time]
"""
import json, re, sys, time
from pathlib import Path
import numpy as np, onnxruntime as ort
from huggingface_hub import hf_hub_download
from tokenizers import Tokenizer

BENCH = Path(__file__).resolve().parent.parent
CACHE = Path(__file__).resolve().parent / "cache"

# Each model as its card says: repo, ONNX file (+ data file), pooling, prefixes, the longest input.
MODELS = {
    "e5-small": dict(repo="intfloat/multilingual-e5-small", onnx="onnx/model_qint8_avx512_vnni.onnx", tok="onnx/tokenizer.json",
                     pool="mean", query="query: ", passage="passage: ", max=512),
    "gemma-300m": dict(repo="onnx-community/embeddinggemma-300m-ONNX", onnx="onnx/model_q4.onnx", data=["onnx/model_q4.onnx_data"], tok="tokenizer.json",
                       pool="sentence", query="task: search result | query: ", passage="title: none | text: ", max=1024),
    "gemma2-text": dict(repo="onnx-community/embeddinggemma-2-ONNX", onnx="onnx/model_q4.onnx", data=["onnx/model_q4.onnx_data"], tok="tokenizer.json",
                        pool="sentence", query="task: search result | query: ", passage="title: none | text: ", max=1024),
    "harrier-270m": dict(repo="onnx-community/harrier-oss-v1-270m-ONNX", onnx="onnx/model_q4.onnx", data=["onnx/model_q4.onnx_data"], tok="tokenizer.json",
                         pool="sentence", query="Instruct: Given a web search query, retrieve relevant passages that answer the query\nQuery: ", passage="", max=1024),
    "granite-97m": dict(repo="onnx-community/granite-embedding-97m-multilingual-r2-ONNX", onnx="onnx/model_int8.onnx", tok="tokenizer.json",
                        pool="cls", query="", passage="", max=512),
    "voyage-nano": dict(repo="onnx-community/voyage-4-nano-ONNX", onnx="onnx/model_q4.onnx", data=["onnx/model_q4.onnx_data"], tok="tokenizer.json",
                        pool="mean", query="Represent the query for retrieving supporting documents: ", passage="Represent the document for retrieval: ", max=1024),
    # EmbeddingGemma's card: "title: {title} | text: {content}" when a document has a real title (review, round 4).
    "gemma-300m-titled": dict(repo="onnx-community/embeddinggemma-300m-ONNX", onnx="onnx/model_q4.onnx", data=["onnx/model_q4.onnx_data"], tok="tokenizer.json",
                              pool="sentence", query="task: search result | query: ", passage="title: none | text: ", titled=True, max=1024),
    "qwen3-0.6b": dict(repo="onnx-community/Qwen3-Embedding-0.6B-ONNX", onnx="onnx/model_int8.onnx", tok="tokenizer.json", pool="last",
                       query="Instruct: Given a question, retrieve the saved memory that answers it\nQuery:", passage="", max=1024),
}

def memory_title(source: str) -> str | None:
    m = re.search(r'^title:\s*"?(.*?)"?\s*$', source.split("\n---", 1)[0], re.M) if source.startswith("---") else None
    return m.group(1) if m else None

def memory_text(source: str, title: bool = True) -> str:
    """Title, asks, tags and text together (spec part 4); frontmatter keys other than those are dropped."""
    m = re.match(r"---\n(.*?)\n---\n?(.*)", source, re.S)
    if not m:
        return source.strip()
    fm, body = m.group(1), m.group(2)
    keep = [v.strip().strip('"') for k, v in re.findall(r"^(title|asks|tags|topic):\s*(.*)$", fm, re.M) if title or k != "title"]
    return "\n".join([*keep, body.strip()])

class Embedder:
    def __init__(self, name: str):
        spec = MODELS[name]
        self.spec = spec
        for extra in spec.get("data", []):
            hf_hub_download(spec["repo"], extra)
        path = hf_hub_download(spec["repo"], spec["onnx"])
        self.tok = Tokenizer.from_file(hf_hub_download(spec["repo"], spec["tok"]))
        self.tok.enable_truncation(spec["max"])
        if spec["pool"] == "last":
            self.tok.no_padding()
        self.sess = ort.InferenceSession(path, providers=["CPUExecutionProvider"])
        self.inputs = [i.name for i in self.sess.get_inputs()]

    def one(self, text: str) -> np.ndarray:
        enc = self.tok.encode(text)
        ids = np.array([enc.ids], dtype=np.int64)
        mask = np.array([enc.attention_mask], dtype=np.int64)
        feed = {"input_ids": ids, "attention_mask": mask}
        if "token_type_ids" in self.inputs:
            feed["token_type_ids"] = np.zeros_like(ids)
        for name in ("image_features", "video_features", "audio_features"):  # EmbeddingGemma 2: text only
            if name in self.inputs:
                feed[name] = np.zeros((0, 512), dtype=np.float32)
        if "position_ids" in self.inputs:
            feed["position_ids"] = np.arange(ids.shape[1], dtype=np.int64)[None, :]
        for name in self.inputs:  # decoder exports want an empty cache
            if name.startswith("past_key_values"):
                shape = [d if isinstance(d, int) else 0 for d in self.sess.get_inputs()[self.inputs.index(name)].shape]
                shape[0] = 1
                feed[name] = np.zeros(shape, dtype=np.float32)
        outs = self.sess.run(None, feed)
        names = [o.name for o in self.sess.get_outputs()]
        pool = self.spec["pool"]
        if pool == "sentence":
            v = outs[names.index("sentence_embedding")][0]
        else:
            h = outs[names.index("last_hidden_state")][0]
            v = h[-1] if pool == "last" else h[0] if pool == "cls" else (h * mask[0][:, None]).sum(0) / mask[0].sum()
        return v / np.linalg.norm(v)

    def query(self, q: str) -> np.ndarray:
        return self.one(self.spec["query"] + q)

    def passage(self, p: str) -> np.ndarray:
        return self.one(self.spec["passage"] + p)

def main():
    name = sys.argv[1]
    e = Embedder(name)
    if "--time" in sys.argv[2:]:
        qs = [q["query"] for q in json.loads((BENCH / "questions.json").read_text()) if "query" in q][:60]
        e.query(qs[0])
        times = []
        for q in qs:
            t = time.perf_counter(); e.query(q); times.append((time.perf_counter() - t) * 1000)
        times.sort()
        print(json.dumps({"model": name, "p50ms": round(times[len(times) // 2], 1), "p95ms": round(times[int(len(times) * 0.95) - 1], 1)}))
        return
    def passage(source: str) -> list[float]:
        title = memory_title(source) if e.spec.get("titled") else None
        if title:
            return e.one(f"title: {title} | text: {memory_text(source, title=False)}").round(5).tolist()
        return e.passage(memory_text(source)).round(5).tolist()
    memories = {f"Memory/{p.name}": passage(p.read_text()) for p in sorted((BENCH / "set").glob("*.md"))}
    queries = {}
    for f in ["questions.json", "holdout.json", "meaning-holdout.json", "meaning-holdout-2.json", "meaning-offtopic.json", "meaning-thai.json"]:
        if not (BENCH / f).exists():
            continue
        for q in json.loads((BENCH / f).read_text()):
            if "query" in q and q["query"] not in queries:
                queries[q["query"]] = e.query(q["query"]).round(5).tolist()
    CACHE.mkdir(exist_ok=True)
    out = CACHE / f"{name}.json"
    out.write_text(json.dumps({"model": name, "repo": MODELS[name]["repo"], "file": MODELS[name]["onnx"], "dims": len(next(iter(memories.values()))), "memories": memories, "queries": queries}))
    print(f"{out}: {len(memories)} memories, {len(queries)} questions")

if __name__ == "__main__":
    main()
