# ADR-0068: Tasks across pages: a tasks index, hash-bound line edits inside the page session, and `list_tasks`

- **Status:** Proposed. The owner approved the feature and its calls on 2026-12-13 (repeating tasks are not ticked from
  the list) and 2026-12-16 (a repeating task's date can be changed from the list; the Thai word is งาน); the rest are
  the design's calls (`docs/superpowers/specs/2026-12-13-tasks-across-pages-design.md`).
- **Date:** 2026-12-16
- **Deciders:** project owner (the feature, repeating tasks, งาน); the details are this ADR's.

## Context

People keep tasks as Markdown checkboxes spread over daily notes and project pages, and had no place to see them
together. Obsidian users already write due dates in Obsidian Tasks' forms. A list built by reading every file on open
would be slow on a 10,000-page Space, and writing a tick back to a file must never touch anything but that line, nor
write over a version Thoth has not read, nor fight an editor that has the page open.

## Decision

1. **A tasks index.** `parseTasks` (`packages/content/src/tasks.ts`) walks the Markdown tree, so code blocks, front
   matter and HTML never count. Each list item with `[ ]`, `[x]` or `[X]` records its line, the UTF-16 offset of the
   check character in the full source (BOM included), its display text, due date, whether the date is fixed (two
   markers or one Thoth cannot read), whether it repeats, and the nearest heading. Rows go in a `tasks` table of the
   local index (schema version 6), written in the same pass as the page's other rows, and indexed on `(done, due)`.
   The row's file hash is the page's `content_hash`, joined, not a column of its own.
2. **Queries do the work.** `Vault.listTasks` and `Vault.taskCounts` filter (due group, folder, words), exclude the
   top-level `Templates` folder and the Memory folder recorded for the Space (no fallback), sort and page in SQL.
   The view never loads every row.
3. **Due dates.** Read in Obsidian Tasks' emoji forms (`📅`, `📆`, `🗓`, with or without VS16) and Dataview forms
   (`[due:: ]`, `(due:: )`), only in the task's own text and only as a real calendar date. A new date is always
   written as `📅 YYYY-MM-DD`, in Obsidian Tasks' marker order. A fixed date turns "+ date" off, so a second marker is
   never added.
4. **Line edits are bound to the indexed version.** `editTaskLine` reads the file, refuses unless its hash is the
   row's, splices only the recorded span (the check character, or the ten date characters, or one inserted or removed
   marker), and writes with `writeFileAtomic(..., { expectedHash })`. Any mismatch writes nothing and refreshes the
   list. There is no "find the moved line" step and no automatic retry. Undo is the same edit, bound to the hash the
   tick wrote.
5. **Inside the page session.** The edit runs through `editPageOnDisk` (`SessionPool.editOnDisk`): it queues behind a
   running save, refuses ("unsaved") when the open editor has local edits or a conflict, and loads the new version into
   clean editors in this window. While it writes, the session is marked `writing`: every editor of the page, a pane
   that joins and a new one from a mode switch included, stays read-only, and typing that still arrives becomes a
   conflict rather than being loaded over. Other windows see the change through their watchers, as for any outside
   edit.
5a. **Opening a task.** Blocks finds the task by its place among the page's checkboxes; when it cannot (the page
   changed, or Blocks does not hold them all as task items), the page opens in Plain with the caret at the exact
   offset.
6. **Repeating tasks.** A task with `🔁`, `[repeat:: ]` or `(repeat:: )` is listed with a tag; its tick is refused and
   opens the page at the line, because Thoth does not write the next repeat. Its date can be changed from the list.
7. **Agents.** `list_tasks` (MCP, read-only) and `thoth tasks` ask each shared Space's window through the host relay,
   with the Memory folder the host has on record, and the host merges them dated first by (due, space, path, line).
   To tick or add a task an agent proposes an edit of the page, which the person reviews.

## Consequences

- Opening Tasks costs a few indexed SQL queries, not a read of every file: about 100 ms cold and 135 ms warm on the
  10,000-page bench. First indexing reads each page's Markdown tree once for its blocks and its tasks, and is about 6 %
  slower there.
- A tick changes one byte of the file and nothing else; every write is compare-and-swap, so a stale list can only
  fail, never overwrite.
- The gap every Thoth save has (an outside save between the host's last read and its rename) is not closed here.
- Obsidian Tasks set to Dataview mode does not read dates Thoth adds; the user guide says so.
- A heading equal to the page title is not shown; `exclude` matches a top-level Memory folder only.

## Alternatives considered

- **Scan files when the view opens.** Simple, but too slow on large Spaces and repeated on every open.
- **Find the task's line by its text at write time.** Two identical tasks could tick the wrong one after the first is
  deleted, and a stale picker could overwrite a newer date. Rejected for the hash-bound splice.
- **Write through the open editor.** Ties ticking to an open page and to one editor kind; the session operation covers
  open and closed pages alike.
- **Tick repeating tasks and write the next repeat.** Left for later (`docs/backlog.md`, "Tasks, later").

## Open questions

- None for 0.18.0. Later ideas (quick add, done dates, reminders, priorities, other views) are in the backlog.
