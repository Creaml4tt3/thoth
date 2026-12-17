# Tasks across pages Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One Tasks view in the desktop sidebar lists every open `- [ ]` task of the open Private Space, grouped by due date. A tick or a date change writes one exact span of the file. Agents read the same list through MCP `list_tasks` and `thoth tasks`.

**Architecture:**
- **Parser:** a new parser pass (`parseTasks`, in `@thoth/content`) records each checkbox's exact UTF-16 offset, its due marker and where a new date goes.
- **Index:** the vault indexes the tasks in a new `tasks` table, written in the same pass as a page's other rows, and answers `listTasks`/`taskCounts` in SQL.
- **Edits:** one helper, `editTaskLine`, splices a single span. It writes compare-and-swap on the hash the row was indexed from, and runs inside the page's session when the page is open in this window.
- **UI:** the view is a desktop tab (`{ kind: "tasks" }`), wired like Timeline.
- **Agents:** they reach the same query through the host's usual read-tool path.

**Tech Stack:** TypeScript (React 19, Vitest, jsdom, Playwright e2e), mdast (`mdast-util-from-markdown` + GFM, already used by `parse.ts`), SQLite (the existing index), Rust (thoth-host MCP and the thoth-mcp CLI).

**Spec:** `docs/superpowers/specs/2026-12-13-tasks-across-pages-design.md` (approved; written for 0.17.0, now shipping in **0.18.0**: the Board Sky took 0.17.0 on 2026-12-16).

## Global Constraints

- **Release:** 0.18.0. The spec's "0.17.0" means this release. No new dependency.
- **Platform:** desktop and Private Spaces only. Not on the web app, not in workspaces, not on the Board, not on Home.
- **Offsets:** UTF-16, into the full file source, front matter and BOM included (`SourceRangeSchema`). Edits are made on `decodeText(bytes).text` and written back with `encodeText`.
- **Bytes outside the edit:** every character outside the edited span stays byte-for-byte, including the line endings, the BOM and the `🔁 ⏳ 🛫 ⏫ ⏰ ✅ ❌ ^id` markers.
- **Writes:**
  - Use `vault.writeFileAtomic(path, bytes, { expectedHash: <indexed hash> })`. A mismatch or a conflict writes nothing, refreshes the list, and makes no retry.
  - A non-UTF-8 file is never written.
- **Due-date forms read:**
  - `📅`, `📆` or `🗓`, each with or without VS16 (`️`), then one space and `YYYY-MM-DD`.
  - `[due:: YYYY-MM-DD]` and `(due:: YYYY-MM-DD)`.
  - The date must be a real calendar date.
- **Due-date form written:** `📅 YYYY-MM-DD` only. Changing a date replaces only the 10 date characters, in the marker's own form.
- **Repeating tasks:** `🔁`, `[repeat:: …]` or `(repeat:: …)`. They are listed with a "repeats" tag and never ticked from the list.
- **Left out:**
  - the top-level `Templates/` folder, matched as `isTemplatePath` does (`collisionKey`);
  - the memory folder the host has on record for the Space; with nothing on record, nothing more is left out.
  - Exclusions run in SQL, before counting and limits.
- **Groups and amount:** only open tasks are listed. Groups are Overdue, Today, Upcoming and No date, with up to 200 rows each, then "Show more" (per group).
- **Speed (10,000 pages, about 1 in 5 with 1–10 tasks):**
  - the first-launch rebuild gets ≤ 10 % slower;
  - Tasks opens in < 150 ms;
  - a tick reaches the file in < 100 ms.
- **Strings:** English and Thai, with Thai lines marked `// REVIEW`. The Thai word for "tasks" is "งาน" (owner, 2026-12-16), so the Thai `tasks.title` line carries no `// REVIEW`.
- **Look:** Papyrus Black tokens (ADR-0053).
  - Moon orange only on the Today date chip.
  - Overdue uses the existing danger text tone, not a badge.
  - The only motion is on a tick, and it is off under reduced motion.
- **MCP `list_tasks`:** read-only, in the read group. Arguments are `space`, `due` (`overdue|today|upcoming|none|all`, default `all`), `folder` and `limit` (default 100, max 500).
- **Commits:** `git commit -s`, message ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Never run prettier on repo files. Never commit `docs/business/` or `single-loop/`.
- **Tests:**
  - Vitest from the repo root: `./node_modules/.bin/vitest run <paths>`.
  - Rust: `cargo test -p thoth-host` and `cargo test -p thoth-mcp`.
  - Typecheck: `pnpm -s typecheck`.
  - e2e: `CI=true pnpm e2e tests/e2e/<file>.e2e.ts --retries=0`.

## Review Focus

These are inputs the spec implies but its test list does not name. Each line has a test in the task that owns the code.

1. **A page moved, renamed or deleted between the list and the tick.** The tick says "This task changed…" and refreshes, with no throw and no write (Task 3).
2. **A task in a page that is not valid UTF-8.** It is listed. Ticking it writes nothing and says Thoth can't edit the page (Task 3).
3. **Midnight while the view is open.** Today's task moves to Overdue, and tomorrow's moves to Today, without a reload (Task 6).
4. **A folder named with `%`, `_` or a different letter case** (agents' `folder`, and the memory folder). Matching is by whole path segment, never as a LIKE pattern (Task 2, Task 8).
5. **A task with no text** (`- [ ]` alone, or only a date marker). It is not listed: there would be nothing to read or tick (Task 1).

---

### Task 1: The tasks parser

**Files:**
- Create: `packages/content/src/tasks.ts`
- Modify: `packages/content/src/index.ts` (export it)
- Test: `packages/content/test/tasks.test.ts`

**Interfaces:**
- Consumes: `parseFrontmatter`, `parseMarkdownTree` (`parse.ts`), `LineIndex` (`lines.ts`).
- Produces:

```ts
export interface ParsedTask {
  line: number;            // 1-based line of the check character
  check: number;           // full-source UTF-16 offset of the character between the brackets
  done: boolean;
  text: string;            // for display: due markers removed, [[t|l]] → l, [[t]] → t, [l](u) → l, spaces collapsed, trimmed
  due: string | null;      // YYYY-MM-DD when the line has exactly one readable due marker
  dueMarker: { start: number; end: number; date: number } | null; // the marker [start,end) and its 10 date chars at `date`; set only when due !== null
  dueFixed: boolean;       // two due markers, or one Thoth cannot read: no date shown, and the date cannot be set
  repeats: boolean;
  dateAt: number;          // full-source offset where " 📅 YYYY-MM-DD" goes when there is no date
  heading: string | null;  // text of the nearest heading above
}
export function parseTasks(source: string): ParsedTask[];
```

- [ ] **Step 1: Write the failing tests.** One `describe("parseTasks")` with these cases. Each asserts on exact values; `at(s, sub)` is a test helper returning `s.indexOf(sub)`:
  - **A mixed list** `"- a\n- [ ] b\n  - [x] c\n- d\n"`. It gives 2 tasks: `{ text: "b", done: false, line: 2, check: at(src, "[ ]") + 1 }` and `{ text: "c", done: true, line: 3 }`. The plain bullets are not tasks.
  - **Ordered and `*`/`+` markers:** `"1. [ ] one\n* [X] two\n+ [ ] three\n"` gives 3 tasks, `done` `[false, true, false]`.
  - **Never counted:** a task inside a fenced code block, an indented code block, an HTML block (`<div>\n- [ ] x\n</div>`), an HTML comment (`<!--\n- [ ] x\n-->`) or front matter (`---\nt: "- [ ] x"\n---\n`). Each gives `[]`. In the front-matter file, a real task after `---` has `check` counted from the file's start.
  - **Counted:** a task in a blockquote (`> - [ ] q`) and in a callout (`> [!note]\n> - [ ] c`). `check` points at the space between the brackets.
  - **Due forms:** `📅 2026-12-20`, `📅️ 2026-12-20` (VS16), `📆 …`, `🗓 …`, `[due:: 2026-12-20]` and `(due:: 2026-12-20)` each give `due: "2026-12-20"`, and `src.slice(dueMarker.date, dueMarker.date + 10) === "2026-12-20"`. `text` has no marker left.
  - **Not markers:** a marker inside `` `📅 2026-12-20` ``, inside `[x](📅 2026-12-20)`, inside `[[📅 2026-12-20]]`, after `\`, or between `%%` and `%%` gives `due: null, dueFixed: false`.
  - **Two markers** (`📅 2026-12-20 [due:: 2026-12-21]`) give `due: null, dueFixed: true`. **A bad date** (`📅 2026-02-30`, `📅 2026-13-01`) gives `due: null, dueFixed: true`.
  - **Repeats:** `🔁 every week`, `[repeat:: every week]` and `(repeat:: every week)` give `repeats: true`.
  - **`dateAt`:**
    - end of the line's content (before trailing spaces and before `\r\n`) when the line has no `❌`, `✅` or trailing `^id`;
    - otherwise the offset of the first of `❌ `, `✅ ` or ` ^block-id` (the start of `^` minus the space before it).
    - Example: `"- [ ] Do ⏳ 2026-12-01 ✅ 2026-12-02 ^ab12\n"` gives `src.slice(dateAt).startsWith("✅")`.
  - **Text cleanup:** `"- [ ] Call [[People/Mali|Mali]] about [the plan](Plan.md) 📅 2026-12-20"` gives `text: "Call Mali about the plan"`.
  - **Headings:** `"# A\n- [ ] x\n## B\n- [ ] y\n"` gives headings `["A", "B"]`. A task before any heading gets `null`.
  - **Encodings:**
    - CRLF, mixed endings and no final newline: `check` and `line` are right for each.
    - With a BOM (`"﻿- [ ] x"`), `check === 3`.
    - Thai with combining marks and an emoji before the box (`"- [ ] ก่อนนี้ 🚀 ส่งงาน 📅 2026-12-20"`): `src[check] === " "`, and `text` keeps the Thai exactly.
  - **Review Focus 5:** `"- [ ]\n- [ ] 📅 2026-12-20\n- [ ]   \n"` gives `[]`.
- [ ] **Step 2: Run, expect FAIL.** `./node_modules/.bin/vitest run packages/content/test/tasks.test.ts` fails with "parseTasks is not exported".
- [ ] **Step 3: Implement `parseTasks`.**
  - **Fast path:** return `[]` when `/^[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\]/m` does not match the source. Most pages have no tasks, so the rebuild budget holds.
  - **Walk:** otherwise parse the body (`parseFrontmatter(source).split.bodyOffset` gives the base) with `parseMarkdownTree`, in document order.
    - Keep the last `heading` seen.
    - For each `listItem` whose `checked` is a boolean, find the box with the sticky regex `/(?:[-*+]|\d{1,9}[.)])[ \t]{1,4}\[([ xX])\]/y` at the item's start offset.
  - **Due and repeat markers** count only inside `text` nodes of the item's first paragraph, on the check's line:
    - skip `link`, `linkReference`, `image`, `inlineCode` and `html` subtrees;
    - skip `[[…]]` spans and `%%…%%` spans on the line;
    - skip a marker preceded by `\`.
  - **Dates:** check them with `Date.UTC` and compare back, so 02-30 is refused.
- [ ] **Step 4: Run, expect PASS.** Run the same command.
- [ ] **Step 5: Commit.**

```bash
git add packages/content/src/tasks.ts packages/content/src/index.ts packages/content/test/tasks.test.ts
git commit -s -m "feat(content): parseTasks finds each checkbox, its due marker and where a date goes"
```

### Task 2: The tasks index and `listTasks`

**Files:**
- Modify:
  - `packages/local-store/src/schema.ts` (`INDEX_SCHEMA_VERSION` 5 → 6, plus the `tasks` DDL);
  - `packages/local-store/src/vault.ts` (`ParsedPage.tasks`, `reconcileFiles` line ~575, `upsertPage`, `deletePageRows`, `reassignPageId`, new reads).
- Test:
  - Create `packages/local-store/test/tasks-index.test.ts`.
  - Update `packages/local-store/test/save-cost.test.ts` if it counts statements.

**Interfaces:**
- Consumes: `parseTasks` and `ParsedTask` (Task 1).
- Produces (exported from `@thoth/local-store`):

```ts
export type TaskDue = "overdue" | "today" | "upcoming" | "none" | "all";
export interface TaskQuery {
  today: string;                  // local YYYY-MM-DD, the caller's
  due?: TaskDue;                  // default "all"
  folder?: string;                // only under this folder (whole segments, case as written)
  words?: string;                 // every whitespace-separated word in the task text or the page title
  exclude?: readonly string[];    // folders left out, matched by collisionKey (Templates, the memory folder)
  limit: number;
  offset?: number;
}
export interface TaskRow {
  pageId: string; path: string; title: string; hash: string; // hash: pages.content_hash, what the row was read from
  line: number; check: number; text: string; due: string | null; dueFixed: boolean; repeats: boolean; heading: string | null;
}
Vault.listTasks(query: TaskQuery): Promise<{ rows: TaskRow[]; total: number }>; // open tasks only; total counts before limit/offset
Vault.taskCounts(query: Omit<TaskQuery, "due" | "limit" | "offset">): Promise<{ overdue: number; today: number; upcoming: number; none: number }>;
```

- **DDL:** `tasks(page_id TEXT NOT NULL, ord INTEGER NOT NULL, line INTEGER NOT NULL, check_at INTEGER NOT NULL, done INTEGER NOT NULL, text TEXT NOT NULL, due TEXT, due_fixed INTEGER NOT NULL, repeats INTEGER NOT NULL, heading TEXT, PRIMARY KEY (page_id, ord))`, plus `CREATE INDEX IF NOT EXISTS tasks_done_due ON tasks(done, due)`.
- **Order:** `due IS NULL, due, path, line`.
- **Groups in SQL:** `overdue` is `due < today`, `today` is `due = today`, `upcoming` is `due > today`, `none` is `due IS NULL`.

- [ ] **Step 1: Write the failing tests** (a real node vault, as in `vault.test.ts`):
  - **Listing:** "indexes each task with its page, line, check offset and due date". Three pages with tasks give `listTasks({ today: "2026-12-16", limit: 50 })`, with rows in the order above, `hash === (await vault.readPage(path)).hash`, and `total` right.
  - **Groups:** "groups by date in SQL". `due: "overdue" | "today" | "upcoming" | "none"` each return only their rows, and `taskCounts` matches the four lengths. A `dueFixed` task counts as `none`.
  - **Done:** "only open tasks are listed". A `[x]` task is never returned.
  - **Moves and deletes in Thoth:** "follows moves and deletes made in Thoth". After `vault.move(…)` the rows carry the new path. After `deleteFileAtomic` they are gone.
  - **Changes outside Thoth:** "follows changes made outside Thoth". Edit a file with `writeFile`, rename it and remove another, then `reconcile()`; the rows match the files.
  - **Rebuild and reassign:** "survives a rebuild and a duplicate-id reassignment". After `rebuildIndex()` the rows are the same. Two files with the same `thoth_id` keep their tasks under the right page id after the owner changes.
  - **Same size:** "a tick that leaves the file the same size is indexed". Write `- [x]` over `- [ ]` with `writeFileAtomic`, and the row is gone from the open list. If this passes before any change, keep it as a guard. If it fails, treat paths in `only` as changed in `reconcileFiles` (skip the size/mtime shortcut for them).
  - **Exclusions:** "exclusions run before counts and limits". Tasks in `Templates/`, `templates/` and `Memory/` are left out with `exclude: ["Templates", "Memory"]`, and `total` and `taskCounts` don't count them.
  - **Folder filter (Review Focus 4):** `folder: "a_b"` does not match `aXb/…`, and `folder: "Proj"` does not match `Projects/…`. `exclude: ["100%"]` leaves out only `100%/…`.
  - **Words:** "words match the task text or the page title, Thai substrings included". `words: "ส่ง"` finds `ส่งงาน`, and `words: "bank call"` needs both words.
  - **Version bump:** opening a version-5 index rebuilds it and fills `tasks`.
- [ ] **Step 2: Run, expect FAIL.** `./node_modules/.bin/vitest run packages/local-store/test/tasks-index.test.ts` fails with "vault.listTasks is not a function".
- [ ] **Step 3: Implement.**
  - **Parse:** `reconcileFiles` adds `tasks: parseTasks(text)` next to `parsePage` (decode once).
  - **Write:** `upsertPage` inserts the rows with `insertRows`.
  - **Delete and reassign:** `deletePageRows` and `reassignPageId` include `"tasks"`.
  - **Query:** exclusions and `folder` use `substr(col, 1, length(?)) <> ?` (or `= ?`) on `path_key` (with `collisionKey(folder) + "/"`) or on `path` (with `folder + "/"`). Never use LIKE.
  - **Words:** `instr(lower(t.text), ?) > 0 OR instr(lower(p.title), ?) > 0` for each word, with the word lowercased in JS. Add the comment `shortcut: SQLite lower() is ASCII-only, so non-ASCII capitals match only as typed; add a folded column if users ask`.
  - If `save-cost.test.ts` counts statements per save, raise its expected count by the one `DELETE FROM tasks`.
- [ ] **Step 4: Run, expect PASS.** Run `./node_modules/.bin/vitest run packages/local-store`.
- [ ] **Step 5: Commit.** `feat(local-store): tasks table (index v6) and listTasks/taskCounts`.

### Task 3: `editTaskLine`: one span, on the indexed version

**Files:**
- Create: `packages/local-store/src/tasks.ts` (export from `index.ts`)
- Test: `packages/local-store/test/edit-task.test.ts`

**Interfaces:**
- Consumes: `parseTasks` (Task 1), and `TaskRow.hash`/`check`/`path` (Task 2).
- Produces:

```ts
export type TaskChange = { done: boolean } | { due: string | null };
export type TaskEdit = { hash: string } | "changed" | "not-editable" | "refused";
/** Pure: the source with one span changed, or null when the change is not allowed (repeats + done, dueFixed + due, no task at `check`). */
export function applyTaskChange(source: string, check: number, change: TaskChange): string | null;
/** Reads `path`; writes only if its hash is `task.hash`. "changed": hash differs, file gone/moved, or a write conflict. */
export function editTaskLine(vault: Vault, task: { path: string; hash: string; check: number }, change: TaskChange): Promise<TaskEdit>;
```

**`applyTaskChange` rules:**
- **Done:** sets `source[check]` to `x`, or to a space for `{ done: false }`, which is what Undo uses.
- **A date where there is none:** inserted at `dateAt`. At the line's end the insert is ` 📅 D`. Before a marker it is `📅 D ` when the character before `dateAt` is a space, else ` 📅 D `.
- **Change a date:** replaces the 10 characters at `dueMarker.date`.
- **Remove a date:** deletes `[dueMarker.start, dueMarker.end)` and the one space before it.

- [ ] **Step 1: Write the failing tests.** `expectOnly(before, after, span)` asserts every byte outside `span` is unchanged.
  - **The pure helper** (`applyTaskChange`), every case from spec 5.4's list:
    - ticking in mixed and nested lists;
    - CRLF, mixed endings, no final newline and a BOM, with the bytes from `encodeText` round-tripped;
    - Thai with combining marks and an emoji before the span;
    - each due form, with and without VS16, changed in its own form (`[due:: 2026-12-20]` → `[due:: 2026-12-24]`);
    - insert order around `⏳`, `🔁`, `✅` and `^block-id`;
    - removing a date;
    - repeats + `{ done: true }` gives `null`, while repeats + `{ due: "2026-12-24" }` is allowed (owner's 5.1, see the ruling in this plan's notes);
    - `dueFixed` + `{ due }` gives `null`.
  - **`editTaskLine` against a real vault:**
    - "two identical tasks, the first deleted: the survivor is never ticked". Index the page, delete the first line outside Thoth, then call `editTaskLine` with the survivor's old row. It returns `"changed"` and the file is unchanged.
    - "a date changed elsewhere while the picker was open" returns `"changed"`.
    - "an outside write between the index and the tick" returns `"changed"`, with no write.
    - "a stale Undo": tick, then change the file outside Thoth. `editTaskLine({ path, hash: tickHash, check }, { done: false })` returns `"changed"`.
    - **Review Focus 1:** the file moved or deleted since the row returns `"changed"` and does not throw.
    - **Review Focus 2:** a non-UTF-8 file returns `"not-editable"`, and its bytes are untouched.
    - "a tick reaches the file": the returned hash is the file's new SHA-256.
- [ ] **Step 2: Run, expect FAIL.** `./node_modules/.bin/vitest run packages/local-store/test/edit-task.test.ts` fails with "applyTaskChange is not exported".
- [ ] **Step 3: Implement.**
  - **Read:** `vault.readPage(path)` gives `{ source, hash, editable }`. A missing file (`NotFoundError` or `ENOENT`) returns `"changed"`, `!editable` returns `"not-editable"`, and a hash that is not `task.hash` returns `"changed"`.
  - **Change:** call `applyTaskChange`, which returns null to mean `"refused"`.
  - **Write:** `vault.writeFileAtomic(path, encodeText(next), { expectedHash: task.hash })`. A `ConflictError` returns `"changed"`.
- [ ] **Step 4: Run, expect PASS.**
- [ ] **Step 5: Commit.** `feat(local-store): editTaskLine writes one span, bound to the indexed hash`.

### Task 4: A session-pool operation for edits made on disk

**Files:**
- Modify:
  - `packages/app-ui/src/editor/page-session.ts` (`PageSession.editOnDisk`);
  - `packages/app-ui/src/editor/session-pool.ts` (`SessionPool.editOnDisk` and the exported `editPageOnDisk`).
- Test: `packages/app-ui/test/session-pool.test.ts` (add a `describe`)

**Interfaces:**
- Produces:

```ts
// page-session.ts
editOnDisk<T>(write: () => Promise<T>): Promise<T | "unsaved">;
// session-pool.ts
SessionPool.editOnDisk<T>(key: string, write: () => Promise<T>): Promise<T | "unsaved">;
/** This window's pool for `host`, if any: runs `write` in the page's session when it has one, else at once. */
export function editPageOnDisk<T>(host: object, key: string, write: () => Promise<T>): Promise<T | "unsaved">;
```

**`editOnDisk` behaviour:** it is enqueued like `restore`, behind any save already running.
1. If there is a conflict, or local edits (the editor's text differs from `base.source`, or `save === "dirty"`), it returns `"unsaved"` and writes nothing.
2. Otherwise it sets every pane read-only, runs `write()`, then reads the store and adopts the new version into the clean editors (the `checkDisk` "no local edits" branch).
3. Editability comes back in a `finally`.

- [ ] **Step 1: Write the failing tests** (fake store and editors, as the file already uses):
  - "runs at once when the page is not open in this window";
  - "waits for a save already running, then writes": start a save and call `editOnDisk`, and the order is save, then write;
  - "unsaved edits in this window: nothing is written": returns `"unsaved"`, and `write` is never called;
  - "after the write, a clean editor shows the new text": `editor.load` is called with the new source, and `known()` returns it;
  - "panes are read-only during the write, editable after, even when the write throws";
  - "another window with unsaved edits sees the conflict" (two pools, two hosts): pool B has local edits; after A's `editOnDisk` and B's `checkDisk()`, B's state has `conflict.mine` equal to B's text, so nothing is lost.
- [ ] **Step 2: Run, expect FAIL.** `./node_modules/.bin/vitest run packages/app-ui/test/session-pool.test.ts`
- [ ] **Step 3: Implement as above.** `editPageOnDisk` uses the module's `pools.get(host)` and never creates a pool.
- [ ] **Step 4: Run, expect PASS.** Run `./node_modules/.bin/vitest run packages/app-ui/test/session-pool.test.ts packages/app-ui/test/page-session*.test.ts`.
- [ ] **Step 5: Commit.** `feat(editor): editOnDisk runs a file edit inside the page's session`.

### Task 5: Opening a page at a task

**Files:**
- Modify:
  - `packages/app-ui/src/editor/caret-request.ts`;
  - `packages/app-ui/src/editor/PageFrame.tsx` (~line 355);
  - `packages/app-ui/src/editor/PageEditor.tsx` and `packages/app-ui/src/editor/plain/PlainEditor.tsx` (new handle method).
- Test: `packages/app-ui/test/caret-request.test.tsx` (create)

**Interfaces:**
- Produces:

```ts
export type CaretRequest = { heading: string } | { offset: number };
export function requestCaretAt(page: string, offset: number): void;   // offset: in markdown() text (full source)
export function takeCaretRequest(page: string): CaretRequest | null;  // was: string | null — update its one caller
PageEditorHandle.revealAt?(offset: number): void;                     // caret at offset, scrolled into view, focused
```

- [ ] **Step 1: Write the failing tests:**
  - "a page opened with an offset request puts the caret on that task's line, in Blocks and in Plain": render `PageFrame` for a page with front matter and a task on line 6, then `requestCaretAt(path, check)`. In Plain the caret ends on line 6; in Blocks the selection is inside that task item.
  - "the request is taken once".
  - "`requestCaretUnder` still works".
- [ ] **Step 2: Run, expect FAIL.** `./node_modules/.bin/vitest run packages/app-ui/test/caret-request.test.tsx`
- [ ] **Step 3: Implement.** `revealAt` reuses each editor's `restore` offset mapping (`docPosition` in Blocks, the line-break `pos` in Plain), then scrolls into view and focuses.
- [ ] **Step 4: Run, expect PASS.** Also run `packages/app-ui/test/caret.test.ts`.
- [ ] **Step 5: Commit.** `feat(editor): open a page with the caret at an offset`.

### Task 6: The Tasks tab and view (reading)

**Files:**
- Create:
  - `apps/desktop/src/features/tasks/TasksView.tsx`;
  - `apps/desktop/src/features/tasks/tasks.css`;
  - `apps/desktop/src/features/tasks/today.ts` (`localDay(now: Date): string` and `msToMidnight(now: Date): number`).
- Modify:
  - `packages/app-ui/src/tabs/model.ts`: `{ kind: "tasks" }`, `TASKS` and the one-per-target rule. Also `storedTarget` and `targetFromStored` (`{ k: "tasks" }`) and `sameTarget`.
  - `packages/app-ui/src/tabs/layout.ts` (lines 81 and 249);
  - `packages/app-ui/src/keyboard/commands.ts`: `openTasks`, keywords "tasks todo to-do checkbox due".
  - `packages/app-ui/src/ui/Icon.tsx`: a new `"check-circle"` icon.
  - `packages/app-ui/src/strings/{en,th}.ts`: `tasks.title`, and `openTasks` next to `openTimeline`.
  - `apps/desktop/src/features/shell/Sidebar.tsx`: a fourth `ViewSwitch` entry, with props `onTasks` and `tasksOpen`.
  - `apps/desktop/src/features/shell/Shell.tsx`: `openTasks`, the pane content, the tab label (~line 239) and the Sidebar props.
  - `apps/desktop/src/strings/{en,th}.ts`: a `tasks` section.
  - `apps/web/src/WorkspaceApp.tsx`: nothing changes; its `default` label already covers the new kind. Confirm typecheck.
- Test:
  - `apps/desktop/test/tasks-view.test.tsx` (create, with `openApp` from `support/render.tsx`);
  - `packages/app-ui/test/tabs-model.test.ts` (add a case).

**Interfaces:**
- Consumes:
  - `vault.listTasks` and `vault.taskCounts` (Task 2);
  - `requestCaretAt` (Task 5);
  - `isTemplatePath`'s folder `TEMPLATES_FOLDER`;
  - the memory folder from `platform.connectedApps?.settings().memoryFolders?.[connection.root] ?? null`. No fallback: the spec says no record excludes nothing.
- Produces: `TasksView` and `{ kind: "tasks" }`. Task 7 adds the editing.

**English strings** (`tasks` section; Thai the same, with `// REVIEW`):
- `title` "Tasks"
- `open(n)` "`${n} open`"
- `groups`: "Overdue", "Today", "Upcoming", "No date"
- `groupLabel(name, n)` "`${name}, ${plural(n, "task")}`"
- `empty` as `{ before: "No open tasks. Type ", code: "- [ ]", after: " in any page to add one." }`
- `allDone` "All done."
- `noMatch` "No tasks match"
- `filter` "Filter tasks"
- `showMore` "Show more"
- `addDate` "+ date"
- `repeats` "repeats"
- `todayChip` "Today"

- [ ] **Step 1: Write the failing tests:**
  - **Opening:** "the sidebar's fourth switch opens Tasks once, and the palette's Open Tasks does too". It is a `{ kind: "tasks" }` tab, and the switch is pressed while it shows.
  - **Groups:** "groups Overdue, Today, Upcoming and No date, with counts; empty groups are hidden". Each group is a `list` named e.g. "Overdue, 2 tasks". Rows are sorted by date, then path and line.
  - **Rows:** "a row shows its text, date chip, and page as folder / title › heading".
    - Today's chip reads "Today" and has the Today class.
    - Overdue text has the danger class.
    - A row with no date shows "+ date" only on hover or focus.
  - **Left out:** "Templates and the recorded memory folder are left out; with nothing recorded, Memory/ tasks are listed".
  - **Empty states:** "No open tasks. Type `- [ ]`…" with no tasks at all. "All done." when every task is ticked. "No tasks match" when the filter finds nothing.
  - **Filter:** "the filter box matches task text and page titles, Thai substrings too".
  - **Show more:** "200 per group, then Show more". Seed 205 overdue tasks: 200 rows show, and Show more adds 5.
  - **Opening a page:** "a click on the text or the page opens it at the task's line; Cmd-click opens a new tab". Spy on `requestCaretAt(path, check)`; the tab opens.
  - **Keyboard:**
    - Tab reaches the list, Up/Down move the row focus, and Enter opens the page.
    - Space and D do nothing in the filter box, or during composition (`isComposing`).
  - **Review Focus 3:** "midnight moves the groups". With fake timers at 23:59:59 on the 16th, a task due the 16th moves from Today to Overdue after 2 s, and one due the 17th moves into Today.
  - **Refresh:** "a change on disk (revision bump) refreshes the list".
  - **Tabs:** `{ kind: "tasks" }` round-trips through storage.
  - **Accessibility:** `axeViolations` on the view returns `[]`.
- [ ] **Step 2: Run, expect FAIL.** `./node_modules/.bin/vitest run apps/desktop/test/tasks-view.test.tsx packages/app-ui/test/tabs-model.test.ts`
- [ ] **Step 3: Implement.**
  - **Queries:** per group, one `listTasks({ due, limit: 200 * shown[group], … })`, plus one `taskCounts`. Re-query on `revision`, on the filter (debounced 150 ms), and when `today` changes; a `setTimeout(msToMidnight(now) + 1000)` sets `today`.
  - **Wrapping:** row text wraps at word boundaries (`overflow-wrap: anywhere` is not used, so Thai is not cut mid-word), clamped to 2 lines (`-webkit-line-clamp: 2`).
  - **Shortcuts:** none in this release, only the sidebar and the palette (spec §7 call 2).
- [ ] **Step 4: Run, expect PASS.** Also run `apps/desktop/test/shell.test.tsx apps/desktop/test/sidebar.test.tsx` and `pnpm -s typecheck`.
- [ ] **Step 5: Commit.** `feat(tasks): Tasks view in the sidebar, grouped by due date`.

### Task 7: Ticking, dates and Undo from the view

**Files:**
- Create:
  - `apps/desktop/src/features/tasks/DatePicker.tsx` (positioned with `placeBeside` from `ui/place.ts`);
  - `apps/desktop/src/features/tasks/edit.ts`.
- Modify:
  - `apps/desktop/src/features/tasks/TasksView.tsx` and `tasks.css`;
  - `apps/desktop/src/strings/{en,th}.ts`.
- Test:
  - `apps/desktop/test/tasks-edit.test.tsx` (create);
  - `apps/desktop/test/date-picker.test.tsx` (create).

**Interfaces:**
- Consumes:
  - `editTaskLine` and `TaskChange` (Task 3);
  - `editPageOnDisk` and `pageKey` (Task 4), with the key `pageKey({ kind: "file" }, connection.root, row.path)`;
  - `usePageHost()`;
  - `refresh([path])` from `useSession()`.
- Produces:

```ts
// edit.ts
export async function changeTask(host: object, root: string, vault: Vault, row: TaskRow, change: TaskChange): Promise<TaskEdit | "unsaved">;
// DatePicker.tsx
export function DatePicker(props: { value: string | null; today: string; onPick(date: string | null): void; onClose(): void; anchor: HTMLElement }): JSX.Element;
```

- **`changeTask`:** runs `editTaskLine` inside `editPageOnDisk`, then calls `refresh([row.path])` after any outcome except `"unsaved"`.
- **"Next week"** is today + 7 days.

**English strings:**
- `ticked(text)` "`Ticked “${text}”`"
- `undo` "Undo"
- `undoChanged` "This task changed since"
- `changed` "This task changed. The list is up to date now."
- `unsaved` "Save the open page first"
- `openPage` "Open page"
- `notEditable` "Thoth can't edit this page: it isn't UTF-8 text."
- `repeatHint` "Repeating tasks are ticked in their page"
- `dueSet(text, date)` "`${text}: due ${date}`"
- `dueRemoved(text)` "`${text}: no date`"
- `pick`: "Today", "Tomorrow", "Next week", "Remove date"
- `chipLabel(date)` "`Due ${date}. Change the date`"
- `addDateLabel` "Add a date"
- `checkLabel(text)` "`Done: ${text}`"

- [ ] **Step 1: Write the failing tests:**
  - **A tick:**
    - "Space on a row, or a click on its checkbox, ticks it: the file gets `[x]` in exactly one byte, and the row leaves". With reduced motion it leaves at once; otherwise it gets a strike-through class first.
    - Focus moves to the next row, and a polite live region says "Ticked …".
  - **Undo:**
    - "Undo within 5 s puts back `[ ]`". The toast `duration` is 5000.
    - "a stale Undo says This task changed since and writes nothing".
  - **Refused edits:**
    - "a stale row: nothing is written, the list refreshes, and the row says This task changed…".
    - "the page is open with unsaved edits in this window: Save the open page first, with Open page".
    - "a repeating task's checkbox does not tick: it says Repeating tasks are ticked in their page and opens the page at the line". Its date chip still opens the picker.
    - "dueFixed: the chip is shown but disabled, and D does nothing".
  - **Dates:**
    - "D or a click on the chip opens the picker; Today, Tomorrow, Next week and a day in the grid each write `📅 YYYY-MM-DD` in the right place; Remove date removes it; the change is announced; Escape or a pick returns focus to the chip".
    - "a date set elsewhere while the picker is open: the pick writes nothing and says This task changed…".
    - DatePicker: "arrow keys move by day and week, PageUp/PageDown by month, Enter picks; a grid day is a labelled button; Remove date shows only when there is a date".
- [ ] **Step 2: Run, expect FAIL.** `./node_modules/.bin/vitest run apps/desktop/test/tasks-edit.test.tsx apps/desktop/test/date-picker.test.tsx`
- [ ] **Step 3: Implement as above.**
  - Space and D act only on a focused row, never in the filter box, during composition or inside the picker.
  - The Undo toast uses `toast(ticked, { actions: [{ label: undo, undo: true, onClick }], duration: 5000 })`. Its `onClick` calls `changeTask` with `{ path, hash: <hash the tick returned>, check }` and `{ done: false }`.
- [ ] **Step 4: Run, expect PASS.** Also run Task 6's test file.
- [ ] **Step 5: Commit.** `feat(tasks): tick, set a date and Undo from the Tasks view`.

### Task 8: Agents read tasks: the window answer and the host

**Files:**
- Modify:
  - `packages/platform/src/ipc.ts`: add `| { tool: "list_tasks"; args: { due: "overdue" | "today" | "upcoming" | "none" | "all"; folder: string; limit: number; memoryFolder: string | null } }` to `McpRequest` (written out: `@thoth/platform` does not import local-store).
  - `apps/desktop/src/features/connected-apps/answer.ts`: a `case "list_tasks"`.
  - `crates/thoth-host/src/mcp/tools.rs`:
    - `Call::ListTasks { due: String, folder: String, limit: u64, space: Option<String> }`;
    - `TASK_LIMIT = Limit { default: 100, max: 500 }`;
    - `TOOLS` gets `"list_tasks"`;
    - `parse`, `tool`, `space` and `window_args`;
    - the merged `answer`.
  - `crates/thoth-host/src/mcp/mod.rs`: in the window-args loop, set `args["memoryFolder"]` to the recorded `settings.memory_folders.get(&target.root)` (null when there is none).
- Test:
  - `crates/thoth-host/src/mcp/tools.rs` (unit tests module);
  - `crates/thoth-host/tests/mcp.rs`;
  - `apps/desktop/test/connected-apps.test.tsx` (or a new `connected-apps-tasks.test.ts`).

**Interfaces:**
- Consumes: `vault.listTasks` (Task 2), `TEMPLATES_FOLDER`, and the local day from `today.ts` (Task 6).
- **The window's answer:** `{ tasks: [{ text, due, repeats, page: { id, path, title }, line, heading }], total }`, open tasks only, at most `limit`, excluding `["Templates", memoryFolder]`.
- **The host's answer:**
  - structured: `{ tasks: [{ space, text, due, repeats, page, line, heading }], total, truncated }`;
  - sorted with dated tasks first, by due date, then Space name, path and line; then undated, by Space name, path and line;
  - `total` is the sum over the Spaces, and the list is cut to `limit`.
- **The host's text:** one line per task, `☐ {text}  📅 {due}  {path}:{line}`, without the date part when there is none. With more than one Space, ` ({space})` goes at the end of the line. A last line reads `Showing {n} of {total}.` when truncated. With no tasks the text is `No open tasks.`

- [ ] **Step 1: Write the failing tests:**
  - **Rust parsing:**
    - `due` defaults to `"all"`;
    - an unknown `due` is `BAD_ARGUMENT`;
    - `folder: ".."` is `BAD_ARGUMENT` (the existing `folder()` check);
    - `limit: 0` is `BAD_ARGUMENT`, and `limit: 9999` is cut to 500;
    - `list_tasks` is read-only (not a proposal, not memory);
    - `window_args` carries `due`, `folder` and `limit`.
  - **Rust merging:** "orders overdue first across Spaces, by date, then Space, path, line; undated last; total sums; truncated" and "the text is one line per task".
  - **Rust integration** (`tests/mcp.rs`): "list_tasks asks every shared Space's window and passes the recorded memory folder, or null".
  - **TS:**
    - "answers list_tasks from the open Space, leaving out Templates and the recorded memory folder";
    - "due filters use the local day";
    - **Review Focus 4:** `folder` matches whole segments only.
- [ ] **Step 2: Run, expect FAIL.**
  - `cargo test -p thoth-host list_tasks`
  - `./node_modules/.bin/vitest run apps/desktop/test/connected-apps-tasks.test.ts`
- [ ] **Step 3: Implement as above.** `list_pages` is the model to follow, end to end.
- [ ] **Step 4: Run, expect PASS.** Run `cargo test -p thoth-host` and the TS file.
- [ ] **Step 5: Commit.** `feat(mcp): list_tasks, read-only, across the shared Private Spaces`.

### Task 9: `list_tasks` in the MCP schema and `thoth tasks`

**Files:**
- Modify:
  - `crates/thoth-mcp/src/tools.rs`: `NAMES` gets `list_tasks` after `list_pages`; add the tool schema with `annotations: read_only("List tasks")`.
  - `crates/thoth-mcp/src/main.rs`: one sentence in `INSTRUCTIONS` about `list_tasks` and ticking through proposals. It must stay under 4096 characters, which its test checks.
  - `crates/thoth-mcp/src/cli.rs`: a `tasks` Spec and its arm in `build`.
  - `crates/thoth-mcp/tests/stdio.rs`: the tool count goes from 16 to 17.
- Test: the `cli.rs` unit tests and `tests/stdio.rs`.

**The schema's text** (exact):
- **Description:** "Lists the open tasks (`- [ ]` lines) of the shared Private Spaces, overdue first, then by due date. Read-only. To tick or add a task, read_page the page in the Space returned, then propose_edit_page with expected set to its version and a replacement that is the whole task line (unique on the page), or propose_append; skip tasks that repeat; tell the user the change waits for their review."
- **Properties:**
  - `due`: an enum of the five values, default `all`;
  - `folder`: "Only tasks in pages under this folder, such as Projects.";
  - `limit`: 1–500, default 100;
  - `space`: SPACE.

**The CLI Spec:** `{ name: "tasks", flags: &[("--due", true), ("--folder", true), ("--limit", true)], usage: "thoth tasks [--due overdue|today|upcoming|none] [--folder F] [--limit N]", about: "List the open tasks, overdue first." }`. It takes no words. `--due` and `--folder` go into the arguments as given; the host checks them.

- [ ] **Step 1: Write the failing tests:**
  - `tool("tasks --due today --folder Projects --limit 5")` returns `("list_tasks", json!({ "due": "today", "folder": "Projects", "limit": 5 }), Body::None, false)`;
  - `tasks extra` is an error naming the usage;
  - the stdio `tools/list` has 17 tools, and `list_tasks` has `readOnlyHint: true`.
- [ ] **Step 2: Run, expect FAIL.** `cargo test -p thoth-mcp`
- [ ] **Step 3: Implement as above.**
- [ ] **Step 4: Run, expect PASS.** Run `cargo test -p thoth-mcp`.
- [ ] **Step 5: Commit.** `feat(cli): thoth tasks`.

### Task 10: The e2e test and the 10k bench

**Files:**
- Create: `tests/e2e/tasks.e2e.ts`
- Modify: `tests/e2e/space-bench.e2e.ts` (a `BENCH_TASKS=1` variant)

- [ ] **Step 1: Write the e2e.** Seed `Daily/2026-12-16.md` with `- [ ] Call the bank 📅 <today>` and one other task, using CRLF endings. Then:
  - Open Tasks from the sidebar, tick "Call the bank" with Space, and wait for the toast.
  - Check that the file on disk differs from the seed in exactly one byte (`[ ]` → `[x]`) and still has its CRLF.
  - Click Undo, and the file equals the seed again.
- [ ] **Step 2: Run it.** `CI=true pnpm e2e tests/e2e/tasks.e2e.ts --retries=0`. Expect PASS, since Tasks 6–7 are done. A failure here is a bug in those tasks, so fix the code.
- [ ] **Step 3: Add the bench variant.**
  - With `BENCH_TASKS=1`, page `i` gets `1 + (i % 10)` tasks when `i % 5 === 0`, a third of them with a `📅` date around today.
  - It logs:
    - `[bench] rebuild-with-tasks`, to compare with the run without the variable;
    - `[bench] tasks-open-cold` and `tasks-open-warm` (from the click on the sidebar switch to the first row visible);
    - `tick-to-file` (from Space to the file holding `[x]`, polled every 5 ms);
    - `tick-to-list` (until the row has gone).
- [ ] **Step 4: Run the bench.** `SPACE_BENCH=1 BENCH_TASKS=1 CI=true pnpm e2e tests/e2e/space-bench.e2e.ts --retries=0`, then the same without `BENCH_TASKS`. Check the budgets: rebuild ≤ +10 %, open < 150 ms, tick-to-file < 100 ms. If a budget is missed, profile and fix before moving on (e.g. the `parseTasks` fast path, or the SQL index).
- [ ] **Step 5: Commit.** `test(tasks): e2e tick and Undo; space bench with tasks`.

### Task 11: Docs, ADR and changelog

**Files:**
- Create:
  - `docs/user/tasks.md` and `docs/user/tasks.th.md`: what counts, dates (the forms read; `📅` is written; Obsidian Tasks in Dataview mode won't read a new date), ticking, repeating tasks, and agents;
  - `docs/adr/0068-tasks-across-pages.md` (0067 is password sign-in, PR #165). 0066 is the Board Sky (PR #161). It covers the tasks index, the line-edit rules (hash-bound span splice, inside the page session) and `list_tasks`.
- Modify:
  - `docs/user/terminal.md` and `.th.md`: a `thoth tasks …` row;
  - `docs/user/agents.md` and `.th.md`: a `list_tasks` row;
  - `docs/backlog.md`: a "Tasks, later" entry with the spec's non-goals (quick add, done dates, a Done section, rollover, reminders, writing the next repeat, priorities, start/scheduled dates, custom statuses, calendar/kanban, saved filters, Home, workspaces/web, the Board);
  - `CHANGELOG.md` and `CHANGELOG.th.md` under `[Unreleased]` → Added: one line each.
- [ ] **Step 1: Write the docs.** Plain, short English; mark Thai lines `REVIEW` where the file's convention does.
- [ ] **Step 2: Check.** Run `pnpm -s typecheck` and `./node_modules/.bin/vitest run scripts` (the release-notes test reads the CHANGELOG). Expect PASS.
- [ ] **Step 3: Commit.** `docs(tasks): user guide, ADR-0068, CLI and agents rows, changelog`.

---

## Notes for the executor (rulings already made while planning)

1. **Repeating tasks' dates.** Spec 5.1, the owner's decision, says a repeating task's date "can still be changed from the list"; 5.4 lists recurrence among the cases that turn date edits off. This plan follows 5.1: the tick is refused and the date is editable. Owner, 2026-12-16: "Yes on repeating task dates". Settled.
2. **No hash column.** The row's hash is `pages.content_hash`, joined, not a separate column: both are written in the same `upsertPage`.
3. **`PageDocument` is unchanged.** It is the v1 protocol schema (`protocol/schemas/page-document.v1`). Tasks travel beside it in the vault's internal `ParsedPage`.
4. **No fallback memory folder.** The memory folder is excluded only when recorded, as spec 5.2 says. The Board falls back to `Memory`; Tasks does not.
5. **The agent guidance goes in the MCP `INSTRUCTIONS` and the tool description.** No bundled `thoth` skill file exists (only `thoth-import-memories.md`).
6. **The host writes the CLI's text.** It prints the host's `text`, as every other read command does; `cli.rs` only parses the arguments.
7. **ADR number 0067**, because the Board Sky's ADR-0066 lands first (PR #161). Rebase on main after #161 merges: `Shell.tsx`, `Sidebar.tsx` and both string files are touched by both.
8. **An empty task** (no text after the box, or only a date) is not listed.
