# Agent memory Phase 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `recall` finds what agents mean, prefers newer decisions, stays on the project and briefs new agents. The
gain is proven by a benchmark against today's recall.

**Architecture:** The Markdown files in `Memory/` stay the source. New behaviour is either a frontmatter field
(`asks`, `replaces`, `until`) or a ranking rule:
- The window ranks in `packages/local-store/src/memory.ts`.
- The host (`crates/thoth-host/src/mcp/tools.rs`) checks arguments, merges the Spaces' results and writes the
  answer text.
- `closed.rs` copies the rules for when Thoth is closed.
- The benchmark is built first. It freezes today's scores as the baseline.

**Tech Stack:** TypeScript (vitest, SQLite FTS5 via the Vault), Rust (thoth-host, thoth-mcp), pnpm.

**Spec:** `docs/superpowers/specs/2026-12-07-memory-recall-phase-1-design.md`. Read it with this plan. Its part
numbers ("part 3") are used below.

## Global Constraints

- Every new argument is optional on an existing tool. There are no new tools.
- Limits stay as in ADR-0052:
  - a memory holds at most 4 KB, and About me at most 8 KB;
  - 100 writes without review per app per day;
  - 2,000 memory files.
- New limits:
  - `asks`: up to 5 phrases, at most 80 characters each;
  - a derived title: 80 characters, cut at a word boundary, with `…` at the end;
  - an agent's title: 200 characters.
- `asks` is its own frontmatter field. It is never put into `aliases`.
- `replaces` writes only the new file. The old file is never touched. "Replaced" is worked out from the live files.
- The `STATED` rule applies to `replaces` in the same way it applies to updates.
- Nothing is hidden without being counted: every scoped answer says what it held back, by area.
- Instructions stay under 4,096 characters, with the first 512 readable alone.
- One `recall` on 2,000 memories takes under 100 ms at p95.
- Test data is made up. Never use the owner's memory text: the repo is public.
- Tests never point HOME at the owner's real home folder.
- Never commit `docs/business/` or `single-loop/`.
- English and Thai strings. Thai carries `// REVIEW`.
- Ask the owner before any push, merge, tag or release.

## Review Focus

1. **A Thai query or Thai memory.** Coverage has to count Thai tokens through the trigram path. Thai must not score 0
   and fall through to "nothing matched". The test goes in Task 3.
2. **A `replaces` chain (C replaces B, B replaces A).** Only C is current. If B is forgotten, its file is gone, so
   nothing live replaces A any more and A comes back next to C. That matches the spec: a memory is replaced only
   while a live memory says so. The test goes in Task 3.
3. **A hand-written memory with no frontmatter** must rank like any other:
   - `asks`, `replaces` and `until` are absent;
   - the `kind` is `note`;
   - its path counts as its id for `replaces`.

   The test goes in Task 2.
4. **`until` written by hand in a form that does not parse** (`until: soon`). The memory is treated as having no end
   date and is never dropped. The test goes in Task 2.
5. **Two Spaces, where one matches and one does not.** Merging is by score, held-back counts add up, and "nothing
   matched" shows only if neither Space matched. The test goes in Task 5.

---

### Task 0: Branch, spec and ADR

**Files:**
- Create: `docs/adr/0061-memory-recall-phase-1.md`
- Add: `docs/superpowers/specs/2026-12-07-memory-recall-phase-1-design.md`
- Add: this plan

- [x] **Step 1:** Run `git switch main && git pull --ff-only && git switch -c feat/memory-recall-phase-1`. The spec and
  plan are untracked, so they come along.
- [x] **Step 2:** Write ADR-0061 in the house ADR form (see ADR-0058). Status: Accepted (owner, 2026-12-07). It amends
  ADR-0052 rules 2, 4 and 6. The Decision section is the spec's parts 1 to 10, one line each. The Consequences section
  includes "Obsidian does not show that a memory was replaced".
- [ ] **Step 3:** Commit: `docs(memory): Phase 1 design, plan and ADR-0061`.

### Task 1: The benchmark and the frozen baseline (before any Phase 1 code)

**Files:**
- Create: `tests/memory-bench/set/` (about 150 `.md` memories, plus `About me.md`)
- Create: `tests/memory-bench/questions.json` and `holdout.json` (about 108 and 12 questions)
- Create: `tests/memory-bench/bench.ts` (loads the set, runs recall, scores it)
- Create: `tests/memory-bench/metrics.ts`
- Create: `tests/memory-bench/bench.test.ts`
- Create: `tests/memory-bench/baseline.json`
- Create: `tests/memory-bench/README.md`
- Modify: `package.json` (add the script `"bench:memory": "tsx tests/memory-bench/bench.ts"`, or the repo's existing TS
  runner)

**Interfaces:**
- Produces:
  ```ts
  type QType = "paraphrase" | "keyword" | "stale" | "project" | "time" | "link" | "thai" | "none";
  interface Question { id: string; type: QType; query?: string; project?: string; since?: string; until?: string;
    relevant: Record<string /* memory path */, 1 | 2>; mustNotOutrank?: string[] /* replaced/ended paths */ }
  interface Scores { hit3: number; mrr: number; ndcg10: number; staleRate: number; emptyRate: number; p95ms: number }
  function runBench(opts: { questions: Question[]; recall: RecallFn; now: Date }): Promise<{ overall: Scores; byType: Record<QType, Scores>; top3: Record<string, string[]> }>
  type RecallFn = (args: { query?: string; project?: string; since?: string; until?: string; limit: number }) => Promise<{ paths: string[] }>
  ```
  `RecallFn` adapts `recallMemories(vault, …)`. `bench.ts` opens a temporary copy of `set/` with `openNodeVault`, the
  same way `packages/local-store/test/memory.test.ts` does.

- [ ] **Step 1: Write the set.**
  - The made-up user has four areas: `notes-app`, `portfolio`, `sticker-shop` and `tools`.
  - It needs at least:
    - 6 replaced pairs, written by hand with `replaces:`, which today's code ignores;
    - 4 memories with `until`, 2 of them in the past at the benchmark's fixed `now` of 2026-12-07T00:00:00Z;
    - 5 near-duplicate pairs;
    - 5 long titles;
    - 15 Thai memories;
    - 6 link chains (`[[…]]`);
    - one overview per area (`topic: notes-app`).
  - Every Why problem in the spec has an equivalent here.
- [ ] **Step 2: Write the questions.**
  - At least 12 of each type, with about 1 in 10 moved to `holdout.json`, spread across the types.
  - Each `stale` question lists the replaced paths in `mustNotOutrank`.
  - `none` questions have empty `relevant`. A correct answer to one is either an empty result or a `nothingMatched`
    result.
- [ ] **Step 3: Write `metrics.ts`.**
  - Hit@3: some grade-2 path is in the top 3.
  - MRR: 1 / rank of the first relevant path, or 0 if there is none.
  - nDCG@10: graded gain 2 or 1, with log2 discount.
  - staleRate: the share of `stale` questions where a `mustNotOutrank` path ranks above the best grade-2 path.
  - emptyRate: the share of questions with an answer that return no paths.
  - p95ms: measured on the set grown to 2,000 memories. The filler memories are made up from fixed word lists with a
    seed, and none of them is relevant to any question.
- [ ] **Step 4: Unit-test the metrics.** In `bench.test.ts`, test
  `"metrics score a hand-made ranking exactly"` with fixed inputs:
  - Hit@3 = 1 when the answer is at rank 3, and 0 at rank 4;
  - MRR = 0.5 at rank 2;
  - staleRate = 1 when the replaced path ranks first.
- [ ] **Step 5: Run the benchmark on today's code.**
  - Command: `pnpm bench:memory --write-baseline`.
  - Expected: `baseline.json` holds the overall scores, the scores by type, and `top3` for every question in both
    files.
  - Also write `results/2026-12-07-baseline.md` with the table.
- [ ] **Step 6: Add the gate test.** `bench.test.ts` gets `"Phase 1 beats the baseline (spec gate)"`.
  - It is skipped while `baseline.json` has `"gate": false`.
  - When it runs, it asserts that:
    - Hit@3 overall is at least 0.75 (set by the owner 2026-12-07; stretch goal 0.90);
    - paraphrase Hit@3 is no worse than the baseline (0.70 moved to Phase 2, owner 2026-12-07);
    - stale staleRate is 0;
    - emptyRate on questions with an answer is 0;
    - no type's Hit@3 is below the baseline − 0.02;
    - p95ms is below 100.
  - Tuning uses `questions.json` only. The gate also runs `holdout.json`.
- [ ] **Step 7: Run and commit.**
  - Run `pnpm vitest run tests/memory-bench`. Expected: the metrics test PASSES and the gate test is SKIPPED.
  - Commit: `test(memory): recall benchmark and today's baseline`.
- [x] **Step 8: STOP. The owner reviews the baseline table and the gate numbers.** Done 2026-12-07: overall Hit@3 at
  least 0.75 (stretch 0.90); 70 and 2 kept. Change
  `"gate": true` only after the owner answers. No Phase 1 code goes in before then.

### Task 2: The new fields and the short title

**Files:**
- Modify: `packages/local-store/src/memory.ts` (`Memory`, `parseMemory`, `memoryTitleOf`, `cleanTags` neighbours)
- Modify: `packages/local-store/src/vault.ts:659` (searchable text)
- Test: `packages/local-store/test/memory.test.ts`

**Interfaces:**
- Produces:
  - `Memory` gains `asks: string[]`, `replaces: string | null` (the id or path as written) and `until: string | null`
    (ISO, or null when absent or not parseable).
  - `export function cleanAsks(raw: unknown): string[]`: trims each phrase, drops empty ones and duplicates (case
    ignored), and throws `MemoryError("BAD_ARGUMENT")` for more than 5 phrases or one over 80 characters.
  - `memoryTitleOf(body)` cuts to 80 characters at a word boundary and ends with `…`.

- [ ] **Step 1: Write the failing tests.**
  - `"reads asks, replaces and until from frontmatter"`.
  - `"a hand-written memory has no asks, replaces or until"`.
  - `"until that does not parse is null"`.
  - `"cleanAsks drops empties and duplicates, refuses 6 phrases or 81 characters"`.
  - `"a derived title is cut to 80 at a word boundary with …"`. Give it a 120-character first line and expect a title
    of 80 characters or fewer that ends in `…` and never splits a word.
  - `"a page's asks are searchable but are not aliases"`:
    - save a memory with `asks: ["ship a new version"]`;
    - `vault.search("ship new version")` finds it;
    - `[[ship a new version]]` on another page stays unresolved.
- [ ] **Step 2:** Run `pnpm vitest run packages/local-store/test/memory.test.ts`. Expected: the new tests FAIL.
- [ ] **Step 3: Implement.**
  - In `vault.ts`, add the frontmatter `asks` list (as strings) to `searchable` after the aliases.
  - Update the `graph()` layout comment, and `graph()` itself if it splits on that layout.
- [ ] **Step 4:** Run `pnpm vitest run packages/local-store`. Expected: everything PASSES.
- [ ] **Step 5:** Commit `feat(memory): asks, replaces and until fields; short derived titles`.

### Task 3: The new recall (ranking, replaced, until, project, brief, links)

**Files:**
- Create: `packages/local-store/src/memory-recall.ts`. `recallMemories` moves here; re-export it from `memory.ts` and
  the package index.
- Test: `packages/local-store/test/memory-recall.test.ts`

**Interfaces:**
- Consumes: Task 2's `Memory` fields; `vault.search`; and the Vault's ref lookup for one link hop (`backlinks` / the
  outgoing refs the Vault already exposes for the Board).
- Produces:
  ```ts
  interface Recalled extends Memory {
    score: number;            // higher is better; comparable across Spaces
    matched: number; of: number; weak: boolean;
    replacedBy: { id: string; path: string; title: string; updated: string } | null;
    ended: string | null;     // `until` when it is in the past
    linkedFrom: string | null; // title of the result it was reached from
  }
  interface RecallResult {
    about: Memory | null; memories: Recalled[]; total: number;
    heldBack: Record<string /* area */, number>;
    nothingMatched: boolean;
    unknownProject: string[] | null; // the areas, when `project` matched nothing
  }
  function recallMemories(vault, args: MemoryFilter & { query?: string; project?: string; until?: string; limit: number; folder?: string; replaced?: boolean }, now: Date): Promise<RecallResult>
  function memoryArea(m: Pick<Memory, "topic">): string | null      // topic before the first "/"
  function inProject(m: Pick<Memory, "topic" | "tags">, project: string): boolean
  ```
- Rules, copied from the spec:
  - **Coverage (part 1):** a memory matches if it has any query token that is not a stop word. Count the matched
    tokens. A match in the title, topic, tags or `asks` weighs more than a match in the text. Ties go to the newer
    memory. `weak` means `matched < of / 2`, and weak results come after all strong ones.
  - **Replaced and until (part 3):** a memory is replaced when a live memory in the same folder has
    `replaces: <its id or path>`. Replaced and ended memories leave the start set and come last in query results.
    `replaced: true` returns only replaced memories.
  - **Project scope (part 5):** only `work` and `reference` memories are scoped. An unknown project gives everything,
    plus the list of areas.
  - **The brief (part 6):** with `project` and no query, the order is:
    1. the overview (topic equals the project);
    2. preferences, stated first;
    3. the project's work from the last 30 days, newest first;
    4. the rest.
  - **One hop along links (part 7):** at most 3 memories linked to or from the top 3, after the direct matches, never
    repeated.
  - **Nothing matched:** `nothingMatched` is true and the memories are the start set.
- Coverage: coverage tokens come from `tokenize()` in `search-query.ts`. The stop words are a short fixed English
  list kept in this file. Thai tokens count as matched when the trigram hit's row contains them. How to compute
  coverage is the builder's choice (spec, "Left to the builder"), within the 100 ms budget.

- [ ] **Step 1: Write the failing tests,** one per rule, on a small made-up folder:
  - `"any-word match, more words first, field words weigh more"`;
  - `"stop words do not count toward of"`;
  - `"weak matches come after strong ones and say weak"`;
  - `"nothing matched returns the start set with nothingMatched"`;
  - `"a replaced memory leaves the start set and comes last in a query, with replacedBy"`;
  - `"forgetting the replacing memory brings the old one back"`;
  - `"a chain C→B→A: only C current; forget B and A comes back"` (Review Focus 2);
  - `"an ended memory is marked and leaves the start set"`;
  - `"project scopes work and reference only; preferences always come"`;
  - `"project matches topic area, whole topic or a tag"`;
  - `"heldBack counts every scoped-out memory by area"`;
  - `"an unknown project gives everything and lists the areas"`;
  - `"the brief orders overview, stated preferences, recent work, rest"`;
  - `"one hop adds at most 3 linked memories, marked linkedFrom, no repeats"`;
  - `"a Thai query matches a Thai memory and counts its tokens"` (Review Focus 1);
  - `"since and until filter on updated"`.
- [ ] **Step 2:** Run `pnpm vitest run packages/local-store/test/memory-recall.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement in `memory-recall.ts`.
- [ ] **Step 4:** Run `pnpm vitest run packages/local-store`. Expected: PASS, and the old recall tests still pass.
  Where an old test asserted the "every word" behaviour, change it, with a commit-message line saying why.
- [ ] **Step 5:** Run `pnpm bench:memory` on `questions.json` only. Tune the weights until the gate passes on that
  set. Write the run to `results/<date>.md`.
- [ ] **Step 6:** Commit `feat(memory): recall ranks by coverage, knows replaced, ended and projects`.

### Task 4: remember and update_memory (asks, replaces, until, duplicates, similar)

**Files:**
- Modify: `packages/local-store/src/memory.ts` (`RememberInput`, `UpdateInput`, `planRemember`, `planUpdate`,
  `MemoryChange`)
- Test: `packages/local-store/test/memory.test.ts`

**Interfaces:**
- Consumes: Task 3's `recallMemories` (for the similar list), Task 2's `cleanAsks`.
- Produces:
  - `RememberInput` and `UpdateInput` gain `asks?: string[]`, `replaces?: string` and `until?: string`.
  - `MemoryChange` gains:
    - `op: "create" | "update" | "forget" | "already"`;
    - `similar?: { id; path; title; kind; certainty; updated }[]`, at most 3, on `create` only;
    - `suggestedTopic?: string`.
- Rules:
  - `replaces` must resolve to a memory in the same folder, not the memory itself, without making a loop. Anything
    else throws `BAD_ARGUMENT`.
  - Replacing a `stated` memory without `certainty: "stated"` throws `STATED`, through `statedMemoryError`.
  - An `until` before `now` throws `BAD_ARGUMENT`.
  - An exact duplicate (trimmed text equal to a live memory that is not replaced and not ended) returns `op: "already"`
    with that memory's path and id, and `before === after`. If the call is `stated` and the copy is `inferred`, it
    returns an `update` that sets `certainty: stated` instead.
  - `suggestedTopic` is given for a `work` or `reference` memory with no topic. It is `<area of the top similar>/`
    plus the slug of the title.

- [ ] **Step 1: Write the failing tests.**
  - `"remember writes asks, replaces and until; the old file is untouched"`: the old file's bytes are the same
    afterwards.
  - `"replaces refuses another folder, itself, and a loop"`.
  - `"replacing a stated memory needs certainty stated"`.
  - `"until in the past is refused"`.
  - `"an exact copy is already saved; a stated copy upgrades an inferred one"`.
  - `"a replaced or ended copy never blocks a save"`.
  - `"a new memory lists up to 3 similar ones, never itself"`.
  - `"work without a topic gets a suggested topic, never applied"`.
  - `"asks with a secret is refused"`. This one is checked at the host in Task 5; here assert only that `cleanAsks` is
    applied.
- [ ] **Step 2:** Run the tests. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `pnpm vitest run packages/local-store`. Expected: PASS.
- [ ] **Step 5:** Commit `feat(memory): remember knows replaces, until, duplicates and similar memories`.

### Task 5: The window, IPC and host

**Files:**
- Modify: `packages/platform/src/ipc.ts`:
  - `McpMemoryFilter` gains `until?`, `project?` and `replaced?`;
  - `McpMemoryChange` remember/update gain `asks?`, `replaces?` and `until?`;
  - `McpAnswerCode` needs no new code, because `already` is a status, not an error.
- Modify: `apps/desktop/src/features/connected-apps/answer.ts`:
  - `recall` passes the new arguments through and returns `heldBack`, `nothingMatched` and `unknownProject`;
  - `memoryOut` adds `asks`, `replaces`, `until`, `score`, `matched`, `of`, `weak`, `replacedBy`, `ended` and
    `linkedFrom`.
- Modify: `crates/thoth-host/src/mcp/tools.rs`:
  - `Call::Recall`, `Call::ListMemories` and `Call::Remember` get the new arguments, and the update call gets the same;
  - `memory_filter` gets `until`, `project` and `replaced`;
  - `asks` goes through `no_secret`;
  - `memory_of` handles the new fields;
  - `recalled()` writes the new text;
  - `Call::Recall` merges the Spaces by `score`.
- Modify: `crates/thoth-host/src/mcp/tools.rs::memory_change`: accept `op: "already"` (`before == after`) and the
  optional `similar` and `suggestedTopic`.
- Modify: `crates/thoth-host/src/mcp/mod.rs::memory_write`:
  - `already` answers `{ status: "already", path, id }` with the text
    `"<path> already says this; nothing was saved."`;
  - `create` answers add `similar` and `suggestedTopic`, with the spec's sentence:
    `If one of these says the same thing, update it (update_memory) or save again with replaces.`
- Test: the `mod tests` in `crates/thoth-host/src/mcp/tools.rs`, `crates/thoth-host/tests/mcp.rs` and
  `apps/desktop/test` (the existing answer tests).

**Interfaces:**
- The answer texts are fixed by the spec:
  - `matched N of M words`;
  - `weak match`;
  - `replaced by "<title>" on <date>`;
  - `ended <date>: check before relying on it`;
  - `linked from "<title>"`;
  - `N more in other areas: a (x), b (y)`;
  - `nothing matched "<query>"`;
  - `No memories in "<project>" yet. Areas: …`.

- [ ] **Step 1: Write the failing tests.**
  - Rust: `"recall text says matched, weak, replaced, ended, linked and held back"`.
  - Rust: `"two spaces merge by score; held back adds up; nothing matched only if neither matched"` (Review Focus 5).
  - Rust: `"asks with a secret is LOOKS_LIKE_SECRET"`.
  - Rust: `"remember already answers status already and writes nothing"`.
  - Rust: `"replaces counts once toward the daily limit and is one proposal when review is on"`.
  - TS: `"recall passes project and until through to the window"`.
  - TS: `"team_remember keeps asks, replaces and until as plain frontmatter"`. Per the spec, Team memory stores them;
    the server's recall ignores them.
- [ ] **Step 2:** Run `cargo test -p thoth-host mcp` and `pnpm vitest run apps/desktop/test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same commands, plus `pnpm typecheck` (or the repo's `tsc -b`). Expected: PASS.
- [ ] **Step 5:** Commit `feat(mcp): recall and remember carry project, asks, replaces and until`.

### Task 6: Tool schemas and instructions

**Files:**
- Modify: `crates/thoth-mcp/src/tools.rs`: the `recall`, `list_memories`, `remember` and `update_memory` input
  schemas and descriptions.
- Modify: `crates/thoth-mcp/src/main.rs`: `INSTRUCTIONS`.
- Modify: the bundled `Memory/README.md` text, found where `setUpFolder` and `README_MARK` live. Bump its version so
  only Thoth's unedited README is replaced, as today.
- Test: `tests/mcp/schema.test.ts` and the fixtures under `tests/fixtures/mcp-schema`; the instruction-length tests
  in `main.rs`.

- [ ] **Step 1:** Update the schema fixtures to the new arguments first. Expected: `pnpm vitest run tests/mcp` FAILS.
- [ ] **Step 2: Write the descriptions.**
  - `recall`: "Pass `project` (the repo or project you work in)."
  - `remember`:
    - "Add 2–5 `asks`: other ways the user might ask for this, in their words and language."
    - "Use `replaces` when this changes an earlier decision; `until` for 'for now'."
    - "Keep one overview memory per project with `topic` equal to the project name."
  - `INSTRUCTIONS` gets the same in two short lines.
- [ ] **Step 3:** Run `pnpm vitest run tests/mcp` and `cargo test -p thoth-mcp`. Expected: PASS. The 4,096 and 512
  tests stay green.
- [ ] **Step 4:** Commit `feat(mcp): tell agents about project, asks, replaces, until and the overview`.

### Task 7: With Thoth closed, and the parity check

**Files:**
- Modify: `crates/thoth-host/src/mcp/closed.rs`:
  - `Mem::score` becomes coverage with field weights and stop words, keeping the same constants as Task 3, copied
    with a comment naming `memory-recall.ts`;
  - add replaced, `until`, `project`, the brief order, `heldBack` and `nothingMatched`;
  - `remember` with `replaces`, `asks` or `until` writes one new file.
- Modify: `tests/memory-bench/bench.ts`: it also writes `tests/memory-bench/open-top3.json`, the open path's top 3 for
  every question except the `link` type.
- Test: a new test in `crates/thoth-host/src/mcp/closed.rs`:
  `"closed recall matches the app's top 3 on the benchmark (95%)"`. It copies `tests/memory-bench/set` into a temp
  folder, runs each question through closed recall, and compares with `open-top3.json`. It asserts at least 95% agree
  and prints the names of the ones that differ.

- [ ] **Step 1:** Write the parity test, plus `"closed remember with replaces writes one file"`. Run
  `cargo test -p thoth-host closed`. Expected: FAIL.
- [ ] **Step 2:** Implement.
- [ ] **Step 3:** Run `pnpm bench:memory` (to refresh `open-top3.json`), then `cargo test -p thoth-host closed`.
  Expected: PASS.
- [ ] **Step 4:** Commit `feat(mcp): closed recall follows Phase 1 rules; parity with the app`.

### Task 8: Real-agent check (by hand)

**Files:**
- Create: `tests/memory-bench/real-agent.test.ts`, gated by `THOTH_REAL_MEMORY_BENCH=1` like
  `tests/agent/real-claude.test.ts`
- Create: `tests/memory-bench/tasks.json` (20 tasks, each with `mustContain` and `mustNotContain`)

- [ ] **Step 1: Write the test.**
  - It makes a temporary HOME and a temporary Private Space holding `set/`.
  - It runs `claude -p` with the built `thoth-mcp` (closed mode, so no window is needed). Each task runs twice: once
    on the `main` build and once on this branch's build.
  - It scores tasks right, stale facts used, and tool calls.
  - It writes `results/<date>-real-agents.md`.
- [ ] **Step 2:** The owner, or this thread, runs `THOTH_REAL_MEMORY_BENCH=1 pnpm vitest run tests/memory-bench/real-agent.test.ts`.
  Expected: at least as many tasks right as `main`, and 0 stale facts.
- [ ] **Step 3:** Commit `test(memory): real-agent check for Phase 1`.

### Task 9: The app shows replaced and ended (through the Head of Development thread)

**Files:**
- Modify: `apps/desktop/src/features/connected-apps/MemoriesView.tsx:138`: next to `isStale`, a replaced or ended
  memory shows `t.replaced` or `t.ended(date)`.
- Modify: the Board memory cards (where `stale` draws the faded card with "check"): use the same fade, with the word
  `replaced` or `ended`.
- Modify: `apps/desktop/src/strings/en.ts` and `th.ts` (Thai with `// REVIEW`).
- Test: the existing Memories view and Board memory tests gain one case each.

- [x] **Step 1:** Head of Development decided on 2026-12-07 that this task lands with Phase 1, under three conditions:
  - Reuse the stale fade exactly, with the same class and styles. Only the word changes (`replaced` / `ended`
    instead of `check`). No new CSS, colours or layout.
  - The label stays text that a screen reader announces, as `check` is today. The fade is never the only signal.
  - The Thai strings carry `// REVIEW`.
- [ ] **Step 2:** Build it with Kiro. Write a failing test that asserts the label text is in the accessible name.
  Implement, run until it passes, then commit `feat(memories): replaced and ended memories fade like stale ones`.
- [ ] **Step 3:** After the merge, send Head of Development the state names and the en/th strings for the 0.15.0
  mock-up.

### Task 10: Final score and docs

- [ ] **Step 1:** Run `pnpm bench:memory --with-holdout`. Expected: the gate test PASSES on both files. Write
  `results/<date>-final.md`.
- [ ] **Step 2:** Update the user docs page for agents: the new arguments and the overview memory.
- [ ] **Step 3:** Add a `docs/backlog.md` line for Phase 2 (meaning search, media modules) and Phase 3 (the review
  list, spaced checks, Ask once, the checkup).
- [ ] **Step 4:** Run the whole suite: `pnpm test`, `cargo test --workspace`, and the lint and typecheck the repo's CI
  runs. Expected: green.
- [ ] **Step 5:** Commit `docs(memory): Phase 1 results and docs`. Then **ask the owner** before pushing or opening a
  PR.

## Who does what

- **Kiro** (`delegate_task`, provider `kiro`, model `claude-opus-5.5`): Tasks 1–7, one task per delegate run, each
  with this plan and the spec. Kiro does not change `questions.json`, `holdout.json` or `baseline.json` after Task 1's
  commit.
- **This thread (Claude):**
  - reviews each task's diff before the next one starts;
  - reviews any change to the benchmark files;
  - runs Task 8;
  - hands Task 9 to the Head of Development thread;
  - stops at Task 1 Step 8 and Task 10 Step 5 for the owner.
