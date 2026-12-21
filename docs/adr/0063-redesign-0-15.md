# ADR-0063: The 0.15.0 redesign: a floating page, quiet selection, and mistake-proof answers

- **Status:** Proposed 2026-12-08 (the owner approved the mock-up and said "start the redesign plan"). On 2026-12-09 the
  owner settled O1 to O7 (below).
- **Date:** 2026-12-08
- **Deciders:**
  - owner: the direction ("more clean, simple, fast, beauty and rich like Ardia app"; "not more features"), the scope
    by level (2026-12-05), the assistant and approvals (2026-12-04), the Poka Yoke rules;
  - Head of Development: collected the decisions in `.tmp/redesign/DECISIONS.md`;
  - the design sub-agent: the token values, the order of work and the defaults, marked "(this ADR)".
- **Amends:** ADR-0053 (the 2026-11-16 amendment: the current tab is no longer filled with Moon; grain moves to the
  sidebar only), ADR-0054 (where the mascot lives), ADR-0018 (approvals become a card, not only a bell entry),
  ADR-0019 (tab width), ADR-0037 (the space switcher's groups).
- **Spec:** `docs/superpowers/specs/2026-12-08-redesign-0-15-design.md`
- **Plan:** `docs/superpowers/plans/2026-12-08-redesign-0-15.md`

## Context

The owner asked on 2026-12-03 for an app that feels "clean, simple, fast, beauty and rich like Ardia", and said the
goal "is not to add more features" but to make every existing feature feel designed and polished. A working mock-up
was built and reviewed against Ardia, Linear, Things, Raycast, Notion and others (`.tmp/redesign/research/report.md`,
git-ignored). The owner approved it on 2026-12-08.

Today the page is a flat column beside a sidebar with a hairline, the current tab is filled with Moon, approvals open as
modal dialogs or a bell entry, and several Poka Yoke rules are missing or partial (spec parts 5 and 6). Design reviews
check ease of use and mistake-proofing first.

## Decision

1. **One floating page.** The page is a 12 px rounded panel on the sidebar ground with an 8 px gap, one 44 px top bar
   and no hairline dividers. On macOS the window uses an overlay title bar; Windows and Linux keep the native title bar
   (this ADR).
2. **Selected things are raised, not filled.** The current tab, tree row, segmented pill and Settings section share one
   raised paper chip. Moon marks only the main action, ticks, the caret, focus rings and the mark.
3. **Tokens, not values.** New tokens for chrome text (13 px), labels, sizes (28 / 32 / 44 px, 24 px indent, one 16 px
   edge), the panel shadow, press scales and press timings. Colour roles change only in alpha and shadow (spec part 3).
   Inter loads with its optical-size axis.
4. **Motion follows frequency.** Frequent actions do not animate; nothing waits for an animation; exits are a linear
   fade of 100 ms or less; press scales by size, pointer only; loading shows a skeleton only after 200 ms, for at
   least 400 ms; reduced motion turns all motion off (spec part 4).
5. **Things that need you are a card at the bottom of the page.** It names the asking app and its space, never takes
   focus, reserves its height so it never covers writing, folds to a pill with Later, and pages through several.
   One signal per event: the card and the bell count.
6. **Every answer can be undone.** Undo after Apply takes back only the lines the agent added, found by text. Undo after
   Allow revokes the permission. Undo after Bring back and after a whole import exist too.
7. **The Assistant lives in the sidebar footer.** A click opens the Ask box at once; a flight runs alongside only on the
   first open of a session; it dozes after 30 s and fades home. It reacts only to its own work.
8. **The Poka Yoke rules in DECISIONS.md are requirements,** each proven by a test (spec parts 5 and 6, plan "Poka
   Yoke to prove").
9. **Import always makes a new folder or space,** in five steps, and never merges. Hidden files are skipped. A plain
   folder is tagged as a folder, not as Obsidian.
10. **Level 3 and the editors are theme and spacing only.** No layout or feature changes.

## Consequences

- Positive: one look for selection and one set of sizes across every screen; approvals are noticed without a modal
  and can be undone; several existing bugs are fixed (a cancelled Board drag that still moves the note, unlimited Board
  undo, Remove server focusing Close, Sign out without a question, hidden files imported).
- Negative:
  - a large change: about 75 build days in 25 tasks (plan, "Size and split");
  - many e2e tests that assert today's layout change with it;
  - the tour must be re-pointed;
  - macOS gets an overlay title bar that Windows and Linux do not;
  - the Plain-folder source kind changes the generated schemas.
- Follow-up: DESIGN.md parts 3, 4 and 6; the contrast and motion tests; a WebKit smoke project in e2e; mock-ups for
  the Templates picker, first run and the tour if the owner chooses that (O1).

## Alternatives considered

- **Ship the mock-up's CSS as is.** Rejected: it is test code with its own names, and it breaks the token rule
  (ADR-0053 rule 5).
- **Keep the Moon-filled current tab.** Rejected by the owner's approval of the raised chip; Moon then means "act here".
- **Frameless windows with drawn buttons on Windows and Linux.** Rejected for 0.15.0: drawing window buttons is a new
  feature and a platform risk.
- **Keep approvals as modal dialogs.** Rejected: a modal steals focus from writing, which the owner ruled out.
- **One release for everything.** Possible (O2, option A). The default splits Level 2 layouts into 0.16.0 to keep
  0.15.0 reviewable.

## Spec references

Section 2 (locked decisions: Markdown files stay the source; nothing here changes a file format except the import
header's `system` value), and the UI sections that ADR-0016, ADR-0018 and ADR-0053 implement.

## Owner decisions

Settled 2026-12-09 (the owner: "the rest is go" on the recommendations):


- O1: a theme-only pass in 0.15.0 for the Templates picker, first run and the tour; their redesign follows later from
  the `pnpm proto` mock-ups (PR #107).
- O2: two releases. 0.15.0 is the new frame (plan "Proposed split"); 0.16.0 is the Level 2 layouts and per-workspace
  tabs.
- O3 (2026-12-09, the owner: "yes from your suggestions"): three of the four mock-up-only Settings rows are built in
  0.15.0. "Doze when quiet" (Assistant, on) comes with the doze in plan Task 13, after 30 s (the owner chose 30 s over
  the mock-up's 20 s). "Play a sound" (Notifications, off) and a Daily note switch (This Private Space, on) are plan
  Task 26. "Install updates when you quit" is 0.16.0 work (`docs/backlog.md`): it installs without reopening on three
  systems and only helps once updates download in the background.
  Amendment (0.19.0): on macOS a Dock Quit, logout, restart or shutdown saves but doesn't install; a waiting update
  installs on Thoth's own Quit, as before.
- O4: no Undo under the bell; Undo stays on the toast for 8 s.
- O5: per-workspace tabs are built, in 0.16.0 (plan Task 7).
- O6: which fixes ship early as 0.14.x. Settled: all of them shipped in 0.14.3 (PR #105).
- O7: Browse Private Spaces keeps Alt+Shift+H. ⌘⇧H is the editor's Highlight.
- The dark Moon wash (`--thoth-accent-soft`, `--thoth-moon-soft`) stays 0.31, not the mock-up's 0.28, which falls below
  the 1.5:1 floor (PR #111).
