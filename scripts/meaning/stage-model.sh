#!/usr/bin/env bash
# Stages voyage-4-nano for release-meaning.yml under <out>/modules/meaning/models/voyage-4-nano/<version>/, each
# downloaded file checked against modules/meaning/model.lock, plus Thoth's config.json and the model's NOTICE.
# The version folder is the one modules/meaning.json names. Run from the repo root.
set -euo pipefail
out="$1"
version=$(sed -n 's/.*"version": "\(q4-[0-9]*\)".*/\1/p' modules/meaning.json | head -1)
[ -n "$version" ] || { echo "::error::no model version in modules/meaning.json"; exit 1; }
lock=modules/meaning/model.lock
rev=$(sed -n 's/.*voyage-4-nano-ONNX @ \([0-9a-f]\{40\}\).*/\1/p' "$lock")
dir="$out/modules/meaning/models/voyage-4-nano/$version"
mkdir -p "$dir"
get() {
  curl -fsSL --retry 3 -o "$dir/$2" "https://huggingface.co/onnx-community/voyage-4-nano-ONNX/resolve/$rev/$1"
  want=$(awk -v p="$1" '$2 == p { print $1 }' "$lock" | grep .) || { echo "::error::$1 is not in $lock"; exit 1; }
  echo "$want  $dir/$2" | shasum -a 256 -c -
}
# model.onnx names its weights file model_q4.onnx_data inside, so that name stays.
get onnx/model_q4.onnx model.onnx
get onnx/model_q4.onnx_data model_q4.onnx_data
get tokenizer.json tokenizer.json
cp modules/meaning/config.json "$dir/config.json"
cp modules/meaning/NOTICE-voyage-4-nano.txt "$dir/NOTICE"
ls -la "$dir"
