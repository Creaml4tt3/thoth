# Agent memory, Phase 1: smarter agents with no download

- **Date:** 2026-12-07
- **Owner's goal:** Thoth is the best memory an agent can have, and stays simple, clean and rich.
- **Approach (owner, 2026-12-07): A.** The Markdown files in `Memory/` stay the source. Thoth's index sits next to them
  and can always be rebuilt from them.
- **Order (owner):** agents get smarter first, then the app shows it. Audio and video come later as modules, like OCR.
- **Amends:** ADR-0052 (recall, remember and the memory format). A new ADR, ADR-0061, records these decisions when the
  build starts.

## Why

The thread used `recall` as a real agent. It found these problems on 2026-12-07, with 45 memories in one Private Space:

1. **A plain question finds nothing.** "how do I ship a new version" returns 0. "release" returns 5. A query only
   matches memories that contain every one of its words.
2. **Old advice comes first.** "image generation router" returns the Nov 23 "use tr-router" memory above the Dec 6 one
   that says tr-router is revoked. Both are `stated`, and nothing links them.
3. **Every project comes back at once.** In the Thoth repo, a `recall` with no query returns Scriptoria art notes and
   portfolio layout. The memory spans at least five projects (thoth, creaml4tt3/scriptoria, mo-line, codex, tools).
4. **Duplicates pile up.** Only an exact `topic` updates a memory. The memory holds two OCR plans and three
   image-tool memories.
5. **Titles are paragraphs.** Some titles run to 200 characters, because a missing title takes the whole first line.
6. **No way to say "for now".** Memories like "from 2026-12-06, for now…" have no end date, so they never expire.

## Goals

- A question asked in plain words finds the right memory, with the best match first.
- A newer decision wins over the one it replaces. The old one is kept as history and marked replaced.
- An agent gets the memories for the project it works in, plus everything about the user, and is told what it did not
  get.
- An agent sees similar memories when it saves one, so it can update one instead of adding a near-copy.
- A new agent gets a short brief on a project in one call ("teach others", "chunking").
- With Thoth closed, the same rules apply wherever the closed-app path can apply them.

## Non-goals (later phases)

- Meaning (vector) search, text from pictures, audio and video: Phase 2, as modules.
- The review list, spaced checks, "Ask once, every agent knows", the memory checkup skill, pictures on the Board:
  Phase 3.
- Ranking by how often agents use a memory: Phase 3, where the user confirming a memory is the real signal.
- Team memory ranking. Workspace memories keep the new fields, because the server stores Markdown byte for byte, but
  the server's recall is upgraded in a follow-up.
- Changing the six kinds, the limits, or the write-without-review rules of ADR-0052.

## Anti-goals (a failure even if it works)

- Anything that deletes or hides a memory without saying so.
- An agent that can quietly overrule something the user said (`stated`).
- A new concept the user has to learn in the app. Phase 1 adds no new screens.
- Agents must call more tools than today. Every addition is an optional argument on an existing tool.

## Approaches considered

- **A. Files stay the source, plus a smarter index beside them (chosen).** Everything new is a frontmatter field or a
  ranking rule. The index is rebuilt from the files, and Obsidian still reads them.
- **B. A separate memory engine and database** (the Mem0/Zep model). Rejected: it duplicates the index, its copy can
  drift from the files, and the closed-app path would need a database.
- **C. Instructions and skills only.** Rejected as the whole answer, because it depends on every agent following
  rules. Kept as part of A: agents are asked to add phrasings and summaries, and Thoth checks what they send.

## The design

### 1. Recall ranks by how much matches

- With a query, a memory matches if it has **any** of the query's words, not all of them. Today every word must be
  present.
- Best first. Coverage comes first: memories that have more of the query's words rank higher. A word found in the
  title, `topic`, `tags` or `asks` (part 2) counts more than one found in the text. Within the same score, the newer
  memory ranks higher.
- Each result says how well it matched, for example `matched 2 of 6 words`. Results that matched under half the words
  come after every stronger result and are marked `weak match`.
- If nothing matches, recall says `nothing matched "<query>"` and returns the start-of-session set (part 5) instead of
  an empty list.
- Stop words are dropped from the count, so "how do I" does not dilute it. Only a short built-in list for English is
  dropped, because Thai has no spaces and goes through the trigram index as it does today.
- Text with no spaces (Thai) keeps using the trigram index the way search does now. Coverage counts query tokens.

### 2. "Other ways to ask" (`asks`)

- `remember` and `update_memory` take an optional `asks`: up to 5 short phrases, at most 80 characters each, that
  someone might search for. Example: `["ship a new version", "make a release", "publish an update"]`.
- They are stored as a frontmatter list, `asks:`, and the indexer adds them to the memory's searchable text.
- Why not `aliases`: the index already reads `aliases`, but an alias also makes `[[ship a new version]]` link to the
  memory. That would steal links meant for the user's pages.
- Each phrase passes the same secret check as the text (`LOOKS_LIKE_SECRET`). Empty phrases and duplicate phrases
  (case ignored) are dropped. Phrases past the limits are refused with `BAD_ARGUMENT`.
- The tool description asks for 2 to 5 phrasings in the user's words, and in Thai when the user writes Thai.

### 3. Replaced memories, and "true until"

- `remember` and `update_memory` take an optional `replaces`: the id or path of the memory this one replaces.
  - Only the new memory is written: it gets `replaces: <id>` in its frontmatter. The old file is never touched, so a
    replace is one write. It has one Undo, counts once toward the daily limit, becomes one proposal when the user
    reviews memories, and works with Thoth closed.
  - Recall works out "replaced" from the index: a memory is replaced while another memory in the same folder says
    `replaces:` its id or path. Undo or forget the new memory, and the old one comes back by itself. Nothing is left
    marked "replaced by" a memory that is gone.
  - Replacing a `stated` memory follows the existing rule: it is refused with `STATED` unless the call is
    `certainty: stated`, which means the agent asked the user.
  - A memory written by hand with no `thoth_id` is referred to by its path. *(Builder check, my call.)*
  - Shortcut: Obsidian and other readers of the old file do not see that it was replaced. `Memory/README.md` explains
    the field. The checkup (Phase 3) may offer to add a visible note.
- `replaces` must point to a memory in the same folder, must not point to itself, and must not create a loop. Anything
  else is `BAD_ARGUMENT`. In a workspace's Team memory, `asks`, `until` and `replaces` are stored as plain frontmatter
  like any other field, because the server stores Markdown byte for byte. The server's own recall ignores them until
  its follow-up.
- Replaced memories are left out of the start-of-session set. In query results they come last, as
  `replaced by "<title>" on <date>`. A filter of `replaced: true` lists only those.
- `remember` and `update_memory` also take an optional `until` (a date). After that date the memory is still returned,
  marked `ended <date>: check before relying on it`, and is left out of the start-of-session set. It is written as
  `until:` in the frontmatter. A date in the past is refused.
- `recall` and `list_memories` gain `until` next to the existing `since`, both on `updated`. That answers "what did we
  decide last week" without a new tool.

### 4. Similar memories shown on save

- When `remember` creates a memory (instead of updating one by topic), its answer lists up to 3 similar memories.
  They are found with part 1's ranking on the new title, text and `asks`, the new memory itself left out. Each shows
  id, title, kind, certainty and updated date.
- The answer text says: `If one of these says the same thing, update it (update_memory) or save again with replaces.`
- Nothing is refused for being similar. This is only a hint.
- **Exact duplicate:** if the text, after whitespace is trimmed, matches a memory in the folder that is neither replaced
  nor ended, no file is written. The answer names the existing memory (`ALREADY_SAVED`, not an error). If the new call
  is `stated` and the copy is `inferred`, the copy is updated to `stated` instead. A replaced or ended copy never
  blocks a save, so an old decision can come back.

### 5. Recall stays on the project

- `recall` takes an optional `project`, for example `"thoth"`. The tool description tells agents to pass the name of
  the repo or project they work in.
- A memory belongs to a project when the project name equals the part of its `topic` before the first `/`
  (`thoth/install-friction` → `thoth`), the whole topic (`topic: thoth`, see part 6), or one of its `tags`. Case and
  spaces are ignored. A memory with none of these has no project.
  - Tags matter on real data. `creaml4tt3/scriptoria-art-direction` and `scriptoria/immersive-art-principles` both
    carry the tag `scriptoria`, so `project: "scriptoria"` finds both. The owner's existing memories need no renaming.
    *(Builder check, my call.)*
- With `project`, only `work` and `reference` memories are scoped: they come back only when they belong to that
  project, or to no project. Profile, preference, people and note memories always come back, because they are
  about the user, and a preference filed under `browser/…` still applies in every project.
- The answer always ends with what was held back, by the first part of their topic:
  `9 more in other areas: creaml4tt3 (5), mo-line (3), codex (1)`.
  Nothing is hidden without being counted.
- A project name no memory's topic or tags use gives an unscoped result, with
  `No memories in "<project>" yet. Areas: thoth, creaml4tt3, …`, so a typo never makes everything disappear.
- When `remember` gets a `work` or `reference` memory with no topic, its answer suggests one with the area of its
  closest similar memory. It is only a suggestion, never applied by itself.

### 6. A brief for a new agent (chunking and teaching others)

- `recall` with `project` and no query is the brief. The order is:
  1. About me.
  2. The project's overview.
  3. Preferences, the stated ones first.
  4. The project's work from the last 30 days, newest first.
  5. The rest, up to the limit.
- **The overview** is the memory whose `topic` is exactly the project name (`topic: thoth`). The existing
  topic-updates rule means there is only ever one. The instructions ask agents to keep it as a short summary of the
  project's state, in under 4 KB, updated rather than added to.
- Phase 1 only reads the overview first and asks agents to keep it current. The checkup skill (Phase 3) suggests one
  when an area has 5 or more memories and no overview.

### 7. One hop along links

- After a query, any memory linked with `[[…]]` from the top 3 results, or linking to them, is added after the direct
  matches. At most 3 are added, each marked `linked from "<title>"`, and memories already in the results are skipped.
- This uses the index's `refs` table as it is. The links are only those the user or agents wrote.

### 8. Short titles

- A title Thoth derives from the first line is cut to 80 characters at a word boundary, with `…` at the end. A title
  the agent passes stays capped at 200, as today.
- Existing long titles are left alone. The checkup skill (Phase 3) offers to shorten them.

### 9. The instructions

- `thoth-mcp`'s instructions and the `recall` and `remember` descriptions mention `project`, `asks`, `replaces`,
  `until` and the overview memory in a few short lines.
- The limits stay: under 4,096 characters, with the first 512 readable alone. The existing tests guard both.

### 10. With Thoth closed

- `closed.rs` gets the same rules for part 1 (coverage, weights, stop words, `weak match`, nothing-matched fallback),
  part 3 (replaced, worked out from the live files; `until`), part 5 (project) and part 6 (the brief).
- It does not do part 7 (no index). It works out "replaced" by reading every memory's `replaces:` itself. A `remember`
  with `replaces` creates one new file, so it works while Thoth is closed.
- The benchmark's parity check runs both paths on the same questions, so the two rankings cannot drift.

### 11. The app (small, through the Head of Development thread)

- The Memories view and the Board draw a replaced or ended memory the way they draw a stale one today (faded, with a
  `replaced` or `ended` word in place of `check`). No new screen. English and Thai strings; the Thai carries a
  `// REVIEW` marker.

## Mistake-proofing summary

| Mistake | What stops it |
|---|---|
| An agent's guess replaces what the user said | `replaces` follows the `STATED` rule |
| A half-finished replace brings stale advice back | A replace is one write; there is no second half |
| An agent replaces the wrong memory | Same folder, no self, no loops; one Undo brings the old one back |
| Undo leaves an old memory marked replaced | "Replaced" is worked out from the live files, never stored on the old one |
| A duplicate check blocks an old decision coming back | Replaced or ended copies never block a save |
| A typo in `project` hides everything | Unknown area gives everything, plus the list of areas |
| Scoping hides something silently | Count of what was held back, by area |
| Near-copies pile up | Similar memories in the answer; exact copies not written |
| `asks` steals a page's links | Its own field, not `aliases` |
| A secret slips in through `asks` | Same secret check as the text |
| "For now" memories never end | `until`, then marked and dropped from the start set |
| The open and closed paths disagree | The benchmark's parity check |
| Tuning fits the test, not real use | Held-out questions, answers frozen before the new code |

## Where it lands (for the builder)

- `packages/local-store/src/memory.ts`: recall ranking, `asks`, `replaces`, `until`, project scope, brief order, similar
  on save, exact duplicates, title cut.
- `packages/local-store/src/vault.ts`: `asks` joins the searchable text. The `graph()` layout comment says to change it
  together with that function.
- `crates/thoth-host/src/mcp/tools.rs`: parse and check the new arguments, the answer text (`matched`, `weak match`,
  `replaced by`, `ended`, the held-back count, the similar list).
- `crates/thoth-host/src/mcp/closed.rs`: parity (part 10).
- `crates/thoth-mcp/src/tools.rs` and `main.rs`: the tool schemas, the descriptions and the instructions.
- `apps/desktop/src/features/connected-apps/MemoriesView.tsx`, the Board memory cards, `strings/en.ts`, `strings/th.ts`:
  part 11.
- `Memory/README.md`, the bundled text: the new fields. Only Thoth's own unedited README is updated, as today.
- `docs/adr/0061-…`, the user docs page for agents.

## How we know it is better: the memory benchmark

Phase 1 ships only if a fixed benchmark shows the new recall beats today's, with no area worse. The benchmark stays
in the repo, so every later phase (meaning search, media, spaced checks) has to beat the last score too.

### Three layers

| Layer | What it measures | Runs | Cost |
|---|---|---|---|
| 1. Retrieval | Does `recall` put the right memory near the top? | Every `pnpm test` (CI) | Free, seconds |
| 2. Behaviour | Do the rules hold: replaced, until, scope, duplicates, stated? | Every `pnpm test` (CI) | Free, seconds |
| 3. Real agents | Does a real agent answer better with the new memory? | By hand, before a release | Model tokens |

### Layer 1: the retrieval benchmark (the main score)

- **The set:** `tests/memory-bench/`, about 150 made-up memories for a made-up user, spread over several projects
  like the owner's (a notes app, a portfolio, a sticker shop, tools). The set includes the hard cases from Why:
  - near-duplicates;
  - an old decision replaced by a newer one;
  - "for now" memories with an end date;
  - long titles;
  - Thai text;
  - memories linked with `[[…]]`.
  No real memory text is ever used, because the repo is public.
- **The questions:** about 120 queries, each with the memories that should come back, graded 2 (the answer) or 1
  (useful). They are written the way agents really ask:
  - **paraphrase:** different words from the memory ("ship a new version" for a release memory);
  - **keyword:** the memory's own words;
  - **stale trap:** the newest decision must beat the one it replaced;
  - **project:** the same question asked from two projects gives different answers;
  - **time:** "what did we decide last week";
  - **link:** the answer is only reachable one `[[link]]` away;
  - **Thai:** questions and memories in Thai;
  - **none:** nothing should match, and the right result is an honest "nothing matched".
- **The scores,** per question type and overall:
  - **Hit@3:** the answer (grade 2) is in the top 3. This is the headline number: agents mostly read the top few.
  - **MRR:** how high the first right memory is, from 1 down to 0.
  - **nDCG@10:** the whole order, with useful memories (grade 1) counted too.
  - **Stale rate:** how often a replaced or ended memory ranks above the memory that replaced it. It should be 0.
  - **Empty rate:** how often a question that has an answer gets nothing back.
  - **Speed:** p95 time for one `recall` on 2,000 memories (the folder's limit). It must stay under 100 ms.
- **The baseline:** the benchmark runs today's `recallMemories` first and saves its scores to
  `tests/memory-bench/baseline.json`. That file is committed before any Phase 1 code. Every later run is compared
  with it.
- **How to read a run:** `pnpm bench:memory` prints a table: each question type, the baseline, now, and the change.
  It also writes `tests/memory-bench/results/<date>.md`, which the PR links.

### Layer 2: behaviour tests

Each rule in the design is a plain test, run on the same made-up set, open and closed:
- A replaced memory leaves the start-of-session set, and comes back after Undo.
- `until` in the past is marked `ended`.
- A typo in `project` gives everything, plus the list of areas.
- The held-back count adds up.
- An exact copy is not written, but a `stated` copy upgrades an `inferred` one.
- `replaces` on a `stated` memory without `certainty: stated` is refused.
- `asks` with a secret is refused.

**Parity:** the closed-app recall (`closed.rs`) runs the layer 1 questions, minus the link type, and must give the
same top 3 as the app for at least 95% of them. The rest are listed by name, so a real drift is visible.

### Layer 3: real agents (by hand, before release)

- Like `tests/agent/real-claude.test.ts`, this layer runs only with `THOTH_REAL_MEMORY_BENCH=1`. It uses a temporary
  HOME and a temporary Private Space holding the made-up set, never the owner's.
- 20 tasks, each needing one memory to get right. For example: "Write the release checklist for this project", where
  the set says the user wants Thai and English changelogs. A fresh Claude Code session does each task twice, once with
  today's Thoth and once with Phase 1.
- A script checks each answer against the facts it must contain or must not contain (a replaced decision counts as
  wrong). Scored: tasks right, wrong (stale) facts used, and tool calls made.
- This layer needs no CI. Its result goes in the PR and the release notes.

### What counts as "better" (the gate)

Phase 1 can merge when all of these hold against the baseline:
- **Hit@3** overall reaches at least 75% (the baseline is 44%; the stretch goal is 90%). The paraphrase type, today's worst, must not get worse; its 70% target moved to Phase 2 (owner, 2026-12-07), because word matching cannot link words a memory never uses (blind `asks` reach 27%).
- **Stale rate** is 0 on the stale-trap questions.
- **Empty rate** is 0 for questions that have an answer.
- **No question type gets worse** by more than 2 points.
- **p95 speed** stays under 100 ms on 2,000 memories.
- **Real agents:** at least as many tasks right as today, and no stale fact used.

The first guesses were +20 points, 70 and 2. After seeing the baseline (2026-12-07) the owner set overall Hit@3 to
75%, best if it reaches 90%; 70 and 2 stay.

### Keeping it honest

- The questions are written before the new ranking, and the answers are frozen in the baseline commit. A later change
  to a question or its answers needs its own commit that says why.
- A tenth of the questions are held out in `holdout.json`. They are run only for the final score, never while tuning
  weights, so the weights cannot be fitted to the test.
- Kiro writes the code. A separate reviewer, Claude, checks any change to the benchmark itself.

## Several Private Spaces

When more than one Space is shared, each window ranks its own Space and returns a score with each memory. The host
merges the lists by score (then newest), cuts them to the limit, and adds up the held-back counts. The nothing-matched
fallback applies only when no Space matched. *(Builder check, my call.)*

## Left to the builder

- The exact weights and the stop-word list. The benchmark is the judge (see "How we know it is better"). The six
  problems in Why are among its questions, reworded onto the made-up set.
- How coverage is computed: FTS5 `OR` plus a count in TypeScript, or one query per token. Either is fine if the
  fixture passes and recall of 2,000 memories stays under 100 ms.
- How the benchmark loads its set into a test Vault, and the exact script names (`pnpm bench:memory` is the
  suggestion).
