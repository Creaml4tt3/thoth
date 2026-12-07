# Agent memory, Phase 2: search by meaning

- **Date:** 2026-12-07
- **Owner's goal:** Thoth is the best memory an agent can have, and stays simple, clean and rich.
- **Scope (owner, 2026-12-07):** memories first, with a setting to include all notes too.
- **Approach (owner, 2026-12-07): a small meaning model the user downloads, like OCR.** Word matching stays, and both
  results are mixed.
- **Builds on:** ADR-0055 (the OCR module), ADR-0061 (Phase 1 recall), ADR-0046 (where indexes live). A new ADR,
  ADR-0062, records these decisions when the build starts.
- **Split:** Phase 2 also covers audio and video. They get their own spec after this one, and reuse the module pieces
  this one adds.

## Why

Phase 1 finds a memory when the question shares a word with it. It cannot find a memory written in other words:
"which typeface do titles use" misses the memory about "fonts". On the benchmark, these paraphrase questions score
0.07 Hit@3, and 0.27 even with "other ways to ask" written blind. The owner moved the 0.70 paraphrase target from
Phase 1 to here.

## Goals

- A question in other words finds the right memory: paraphrase Hit@3 at least **0.70** on the benchmark.
- Nothing Phase 1 does well gets worse. Questions that match nothing still say "nothing matched".
- It works with Thoth closed, as recall does today.
- The user can turn on the same search for all their notes, per Private Space.
- Without the download, Thoth works exactly as Phase 1.

## Non-goals

- Audio and video (the next spec).
- Team memory on the server.
- Sending any text to an online service.
- A new screen. Settings gets one module card and one switch.
- Changing what agents call. `recall` and `search` keep their arguments.

## Anti-goals (a failure even if it works)

- Any note or memory text leaving the computer.
- Meaning search hiding a replaced or ended memory's label, or bringing back a memory that was held back by project
  without saying so.
- A recall that is always "found something": a question about nothing in memory must still get "nothing matched".
- A bigger installer. The model, its program and ONNX Runtime come only with the download.
- Losing anything when the meaning data is deleted. It is always rebuilt from the files.

## Approaches considered

- **A. A downloaded meaning model, like OCR (chosen by the owner).** About 100 to 300 MB, runs on the computer, works
  closed. The model turns each memory (and, with the setting, each part of a note) into a list of numbers that places
  it by meaning; a question is placed the same way, and the nearest ones come back.
- **B. A word-meaning table.** About 30 MB, very fast, no model engine. Rejected: it knows single words, not phrases,
  so "put out a new edition" never reaches "release". Unlikely to reach 0.70.
- **C. Ask the agent to rephrase.** Nothing to download. Rejected: it depends on every agent, every time, and does
  nothing for the user's own search in the app.
- **D. An online service.** Rejected before the conversation: notes would leave the computer.

## The design

### 1. The module

- Settings → Modules gets a second card, **Meaning search**, next to OCR, with the same install, cancel, remove and
  auto-update. It uses the same signed model list, the same download checks (size, sha256, gunzip) and the same
  folder layout as ADR-0055.
- A new program, `thoth-embed`, in a new crate next to `thoth-ocr`. It reads text, writes the numbers, nothing else. It
  loads ONNX Runtime the way `thoth-ocr` does (`ort` =2.0.0-rc.13 `load-dynamic`).
- ONNX Runtime is one shared download: a user with OCR already has it, and a user with only Meaning search gets it
  once. Removing one module keeps the library while the other still needs it.
- The program speaks a line protocol like OCR's (one JSON header line, then the body), with its own version number,
  and runs as a supervised child: its own process group, killed on Remove, on quit and after idle.
- **Kept warm.** Loading a model takes far longer than using it. The app keeps one `thoth-embed` running while
  recall or search is in use, and stops it after 5 minutes idle.
- **Closed mode (call made in this thread):** each agent's `thoth-mcp` starts its own `thoth-embed` on its first recall
  and stops it after **60 seconds** idle, so several open agents do not each hold a model in memory for long. No
  shared helper between sessions. The first recall of a burst pays the load; the 100 ms p95 target is for a warm
  program.

### 2. Picking the model (measured, not guessed)

Three candidates that read Thai and English, measured on the benchmark before anything ships:

| Candidate | Size (int8, about) | Licence |
|---|---|---|
| multilingual-e5-small (Microsoft) | 120 MB | MIT |
| Qwen3-Embedding-0.6B (Alibaba) | 300 MB | Apache-2.0 |
| EmbeddingGemma-300m (Google) | 200 MB | Gemma terms: we must pass on its use rules. **The owner decides** if it wins |

- The rule: **the smallest candidate that passes the gate** (part 7) wins. A tie goes to the plainer licence.
- **Chosen (owner, 2026-12-07): voyage-4-nano** (MongoDB, Apache-2.0, `onnx-community/voyage-4-nano-ONNX`
  `onnx/model_q4.onnx`, about 250 MB, 2048 dims, mean pooling, query prefix
  `Represent the query for retrieving supporting documents: `, passage prefix `Represent the document for retrieval: `,
  1,024 tokens). Seven models were measured; see `tests/memory-bench/results/2026-12-07-meaning-spike.md`.
- Sizes and licences are checked again at the time of the spike; the table is from memory of the published cards.
- Each model's own "question" and "passage" prefixes are used as its card says. That is a model setting in the
  model list, not code.

### 3. Where the meaning data lives

- In the Private Space's index folder from ADR-0046 (`<data>/indexes/<digest>/`), as a separate file `meaning.sqlite`,
  never in the notes folder. It is not synced, not backed up, and deleted with the module.
- One row per piece: the file's path, which piece, a hash of the text, the model's id and version, and the numbers.
- A row whose text hash or model differs from today's is stale and is redone. A new model version redoes everything
  in the background; until then the old rows are not used.
- Both the app and the closed-mode server read and write it, so they share one copy. SQLite's own locking covers two
  writers.

### 4. Memories

- A memory is one piece: its title, `asks`, tags and text together, cut to the model's length limit.
- The app fills in missing and stale rows in the background when the module is installed and whenever a memory
  changes. 2,000 memories (the cap) is a few minutes at most on a laptop.
- **Closed mode:** a `remember` with Thoth closed writes the file as today. The next recall finds the row missing and
  places that memory on the spot (one memory is quick). If more than 20 are missing, it uses words only for the rest
  and says so in the answer, as `heldBack` does.

### 5. Mixing words and meaning in `recall`

- Recall runs the Phase 1 word ranking as today, and the meaning ranking over the same memories, then merges the two
  lists by rank (reciprocal rank fusion). A memory high in either list rises.
- **Two thresholds (spike round 4).** Below the `floor` (0.30 for voyage-4-nano), meaning finds nothing. Between the
  floor and `sure` (0.56), a memory found by meaning alone is shown as a `weak match`, exactly as a memory sharing only
  one word is; a weak word match that meaning also finds is upgraded only at or above `sure`. A recall of only weak
  matches says there was no good match, as Phase 1 does. Both values live in the model list. A single floor could not
  keep off-topic questions honest without losing most paraphrase finds.
- All Phase 1 rules apply after the merge, unchanged: replaced and ended labels, project scope and its held-back
  count, the brief order, the link hop, `since`/`until`, the limit.
- The answer marks a memory found only by meaning as `meaning match`, as it marks `weak match`. One that both found
  carries the word line (`matched N of M words`).
- Similar memories on `remember` (Phase 1 part 4) also use meaning, so near-copies in other words are caught.
- With the module missing, or its program failing, recall is Phase 1 recall. A failure is logged and never fails the
  call.

### 6. All notes (the setting)

- One switch per Private Space, in that Space's settings: **Search by meaning: Memories / Memories and notes**. Off
  for notes at first.
- When on, every page is cut into pieces at headings and paragraphs, a few hundred words each, and placed the same
  way. A big Private Space takes a while the first time; the app shows progress and keeps working meanwhile.
- The MCP `search` tool and the app's search box then mix word and meaning results the same way as recall (part 5),
  one result per page, with the best piece as the snippet.
- `search` needs the app open today, and still does.
- Switching it off deletes the page rows.

### 7. The gate (the benchmark decides)

Phase 1's benchmark, unchanged, plus:

- **paraphrase Hit@3 at least 0.70**, on `questions.json` and `holdout.json` together;
- **a new held-out set of 20 paraphrase questions**, written blind (by a subagent that sees only the memory topics, not
  their words) and frozen before any model is tried. It must also reach 0.70, so the model is not picked to fit 15
  questions;
- every other type at or above **Phase 1's final score − 0.02** (not the old baseline);
- `none` stays 1.00, stale rate 0, empty rate 0;
- p95 under 100 ms for one recall on 2,000 memories with the program warm;
- the closed path gives the same top 3 as the app for at least 95% of the questions, as in Phase 1, now with meaning
  on in both;
- the real-agent check (3 runs per task) at least as good as Phase 1's 56/60, with 0 stale facts.

The benchmark gets a switch to run with and without the module, so the Phase 1 numbers stay checked.

- **Where it runs (call made in this thread):** CI runs the benchmark with the module off, as today, so Phase 1 stays
  guarded. The meaning gate runs by hand, like the real-agent check (`THOTH_BENCH_MEANING=1`), with the model cached
  outside the repo, and its results file is part of the release checklist.
- **Which machines (call made in this thread):** the quality numbers are the model's, so they are measured once, on
  Apple Silicon. Speed is measured on Apple Silicon and on each platform the module ships for. The module ships where
  OCR's ONNX Runtime ships. Where the speed target fails, the card says "not available on this computer", as OCR does
  for models a computer can't run.

### If no model passes

Owner, 2026-12-07: **stop and show the numbers.** If no candidate reaches the gate in the spike, nothing else is built.
The thread brings the owner each model's scores by type, its size and its speed, and the owner decides: lower the
bar, try a bigger model, or drop meaning search. No model is shipped below the gate without that decision.

### 8. Privacy and safety

- The only network use is the module download, from `download.thothnotes.com`, signed and checked as for OCR.
- Text goes to `thoth-embed` over a pipe and nowhere else. The program has no network code.
- `meaning.sqlite` holds numbers, but they can give away what the text was about, so it gets the same owner-only
  permissions as the search index.

### 9. The app (through the Head of Development thread)

- The Meaning search card in Settings → Modules, built from the OCR card.
- The per-Space switch and the first-build progress.
- English and Thai strings; Thai carries `// REVIEW`.
- Nothing is built in the app before the Head of Development thread agrees the strings and placement.

## Where it lands (for the builder)

- `crates/thoth-embed/` (new): the program and its protocol.
- `crates/thoth-host/src/modules/`: a second module kind in the catalog, the store and the runner; the shared ONNX
  Runtime; `models.json` gains the meaning model entry with its prefixes and floor.
- `crates/thoth-host/src/mcp/closed.rs`: reads `meaning.sqlite`, places a question with the warm program, merges.
- `packages/local-store/src/memory-recall.ts`: the merge (part 5); `vault.ts` for notes (part 6).
- `packages/platform` and `apps/desktop/src/features/modules/`: the module status and the switch.
- `tests/memory-bench/`: the new held-out set, the gate, the module switch.
- `docs/adr/0062-…`, the user docs page for agents, the modules page.

## Left to the builder

- Exact piece sizes for notes, the idle time, the fusion constant, and the batch size for the first build.
- Whether the merge runs in TypeScript with numbers fetched from the host, or in the host, as long as both paths
  give the same top 3.
- The meaning model gets **its own signed list** (`meaning.json`), not an entry in `models.json`: apps already
  shipped accept only `fast` and `second` there and would reject the whole list, OCR updates included (call made in
  this thread, from the builder check).
- Intel Macs: whatever ADR-0055 settles for OCR (our own ONNX Runtime build, or tract) applies here too.
