# ADR-0061: Agent memory recall, Phase 1: smarter agents with no download

- **Status:** Accepted 2026-12-07 (the owner approved approach A, the Phase 1 design, its benchmark and the plan)
- **Date:** 2026-12-07
- **Deciders:** owner (the goal: the best agent memory, still simple, clean and rich; approach A; agents smarter first,
  then the app; a benchmark that proves the gain); the AI Memory thread (the rest, marked "(this ADR)")
- **Amends:** ADR-0052 rules 2 (the memory format gains `asks`, `replaces`, `until`), 4 (replaced and ended memories),
  6 (`recall` gains `project`, `until`, `replaced`; `remember` and `update_memory` gain `asks`, `replaces`, `until`).
- **Spec:** `docs/superpowers/specs/2026-12-07-memory-recall-phase-1-design.md`;
  plan `docs/superpowers/plans/2026-12-07-memory-recall-phase-1.md`.

## Context

The thread used `recall` as a real agent on 45 real memories. It found six problems:

- A question in plain words found nothing.
- Advice that had been replaced came first.
- Every project came back at once.
- Near-copies piled up.
- Titles ran as long as a paragraph.
- There was no way to say "for now".

Mem0, Zep and Letta handle some of these inside their own databases. None of them does it for one memory that
several agents share as plain files the user owns.

## Decision

1. **Recall ranks by coverage.** A memory matches on any of the query's words. It ranks by how many words matched,
   and a word found in the title, topic, tags or `asks` weighs more. Weak matches come last and say so. When nothing
   matches, recall says that and gives the start-of-session set. English stop words are not counted.
2. **`asks`.** Up to 5 phrasings, each at most 80 characters, stored as their own frontmatter field. They are
   searchable but are never `aliases`, so they never take links meant for pages. They pass the secret check.
3. **`replaces` and `until`.** `replaces` writes only the new memory. A memory counts as replaced while a live memory
   in the same folder names it, so one Undo brings the old memory back. The `STATED` rule applies. An `until` date
   that has passed marks the memory "ended". Replaced and ended memories leave the start set and come last in query
   results.
4. **Similar memories on save.** `remember` lists up to 3 similar memories. An exact copy that is still live is not
   written again (`already`). A `stated` copy upgrades an `inferred` one.
5. **Project scope.** `recall` takes `project`. A memory belongs to a project by its topic area, its whole topic, or a
   tag. Only `work` and `reference` memories are scoped. Recall always counts what it held back. An unknown project
   gives everything back and lists the areas.
6. **The brief.** `project` with no query gives About me, the overview (`topic` equals the project), stated
   preferences, then recent work.
7. **One hop along links.** Recall adds up to 3 memories linked to or from the top 3 results.
8. **Titles.** A derived title is at most 80 characters.
9. **With Thoth closed,** recall uses the same rules, except the link hop.
10. **A benchmark gates it.** `tests/memory-bench` scores today's recall first and freezes that as the baseline, with a
    held-out set. Phase 1 merges only if it beats the gate set in the spec. Every later phase must beat the last
    score. The paraphrase target (70%) belongs to Phase 2: word matching cannot link words a memory never uses, and
    `asks` written blind lift it only to 27% (owner, 2026-12-07).

## Consequences

- Positive: agents find memories by meaning-like phrasings without downloading a model, prefer newer decisions, and
  stay on their project.
- Positive: every later memory feature is measured against the same benchmark.
- Negative: Obsidian and other readers of an old file cannot see that it was replaced. Only Thoth works that out.
  `Memory/README.md` explains the field.
- Negative: the ranking now exists in two places, the window and `closed.rs`. A parity test keeps them in step.
- Follow-up: Team memory recall on the server (ADR-0052 rule 8) ignores the new fields until it is upgraded.

## Alternatives considered

- A separate memory engine and database (the Mem0/Zep model). Rejected: it drifts from the files, and the closed-app
  path would need a database.
- Instructions and skills only. Rejected: it depends on every agent following the rules.
- Marking the old file `replaced_by`. Rejected (this ADR): a replace becomes two writes, and an Undo of the new memory
  would leave the old one marked replaced.
