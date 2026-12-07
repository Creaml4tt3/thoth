# Meaning search spike: 2026-12-07

## Summary

| Model | Licence | Download (ONNX + tokenizer) | One question's vector, p95 | Paraphrase (15) | Blind (20) | Gate |
|---|---|---|---|---|---|---|
| multilingual-e5-small | MIT | 118 + 17 MB (int8) | 2.4 ms | 0.40 | 0.35 | fails |
| **EmbeddingGemma-300m** | Gemma terms | 197 + 20 MB (q4) | 8.6 ms | **0.93** | **0.90** | **passes** |
| EmbeddingGemma 2 (text only) | Apache-2.0 | 174 + 32 MB (q4) | 25.1 ms | 0.67 | 0.75 | fails by one question |
| **voyage-4-nano** (MongoDB) | Apache-2.0 | 243 + 9 MB (q4) | 31.9 ms | **0.87** | **0.85** | **passes** |
| granite-embedding-97m-multilingual-r2 (IBM) | Apache-2.0 | 98 + 25 MB (int8) | 2.5 ms | 0.67 | 0.55 | fails |
| harrier-oss-v1-270m (Microsoft) | MIT | 205 + 20 MB (q4) | 23.3 ms | 0.67 | 0.45 | fails |
| Qwen3-Embedding-0.6B | Apache-2.0 | 614 + 11 MB (int8) | 94.2 ms | 0.60 | 0.65 | fails |

- Vectors and timings with ONNX Runtime 1.28.0 (the version the OCR module ships), CPU, on this M-series Mac. Qwen was
  embedded with 1.22.1; it fails either way. EmbeddingGemma 2 needs 1.28 (its q4 export uses a newer operator).
- Sizes from Hugging Face's file lists on 2026-12-07. A whole recall with meaning is the vector time plus the merge
  (about 13 ms on 2,000 memories).
- EmbeddingGemma 2 was not in the plan's three; it came out in October 2026 under Apache-2.0 and was added because the
  winner's licence is a decision for the owner. It also places pictures, audio and video in the same space as text.
- The second round (owner asked "are there other models worth testing?") added the newest small multilingual models
  with open licences and ONNX exports: voyage-4-nano, granite-embedding-97m-multilingual-r2, harrier-oss-v1-270m.
  voyage-4-nano's card says "multilingual" without a list; on the 4 Thai blind questions it ranks the answer 3, 1, 4,
  1 by meaning alone (EmbeddingGemma-300m: 2, 1, 8, 1), and the Thai type stays 1.00.
- One change made during the spike: a weak word match (half the words or fewer) joins the fusion only when meaning finds
  it too. Before it, EmbeddingGemma-300m scored 0.53 on paraphrase: single shared words crowded out the answer meaning
  ranked first.
- Each floor was measured on the `none` questions of questions.json and holdout.json only; the blind set was never
  used to tune anything.

Two pass. By the plan's rule (the smallest that passes) **EmbeddingGemma-300m** wins, but its licence is Google's
Gemma terms; **voyage-4-nano** passes under Apache-2.0, 35 MB bigger and about 23 ms slower per question. The owner
decides before Part B starts.

## Round 3: the two that pass, on 80 more questions

Owner, 2026-12-07: "Try those two with more questions." `meaning-holdout-2.json`: 80 new paraphrase questions, frozen
before scoring. 40 were written from each memory's topic alone (`meaning-b-`), 40 from its text with no word shared
(`meaning-c-`, the harder kind); 16 are in Thai. Where the asked-about memory has been replaced, the answer is the
replacement and the old one is in `mustNotOutrank`. Each model kept its floor from rounds 1 and 2 (measured on the
`none` questions only), so nothing was tuned on these questions.

| Hit@3 | Words only | EmbeddingGemma-300m | voyage-4-nano |
|---|---|---|---|
| From topics (40) | 0.30 | 0.78 | **0.85** |
| From the text, no shared words (40) | 0.13 | **0.82** | 0.72 |
| All 80 | 0.21 | **0.80** | 0.79 |
| All 100 blind (with round 1's 20) | 0.22 | **0.82** | 0.80 |
| Stale rate on the 80 | | 0 | 0 |

- Both stay above 0.70 on the 100 blind questions; the gap between them (2 questions in 100) is noise.
- Ranked by meaning alone, before the floor, the answer is in the top 3 for 93 (Gemma) and 96 (voyage) of the 100; the
  two disagree on 5 questions (sign test p = 0.38). On the 20 Thai questions: 16 and 17.
- The floor costs both about 15 points: for 15 (Gemma) and 16 (voyage) of the 100 the answer's similarity is below the
  floor, which is set where every `none` question stays "nothing matched". A floor that adapts to each question is a
  Part B idea, to be measured on the first two files only.

## Round 4: honesty on questions memory cannot answer

A fresh reviewer asked whether meaning search answers questions it should not. Two new files, frozen before scoring:
`meaning-offtopic.json` (43 full-sentence questions near the memories' topics that no memory answers, 12 in Thai)
and `meaning-thai.json` (30 questions aimed at the 16 Thai memories, 20 in Thai). With the 15 `none` questions of
round 1, that is 58 questions that should get "nothing matched".

**A fixed floor alone forces a hard trade.** Near-topic questions ("Which lens did Fon use", "Jay's hourly rate") are
as close in meaning to a memory as many real paraphrases. To keep wrong answers to 10 of 58, the floor has to rise to
0.45 (voyage) or 0.51 (Gemma), and blind Hit@3 falls to 0.60 and 0.32. At every honesty level voyage keeps more right
answers; it also separates answerable from off-topic questions better (AUC of the top similarity 0.80 vs 0.76).
EmbeddingGemma with its "title | text" format changed nothing.

**Two thresholds fix it.** A low floor (0.30) decides what meaning may show; a second, `sure`, decides what counts as
a good match. A memory found by meaning alone below `sure` is shown as a `weak match`, exactly as Phase 1 shows a
memory that shares only one word, and a recall of only weak matches says there was no good match. A weak word match
that meaning also finds is upgraded only at or above `sure`.

| Floor 0.30 | Off-topic wrongly answered (of 58) | Blind Hit@3 (100) | of which shown as good | Thai (30) | Paraphrase (15) | Other types |
|---|---|---|---|---|---|---|
| Words only | 2 | 22 | 6 | 13 | 0.07 | Phase 1 |
| voyage-4-nano, sure 0.56 | **2** | **93** | 21 | **28** | 0.93 | none worse; project and link up |
| EmbeddingGemma-300m, sure 0.62 | **2** | 91 | 11 | 26 | 1.00 | none worse; project and link up |

- `none` stays 1.00 and the stale rate 0 at every `sure` tried (0.50 to 0.66).
- **Caveat:** `sure` was read off the 58 honesty questions. Split the 43 off-topic questions in halves (even and odd), pick
  the lowest `sure` that does best on one half and score the other: 3 of 21 wrongly answered for both models picked on
  the even half, 1 of 22 picked on the odd half (words only: 1 on each). Part B should set `sure` on these
  files and freeze a new off-topic set to check it.
- "Shown as good" is the stricter count: the answer is in the top 3 and recall did not call the results weak. Most
  meaning finds come labelled `weak match`, which tells the agent to check them rather than trust them.

## e5-small (`intfloat/multilingual-e5-small`, `onnx/model_qint8_avx512_vnni.onnx`, 384 dims)

Floor 0.84. p95 for recall and merge on 2,000 memories (query embedding not included): 11.4 ms.
Gate: fails: paraphrase 0.40 < 0.70; blind set 0.35 < 0.70.

questions.json and holdout.json, words only → with meaning:

| type | Hit@3 | MRR | nDCG@10 | stale | empty |
|---|---|---|---|---|---|
| paraphrase (15) | 0.07 → 0.40 (+0.33) | 0.07 → 0.33 (+0.26) | 0.08 → 0.32 (+0.25) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| keyword (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.98 → 1.00 (+0.02) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| stale (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.96 → 0.96 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| project (15) | 0.87 → 0.87 (+0.00) | 0.86 → 0.86 (+0.00) | 0.68 → 0.68 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| time (15) | 0.93 → 0.93 (+0.00) | 0.97 → 0.97 (+0.00) | 0.94 → 0.94 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| link (15) | 0.93 → 1.00 (+0.07) | 0.92 → 1.00 (+0.08) | 0.82 → 0.85 (+0.04) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| thai (15) | 1.00 → 1.00 (+0.00) | 0.97 → 0.97 (+0.00) | 0.91 → 0.91 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| none (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| overall (120) | 0.85 → 0.90 (+0.05) | 0.85 → 0.89 (+0.04) | 0.80 → 0.83 (+0.04) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |

meaning-holdout.json (20, blind): Hit@3 0.25 → 0.35, MRR 0.22 → 0.30.

## gemma-300m (`onnx-community/embeddinggemma-300m-ONNX`, `onnx/model_q4.onnx`, 768 dims)

Floor 0.36. p95 for recall and merge on 2,000 memories (query embedding not included): 12.6 ms.
Gate: **passes**.

questions.json and holdout.json, words only → with meaning:

| type | Hit@3 | MRR | nDCG@10 | stale | empty |
|---|---|---|---|---|---|
| paraphrase (15) | 0.07 → 0.93 (+0.87) | 0.07 → 0.87 (+0.80) | 0.08 → 0.84 (+0.77) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| keyword (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.98 → 0.98 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| stale (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.96 → 0.97 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| project (15) | 0.87 → 0.93 (+0.07) | 0.86 → 0.86 (+0.00) | 0.68 → 0.71 (+0.03) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| time (15) | 0.93 → 0.93 (+0.00) | 0.97 → 0.97 (+0.00) | 0.94 → 0.94 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| link (15) | 0.93 → 1.00 (+0.07) | 0.92 → 1.00 (+0.08) | 0.82 → 0.85 (+0.04) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| thai (15) | 1.00 → 1.00 (+0.00) | 0.97 → 0.97 (+0.00) | 0.91 → 0.94 (+0.03) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| none (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| overall (120) | 0.85 → 0.97 (+0.13) | 0.85 → 0.96 (+0.11) | 0.80 → 0.90 (+0.11) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |

meaning-holdout.json (20, blind): Hit@3 0.25 → 0.90, MRR 0.22 → 0.76.

## gemma2-text (`onnx-community/embeddinggemma-2-ONNX`, `onnx/model_q4.onnx`, 768 dims)

Floor 0.70. p95 for recall and merge on 2,000 memories (query embedding not included): 12.1 ms.
Gate: fails: paraphrase 0.67 < 0.70.

questions.json and holdout.json, words only → with meaning:

| type | Hit@3 | MRR | nDCG@10 | stale | empty |
|---|---|---|---|---|---|
| paraphrase (15) | 0.07 → 0.67 (+0.60) | 0.07 → 0.65 (+0.58) | 0.08 → 0.58 (+0.50) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| keyword (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.98 → 0.98 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| stale (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.96 → 0.97 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| project (15) | 0.87 → 0.87 (+0.00) | 0.86 → 0.82 (-0.03) | 0.68 → 0.69 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| time (15) | 0.93 → 0.93 (+0.00) | 0.97 → 0.97 (+0.00) | 0.94 → 0.94 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| link (15) | 0.93 → 0.93 (+0.00) | 0.92 → 0.92 (+0.00) | 0.82 → 0.82 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| thai (15) | 1.00 → 1.00 (+0.00) | 0.97 → 0.97 (+0.00) | 0.91 → 0.93 (+0.02) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| none (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| overall (120) | 0.85 → 0.93 (+0.08) | 0.85 → 0.92 (+0.07) | 0.80 → 0.86 (+0.07) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |

meaning-holdout.json (20, blind): Hit@3 0.25 → 0.75, MRR 0.22 → 0.66.

## granite-97m (`onnx-community/granite-embedding-97m-multilingual-r2-ONNX`, `onnx/model_int8.onnx`, 384 dims)

Floor 0.81. p95 for recall and merge on 2,000 memories (query embedding not included): 11.4 ms.
Gate: fails: paraphrase 0.67 < 0.70; blind set 0.55 < 0.70.

questions.json and holdout.json, words only → with meaning:

| type | Hit@3 | MRR | nDCG@10 | stale | empty |
|---|---|---|---|---|---|
| paraphrase (15) | 0.07 → 0.67 (+0.60) | 0.07 → 0.63 (+0.56) | 0.08 → 0.60 (+0.52) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| keyword (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.98 → 0.98 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| stale (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.96 → 0.97 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| project (15) | 0.87 → 0.87 (+0.00) | 0.86 → 0.83 (-0.02) | 0.68 → 0.70 (+0.02) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| time (15) | 0.93 → 0.93 (+0.00) | 0.97 → 0.97 (+0.00) | 0.94 → 0.93 (-0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| link (15) | 0.93 → 1.00 (+0.07) | 0.92 → 0.97 (+0.04) | 0.82 → 0.84 (+0.02) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| thai (15) | 1.00 → 1.00 (+0.00) | 0.97 → 0.97 (+0.00) | 0.91 → 0.92 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| none (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| overall (120) | 0.85 → 0.93 (+0.08) | 0.85 → 0.92 (+0.07) | 0.80 → 0.87 (+0.07) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |

meaning-holdout.json (20, blind): Hit@3 0.25 → 0.55, MRR 0.22 → 0.48.

## harrier-270m (`onnx-community/harrier-oss-v1-270m-ONNX`, `onnx/model_q4.onnx`, 640 dims)

Floor 0.45. p95 for recall and merge on 2,000 memories (query embedding not included): 12.3 ms.
Gate: fails: paraphrase 0.67 < 0.70; blind set 0.45 < 0.70.

questions.json and holdout.json, words only → with meaning:

| type | Hit@3 | MRR | nDCG@10 | stale | empty |
|---|---|---|---|---|---|
| paraphrase (15) | 0.07 → 0.67 (+0.60) | 0.07 → 0.47 (+0.40) | 0.08 → 0.48 (+0.40) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| keyword (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.98 → 0.98 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| stale (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.96 → 0.96 (-0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| project (15) | 0.87 → 0.93 (+0.07) | 0.86 → 0.82 (-0.03) | 0.68 → 0.68 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| time (15) | 0.93 → 0.93 (+0.00) | 0.97 → 0.97 (+0.00) | 0.94 → 0.94 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| link (15) | 0.93 → 1.00 (+0.07) | 0.92 → 0.97 (+0.04) | 0.82 → 0.84 (+0.02) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| thai (15) | 1.00 → 1.00 (+0.00) | 0.97 → 0.97 (+0.00) | 0.91 → 0.91 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| none (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| overall (120) | 0.85 → 0.94 (+0.09) | 0.85 → 0.90 (+0.05) | 0.80 → 0.85 (+0.05) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |

meaning-holdout.json (20, blind): Hit@3 0.25 → 0.45, MRR 0.22 → 0.43.

## qwen3-0.6b (`onnx-community/Qwen3-Embedding-0.6B-ONNX`, `onnx/model_int8.onnx`, 1024 dims)

Floor 0.48. p95 for recall and merge on 2,000 memories (query embedding not included): 13.0 ms.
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

## voyage-nano (`onnx-community/voyage-4-nano-ONNX`, `onnx/model_q4.onnx`, 2048 dims)

Floor 0.39. p95 for recall and merge on 2,000 memories (query embedding not included): 13.9 ms.
Gate: **passes**.

questions.json and holdout.json, words only → with meaning:

| type | Hit@3 | MRR | nDCG@10 | stale | empty |
|---|---|---|---|---|---|
| paraphrase (15) | 0.07 → 0.87 (+0.80) | 0.07 → 0.95 (+0.88) | 0.08 → 0.84 (+0.76) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| keyword (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.98 → 0.99 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| stale (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.96 → 0.97 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| project (15) | 0.87 → 0.93 (+0.07) | 0.86 → 0.82 (-0.03) | 0.68 → 0.69 (+0.01) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| time (15) | 0.93 → 0.93 (+0.00) | 0.97 → 0.97 (+0.00) | 0.94 → 0.94 (-0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| link (15) | 0.93 → 1.00 (+0.07) | 0.92 → 0.97 (+0.04) | 0.82 → 0.85 (+0.04) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| thai (15) | 1.00 → 1.00 (+0.00) | 0.97 → 0.97 (+0.00) | 0.91 → 0.92 (+0.02) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| none (15) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 1.00 → 1.00 (+0.00) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |
| overall (120) | 0.85 → 0.97 (+0.12) | 0.85 → 0.96 (+0.11) | 0.80 → 0.90 (+0.11) | 0.00 → 0.00 (+0.00) | 0.00 → 0.00 (+0.00) |

meaning-holdout.json (20, blind): Hit@3 0.25 → 0.85, MRR 0.22 → 0.79.
