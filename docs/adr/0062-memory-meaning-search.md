# ADR-0062: Agent memory Phase 2: meaning search as a download

- **Status:** Accepted 2026-12-07 (the owner chose voyage-4-nano and said go)
- **Date:** 2026-12-08
- **Deciders:**
  - owner: the scope (memories first, with a per-Space setting for all notes), the model, and 0.15.0 as the release;
  - Head of Development: where the module's files live, the cold-start check, the release steps;
  - the AI Memory thread: the rest, marked "(this ADR)".
- **Amends:** ADR-0061 Decision 10 (the paraphrase target, 70%, is met here) and ADR-0055 (the module store now holds
  a second module, sharing ONNX Runtime).
- **Spec:** `docs/superpowers/specs/2026-12-07-memory-meaning-search-design.md`
- **Plan:** `docs/superpowers/plans/2026-12-07-memory-meaning-search.md`
- **Numbers:** `tests/memory-bench/results/2026-12-07-*.md`

## Context

Phase 1 (ADR-0061) ranks memories by shared words. It cannot link words a memory never uses. "Typeface" does not
find a memory about fonts. Paraphrase questions reached 7%, and 27% with `asks` written blind. The owner wants the best
agent memory that is still simple, clean and rich, so meaning has to come in without making the rest worse. It also
has to keep "nothing matched" honest, and no text may leave the computer.

## Decision

1. **Meaning search is an optional download, like OCR.**
   - What gets downloaded:
     - the `thoth-embed` program (`crates/thoth-embed`, its own Cargo workspace);
     - a model;
     - ONNX Runtime, shared with OCR and kept while either module needs it.
   - The installers do not change.
   - `thoth-embed` has no network code. The download is signed and checked by SHA-256, as in ADR-0055.
2. **The model is voyage-4-nano** (MongoDB, Apache-2.0), the q4 ONNX export from `onnx-community/voyage-4-nano-ONNX`:
   - size: 243 MB;
   - output: 2,048 numbers, mean-pooled and normalised;
   - each question and each memory gets its own fixed prefix.
   - Before any module code was written, a spike scored four models on the benchmark. voyage-4-nano and Gemma
     Embedding tied on paraphrase. voyage won on off-topic honesty and Thai, under a licence with no use policy.
3. **It has its own signed list, `meaning.json`.** `models.json` is not touched, since shipped apps reject unknown
   ids there. Each entry carries:
   - its thresholds;
   - a test question and passage that must score above `testMin` before a new model is switched in;
   - `minApp`.
4. **Two thresholds** (spike round 4):
   - Below `floor` (0.30), meaning finds nothing.
   - Between `floor` and `sure` (0.56):
     - A memory found by meaning alone is a `weak match`.
     - A weak word match that meaning also finds is upgraded only at or above `sure`.
   - A recall of only weak matches still says nothing matched well.
   - One threshold could not keep off-topic questions honest without losing most paraphrase finds.
5. **Merging.**
   - Recall runs the Phase 1 word ranking and a meaning ranking over the same memories.
   - It merges them by reciprocal rank fusion (`k` 60).
   - Every Phase 1 rule then applies unchanged: replaced and ended labels, project scope, the brief order, the link
     hop, dates and the limit.
   - The answer marks a memory found only by meaning as `meaning match`.
6. **Where the numbers live.**
   - `meaning.sqlite` sits beside the Space's search index in `<data>/indexes/<digest>/` (ADR-0046):
     - owner-only;
     - never in the notes folder;
     - not synced or backed up.
   - One row per piece: key, text hash, model id and version, vector.
   - A row of another text or model is not used and is redone.
7. **Filling.**
   - The app embeds missing memories in the background:
     - right after the module installs;
     - when a window opens;
     - 2 s after a memory changes.
   - A closed-mode recall embeds up to 20 missing memories on the spot. It ranks the rest by words and says how many.
8. **With Thoth closed.**
   - Each `thoth-mcp` starts its own `thoth-embed` on its first recall and stops it after 60 s idle. The app stops
     its own after 5 min idle.
   - Closed mode reads the thresholds from `thresholds.json` in the model's folder. In the app, the signed list wins
     and rewrites that file.
9. **Never worse than Phase 1.**
   - Without the module, or when `thoth-embed` fails, crashes or hangs, recall and search are Phase 1. The answer is
     byte for byte the same, within the normal time.
   - A failure turns meaning off for 60 s and never fails the call.
10. **Files** (Head of Development):
    - Module files live only under `<app-data>/modules/`, never beside the app.
    - Versioned folders are never overwritten in place. Old ones are deleted when the store next opens.
    - `thoth-mcp` reads the active version from `state.json` at every start.
    - Remove and update stop the app's warm `thoth-embed` first.
    - On Windows, a folder a running `thoth-embed` still holds is left for the next start once `state.json` says it is
      gone.
11. **The start check** (Head of Development):
    - The first start in each process hashes every module file.
    - Later starts hash again only when a file's size or modified time changed.
    - Anyone who can write the app data folder can already change the memories, so the hash mainly catches damaged
      files.
12. **All notes, per Private Space.**
    - Settings → Private Space → **Search by meaning: Memories / Memories and notes**, Memories by default.
    - The choice lives in `meaning-scope.json` beside the index.
    - With notes on:
      - pages are cut at headings, then paragraphs, at most 300 words a piece, and embedded in the background with
        progress;
      - an edit redoes only the changed pieces;
      - search and the MCP `search` merge the meaning results as recall does, one result per page with its best piece
        as the snippet.
    - Switching back deletes the page rows.
    - `search` still needs the app open.
13. **The palette shows word hits at once** (Head of Development):
    - Meaning hits are merged in when they arrive, only for the same query.
    - The highlighted item keeps its place by path.
    - After an arrow key, they are added below instead of reordering.

## Results

On the benchmark, closed mode, voyage-4-nano, floor 0.30 / sure 0.56:

| | Words only (Phase 1) | With meaning |
|---|---|---|
| Paraphrase Hit@3 | 0.07 | 0.93 |
| Blind questions found in the top 3 (of 100) | 22 | 96 |
| Thai questions found (of 30) | 13 | 28 |
| Off-topic questions wrongly answered (of 58) | 2 | 2 |
| Stale rate / `none` | 0 / 1.00 | 0 / 1.00 |

- Every other type is equal or better.
- `sure` was tuned on the honesty questions. On a split-half check it got 1–3 wrong of about 21 held-out questions.
- Speed:
  - A warm query takes 25–72 ms, depending on the build.
  - The first recall with Thoth closed takes about 1.5 s; later restarts skip the hash.
  - Embedding a memory takes about 0.16 s, so 2,000 memories take about 5 minutes.
  - Embedding a page piece takes about 0.375 s.
  - The palette's meaning scan of 5,000 pieces takes 17.5 ms at p95.

## Consequences

- **Positive:**
  - Agents find memories asked in other words and in Thai, without `asks`.
  - Honesty about "nothing matched" holds.
  - Nothing leaves the computer.
- **Positive:** the module store, its signing and its shared runtime now serve two modules. Audio and video can reuse
  them.
- **Negative:**
  - 243 MB on disk.
  - Each MCP client with Thoth closed can run its own `thoth-embed`, about 250 MB of memory, for up to 60 s.
- **Negative:**
  - A first page build of a big Private Space takes minutes, about 12 for 1,000 short pages.
  - Searching reads every page vector from SQLite. 5,000 pieces is about 40 MB a search, with no cache yet.
- **Negative:** the merge now exists in two places, the window (`memory-recall.ts`) and `closed.rs`. A parity test
  (105 of 105) keeps them in step.

## Alternatives considered

- **Gemma Embedding 300M.**
  - Tied on paraphrase.
  - Worse on Thai (26 vs 28) and blind questions (91 vs 93).
  - Comes with a use policy.
  - Rejected by the owner, 2026-12-07.
- **One similarity floor.**
  - Rejected (this ADR).
  - A floor high enough to keep off-topic questions honest lost most paraphrase finds.
- **A hosted embedding API.** Rejected: note text would leave the computer.
- **Bundling the model in the installer.** Rejected: it would add 243 MB for everyone, and installer changes go
  through Windows signing.
- **A vector database.** Rejected (this ADR): SQLite rows beside the existing index are enough at the 2,000-memory cap
  and are deleted with the module.

## Open questions

- An in-memory cache of page vectors if large Private Spaces make search slow.
- Meaning in `remember`'s similar-memories check (Phase 1 part 4) is not built yet. Near-copies in other words are not
  caught.
- The link hop in closed mode (link questions: 0.40 closed, against the app's hop).
- Team memory recall on the server does not use meaning.
