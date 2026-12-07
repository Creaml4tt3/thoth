# Memory benchmark

Layer 1 of the memory benchmark in
[the Phase 1 spec](../../docs/superpowers/specs/2026-12-07-memory-recall-phase-1-design.md#how-we-know-it-is-better-the-memory-benchmark):
does `recall` put the right memory near the top?

Everything here is made up. The user "Nok" and every memory and question were written for this benchmark. Never copy
real memory text into it: the repo is public.

## What is here

- `set/`: 162 memories plus `About me.md`, in the memory format of ADR-0052 rule 2. They cover four areas
  (`notes-app`, `portfolio`, `sticker-shop`, `tools`) and memories about the user that belong to no project. The set
  holds the hard cases:
  - 7 replaced pairs (the new file has `replaces:`);
  - 4 memories with `until:`, 2 of them already ended at the benchmark's `now`;
  - 5 near-duplicate pairs;
  - 5 long titles;
  - 16 Thai memories;
  - 17 `[[links]]`;
  - an overview per area (`topic: notes-app` and so on);
  - 3 files written by hand with no frontmatter.
- `questions.json` (108) and `holdout.json` (12): questions of eight types (paraphrase, keyword, stale, project, time,
  link, thai, none). Each lists the memories that should come back, graded 2 (the answer) or 1 (useful). Stale
  questions list the replaced or ended memories in `mustNotOutrank`.
- `meaning-holdout.json` (20): paraphrase questions for Phase 2 (meaning search). A subagent wrote them on 2026-12-07
  from the memories' paths, topics and kinds only, never their text, and avoiding the words of the topic and file
  name; 4 are in Thai. This thread checked only that each memory answers its question. Frozen: never reword a
  question to fit a model.
- `metrics.ts`: the scores. `bench.ts`: loads the set into a temporary Private Space, asks the questions and scores
  them. `bench.test.ts`: the metric test, the gate, and the run behind `pnpm bench:memory`.
- `baseline.json`: today's recall (before Phase 1), frozen. `results/`: one Markdown report per run.
- `open-top3.json` and `open-top3-meaning.json`: the app's top 3 per question (not link), written by
  `pnpm bench:memory`, which `closed.rs` checks the closed path against, without and with meaning. Meaning comes from
  `meaning-sims.json`: voyage-4-nano's similarities from the spike's vectors (`meaning/cache/voyage-nano.json`) of each
  of those questions to each memory, at or above its floor 0.30, rounded to 4 places, so CI needs no model.

## Running it

```sh
pnpm vitest run tests/memory-bench                     # metric test; the gate is skipped while "gate": false
pnpm bench:memory                                      # questions.json; writes results/<date>.md
THOTH_BENCH_HOLDOUT=1 pnpm bench:memory                # also holdout.json (final score only, never for tuning)
THOTH_BENCH_WRITE_BASELINE=1 pnpm bench:memory         # rewrites baseline.json and results/2026-12-07-baseline.md
```

Plain `pnpm test` runs only the metric test (and the gate once it is on). It writes nothing.

## Reading a run

Each report is a table: per question type and overall, baseline → now (change).

- **Hit@3**: the share of questions with an answer (grade 2) in the top 3. The headline number.
- **MRR**: 1 / the rank of the first relevant memory, averaged.
- **nDCG@10**: the whole top 10, grade 2 and grade 1 counted, with a log2 discount.
- **stale**: the share of questions with `mustNotOutrank` where such a memory ranks above the best answer. It should
  be 0.
- **empty**: the share of questions that have an answer but get nothing back.
- **p95**: one `recall`, timed 3 times per question on the set grown to 2,000 memories.

A `none` question scores 1 on Hit@3, MRR and nDCG when recall returns nothing or says it matched nothing, and 0
otherwise.

## How it is run

- The benchmark's `now` is fixed at 2026-12-07T00:00:00Z, so `until`, "last week" and the start-of-session set never
  drift. Hand-written files get a fixed file time for the same reason.
- Quality is scored on the set alone. Speed is measured on a second copy grown to 2,000 memories with seeded filler
  in `Memory/filler/`. Filler words use only the letters j, k, q, v, x and z, so no question can match one.
- `About me` comes back separately from the memories, so it is not part of any ranking.
- `recallAdapter` in `bench.ts` calls `recallMemories`. Before Phase 1 it passes only `query` and `since`, because
  today's recall has no `project` or `until`. Phase 1 passes them through.

## The gate

`"Phase 1 beats the baseline (spec gate)"` runs once the owner sets `"gate": true` in `baseline.json`. It runs both
files and checks against the baseline's `all` scores:

- Hit@3 overall is at least 0.75 (the owner's number; the baseline is 0.44, and 0.90 is the stretch goal);
- paraphrase Hit@3 is no worse than the baseline (the 0.70 target moved to Phase 2, owner 2026-12-07);
- the stale rate is 0;
- the empty rate is 0;
- no type's Hit@3 drops more than 0.02 below the baseline;
- p95 is under 100 ms.

## Blind asks

`asks-blind.json` holds `asks` for each memory, written by an agent that saw only the memories and the `remember`
description, never the questions. `THOTH_BENCH_BLIND_ASKS=1 pnpm vitest run tests/memory-bench/bench.test.ts -t "blind asks"`
scores both files with them added and writes `results/<date>-blind-asks.md`. It shows what `asks` buy once agents
write them; the set itself stays frozen without them, and the gate uses the set as it is.

## Keeping it honest

- The questions and their answers are frozen with the baseline. A later change to a question, an answer or the set
  needs its own commit that says why, and a new baseline from the old code.
- Tune weights on `questions.json` only. `holdout.json` is for the final score.

## Real agents (by hand)

Layer 3 of the spec: `real-agent.test.ts` gives the 20 tasks in `tasks.json` to a fresh Claude Code session (`claude -p`),
once with `main`'s `thoth-mcp` and once with this branch's. Both serve the set while Thoth is closed, from a temporary
HOME, Private Space and data folder; the agent gets only Thoth's read tools. It spends credits (40 runs, each capped
at US$0.10; about US$1–2 in all with haiku), so it runs only when asked:

```sh
THOTH_REAL_MEMORY_BENCH=1 pnpm vitest run tests/memory-bench/real-agent.test.ts
THOTH_MCP_MAIN=target/real-agent-main/release/thoth-mcp THOTH_MCP_BRANCH=target/release/thoth-mcp \
  THOTH_REAL_MEMORY_BENCH=1 pnpm vitest run tests/memory-bench/real-agent.test.ts   # reuse the builds
```

- Without the two variables it builds both: this branch with `cargo build -p thoth-mcp --release`, and `main` from a
  temporary `git worktree` into `target/real-agent-main` (the worktree is removed after). It then checks, for free,
  that each binary answers `recall` from the set before any run starts.
- `THOTH_REAL_MODEL` picks the model (default `haiku`); `THOTH_REAL_CONCURRENCY` the runs at once (default 4).
- Claude Code runs under the temporary HOME. If it says it is not logged in there, export `ANTHROPIC_API_KEY`, or
  `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, and run again.
- A task is right when the answer has every `mustContain` fact and no `mustNotContain` fact. Each fact is a string or
  a list of strings any one of which will do, matched without case. A `mustNotContain` fact in a sentence that calls it
  old ("no longer", "moved from", "ไม่", …) is not counted. A stale fact used is any `mustNotContain` hit.
- It writes `results/<date>-real-agents.md` (per task and in total: right, stale, tool calls, cost) and passes when
  Phase 1 gets at least as many tasks right as `main` and uses no stale fact.

Plain `pnpm test` runs only its scoring test.
