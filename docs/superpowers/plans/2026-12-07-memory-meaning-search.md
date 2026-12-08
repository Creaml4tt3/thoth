# Memory meaning search (Phase 2) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents (and, with a switch, the user's notes search) find memories by meaning through an optional downloaded
model, reaching paraphrase Hit@3 ≥ 0.70 without making any Phase 1 type worse.

**Architecture:** A new `thoth-embed` program (like `thoth-ocr`) turns text into vectors with ONNX Runtime. The host
keeps vectors in `<data>/indexes/<digest>/meaning.sqlite`. Recall runs the Phase 1 word ranking and a meaning ranking
and merges them by reciprocal rank fusion, with a similarity floor so "nothing matched" survives. The model is picked
by a spike on the benchmark **before** any module code is written.

**Tech Stack:** Rust (`ort` =2.0.0-rc.13 `load-dynamic`, `tokenizers`, `rusqlite`), TypeScript (`@thoth/local-store`,
vitest), Python via `uv` for the spike only.

**Spec:** `docs/superpowers/specs/2026-12-07-memory-meaning-search-design.md`

## Global Constraints

- No note or memory text leaves the computer. `thoth-embed` has no network code; the only download is the module, from
  `https://download.thothnotes.com/modules/`, signed and sha256-checked as ADR-0055.
- No change to the installer: the model, `thoth-embed` and ONNX Runtime come only with the module download.
- `meaning.sqlite` lives in `<data>/indexes/<digest>/` (ADR-0046), owner-only permissions, never in the notes folder.
- The meaning model has **its own signed list** `meaning.json`; `models.json` is not touched (shipped apps reject
  unknown ids there).
- ONNX Runtime is one shared download for OCR and meaning search; removing one module keeps it while the other needs it.
- Without the module, or when `thoth-embed` fails, recall and search behave exactly as Phase 1 and never fail the call.
- Closed mode: each `thoth-mcp` starts its own `thoth-embed` on first recall and stops it after **60 s** idle. The app
  stops its copy after **5 min** idle.
- Gate: paraphrase Hit@3 ≥ **0.70** on questions+holdout and on the new blind set; every other type ≥ Phase 1 final −
  **0.02**; `none` 1.00; stale rate 0; empty rate 0; p95 < **100 ms** warm on 2,000 memories; closed/open top-3 parity
  ≥ **95%**; real agents ≥ **56/60**, 0 stale.
- **If no model passes the spike, stop** and bring the owner each model's scores by type, size and speed. Nothing after
  Task 3 starts without the owner's go.
- Never print secrets or env values. Tests never point HOME at the real home folder. `docs/business/` and
  `single-loop/` are never committed. Thai strings carry `// REVIEW`.
- App changes (Settings card, per-Space switch, strings) go through the Head of Development thread before they are built.
- Ask the owner before pushing, merging, tagging or releasing.

## Review Focus

1. **A question about nothing in memory** must still answer "nothing matched": meaning search always finds a nearest
   memory. Task 3 tests the floor on every `none` question.
2. **A replaced or ended memory found only by meaning** must keep its label and never outrank its replacement.
   Task 3 tests a stale pair where only the old one is close in meaning.
3. **A memory saved while Thoth was closed** has no vector yet. Recall must still rank it by words and place it.
   Task 6 tests a fresh `remember` followed by a closed `recall`.
4. **The model changes version** (auto-update): old vectors must not be mixed with new ones. Task 5 tests that rows of
   another model id are ignored and redone.
5. **`thoth-embed` crashes or hangs mid-recall**: recall answers by words within the normal time. Task 6 tests a
   program that exits at once and one that never answers.

---

## Part A: the spike (decides whether anything else is built)

### Task 1: A blind held-out set of paraphrase questions

**Files:**
- Create: `tests/memory-bench/meaning-holdout.json` (20 questions, type `paraphrase`)
- Modify: `tests/memory-bench/README.md` (what the file is, how it was written)

**Interfaces:**
- Produces: `meaning-holdout.json` in the `Question` shape of `tests/memory-bench/metrics.ts`, ids `meaning-1`…`meaning-20`.

- [ ] **Step 1:** Dispatch a fresh subagent that sees only a list of `(path, topic, kind)` for `tests/memory-bench/set/`,
  never the memory text. It writes 20 questions a user would ask about 20 different memories, in words a person would
  say aloud, each with `relevant: { "<path>": 2 }`. 4 of the 20 are in Thai.
- [ ] **Step 2:** This thread reads each question against its memory only to check the answer is in it (not to reword
  it). A question whose memory does not answer it is dropped and replaced by the same subagent.
- [ ] **Step 3:** Add a test to `bench.test.ts`: `meaning-holdout.json` has 20 questions, all `paraphrase`, every
  relevant path exists in `set/`, no id repeats any in `questions.json` or `holdout.json`.
- [ ] **Step 4:** Run `pnpm vitest run tests/memory-bench/bench.test.ts`. Expected: PASS.
- [ ] **Step 5:** Commit `test(memory): blind held-out paraphrase questions for meaning search`. The file is frozen
  from here on.

### Task 2: Meaning in recall, with vectors from outside

**Files:**
- Create: `packages/local-store/src/memory-meaning.ts`
- Modify: `packages/local-store/src/memory-recall.ts` (`RecallArgs`, `rank` call site in `recallMemories`,
  `similarMemories`), `packages/local-store/src/index.ts` (export)
- Test: `packages/local-store/test/memory-meaning.test.ts`

**Interfaces:**
- Produces:
  ```ts
  /** Cosine similarity of the query to each memory path; paths it has no vector for are missing. */
  export interface MeaningSource { similar(query: string, paths: readonly string[]): Promise<Map<string, number> | null> }
  export interface MeaningOptions { source: MeaningSource; floor: number; k?: number /* RRF constant, default 60 */ }
  /** Merges two best-first lists by reciprocal rank fusion. */
  export function fuse(word: readonly string[], meaning: readonly string[], k?: number): string[]
  ```
  `RecallArgs` gains `meaning?: MeaningOptions`. `Recalled` gains `meaningOnly?: true`.

- [ ] **Step 1: Write the failing tests** in `memory-meaning.test.ts`, using a fake `MeaningSource` that returns fixed
  similarities:
  - `fuse(["a","b"], ["b","c"])` → `["b","a","c"]`.
  - a query with no word match but similarity 0.8 ≥ floor 0.5 returns that memory, `meaningOnly: true`,
    `nothingMatched: false`.
  - the same query with every similarity below the floor returns `nothingMatched: true` and the start set, as Phase 1.
  - a replaced memory at similarity 0.9 and its replacement at 0.6: the replacement ranks first and the old one carries
    `replacedBy` (Review Focus 2).
  - a project-scoped recall: a memory of another project found only by meaning is held back and counted in `heldBack`.
  - `source.similar` returning `null` or throwing: the result equals the result without `meaning`.
- [ ] **Step 2:** Run `pnpm vitest run packages/local-store/test/memory-meaning.test.ts`. Expected: FAIL (`fuse` not
  defined).
- [ ] **Step 3:** Implement `fuse` and the merge. In `recallMemories`, when `args.meaning` is set and there are terms:
  rank by words as today; ask `similar` for every memory path; meaning list = paths with similarity ≥ `floor`, best
  first; merged order = `fuse(word, meaning)`; then apply the existing `filtered`/`keep`/`hop`/limit exactly as for the
  word list. `nothingMatched` is true only when both lists are empty. `similarMemories` takes an optional
  `MeaningOptions` and fuses the same way. (Done in Task 6 instead: `remember` only has vectors once the module runs.)
- [ ] **Step 4:** Run the test file and `pnpm vitest run packages/local-store`. Expected: PASS, no Phase 1 test changed.
- [ ] **Step 5:** Commit `feat(memory): recall merges word and meaning rankings`.

### Task 3: The spike: score candidate models on the benchmark

**Files:**
- Create: `tests/memory-bench/meaning/embed.py` (uv script, throwaway tooling, not shipped),
  `tests/memory-bench/meaning/README.md`
- Modify: `tests/memory-bench/bench.ts` (a `MeaningSource` from a vectors file), `tests/memory-bench/bench.test.ts`
  (`THOTH_BENCH_MEANING` block), `.gitignore` (`tests/memory-bench/meaning/cache/`)
- Results: `tests/memory-bench/results/<date>-meaning-spike.md`

**Interfaces:**
- Consumes: `MeaningSource`, `MeaningOptions` (Task 2); `meaning-holdout.json` (Task 1).
- Produces: `vectorSource(file: string): MeaningSource` in `bench.ts`, reading `{ model, dims, memories: {path: number[]},
  queries: {text: number[]} }`; the chosen model id, its prefixes and its floor, written in the results file.

- [ ] **Step 1:** `embed.py --model <hf-id> --out cache/<name>.json` embeds every file in `set/` (title + asks + tags +
  text, as spec part 4) and every query in the three question files, using the model card's query/passage prefixes,
  with the ONNX int8 export where the model publishes one. Before running, check each candidate's current size and
  licence on its model card and record them.
- [ ] **Step 2:** Candidates: `intfloat/multilingual-e5-small`, `Qwen/Qwen3-Embedding-0.6B`,
  `google/embeddinggemma-300m`. Embed all three.
- [ ] **Step 3:** `THOTH_BENCH_MEANING=<cache file>` runs the benchmark on all three question files with
  `vectorSource`, for floors 0.30…0.90 in steps of 0.05, and picks per model the lowest floor that keeps `none` at 1.00.
  It writes a table per model: Hit@3 by type at that floor, size, and p95 for one query embed (measured by
  `embed.py --time` on this Mac) plus the merge.
- [ ] **Step 4:** Apply the gate from Global Constraints to each model. The winner is the smallest that passes; a tie
  goes to the plainer licence. EmbeddingGemma winning needs the owner's OK on its licence.
- [ ] **Step 5:** Commit `test(memory): meaning search spike results` (the results file, the script, the bench switch;
  not the cache).
- [ ] **Step 6: STOP.** Bring the owner the results table. If no model passes, the plan ends here (spec, "If no model
  passes"). If one passes, the owner says go before Part B.

---

## Part B: the module (only after the owner's go)

**Owner, 2026-12-07: go, with voyage-4-nano.** Its settings for `config.json` and `meaning.json`: `onnx/model_q4.onnx`
+ `onnx/model_q4.onnx_data` (243 MB) from `onnx-community/voyage-4-nano-ONNX`; inputs `input_ids`, `attention_mask`;
output `last_hidden_state`, mean-pooled over the mask, L2-normalised; 2048 dims; `maxTokens` 1024; prefixes as the spec;
`floor` 0.30, `sure` 0.56, `k` 60. `MeaningOptions` gained `sure` in round 4; closed mode must apply it the same way.

**Head of Development, 2026-12-07 (OK on Tasks 5 and 6, from the Windows locked-file bug):**
1. `thoth-embed` and the shared ONNX Runtime live only under `<app-data>/modules/`, never beside the app as a Tauri
   sidecar: a file in the install folder that another app's process keeps running breaks the installer.
2. The shared runtime is never overwritten in place. As OCR: versioned folders, the new one becomes active, old ones
   are deleted when the store next opens (a running `thoth-embed`, the app's or a `thoth-mcp`'s, locks its files on
   Windows, and the app cannot kill one `thoth-mcp` started).
3. Each time `thoth-mcp` starts `thoth-embed` it reads the active version from `state.json`; the path is never cached.
4. Remove or update of the meaning module stops the app's warm `thoth-embed` first, with a test like OCR's
   `remove_while_a_job_runs_kills_it_first`.

Reviews: Task 5's and Task 6's diffs go to Head of Development one by one; Tasks 7 and 8 in the final PR. When Task 5
fixes `meaning.json`'s layout, tell Head of Development: they own its signing, `publish-modules.ts` and the release doc.

### Task 4: `thoth-embed`, the program

**Files:**
- Create: `crates/thoth-embed/{Cargo.toml,src/main.rs,src/protocol.rs}`; add to the workspace `Cargo.toml`
- Test: unit tests in `protocol.rs`; `crates/thoth-embed/tests/embed.rs` gated on `THOTH_EMBED_MODEL_DIR`

**Interfaces:**
- Produces: protocol 1 on stdin/stdout. Request line: `{"op":"embed","kind":"query"|"passage","texts":[...]}` (at most
  64 texts, 8,000 chars each, header ≤ 1 MB). Reply line: `{"vectors":[[f32...]...]}` or `{"error":"..."}`. One
  request after another until stdin closes. `thoth-embed --version` prints `{"protocol":1}`. Model folder holds
  `model.onnx`, `tokenizer.json`, `config.json` (`{"queryPrefix","passagePrefix","dims","maxTokens","pooling"}`).

- [ ] **Step 1:** Write protocol tests: a valid request parses; 65 texts, an over-long text, an unknown `op` and a
  missing newline are each `BadRequest`; a reply serialises as one line.
- [ ] **Step 2:** Run `cargo test -p thoth-embed`. Expected: FAIL.
- [ ] **Step 3:** Implement with `ort` =2.0.0-rc.13 `load-dynamic` (as `thoth-ocr`) and the `tokenizers` crate
  (default-features off, `onig` off). Prefix, tokenize, truncate to `maxTokens`, run, pool as `config.json` says,
  L2-normalise. No network crate in the dependency tree: add a `cargo tree -p thoth-embed` check in the test that fails
  on `reqwest`, `hyper` or `ureq`.
- [ ] **Step 4:** With the winning model exported to a local folder, run
  `THOTH_EMBED_MODEL_DIR=… cargo test -p thoth-embed --test embed`. Expected: vectors match `embed.py`'s to 1e-3
  cosine on 10 benchmark memories.
- [ ] **Step 5:** Commit `feat(embed): thoth-embed program, protocol 1`.

### Task 5: The meaning module in the host, and its store

**Files:**
- Modify: `crates/thoth-host/src/modules/{catalog.rs,store.rs,mod.rs,runner.rs}`
- Create: `crates/thoth-host/src/modules/meaning.json`, `meaning.json.sig` handling in `catalog.rs`,
  `crates/thoth-host/src/meaning.rs` (the vector store and the warm program)
- Test: unit tests in each file; `crates/thoth-host/tests/meaning.rs`

**Interfaces:**
- Consumes: protocol 1 of Task 4.
- Produces:
  ```rust
  pub struct MeaningIndex { /* <data>/indexes/<digest>/meaning.sqlite */ }
  impl MeaningIndex {
      pub fn open(index_dir: &Path, model: &ModelKey) -> HostResult<Self>;
      /// Vectors for `pieces` (key, text hash); missing or other-model rows are absent.
      pub fn get(&self, keys: &[(String, String)]) -> HostResult<HashMap<String, Vec<f32>>>;
      pub fn put(&self, rows: &[(String, String, Vec<f32>)]) -> HostResult<()>;
      pub fn forget(&self, key_prefix: &str) -> HostResult<()>;
  }
  pub struct Embedder { /* one warm thoth-embed, stopped after `idle` */ }
  impl Embedder {
      pub fn new(program: EmbedProgram, idle: Duration) -> Self;
      pub fn embed(&self, kind: EmbedKind, texts: &[String], timeout: Duration) -> HostResult<Vec<Vec<f32>>>;
  }
  ```
  `ModelKey` = model id + version. Module status/install/remove gain the `meaning` module beside OCR; the store's
  `Dest` gains `Meaning`. ONNX Runtime stays in `Dest::Runtime`, kept while either module is installed.

- [ ] **Step 1:** Write the failing tests:
  - `meaning.json` with a bad signature is refused, and the OCR list still loads (two lists, one failure each).
  - removing OCR while meaning is installed keeps the runtime folder; removing both deletes it.
  - `MeaningIndex`: `put` then `get` round-trips; a row whose text hash differs is absent; a row written under another
    `ModelKey` is absent (Review Focus 4); the file is created 0600 on Unix.
  - `Embedder` with a fake program (a shell script fixture under `testdata/`) that exits at once: `embed` returns an
    error in under 1 s; one that never answers: error after `timeout` (Review Focus 5); the process is gone after `idle`.
- [ ] **Step 2:** Run `cargo test -p thoth-host modules meaning`. Expected: FAIL.
- [ ] **Step 3:** Implement. The runtime download is shared; the meaning card's install fetches the runtime only when it
  is missing or older. A new model is checked before activation by embedding the list's two test sentences and
  requiring their cosine ≥ the list's `testMin`.
- [ ] **Step 4:** Run `cargo test -p thoth-host`. Expected: PASS, OCR tests unchanged.
- [ ] **Step 5:** Commit `feat(modules): meaning search module and vector store`.

### Task 6: Recall uses meaning, open and closed

**Files:**
- Modify: `packages/local-store/src/memory-recall.ts` (`similarMemories` takes `MeaningOptions`, for `remember`),
  `crates/thoth-host/src/mcp/closed.rs` (merge, as Task 2), the host's memory-recall bridge used by
  `apps/desktop/src/features/connected-apps/answer.ts` (a `MeaningSource` backed by `MeaningIndex` + `Embedder`),
  `crates/thoth-host/src/mcp/tools.rs` (answer text `meaning match`), `crates/thoth-mcp/src/main.rs` (60 s idle)
- Test: `closed.rs` tests; `tools.rs` tests; `apps/desktop/test/connected-apps-memories.test.tsx`

**Interfaces:**
- Consumes: `MeaningIndex`, `Embedder` (Task 5); `MeaningOptions`, `fuse` (Task 2).
- Produces: answer line `meaning match` on a memory with `meaningOnly`; the app fills missing rows in the background
  when the module is installed and whenever a memory file changes.

- [ ] **Step 1:** Write the failing tests:
  - closed: a memory saved with `remember` while closed, then `recall` by other words, finds it (it is embedded on the
    spot; Review Focus 3). With 21 missing rows, the rest are ranked by words and the answer says
    `N memories not yet searchable by meaning`.
  - closed: with the program missing, recall equals Phase 1 recall on the benchmark questions.
  - `tools.rs`: a meaning-only memory gets `meaning match`; one found by both keeps `matched N of M words`.
  - parity: `closed_recall_matches_the_apps_top_3_on_the_benchmark` runs with meaning on in both paths, ≥ 95%.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement. Closed mode uses the same floor and `k` from `meaning.json`.
- [ ] **Step 4:** Run `cargo test --workspace` and `pnpm vitest run`. Expected: PASS.
- [ ] **Step 5:** Run the real gate by hand: `THOTH_BENCH_MEANING=module pnpm bench:memory` with the installed module,
  then `THOTH_REAL_MEMORY_BENCH=1` real agents. Expected: Global Constraints gate. Write
  `results/<date>-meaning.md` and `results/<date>-meaning-real-agents.md`.
- [ ] **Step 6:** Commit `feat(memory): recall finds memories by meaning, open and closed`.

### Task 7: All notes (the per-Space switch)

**Files:**
- Modify: `packages/local-store/src/vault.ts` (`search` merges meaning hits), the host indexer (pieces of pages),
  `crates/thoth-host/src/mcp/tools.rs` (`search` text)
- Test: `packages/local-store/test/vault-meaning.test.ts`, host tests

**Interfaces:**
- Consumes: `MeaningIndex` (keys `page:<path>#<n>`), `fuse`.
- Produces: per-Space setting `meaningScope: "memories" | "all"`, default `"memories"`, stored with the Space's other
  app settings (not in the notes folder).

- [ ] **Step 1:** Write the failing tests: with `"all"`, a page about "fonts" is found by "typeface" and shown once,
  with its best piece as the snippet; switching back to `"memories"` deletes every `page:` row; a page edit re-embeds
  only its changed pieces; with `"memories"`, `search` equals today's.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement: pieces cut at headings, then paragraphs, at most ~300 words each; first build in the
  background with progress events; the app keeps working meanwhile.
- [ ] **Step 4:** Run `pnpm vitest run` and `cargo test --workspace`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(search): optional meaning search over all notes`.

### Task 8: The app (through the Head of Development thread)

**Files:** decided with Head of Development; at least `apps/desktop/src/features/modules/` (the card),
`packages/platform/src/ipc.ts` (`module.*` takes `module: "ocr" | "meaning"`), the Space settings (the switch),
`apps/desktop/src/strings/{en,th}.ts`.

- [ ] **Step 1:** Send Head of Development the card's states (from OCR's), the switch's two labels, the first-build
  progress text, in English and Thai. Wait for their OK.
- [ ] **Step 2:** Build it (Kiro), with a failing test first that the switch's state is in its accessible name.
- [ ] **Step 3:** Commit `feat(desktop): Meaning search card and per-Space switch`.

### Task 9: Docs, ADR and release notes

- [ ] **Step 1:** Write `docs/adr/0062-memory-meaning-search.md` (the spec's decisions, the spike's numbers, the model
  and licence).
- [ ] **Step 2:** Update `docs/user/agents.md` and `agents.th.md` (`meaning match`), the modules user page, the
  module's NOTICE with the model licence, `CHANGELOG.md`/`.th.md` `[Unreleased]`, and `docs/backlog.md` (Phase 2
  meaning done, audio/video next).
- [ ] **Step 3:** Run the whole suite and CI's lint and typecheck. Expected: green.
- [ ] **Step 4:** Commit `docs(memory): meaning search`. **Ask the owner** before pushing or opening a PR.

## Who does what

- **Kiro** (`delegate_task`, provider `kiro`): Tasks 4, 5, 6, 7 and the build of Task 8, one task per run, with this
  plan and the spec.
- **This thread (Claude):** Tasks 1, 2 and 3 (Part A, the spike), Task 9; reviews each task's diff before the next; runs the
  gates; stops at Task 3 Step 6 and Task 9 Step 4 for the owner.
- **Head of Development:** agrees Task 8 before it is built; owns CI, the module upload and signing, and the release.
