# 0.17.0: tasks across pages

- **Date:** 2026-12-13
- **Owner's decisions (2026-12-13):** option B as Codex trimmed it: one Tasks view in the sidebar, with due dates, and
  nothing on Home. Agents can read tasks through `thoth tasks` and MCP. Repeating tasks (`🔁`) are shown but ticked
  only in their page. Saved in Thoth memory `thoth/0.17.0-tasks-shape`.
- **Status:** written, builder-checked (three questions: two settled as my calls in §7, one answered by the owner),
  reviewed by Codex (approve after fixes; fixes applied), waiting for the owner's approval.
- **Background:** 0.17.0 scope (memory `thoth/0.17.0-scope`): speed, tasks across pages, Thai word moves and search.
  Research: `.tmp/0170/tasks-research.md` (scratch, not committed). Codex reviewed the options on 2026-12-13.
- **Owner's rule for every 0.17.0 feature:** "solve users' pain points and still have rich features, but not so many
  features that the app feels overwhelming or scares users." One place, sensible defaults, no extra settings.

## 1. Why

People write `- [ ]` checkboxes in meeting notes, daily pages and project pages. Today the only way to find an
open one is to remember which page it is on and open it. In other apps this is the most asked-for task feature:
Obsidian's Tasks plugin, with 4.8 million downloads, exists mainly to do it, and Heptabase, Reflect and Craft each
shipped it as their first task feature. The next biggest need is due dates, so a long list shows what matters
today. People leave task tools because of syntax they must type, query languages, slow vaults and cluttered lists.

Agents need the same thing: "what's still open for project X?" should be one call.

**Success:** someone with tasks spread across pages opens Tasks, sees what is overdue and due today, ticks some off
and sets a date on one, and never types a date by hand or opens a settings screen. The files still read correctly
in Obsidian.

## 2. Goals, non-goals, anti-goals

**Goals**
1. One Tasks view listing every open task in the open Private Space.
2. Due dates: read `📅 YYYY-MM-DD` and `[due:: YYYY-MM-DD]`, and set or change a date with a picker.
3. Groups: Overdue, Today, Upcoming and No date.
4. Tick a task from the list. The tick is written to its file safely.
5. Each row shows its page. A click opens the page at that task.
6. Agents read tasks: CLI `thoth tasks` and MCP `list_tasks`, read-only.

**Non-goals for 0.17.0** (agreed with the owner; the backlog keeps them): quick add, done dates (`✅`), a Done
section, rollover, reminders, repeating tasks, priorities, start or scheduled dates, custom statuses, calendar or
kanban views, saved filters, any task setting, a task section on Home, tasks in workspaces or the web app, and tasks
on the Board.

**Anti-goals** (would count as failure even if it works):
- Rewriting anything on a task line other than the one character or the date the person changed. Obsidian users'
  `🔁 ⏳ 🛫 ⏫ ⏰` markers and their own text must survive exactly.
- A syntax or query language people must learn.
- Opening Tasks or ticking feels slow on a big Space.
- A second place that also shows tasks (Home, a widget). There is one Tasks view.

## 3. Constraints found in the code

- **The parser needs a new pass.** `parsePage` summarises a list as one `taskList` block whenever any item has a
  checkbox (`packages/content/src/parse.ts:291`). In a mixed list it marks plain bullets as unticked tasks, it does
  not list nested tasks on their own, and it gives the list's range, not each task's. Tasks need their own walk of
  the Markdown tree, recording each checkbox's exact position.
- **Ticking must not go through the Blocks editor.** Editing one list item there rewrites the whole list
  (`docs/backlog.md:64`, `packages/editor/src/serialize.ts`). The plain editor's checkbox already makes a
  one-character edit (`packages/app-ui/src/editor/plain/live-preview.ts:143`). Ticking from the list does the same
  to the file.
- **Writes are compare-and-swap.** `vault.writeFileAtomic(path, data, { expectedHash })`
  (`packages/local-store/src/vault.ts:1034`) refuses a write if the file changed. The host keeps a history copy of
  the replaced text (`crates/thoth-host/src/lib.rs:498`). An open page reloads by itself when the file changes and
  it has no unsaved edits (`packages/app-ui/src/editor/page-session.ts`).
- **The index rebuilds when its version changes** (`INDEX_SCHEMA_VERSION`, `packages/local-store/src/schema.ts:7`).
  A tasks table means bumping it once, which costs one full rebuild on first launch of 0.17.0.
- **Offsets are UTF-16** (`SourceRangeSchema`, `packages/content/src/schema.ts:13`), the same as JavaScript strings.
  Edits happen on the decoded text in TypeScript, so no byte maths is needed.
- **The sidebar's top switch** holds Home, Timeline and Board (`apps/desktop/src/features/shell/Sidebar.tsx:123`),
  and tabs have a `kind` (`packages/app-ui/src/tabs/model.ts:22`). Tasks becomes a fourth entry and a new tab kind,
  the way Timeline was added.
- **The Templates folder is already left out** of Timeline and link suggestions (`isTemplatePath`,
  `packages/app-ui/src/templates/folder.ts`). Template tasks are not real tasks, so Tasks leaves them out too.
- **MCP tools are answered by the app** (`apps/desktop/src/features/connected-apps/answer.ts`), checked first by
  the host (`crates/thoth-host/src/mcp/tools.rs:158`), and listed in `crates/thoth-mcp/src/tools.rs`. The CLI
  mirrors the tools (`docs/user/terminal.md`).

## 4. Approaches considered

| | What | Trade-off |
|---|---|---|
| **A. Small** | One list grouped by page, tick, jump. Agents read. About 1 week. | Lightest, but with no dates a long list shows nothing urgent, and the cluttered-list problem stays. |
| **B. Medium, trimmed (picked)** | A plus due dates, a picker, and the four date groups. One sidebar entry, nothing on Home, no "Move to today". About 2 weeks plus a few days. | Dates make the list useful every day. It adds date parsing and careful line edits. |
| **C. Large** | B plus quick add, done dates, a Done section and a Home section. About 3 weeks. | More controls and more text written into files. Most likely to feel like a task app bolted on. |

The owner picked B as Codex trimmed it. Codex's reasons for the trims: a Home section repeats the Tasks view and
crowds Recent and Favorites, and the date picker already does what "Move to today" would.

## 5. Design

### 5.1 What counts as a task

- A list item whose marker is followed by `[ ]` (open) or `[x]` / `[X]` (done), found by walking the Markdown tree,
  so code blocks, front matter and HTML never count. Nested tasks count on their own. A plain bullet in the same list
  does not count.
- Each task records:
  - its page;
  - its line;
  - the offset of the character between the brackets;
  - its text, with the date markers removed for display;
  - its due date, if any;
  - and its heading: the nearest heading above it, shown faintly.
- **Due date:** a due marker in a form Obsidian Tasks reads:
  - emoji mode: `📅`, `📆` or `🗓`, each with or without VS16 (`📅️`), then one space and `YYYY-MM-DD`;
  - Dataview mode: `[due:: YYYY-MM-DD]` or `(due:: YYYY-MM-DD)`.
  - Markers count only in the task's own text: never inside inline code, a link, an HTML tag, a comment or after a
    backslash.
  - A line with two due markers is listed with no date, and its date cannot be edited.
  - A new date is always written in emoji mode, `📅`. Obsidian Tasks set to Dataview mode would not read it; the user
    guide says so. The date must be a real
  calendar date (no 2026-02-30). Anything else on the line is kept as text and shown as it is. (My call, from the
  builder check: reading only `📅` would put these tasks under No date, and picking a date would then add a second
  marker.) A line with a due marker Thoth cannot read (a bad date) shows no "+ date" chip, so a second marker is never
  added.
- **Left out:** pages in the top-level `Templates/` folder, and the Memory folder agents use (memories are not
  tasks). (My call: the Memory folder is kept out the way the Board's Overview keeps it out.)
- Only open tasks are listed. A ticked task leaves the list. It shows as done for a moment, with Undo (5.4).
- **Repeating tasks (owner, 2026-12-13):** a task with `🔁`, `[repeat:: ]` or `(repeat:: )` is listed with a small "repeats" tag, but its checkbox
  does not tick from the list: it says "Repeating tasks are ticked in their page" and opens the page at that line.
  In Obsidian, ticking a repeating task writes the next one; Thoth does not do that in 0.17.0, so a tick from the
  list would end the repeat without anyone noticing. Its date can still be changed from the list.

### 5.2 The index

- A new `tasks` table in the local index:
  - columns: page id, order, line, check offset, done, text, due date and heading;
  - an index on (done, due date).
- Rows are written in the same pass that writes a page's blocks (`vault.ts` `upsertPage`). Their whole life follows
  the other per-page tables: `deletePageRows`, `reassignPageId`, the manual rebuild and reconcile recovery
  (`packages/local-store/src/vault.ts:623`). Moves and deletes inside Thoth and outside it are tested, and so is a
  tick that leaves the file the same size.
- Each row also keeps the file hash it was read from (5.4).
- **Exclusions run in the query, before counting and limits:** the top-level `Templates/` folder, and the Memory
  folder the host has on record for that Space (the same setting the Board's Overview uses). A Space with no Memory
  folder on record excludes nothing more.
- `INDEX_SCHEMA_VERSION` goes up by one.
- **Reading:**
  - `vault.listTasks({ open: true, limit })` returns the rows with page paths and titles, sorted by due date and then
    page.
  - The Tasks view and the agents both use it.
- **Filtering, grouping by date and "Show more" all happen in SQL;** the view never loads every row.
- **Speed budget,** measured on a 10,000-page Space. The existing bench (`tests/e2e/space-bench.e2e.ts`) has no tasks,
  so it gains a variant with realistic task density (about 1 in 5 pages with 1 to 10 tasks). First paint is measured
  cold and warm, and the time to commit to disk separately from the time until the list catches up:
  - the rebuild on first launch gets slower by no more than 10 %;
  - Tasks opens in under 150 ms;
  - one tick reaches the file in under 100 ms.

### 5.3 The Tasks view

A text sketch, at full width:

```
 Tasks                                            12 open
 ─────────────────────────────────────────────────────────
 Overdue · 2
 ☐ Send the invoice to Mali              📅 Dec 10   Clients / Mali
 ☐ Renew the domain                      📅 Dec 12   Admin
 Today · 3
 ☐ Call the bank                         📅 Today    Daily / 2026-12-13
 ...
 Upcoming · 4
 ☐ Draft the 0.17.0 post                 📅 Dec 18   Projects / Thoth › Launch
 No date · 3
 ☐ Read the PGlite docs                  + date      Projects / Thoth
```

- **Where:** a fourth entry in the sidebar's top switch (Home, Timeline, Board, Tasks), with a check-circle icon.
  It opens in a tab like Timeline (`{ kind: "tasks" }`). There is also a command in the command palette. (My call:
  no keyboard shortcut in 0.17.0.)
- **Groups:**
  - Overdue (red-brown text, not a badge), Today, Upcoming and No date, each with its count.
  - An empty group is hidden.
  - Inside a group, tasks are sorted by date and then by page path and line.
- **Each row:**
  - the checkbox;
  - the task text, with links shown as plain text;
  - the date chip;
  - and the page, as "folder / title", with the heading after a › when there is one.
  - Thai text wraps at word boundaries and is never cut mid-word. A long text wraps to two lines and ends with an
    ellipsis after that.
- **Click the text or the page** to open the page with the cursor on that task's line. Cmd/Ctrl-click opens a new
  tab, as everywhere else.
- **Date chip:** click it, or press D on a focused row, to open the picker. The picker shows:
  - Today, Tomorrow, Next week, a month calendar and Remove date.
  - A task with no date shows a quiet "+ date" chip that appears on hover and on focus.
- **The day changes at local midnight** and the groups move over by themselves.
- **Empty states:**
  - No tasks at all: "No open tasks. Type `- [ ]` in any page to add one." (My call.)
  - All done: "All done."
- **Keyboard:** Tab reaches the list, then:
  - Up/Down move between rows;
  - Space ticks the row;
  - Enter opens the page;
  - D opens the date picker.
  - Each group is a labelled list, so a screen reader hears "Overdue, 2 tasks".
  - Space and D act only when a row has focus, never in the filter box, during IME input or inside the picker.
  - The checkbox and date chip are real, labelled controls. A tick and a date change are announced.
  - When a ticked row leaves, focus moves to the next row. When the picker closes, focus returns to its chip.
  - A filter with no matches says "No tasks match" (different from the empty states). Matching works on Thai
    substrings.
- **Amount shown:** groups show up to 200 rows each, with "Show more" after that. (My call: keeps a 10k-page Space
  fast.)
- **Filter:**
  - A single text box at the top filters by words in the task or page title.
  - There is no query syntax and no saved filters. (My call: one box, the same as the Board's filter search.
    Remove it if the owner wants zero controls.)
- **Look:**
  - Papyrus Black tokens (ADR-0053);
  - the date chip in Moon orange only for Today;
  - Overdue in the existing danger text tone;
  - motion only on the tick (a short strike-through, then the row leaves), turned off for reduced motion.

### 5.4 Ticking and dates: writing to the file

Ticking and date changes use one helper, `editTaskLine(vault, task, change)`. It acts only on the exact version of
the file the list was built from. If anything changed, it writes nothing and refreshes the list. (Codex review: a
"unique matching line" rule can tick the wrong one of two identical tasks after the first is deleted, and a stale date
picker could overwrite a newer date.)

1. **Bind to the indexed version.** Each task row carries the file hash it was indexed from and the exact UTF-16 source
   span of its check character and of its due marker (full-file offsets, front matter included).
   - Read the file with `decodeText` (BOM-preserving; a file that is not valid UTF-8 is refused, as it is for the
     editor).
   - If its hash is not the row's hash, nothing is written. The list refreshes and the row says "This task changed. The
     list is up to date now." The person acts again on the fresh row.
   - There is no "find the moved line" step.
2. **Make the change by splicing the recorded span:**
   - **Tick:** replace the one character between the brackets (` ` → `x`).
   - **Set a date where there is none:** insert ` 📅 YYYY-MM-DD` in Obsidian Tasks' order. That is after any
     priority, repeat, created, start and scheduled markers, and before any cancelled date (`❌`), done date (`✅`) and
     a trailing `^block-id` ([TaskLayoutOptions.ts](https://github.com/obsidian-tasks-group/obsidian-tasks/blob/main/src/Layout/TaskLayoutOptions.ts)).
     If none of those are on the line, it goes at the end. Existing spacing is kept.
   - **Change a date:** replace only the ten date characters of the marker the row was read from, in its own form.
   - **Remove a date:** delete that marker and the one space before it.
   - Write the result with `encodeText`. Every character outside the span stays exactly as it was: the line ending,
     the BOM, other markers and the person's text.
3. **Write** with `writeFileAtomic(path, bytes, { expectedHash: rowHash })`. A conflict is treated like step 1's
   mismatch: refresh, write nothing. There are no automatic retries.
4. **Run inside the page session.** The edit goes through a new session-pool operation
   (`packages/app-ui/src/editor/session-pool.ts`), not a check made beforehand. The operation:
   - queues behind any save already running;
   - checks the live editor buffer for unsaved edits at that moment. If there are any, nothing is written: the row says
     "Save the open page first" and offers to open it;
   - after the write, loads the new version into clean editors in this window;
   - bumps the desktop revision. The file watcher skips the echo of Thoth's own writes
     (`apps/desktop/src/app/VaultHost.tsx`), so the list would not refresh by itself.
5. **Other windows.** Each window has its own sessions (ADR-0019). A window with a clean editor on that page reloads it
   when its watcher sees the change. A window with unsaved edits opens the existing conflict dialog as soon as it sees
   the change, before its next save. Nothing is lost either way. (My call: asking every window first needs new messaging
   between windows. That's not worth it for 0.17.0.)
6. **What is guaranteed.** Thoth never writes over a version it has not read, because every write is compare-and-swap.
   One gap is left: an outside editor saving in the few milliseconds between the host's last read and its rename
   (`crates/thoth-host/src/lib.rs:498`). It is the same gap every Thoth save has today, so ticking adds no new risk.
   Page history keeps the replaced bytes on a best-effort basis. Closing the gap is out of scope for tasks.

**Undo:** a toast "Ticked “Call the bank”" with Undo for 5 seconds. Undo is bound to the hash and span written by the
tick. If the file changed since, Undo says "This task changed since" and does nothing. Page history keeps the version
from before.

**Date edits are turned off** (the chip is shown but cannot be clicked, and D does nothing) when a line has two due
markers, a malformed one, or a recurrence (`🔁` or `[repeat:: ]` / `(repeat:: )`; the tick is refused for these too,
see 5.1).

Owner 2026-12-16: 5.1 wins over 5.4 for repeating-task dates. A repeating task's date can be changed from the list;
only its tick is refused. The Thai word for "tasks" is งาน.

Tests for the helper are a release criterion. They check every byte outside the edit is unchanged, and they cover:
- mixed lists and nested tasks;
- CRLF, mixed line endings, no final newline, and a BOM;
- Thai text with combining marks, and emoji before the span;
- tasks inside code blocks, HTML, comments and front matter (never touched);
- tasks in blockquotes and callouts (counted: both are ordinary Markdown in Obsidian);
- each due-date form, with and without VS16 (`📅` or `📅️`), changed in its own form;
- insertion order around `⏳`, `🔁`, `✅` and `^block-id`;
- two identical tasks where the first is deleted (the survivor is never ticked);
- a date changed elsewhere while the picker was open;
- a stale Undo;
- an outside write between the list's index and the tick;
- a page open with unsaved edits in this window, and one in another window;
- repeating tasks in both syntaxes.

### 5.5 Agents: `thoth tasks` and `list_tasks`

- **MCP `list_tasks`,** read-only, in the read group (ADR-0021 rule 3).
  - Arguments:
    - `space` (optional, like the other tools);
    - `due`, one of `overdue`, `today`, `upcoming`, `none` or `all` (default `all`);
    - `folder` (optional prefix);
    - `limit` (default 100, maximum 500).
  - `folder` uses the host's existing folder check and matches whole path segments. `limit` follows the other tools:
    a positive number, cut to 500.
  - Answer: `{ tasks: [{ space, text, due, repeats, page: { id, path, title }, line, heading }], total, truncated }`.
  - Order: overdue first, then by due date, then undated; within a date by Space name, path and line. `total` counts
    every match across all shared Spaces before the limit.
  - Only the shared Private Spaces are read, as for every tool.
  - Built like the other read tools: typed IPC, host aggregation across Spaces, the MCP schema in
    `crates/thoth-mcp/src/tools.rs`, and the CLI's own argument parsing and printing in `crates/thoth-mcp/src/cli.rs`.
- **CLI `thoth tasks [--due overdue|today|upcoming|none] [--folder F] [--limit N] [--json] [--space S]`.**
  - It prints one line per task: `☐ text  📅 date  path:line`.
  - Like the other read commands, it needs Thoth open.
- **Ticking or adding a task by an agent** goes through the existing reviewed proposals (`propose_edit_page` with an
  exact replacement, or `propose_append`). There is no new write tool. The tool description and the skill tell agents
  how: `read_page` in the returned Space, pass its `version` as `expected`, give a replacement that is unique on the
  page (the whole task line), skip repeating tasks, and tell the person the change waits for their review.
- The `thoth` skill shipped to agents (`apps/desktop/src/features/connected-apps/thoth-skills`) gains one line about
  `list_tasks`.

### 5.6 Strings, docs, tests

- **Strings:**
  - New English and Thai strings go in the app's string files.
  - Thai lines are marked `// REVIEW` until a native read.
  - Use "งาน" or "สิ่งที่ต้องทำ" for "tasks"; Codex or the owner picks one before release.
- **Docs:**
  - `docs/user/tasks.md` and `.th.md` (short: what counts, dates, ticking, agents);
  - the CLI table in `terminal.md` and `.th.md`;
  - a new ADR, the next number after ADR-0065, for the tasks index, the line-edit rules and `list_tasks`.
- **Tests:**
  - content parser tests for 5.1;
  - vault tests for the table and `listTasks`;
  - helper tests for 5.4;
  - a component test for the view's groups, keyboard and empty states;
  - one e2e: tick a task, check the file, Undo;
  - host and CLI tests for `list_tasks` arguments;
  - and the 10k bench in 5.2.

## 6. Left to the builder

- Exact component structure, and whether the date picker is a new `ui/` component or built from the existing
  popover and `Select` parts.
- How the tasks walk is shared with `parsePage`: in the same tree walk, or a second one on the same tree.
- Exact strings in English (plain, short; the owner's style), the icon choice and spacing.
- Whether "Show more" is per group or one for the whole view.
- How a page opens at a line: tabs only carry `{ kind: "page"; path }` today (`packages/app-ui/src/tabs/model.ts:22`),
  so opening at a task's line is new work (a one-time "reveal line" request beside the tab, like
  `history/request.ts`, is one way).

## 7. Calls I made (for the owner to check)

1. The Memory folder is left out of Tasks, like Templates.
2. No keyboard shortcut for Tasks in 0.17.0, only the sidebar and the command palette.
3. One filter box at the top. It can be removed if you want no controls at all.
4. A page open with unsaved edits blocks ticking that page's tasks from the list, rather than merging.
5. Up to 200 rows per group, then "Show more".
6. A new `📅` date goes where Obsidian Tasks puts it: after the scheduled date, before the done and cancelled dates
   and a `^block-id` (changed after the Codex review).
7. Due dates follow Obsidian Tasks' grammar (both modes, with ambiguity rules); new dates are written in emoji mode
   (changed after the Codex review).
8. The unsaved-edits check covers the Tasks view's own window. Other windows show the existing conflict dialog when
   they see the change. Ticking adds no new risk beyond the gap every save already has (5.4 step 6).

Codex reviewed the doc on 2026-12-13 ("approve after fixes"). Its three high findings are fixed in 5.4: the edit is
bound to the indexed hash and span, it runs inside the page session, and the write guarantee is stated plainly. Its
medium findings are fixed in 5.1, 5.2 and 5.5, and its low findings in 5.3. It kept calls 1 to 5 and 8 as they were.
