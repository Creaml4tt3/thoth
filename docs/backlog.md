# Backlog

Ideas, requests and deferred work that have **not shipped**, checked against `main` on 2026-11-09 (after 0.9.0, with
0.9.1 in release). One place to look before planning a version. Sizes are rough: S = days, M = 1–3 weeks, L = more.

Sources: the 2026-10-28 note-app pain-point research, the owner's requests in past sessions, the ADRs' "Open
questions" and "Follow-up" sections, `docs/architecture/implementation-plan.md` and the other project threads.

**Keeping it current:** when something here ships, delete its line in the same pull request. When the owner decides
something ("later", "no", "yes, next"), write it on the line. New ideas go in the right section.

## 0.17.0

Test an interrupted NSIS update on Windows. Interrupt the installer after it starts replacing the old installation,
then check whether the previous Thoth version still launches and whether the app reports the failed update on the
next start. Use the result to decide whether the NSIS hooks need rollback handling.

## Next

- **Installable web app (PWA), trial-only (M).** Manifest, icons, service worker for the app shell, install on phones.
  The web app stays trial-only (ADR-0015 decision 1), owner 2026-11-09. Goes with ADR-0045 step 5 (make the web app
  work on a phone).
- **Later, remembered: choose your own server in the web app.** Self-hosters point the web app at their own server at
  run time instead of building it with `VITE_DEFAULT_SERVER` (today's workaround: `docs/deploy/self-host.md`, "A web
  client for your server"). Changes ADR-0015 decision 1, so it needs the owner's decision first.

- **A style whose edge is a symbol, right beside an emoji or a web address, reopens as `**` (S).** `😀**(b)**😀` and
  `https://a.example/a**(b)**`: no text is lost. Found in the review of auto-detect, there before it.
- **A tag in a link's text is found but has no pill (S).** `[#tag](https://…)`: decide whether the index or the pill is right.
- **A style whose edge is a symbol, right beside a page link, reopens as `**` (S).** `[[Page]]**(b)**`: the reader takes
  the page link for a letter, and a page link can't be written as a character reference (ADR-0069). No text is lost.
- Blank lines in pasted text (S), `packages/app-ui/src/editor/paste-links.ts` and `serialize.ts`: more than one between two
  lines are gone after the first undo when the clipboard has only plain text, and after a save when its HTML has them as
  `<br>`. Found in the review of ADR-0069.
- Inline HTML over two lines in a quote gets one more `>` when the quote is edited (S), `parse.ts` and `blocks.ts` in
  `packages/editor/src`. Found in the review of 0.19.1, there before it.
- A bare address right beside styled code that holds a character reference such as `&copy;` (S), `escape.ts`: the
  reference is read as part of the address. Found in the review of 0.19.1, there before it.
- **A `|` that still ends a table's cell (S).** Inline code with `\|` in it, and an HTML tag with a bare `|` moved into a
  cell: the table reopens as text, nothing is lost. Markdown can't write the first one; the second needs an ADR line.
- **Lists of two kinds pasted into each other nest (S).** `- A` lines pasted in the middle of a to-do line become a list
  inside it, not to-dos beside it. And text pasted as Markdown over a selection that is only partly code goes in as code.

## Owner said later

- What is typed while a page is renamed or moved can be refused (M), `writeThenMove` in
  `apps/desktop/src/features/shell/page-lock.ts`: from the move of its file until it is open under its new name (about a
  second when 200 pages link to it, since their links are written first), also when that move then fails, and from the
  fourth try to write what is typed during it. Before 0.19.1 that text was mostly lost after it was shown. Have the tab
  follow before the links are written, or keep those keys and type them again. Found in the review of 0.19.1.
- A picture whose copy ends after its editor is gone (S), `packages/app-ui/src/editor/image-insert.ts`: the file is in
  the Space, but nothing says that it is not in the page. Found in the review of 0.19.1, there before it.
- A rename whose tree refresh fails (S): the file and its tab have the new name, but the row keeps the old one until the
  next refresh. Found in the review of 0.19.1, there before it; rename and refresh should fail apart.
- The last save of a page that was left can fail unseen (M), `release` in `packages/app-ui/src/editor/session-pool.ts`:
  when that write fails or meets a conflict, the session goes with its draft. Only a Quit that was waiting for that write says so.
  Leaving normally saves first and stays on the page when it can't, so this needs an editor that goes without that.
  Keep the draft and offer it again. For a workspace page, Quit doesn't wait for that last save at all. The same
  loss: a rename writes a link in that page anew before its save lands (a save that takes over a second), or renames that
  page from another window. Found in the
  review of 0.19.1, there before it.
- A rename from the palette that gives up after 20 seconds of waiting for a save says nothing (S), `RenamePage.tsx`: the
  dialog only takes input again. Say that the page has changes that could not be saved, as the tree does. And the save
  that F2 and the palette wait for first has no limit, as before 0.19.1. Found in the review of 0.19.1.
- Leaving a page waits for a save under way, also right after an undo took the text back to the last saved one (S), `flush`
  in `packages/app-ui/src/editor/page-session.ts`: a server that never answers then keeps you on the page, as it did before
  0.19.1 for any other unsaved text. Leaving at once lost the undo. Leaving could stop waiting after some seconds, say so,
  and keep the text. Found in the review of 0.19.1.
- Move to… that gives up after 20 seconds of waiting for a save says nothing (S), `MoveToDialog.tsx`, as the palette's rename.
  Found in the review of 0.19.1.
- A page renamed to a name in another Unicode form (S), such as a decomposed `é`: its tab keeps that spelling and the tree
  has the usual one, so the next rename doesn't lock its editor, and its tab doesn't follow (`isMoving` in `page-lock.ts`,
  `remapPaths` in `packages/app-ui/src/tabs/model.ts`). Found in the review of 0.19.1, there before it.
- An order record that can't be read counts as empty, so the next move or reorder writes over it (S), `readOrder` in
  `packages/local-store/src/order.ts`: colors and places are lost after a failed read. Tell a failed read from a missing
  record. Found in the review of 0.19.1, there before it.
- `flush()` answers "saved" while a history restore or a template is still being written (S), `page-session.ts`: its
  quick answer doesn't look at `writing`. Found in the review of 0.19.1, there before it.
- A server that never answers a save holds the web app on that page (M): a tab switch waits for the save. A plain time
  limit per request was tried for 0.19.1 and taken out: it also cut slow transfers and large pages, and a last save that
  timed out lost its text. Needs a limit on silence, not on the whole request, and the draft kept first (above).
- Install on quit from the Dock (S), ADR-0063 follow-up: a Dock Quit saves (0.19.0) but doesn't install; a logout
  that follows a pending Dock Quit isn't re-asked by AppKit, so the quit reason can't be trusted (needs the quit Apple
  event read before AppKit).
- Live co-editing (CRDT, shared cursors), "project B" of ADR-0041 (L). Option A shipped in 0.5.0.
- Notifications for @ mentions of people (M), ADR-0049 follow-up.
- Native mobile app, or capture-only first (L). The web app on phones comes first (ADR-0045).
- An OS-level sandbox for agent runs (L), ADR-0007: "ship without it, but keep it in mind".
- Embedding a page in a page, `![[Note]]` and `![[Note#Heading]]` (M), ADR-0051 and ADR-0010.
- Attachments tied to pages: team visibility and cleanup (M), ADR-0042 rule 8.
- Agent memory parts left out of 0.9.0 (L), ADR-0052: memory through a server, importing and tidying memories,
  changing the memory folder after the first choice.
- Agent Hub context beyond single pages (M), ADR-0007.
- **Agent memory Phase 2, rest (M), ADR-0062 follow-up.** Meaning search is in 0.15.0 (memories, and notes per
  Private Space). Still open: audio and video memories as modules; meaning in `remember`'s similar-memories check;
  the link hop with Thoth closed; an in-memory cache of page vectors for big Private Spaces; Team memory recall on the
  server learns `asks`, `replaces`, `until`, `project` and meaning.
- **Agent memory Phase 3 (M), ADR-0061 follow-up.** A review list of replaced, ended and stale memories; spaced checks
  of old memories; "Ask once, every agent knows"; a memory checkup skill; pictures on the Board.

## Ideas not decided yet

- **Tasks, later (0.18.0 non-goals, ADR-0068).** Not in the first Tasks view, each its own decision: quick add from
  the list; done dates; a Done section; rolling overdue tasks to today; reminders; writing the next repeat when a
  repeating task is ticked; priorities; start and scheduled dates; custom statuses (`[/]`, `[-]`); calendar and
  kanban views; saved filters; tasks on Home; tasks in shared workspaces and the web app; tasks on the Board.

**Writing and editing**
- **Drop a `.md` file from Finder or File Explorer on a window to open it (S–M).** Planned for 0.12.4 (drag hints
  spec, item 3) and held back: it needs Tauri's native drag-drop (`dragDropEnabled: true`). With it on, wry 0.57 hands
  every file drag to Tauri and never to the page on macOS (`wkwebview/drag_drop.rs`: Tauri's handler always returns
  true), so images dropped into a page (ADR-0028) would stop working; on Windows WebView2 it also stops the app's own
  HTML drags. A way through: take image drops natively too and pass their paths to the page's image insert, or wait
  for a per-drop "not mine" answer in Tauri. Dock and Open With already open `.md` files (0.12.3).
- Thai word-by-word cursor moves and deletion in both editors with `Intl.Segmenter` (S–M). Check CodeMirror #686 first.
- Remember each page's Blocks/Plain choice after a restart (S); today it is kept in memory only (`editor/mode.ts`).
- Editing one list item or table cell rewrites the whole list or table in canonical form (M), `packages/editor/src/serialize.ts`.
- Duplicate page in the web command palette (S), ADR-0047.
- Templates in workspaces and the web app (S–M, after 0.15.0), ADR-0060.
- A default template per folder (S), ADR-0060.
- Read Obsidian's template folder once, or a template folder setting (S), ADR-0060.
- Update starters Thoth wrote, with a record of what it wrote (S), ADR-0060.
- Shrink pictures before upload (S), ADR-0044.

**History, export and sync**
- Save by an atomic exchange, not compare-then-rename, so an external editor's write between the hash check and the rename is never replaced (M), `crates/thoth-host/src/lib.rs` (`fs.write`); the same for every save since before 0.14.0 (review of PR #98).
- Export a whole workspace as a Markdown ZIP with its attachments (M); download a page with its pictures, or a folder, as a ZIP (S), ADR-0036.
- Share as image leaves a picture mostly empty when a list or table fits on one picture but not under what comes before it (S), `slicePage` in `apps/desktop/src/features/export/slices.ts`: the whole block moves on with its heading. Idea: cut it between items or rows when moving it would leave the picture more than about half empty (found making the 0.19.0 pictures: a title, a sentence and a 10-item list).
- Copying part of a numbered list from Blocks and pasting it starts at the whole list's number, not at the first copied item's (S): the slice keeps the list's `start`. Set it in `transformCopied` (review of auto-detect; before it, such a paste started at 1).
- A list pasted over a selection from one list item to another, where the items hold headings of different levels (`- # Be|fore`, `- ## Af|ter`), can change the second heading's level (S): `joinList` in `packages/app-ui/src/editor/paste-markdown.ts`. Check it first; the text itself stays. The same for a checklist pasted over a selection from one to-do to
  one nested deeper: what is left of the second takes the first one's tick.
- Rare paste cases from the ninth review of auto-detect (S each): a web page's checklist pasted into or from a line of text loses its first box and tick, as before auto-detect (`joinItems` in `packages/app-ui/src/editor/paste-links.ts`); `*Terms: https://a.co/s?q=*urgent* now` typed splits the address; a pasted `[n](zotero://… "title")` loses the title (`safeLinks`); blocks pasted over a heading down to the end of the list below leave an empty `#`; 900 KB of list lines takes about 4 s.
- More rare pastes from the same review (S each): blocks pasted from a line of text down to the end of the first to-do below leave its empty box, which reopens as a bullet `[x]` (new with auto-detect); a `$$` formula pasted into a list item reopens as text, and raw HTML there makes the whole list one raw block; a list from `3.` pasted at the start of a first nested bullet, or right under a to-do that is only a picture, reopens as text.
- Pasted code without a fence is still read as Markdown when no line is surely code, such as a piece of a long comment (S): `isCode` in `packages/app-ui/src/editor/paste-markdown.ts`. And one word of 200,000 characters full of dots takes the Markdown reader 10 s, in a paste or a page.
- A list copied from Word stays text lines that start with `·` (S): Word's HTML has paragraphs (`mso-list`), not `<ul>`, and the HTML wins over the text beside it. `packages/app-ui/src/editor/paste-html.ts`; try it with a real Word copy. As before auto-detect.
- `1) ` typed in an empty line right under a bullet list makes one more bullet, not a numbered list (S). On its own it works. Found by Marketing's check of 0.20.0.
- Blocks pasted into an empty to-do go under it and leave its empty box (S): putting them in its place would split the list around them.
- An empty to-do (`- [ ]` or `- [x]` with no text) reopens as a bullet that says `[ ]` (S): Markdown's to-do needs text after the box. The reader in `packages/content/src/parse.ts` (`parseMarkdownTree`) would have to take it, so the editor, the Tasks view and the server change together. There before auto-detect.
- Workspace → Private Space transfers carry attachments (M); today they warn `attachments_stay_in_workspace`.
- A tested guide for keeping a Private Space in Syncthing or iCloud (S), or sync through your own server (L).
- Offline workspace pages: cache opened pages and queue edits (L), ADR-0005.
- Remove a Private Space from this computer's list, with its history and index (S), ADR-0059.
- Which agent wrote a workspace revision (S–M), ADR-0059.
- Backups of a Space in iCloud Drive skip files iCloud keeps (S), ADR-0059.

**Search**
- Folder, tag and workspace filters; workspace pages in desktop search; better ranking on the server (M).

**Workspaces and teams**
- Live change hints over SSE in the desktop app instead of polling every 5 s (M), ADR-0041 rule 13.
- Presence that says "is editing" rather than "has it open" (S), ADR-0041.
- Today (daily note) in workspaces (M), ADR-0050.
- Share pages in the reader's language and share-link extras (M), ADR-0023. Workspace management extras (M), ADR-0024 and ADR-0025.
- Link previews in the web app, cards for bare URLs (M), ADR-0020.
- Account linking: the same email through Google and GitHub makes two accounts (M), ADR-0014.
- A table view of a folder's frontmatter, like Notion databases (L). Not asked for; "no databases" is the current position.

**Connected apps (MCP)**
- The Linux AppImage path: the setup points at a path that changes each run (S), ADR-0021.
- Proposals for workspace pages, re-run after a conflict, `list_changed`, peer credentials (M), ADR-0048 and ADR-0021.

**Desktop app**
- Clicking a system notification opens the item (S), ADR-0018.
- In a narrow window the Settings sections are a row, but a screen reader still hears a vertical list (`aria-orientation`,
  S), `SettingsLayout.tsx`.
- Window size and place restored at start, macOS Window menu items (M), ADR-0019.
- Split view extras and a "start on Home" setting (M), ADR-0029 and ADR-0030.
- Linux keeps server sign-ins only until a restart (keyutils); a Secret Service backend needs a decision (S).
- Startup transfer recovery does not retry after signing in (S), `VaultHost.tsx`.
- A startup sweep for leftover `thoth-import-*` temp folders (S).
- Import speed and memory: batched commits, streaming CSV (M), implementation-plan.md.
- A first-run tour in the web app (S), ADR-0032.
- A neighbourhood graph picture in Connections (M), ADR-0045.

**Privacy and security**
- A "Where your data goes" section in Settings and the user docs: agent runs, Connected apps, memory (S).
- Log redaction: `app_location` should keep only `/assets/` paths and refuse `..` (S), `crates/thoth-host/src/diagnostics.rs`.
- Desktop security residuals from the 2026-10-21 review (M), implementation-plan.md §5.
- The search-index cleanup and a privacy note about the index in the app data folder (S), ADR-0046.

**Quality**
- A CI budget for the 10k and 50k-page benchmark (the benchmark itself shipped in 0.19.0, `docs/performance.md`); a bundle-size budget; a typing-latency test (M).
- First open: 10k pages are ready in about 12 s and 50k in 68 s (0.19.0, `docs/performance.md`). The next cut (M):
  write each chunk's page and search rows while the workers parse the next chunk; today parsing (3 to 6 s at 10k) and
  writing (about 9 s) run one after the other in `reconcileFiles`. It needs the search-row deletes read up front (one scan
  per table, as `searchRows` does now), `startIds` per chunk (its holder check then sees earlier chunks' rows), and care
  that deletes still come before inserts, or FTS5 rowids (bm25 tie order) can change on a later reconcile. Also worth
  trying there: send each search body once (the trigram row copied in SQL from the content row; one quick, noisy try
  showed no gain).
- Palette search takes 176 ms at 10k pages (target 100 ms) and 306 ms at 50k (target 150 ms) (M).
- Every added or removed page re-resolves all links: 1.4 s at 50k pages (S), `resolveAllReferences` in `packages/local-store/src/vault.ts`.
- The host exits without closing its SQLite connections (the bench's stdio host leaves `index.sqlite-wal` and
  `history.sqlite-wal` behind). 0.19.0 empties the index's log after a big reconcile, so a later open no longer pays for
  it, but a clean close would make that unnecessary (S), `crates/thoth-host/src/bin/thoth-host-stdio.rs`; check the
  desktop shell's quit too.
- The meaning index reads at most 20,000 pages, so a 50k Space is only 40% covered (M), `MAX_PAGES` in `crates/thoth-host/src/page_meaning.rs`.
- At 50k pages the exact title "Page 25000" was missing from the palette results entirely in 2 of 3 recorded runs (S): prefix match plus the result limit; Task 4 of `docs/superpowers/plans/2026-12-18-0.19.0-thai-search.md` fixes it, then make the bench step fail again (`open_page_not_found` in `tests/e2e/space-bench.e2e.ts`).
- ImportWizard still parses files on the main thread (S).
- macOS Open With checks each file (`check_opened`: canonicalize, metadata) on the app's main thread (S), since
  0.18.0; a file on a share that stops answering freezes every window until the call returns. Check on a worker, then
  open on the main thread after rechecking the Quit state.
- The workspace tree still builds the rows of closed folders (S).
- Measure scrolling a large open list: a flat Space with thousands of pages at the top level, and a folder of thousands
  opened, during Getting ready and in the Shell (S); the space bench only scrolled 100 closed folders
  (`docs/performance.md`). Then decide whether the tree needs windowing (0.19.0 skips off-screen rows with
  `content-visibility` only).
- Tabs restored from the last session do not open while the Getting-ready view shows (S).
- The reconcile that ends a first open (files changed while it indexed) costs about 3 s at 10k, more than a later
  open (S): profile it, and measure it at 50k. Option: buffer watcher events during the first open instead.
- A second window waiting out another window's first open re-walks the whole folder on each retry and has no cancel if
  that window hangs (S).
- A connected app's request to a window still in Getting ready is lost and times out after 15 s (S): the host routes it
  before the window listens. Let the router see readiness, hold the request, or answer "retry".
- Checks in a real window that no person has done yet (S), listed in the ADRs and implementation-plan.md.
- Inline suggestions as you type (bring your own key) (M): researched, no decision.
- Quit: a window whose opening was already under way after the Quit's last look at the windows can be missed and outlive it (S) (`apps/desktop/src-tauri/src/lib.rs`, `QuitDone` and `refuse_while_quitting`).
- Open With during a Quit: the waiting files and a Quit that stops at the same moment can race, so a file may not open (S) (`open_paths`, `DEFERRED`).
- Open With replayed into a window whose save failed is dropped instead of opened after the person resolves it (S) (`apps/desktop/src/app/VaultHost.tsx`).
- Linux: every "Show in Files" says nothing when `xdg-open` starts but finds no file manager (S) (`SystemFileManager::reveal`, `apps/desktop/src-tauri/src/lib.rs`).
- `thoth connect --json` with a settings file it can't read gives `"state":"unknown"` and exit 0 (S): decide on an exit code.
- Claude Desktop and Cursor: an entry the app rewrote with `"type":"stdio"` or an empty `env` counts as changed by hand (S).
- A click on the first folder at the very moment Thoth opens it at start closes it again (S); a second click opens it.
- After Apply in the Review window there is no Undo (S), from the 0.21.0 UX review.
- UX notes from the 0.19.0 check, not picked for it (S each): the Board toolbar wraps to two rows with two similar
  switches; the Board sky looks empty with few pages; Tasks checkboxes are small and "+ date" shows only on hover;
  Home's Timeline link repeats the sidebar's; the sidebar's labels are 10–11 px.
- A file another program writes just as a Private Space opens may stay out of the sidebar until the next change (S, not
  proven): seen once in CI (`private-space.e2e.ts`, "@ links a folder", 2026-12-23). `VaultHost.tsx` starts watching
  without looking again at what changed before the watch began.
- **Packages held back in the 2026-12-25 update (S each, M for the first).** Each needs its own change:
  - `prosemirror-view` 1.43 and later selects text by mouse itself: a selection dragged past the editor's edge stops
    short. Pinned to 1.42.9 in `pnpm-workspace.yaml`; try the newest, then remove the pin.
  - `prosemirror-model` 1.25.13 doubles the time to type in a very long paragraph in Chromium. Pinned to 1.25.12 there too.
  - The OCR program: `oar-ocr` 0.12 (its `zip` 8 has known problems, used only to read Thoth's own signed models) and
    `ort` rc.15 with a new ONNX Runtime. Needs a new OCR module release, as `tokenizers` 1 does for meaning search.
  - `chrono` to `jiff`; `trash` 5.4.2 is that crate's last release, so it needs a replacement.
  - New major versions: `notify` 9, `keyring` 4, `sha2` 0.11, `windows-sys` 0.101, jsdom 31, html-to-image 2, TypeScript
    7.1, pnpm 12, Node 26.

## Waiting on the owner

- Apple signing ($99 a year). SignPath (Windows signing, free) declined on 7 December 2026: apply again when Thoth is
  better known (`docs/deploy/signpath.md`).
- Open GitHub Sponsors, then add `.github/FUNDING.yml`.
- A larger real Notion export, to test the importer (and Notion HTML import).
- The AUR account, the winget CLA. (Thai text marked REVIEW is now reviewed by Codex.)
- Accept the ADRs still marked Proposed (`docs/adr/README.md`).
- Decisions in the content-model ADRs' open questions (ADR-0001 to 0006, 0008).
- Issue templates and an automatic DCO sign-off check (S) after a yes.
