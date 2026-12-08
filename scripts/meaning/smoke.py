"""The check the app runs before it switches a new meaning model in (crates/thoth-host/src/modules/mod.rs,
meaning_check): thoth-embed embeds the list's testQuery as a query and testPassage as a passage, and their cosine must
be at least testMin. Also checks the vectors have the config's size. ORT_DYLIB_PATH must name ONNX Runtime 1.28.0.

Usage: python3 -I scripts/meaning/smoke.py <thoth-embed> <model folder> <meaning.json>   (run from the repo root)
"""
import json
import math
import subprocess
import sys

exe, folder, list_path = sys.argv[1:4]
folder = folder.rstrip("/\\")
version = folder.replace("\\", "/").split("/")[-1]
entry = next(m for m in json.load(open(list_path, encoding="utf-8"))["models"] if m["version"] == version)
dims = json.load(open(f"{folder}/config.json", encoding="utf-8"))["dims"]
requests = [{"op": "embed", "kind": "query", "texts": [entry["testQuery"]]},
            {"op": "embed", "kind": "passage", "texts": [entry["testPassage"]]}]
run = subprocess.run([exe, folder], input="".join(json.dumps(r) + "\n" for r in requests), capture_output=True,
                     text=True, encoding="utf-8", timeout=600)
replies = [json.loads(line) for line in run.stdout.splitlines()]
if run.returncode != 0 or len(replies) != 2 or any("vectors" not in r for r in replies):
    sys.exit(f"thoth-embed failed (exit {run.returncode}): {run.stdout.strip()} {run.stderr.strip()}")
q, p = replies[0]["vectors"][0], replies[1]["vectors"][0]
assert len(q) == len(p) == dims, (len(q), len(p), dims)
cos = sum(a * b for a, b in zip(q, p)) / (math.sqrt(sum(a * a for a in q)) * math.sqrt(sum(b * b for b in p)))
print(f"{entry['id']} {version}: cosine {cos:.3f}, testMin {entry['testMin']}")
if cos < entry["testMin"]:
    sys.exit(f"the test pair scores {cos:.3f}, below testMin {entry['testMin']}: the app would refuse this model")
