# Tasks

**Tasks** (in the sidebar's Views, or "Open Tasks" in the command palette) lists the open checkboxes from every page
of your Private Space in one place, grouped as Overdue, Today, Upcoming and No date. The list is read from the
index, so it opens quickly on large Spaces, and it follows edits made in Thoth or in another app.

## What counts as a task

- A list item that starts with `[ ]` (open) or `[x]` (done): `- [ ] Call the bank`. Nested tasks count on their own.
  A plain bullet does not.
- Checkboxes inside code blocks, front matter or HTML never count. Neither does a task with no text.
- Pages in the top-level `Templates` folder and in the Memory folder agents use are left out.
- Only open tasks are listed. Each row shows its page, and the heading above it when that differs from the title.

## Dates

Thoth reads the due dates Obsidian Tasks writes:

- `📅 2026-12-16` (also `📆` or `🗓`);
- `[due:: 2026-12-16]` or `(due:: 2026-12-16)`.

The date must be a real day. Choose a row's date chip, or "+ date", or press D on the row, to set, change or remove
its date. Thoth always writes a new date as `📅 YYYY-MM-DD`. **Obsidian Tasks set to Dataview mode won't read a date
Thoth adds**; switch it to emoji mode, or edit those dates in the page. A line with a date Thoth cannot read, or with
two dates, keeps "+ date" turned off, so a second date is never added.

## Ticking

Tick a row's checkbox, or press Space on the row. Thoth changes only that one character in the file, and only if the
page has not changed since the list was read; otherwise it says the task changed and reads the page again. A page
open with unsaved edits is left alone: Thoth asks you to tick it in the page. **Undo** in the message after a tick
puts the box back.

Arrow keys move between rows, Enter opens the page at the task's line, and the filter box narrows the list by words
in the task or the page title.

## Repeating tasks

A task with `🔁`, `[repeat:: ]` or `(repeat:: )` shows a "repeats" tag. It does not tick from the list: in Obsidian,
ticking a repeating task writes the next one, and Thoth doesn't, so a tick from the list would end the repeat. Thoth
opens the page at that line instead. Its date can still be changed from the list.

## Agents and the terminal

Connected agents can read the open tasks with the `list_tasks` tool, and scripts with `thoth tasks` (see
[terminal.md](terminal.md)). Both are read-only: an agent ticks or adds a task by proposing an edit of the page,
which you review.
