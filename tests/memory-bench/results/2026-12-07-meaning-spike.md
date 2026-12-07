# Meaning search spike: 2026-12-07

## Summary

| Model | Licence | Download (ONNX) | One question's vector, p95 (M-series Mac, CPU) | Paraphrase | Blind 20 | Gate |
|---|---|---|---|---|---|---|
| multilingual-e5-small | MIT | 118 MB (int8) | 4.0 ms | 0.33 | 0.35 | fails |
| **EmbeddingGemma-300m** | Gemma terms | 197 MB (q4) | 21.0 ms | **0.93** | **0.85** | **passes** |
| Qwen3-Embedding-0.6B | Apache-2.0 | 614 MB (int8) | 94.2 ms | 0.60 | 0.65 | fails |

Sizes from Hugging Face's file list on 2026-12-07; timings from `embed.py --time` on this Mac. A whole recall with
meaning is the vector time plus the merge (about 13 ms on 2,000 memories), so about 34 ms p95 for EmbeddingGemma.

One change made during the spike: a weak word match (half the words or fewer) joins the fusion only when meaning finds
it too. Before it, EmbeddingGemma scored 0.53 on paraphrase, because single shared words like "app" or "the" crowded
out the answer meaning ranked first.

Winner by the plan's rule (the smallest that passes): **EmbeddingGemma-300m**. Its licence is Google's Gemma terms,
not an open-source licence, so the owner decides before Part B starts.

## e5-small (`intfloat/multilingual-e5-small`, `onnx/model_qint8_avx512_vnni.onnx`, 384 dims)

Floor 0.84. p95 for recall and merge on 2,000 memories (query embedding not included): 11.8 ms.
Gate: fails: paraphrase 0.33 < 0.70; blind set 0.35 < 0.70.

questions.json and holdout.json, words only → with meaning:

| type | Hit@3 | MRR | nDCG@10 | stale | empty |
|---|---|---|---|---|---|
| paraphrase (15) | 0.07 → 0.33 (+0.27) | 0.07 → 0.26 (+0.19) | 0.08 → 0.27 (+0.19) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| keyword (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.98 → 0.99 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| stale (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.96 → 0.96 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| project (15) | 0.87 → 0.87 (+0.00) | 0.86 → 0.86 (+0.00) | 0.68 → 0.68 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| time (15) | 0.93 → 0.93 (+0.00) | 0.97 → 0.97 (+0.00) | 0.94 → 0.94 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| link (15) | 0.93 → 1.00 (+0.07) | 0.92 → 1.00 (+0.08) | 0.82 → 0.85 (+0.04) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| thai (15) | 1.00 → 1.00 (+0.00) | 0.97 → 0.97 (+0.00) | 0.91 → 0.91 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| none (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| overall (120) | 0.85 → 0.89 (+0.04) | 0.85 → 0.88 (+0.03) | 0.80 → 0.83 (+0.03) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |

meaning-holdout.json (20, blind): Hit@3 0.25 → 0.35, MRR 0.22 → 0.30.

## gemma-300m (`onnx-community/embeddinggemma-300m-ONNX`, `onnx/model_q4.onnx`, 768 dims)

Floor 0.36. p95 for recall and merge on 2,000 memories (query embedding not included): 12.8 ms.
Gate: **passes**.

questions.json and holdout.json, words only → with meaning:

| type | Hit@3 | MRR | nDCG@10 | stale | empty |
|---|---|---|---|---|---|
| paraphrase (15) | 0.07 → 0.93 (+0.87) | 0.07 → 0.87 (+0.80) | 0.08 → 0.85 (+0.77) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| keyword (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.98 → 0.98 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| stale (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.96 → 0.97 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| project (15) | 0.87 → 0.93 (+0.07) | 0.86 → 0.86 (+0.00) | 0.68 → 0.71 (+0.03) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| time (15) | 0.93 → 0.93 (+0.00) | 0.97 → 0.97 (+0.00) | 0.94 → 0.94 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| link (15) | 0.93 → 1.00 (+0.07) | 0.92 → 1.00 (+0.08) | 0.82 → 0.85 (+0.04) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| thai (15) | 1.00 → 1.00 (+0.00) | 0.97 → 0.97 (+0.00) | 0.91 → 0.94 (+0.03) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| none (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| overall (120) | 0.85 → 0.97 (+0.13) | 0.85 → 0.96 (+0.11) | 0.80 → 0.90 (+0.11) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |

meaning-holdout.json (20, blind): Hit@3 0.25 → 0.85, MRR 0.22 → 0.75.

## qwen3-0.6b (`onnx-community/Qwen3-Embedding-0.6B-ONNX`, `onnx/model_int8.onnx`, 1024 dims)

Floor 0.48. p95 for recall and merge on 2,000 memories (query embedding not included): 12.5 ms.
Gate: fails: paraphrase 0.60 < 0.70; blind set 0.65 < 0.70; time 0.87 < 0.91.

questions.json and holdout.json, words only → with meaning:

| type | Hit@3 | MRR | nDCG@10 | stale | empty |
|---|---|---|---|---|---|
| paraphrase (15) | 0.07 → 0.60 (+0.53) | 0.07 → 0.52 (+0.45) | 0.08 → 0.48 (+0.40) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| keyword (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.98 → 0.98 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| stale (15) | 1.00 → 1.00 (+0.00) | 1.00 → 0.96 (-0.04) | 0.96 → 0.95 (-0.02) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| project (15) | 0.87 → 0.87 (+0.00) | 0.86 → 0.82 (-0.03) | 0.68 → 0.67 (-0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| time (15) | 0.93 → 0.87 (-0.07) | 0.97 → 0.90 (-0.06) | 0.94 → 0.89 (-0.05) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| link (15) | 0.93 → 0.93 (+0.00) | 0.92 → 0.92 (-0.00) | 0.82 → 0.81 (-0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| thai (15) | 1.00 → 1.00 (+0.00) | 0.97 → 0.97 (+0.00) | 0.91 → 0.91 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| none (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| overall (120) | 0.85 → 0.91 (+0.06) | 0.85 → 0.89 (+0.04) | 0.80 → 0.84 (+0.04) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |

meaning-holdout.json (20, blind): Hit@3 0.25 → 0.65, MRR 0.22 → 0.50.
