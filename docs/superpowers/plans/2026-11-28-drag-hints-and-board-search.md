# 0.12.4: drag hints and Board filter search, implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every drag says what letting go will do, with an icon, a colour and words. Every place that takes a sidebar drag lights up when the drag starts. A `.md` file dropped from Finder or File Explorer opens. The Board's tag and folder filters take typing and suggest matches.

**Architecture:**
- The shared drag hover state (`space-drag.ts`) gains a `kind`. One `DragChip` component draws every hint: the sidebar badge, the tab drag picture and in-tree moves.
- Drop places read `useSpaceDrag()` and work out once per drag whether they take it, using the same `across` / `privateAcross` the drop itself uses.
- `Select` gains an optional filter field, and the Board turns it on.
- The Finder drop starts with a spike. It ships only if native drag-drop leaves Thoth's own drags and image drops working.

**Tech Stack:** React 19, TypeScript, Vitest + Testing Library (jsdom), Tauri 2 (Rust), plain CSS with the tokens in `packages/ui/src/tokens.css`.

**Spec:** `docs/superpowers/specs/2026-11-28-drag-hints-design.md`, plus the user feedback of 2026-11-28 below.

**Board filter feedback (user screenshot, Windows, Thai UI):**
- The tag filter lists hundreds of tags (`#0284c7/`, `#1A1A1A`, `#autocad`, …) and the only way through is scrolling.
- The user wants to type in both the tag and the folder filters and get suggestions as they type.
- Design:
  - The open list gets a search field at the top, and typing narrows the list.
  - A letter typed on the closed filter opens it with that letter already in the field.
  - "All tags" / "All folders" always stays first.
  - Tags match with or without the `#`.

## Global Constraints

- Work on branch `feat/0.12.4` from main `d7ae02b`. Version 0.12.4.
- Every new word gets English (`packages/app-ui/src/strings/en.ts`) and Thai (`th.ts`); each Thai line ends `// REVIEW`.
- Colour is never the only signal: every chip kind has its own icon and words. Screen readers hear the same words through the existing live region in `SpaceDragBadge`.
- Colours come only from the existing tokens:
  - move and split: `--thoth-accent` / `--thoth-accent-soft`
  - copy: `--thoth-secondary`
  - new window: `--thoth-success`
  - refused: `--thoth-danger`
- Reduced motion: outlines appear with no transition. Add no animation at all.
- Desktop and web share `packages/app-ui`. The web gets chips and outlines, never the Finder drop.
- Non-goals: no hints on clicks, no tips, no mascot coaching. Editor block drags and Board note drags are unchanged. Inside one Space, folders do not outline at drag start.
- Never log a dropped file's path, only counts (as `open_paths` does).

## Review Focus

1. **Alt pressed or released while still over a workspace.** The chip must flip Move ↔ Copy without the pointer moving (dragover keeps firing). Test in Task 2.
2. **A drag cancelled with Escape or dropped outside any target.** Every outline and the chip must go. Test in Task 3.
3. **Filter typed to no matches, then Enter or Tab.** Nothing is chosen, the value is unchanged, and "No matches" shows. Escape returns focus to the filter button. Test in Task 5.
4. **Filter text in Thai, with accents, or with a leading `#`.** "#auto", "auto" and "AUTO" all find `#autocad`, and Thai folder names match. Test in Task 5.
5. **A workspace that refuses (viewer, signed out).** It shows dimmed at drag start, and over it the chip says why in red. It must never show the dashed "takes it" outline. Test in Task 3.

---

### Task 1: The chip

**Files:**
- Create: `packages/app-ui/src/order/DragChip.tsx`
- Modify: `packages/app-ui/src/order/space-drag.ts` (`SpaceHover`, ~line 209)
- Modify: `packages/app-ui/src/order/SpaceDragBadge.tsx`
- Modify: `packages/app-ui/src/ui/Icon.tsx` (add `"blocked"`, a circle with a slash)
- Modify: `packages/app-ui/src/shell.css` (replace `.space-drag-badge*` rules, lines ~168-170)
- Modify: `packages/app-ui/src/strings/en.ts`, `th.ts` (`tree.across`)
- Test: `packages/app-ui/test/drag-chip.test.tsx`

**Interfaces:**
- Produces:
  - `export type DragHintKind = "move" | "copy" | "window" | "split" | "refused"` in `space-drag.ts`.
  - `SpaceHover` gains `kind: DragHintKind`. A refused hover has `kind: "refused"` and `to: null`. `setSpaceHover`'s no-change check compares `kind` too.
  - `export function DragChip({ kind, text, x, y }: { kind: DragHintKind; text: string; x: number; y: number }): JSX.Element` draws `<div className="drag-chip" data-kind={kind} aria-hidden="true">`, fixed at `left: x + 14, top: y + 22`.
    - The icon by kind: move `move-in`, copy `copy`, window `open-tab`, split `sidebar`, refused `blocked`.
    - Then `text`.
    - On `move` only, a `<kbd className="drag-chip-key">` with `strings.tree.across.copyKey`.
  - Strings: `tree.across.copyKey`, en `"⌥ copy"` on Mac, `"Alt copy"` elsewhere. Make it a function of `currentPlatform()` from `keyboard/shortcuts.ts`, or two strings picked in `DragChip`. Thai: `"⌥ คัดลอก"` / `"Alt คัดลอก"` `// REVIEW`.

- [ ] **Step 1: Write the failing test** `drag-chip.test.tsx`:
  - `render(<DragChip kind="move" text="Move to Studio…" x={0} y={0} />)` → `.drag-chip[data-kind="move"]` has text `Move to Studio…` and a `kbd`.
  - `kind="copy"` → no `kbd`.
  - `kind="refused"` → `data-kind="refused"`.
  - `SpaceDragBadge` after `setSpaceHover({ owner: "a", x: 1, y: 2, text: "You are a viewer in Studio.", to: null, kind: "refused" })` → one `.drag-chip[data-kind="refused"]`, and the live region text equals the same words.
- [ ] **Step 2: Run it.** `pnpm -C packages/app-ui exec vitest run test/drag-chip.test.tsx` should FAIL (no module).
- [ ] **Step 3: Implement.**
  - `SpaceDragBadge` renders `<DragChip {...hover} />` in place of its div and keeps its live region.
  - The web client does not render `SpaceDragBadge` today. Add `<SpaceDragBadge />` once in `apps/web/src/WorkspaceApp.tsx`, beside its panes, as the desktop `Shell.tsx:651` does, so the web gets the chips too.
  - Add `kind` to every existing `setSpaceHover` call in `dnd.ts`. For now: refused → `"refused"`, otherwise `modeAtDrop(event)`.
  - CSS:
    - `.drag-chip`: fixed, z-index 1000, pill radius, a 4 px gap, `--thoth-text-small` at weight 600, `--thoth-shadow-pop`, `pointer-events: none`.
    - The icon sits in an 18 px filled circle in the kind's colour with `--thoth-bg` ink.
    - The body uses the soft background. Copy and window have no soft token, so use `color-mix(in srgb, var(--thoth-secondary) 18%, var(--thoth-bg))` and the same with `--thoth-success`.
    - Refused: `--thoth-bg` background and a 1.5 px `--thoth-danger` border.
    - Check contrast in both themes (better-colors skill): body text ≥ 4.5:1.
- [ ] **Step 4: Run it.** The same command should PASS. Run `pnpm -C packages/app-ui exec vitest run test/space-dnd.test.tsx test/dnd.test.tsx` too: still PASS.
- [ ] **Step 5: Commit.** `feat(drag): one chip for every drag hint`

### Task 2: Copy flips live, and moves inside one Space get a chip

**Files:**
- Modify: `packages/app-ui/src/order/dnd.ts` (`hoverAcross` ~178, `hoverOn` ~205, `onDragLeave`/`reset`, `useAcrossDropZone` ~305, `TreeDndOptions`)
- Modify: `apps/desktop/src/features/shell/PrivateTree.tsx` and `packages/app-ui/src/workspace/WorkspaceTree.tsx` (pass `hint`)
- Modify: strings `tree.across` (en/th)
- Test: `packages/app-ui/test/space-dnd.test.tsx`, `packages/app-ui/test/dnd.test.tsx`

**Interfaces:**
- Consumes: `DragHintKind`, `SpaceHover.kind` (Task 1).
- Produces:
  - `TreeDndOptions.hint?(over: string, zone: DropZone): string`, the words for a move inside this tree.
  - New strings: `tree.across.moveInto: (name: string) => "Move into ${name}"` (th `ย้ายเข้า ${name}` // REVIEW) and `tree.across.moveHere: "Move here"` (th `ย้ายมาที่นี่` // REVIEW).
  - In both trees, `hint` returns `moveInto(<the row's title>)` for `inside` and `moveHere` for `before`/`after`. The workspace top row (`TOP`) gives `moveInto(workspace.name)`.

- [ ] **Step 1: Write the failing tests.**
  - `space-dnd.test.tsx`: drag a Private row over a writable workspace row.
    - `dragOver` with `altKey: false` → `currentSpaceHover()?.kind === "move"`.
    - Then `dragOver` on the same row with `altKey: true` → `"copy"`, and the text starts `Copy to`.
  - `dnd.test.tsx`, with a tree given `hint: (id, zone) => \`${zone}:${id}\``:
    - Drag row `a` over the middle of folder `f` → `currentSpaceHover()` is `{ kind: "move", text: "inside:f" }`.
    - After `dragEnd` → `currentSpaceHover()` is `null`.
- [ ] **Step 2: Run them.** `pnpm -C packages/app-ui exec vitest run test/space-dnd.test.tsx test/dnd.test.tsx` should FAIL.
- [ ] **Step 3: Implement.**
  - `hoverOn`: when `to !== null` and `opts.current.hint`, call `setSpaceHover({ owner: \`${owner}\n${to.id}\`, x, y, text: hint(to.id, to.zone), to: null, kind: "move" })`. When `to === null`, `clearSpaceHover` that owner.
  - `reset` and `onDragLeave` already clear by owner. Check that a hover with `to: null, kind: "move"` keeps `useSpaceHoverAt` false and keeps the `hoverOwner` effect (line ~121) from clearing the tree's own drop line. That effect only runs while `drag.current === null`, so it is safe. Leave it unchanged.
- [ ] **Step 4: Run them.** The same command should PASS.
- [ ] **Step 5: Commit.** `feat(drag): copy chip follows Alt; moves within a Space say where`

### Task 3: Places that take the drag light up when it starts

**Files:**
- Modify: `packages/app-ui/src/workspace/WorkspaceTree.tsx` (the workspace row that spreads `topDrop`, ~line 741)
- Modify: `apps/desktop/src/features/shell/Sidebar.tsx` (the Private Space header with `rootDrop`, ~line 222)
- Modify: `packages/app-ui/src/shell.css`
- Test: `packages/app-ui/test/space-dnd.test.tsx`

**Interfaces:**
- Consumes: `useSpaceDrag()` (`space-drag.ts:203`), `across(drag, TOP, true)` (WorkspaceTree) and `privateAcross(servers, drag, "", null, true, …)` (Sidebar).
- Produces: the attribute `data-drop-ready="yes" | "refused"` on the workspace row and the Private Space header, absent when there is no drag or the place is not for it (`across` returned null, for example the drag's own workspace). For `"refused"`, also set `title` to the refusal text.

- [ ] **Step 1: Write the failing tests** in `space-dnd.test.tsx`, with one writable workspace "Studio", one viewer workspace "Family" and the Private tree:
  - `dragStart` on a Private row → Studio's row has `data-drop-ready="yes"` and Family's has `"refused"` with a `title` containing `viewer`.
  - `dragEnd` → no element has `data-drop-ready`.
  - A drag started from Studio → Studio's own row has no `data-drop-ready`, and the Private Space header (desktop test, `apps/desktop/test/` sidebar test if it exists, else skip that assertion and note it) has `"yes"`.
- [ ] **Step 2: Run it.** `pnpm -C packages/app-ui exec vitest run test/space-dnd.test.tsx` should FAIL.
- [ ] **Step 3: Implement.**
  - In each place: `const drag = useSpaceDrag(); const ready = useMemo(() => drag && across(drag, TOP, true), [drag]);`. The rule runs once per drag, never on dragover.
  - Then `data-drop-ready={ready ? (ready.to ? "yes" : "refused") : undefined}`.
  - CSS:
    - `[data-drop-ready="yes"] { outline: 2px dashed var(--thoth-drop-indicator); outline-offset: -2px; }`
    - `[data-drop-ready="refused"] { opacity: .5; }`
    - The existing `[data-drop="inside"]` fill keeps showing over the outline. Add no transitions.
- [ ] **Step 4: Run it.** The same command should PASS.
- [ ] **Step 5: Commit.** `feat(drag): places that take a sidebar drag light up as it starts`

### Task 4: Tab drags use the chip

**Files:**
- Modify: `packages/app-ui/src/tabs/TabBar.tsx` (~line 471-478)
- Modify: `packages/app-ui/src/shell.css` (`.tab-drag-hint` goes)
- Test: the existing TabBar drag test (`grep -l "releaseForWindow\|tab-drag-image" packages/app-ui/test`)

**Interfaces:**
- Consumes: `DragChip` (Task 1).
- Produces: nothing new.

- [ ] **Step 1: Write the failing test.**
  - A tab dragged out of the bar (the existing detach setup) → `.drag-chip[data-kind="window"]` with text `Release to open in a new window`.
  - Over the other pane's split zone → `data-kind="split"` with `Release to split right`.
  - Over the other pane → `data-kind="move"` with `Release to move to this pane`.
- [ ] **Step 2: Run it.** `pnpm -C packages/app-ui exec vitest run <that test file>` should FAIL.
- [ ] **Step 3: Implement.**
  - Keep `.tab-drag-image` with `.tab-drag-label` (the tab's name) and put `<DragChip>` beside it, positioned with the same x/y.
  - The kind is `drag.zone ? (drag.zone === "split" ? "split" : "move") : "window"`, and the text stays as today.
  - Remove `.tab-drag-hint`.
- [ ] **Step 4: Run it.** It should PASS.
- [ ] **Step 5: Commit.** `feat(tabs): tab drags show the drag chip`

### Task 5: Select takes typing (Board filters)

**Files:**
- Modify: `packages/app-ui/src/ui/Select.tsx`
- Modify: `packages/app-ui/src/shell.css` or the file that holds `.select-list` (`grep -rn "\.select-list" packages`)
- Modify: `apps/desktop/src/features/board/BoardTab.tsx:345-346`
- Modify: strings `board` (en/th)
- Test: `packages/app-ui/test/select.test.tsx`, `apps/desktop/test/board-tab.test.tsx`

**Interfaces:**
- Produces:
  - `SelectProps.filter?: { placeholder: string; empty: string }`. Without it, `Select` behaves exactly as today, and every current test still passes.
  - New strings:
    - `board.searchTags: "Search tags"` (th `ค้นหาแท็ก` // REVIEW)
    - `board.searchFolders: "Search folders"` (th `ค้นหาโฟลเดอร์` // REVIEW)
    - `board.noMatch: "No matches"` (th `ไม่พบรายการที่ตรงกัน` // REVIEW)

Behaviour with `filter`:
- Opening puts an `<input className="select-filter">` at the top of the popup and moves focus into it. Its attributes: `role="combobox"`, `aria-autocomplete="list"`, `aria-controls={listId}`, `aria-activedescendant`, `aria-label={placeholder}`, `placeholder`.
- A letter typed on the closed button opens the list with that letter in the field, replacing type-ahead.
- Shown options: option 0 (the "All …" entry) always, then every option where `matchesQuery(o.label, q)` or `matchesQuery(o.label.replace(/^#/, ""), q.replace(/^#/, ""))`. `matchesQuery` is in `ui/SettingsLayout.tsx` and does the Thai and accent folding.
- Active is the first match after option 0 when `q` is non-empty, otherwise the chosen option.
- Keys in the field:
  - Up, Down, PageUp and PageDown move the active option.
  - Enter chooses the active option.
  - Tab chooses it and moves on.
  - Escape closes with no change.
  - The caret keys stay the input's.
- Closing returns focus to the button, and the query clears.
- With no matches beyond option 0, a non-option row `"No matches"` shows after it. Enter then chooses option 0 only when it is active (it is), which leaves an empty filter as it was. A live region (`role="status"`) says the count or `empty`.
- The pointer-down-outside close must treat the field as inside the list.

- [ ] **Step 1: Write the failing tests** in `select.test.tsx`, using a Harness with `filter={{ placeholder: "Search tags", empty: "No matches" }}` and options `All tags`, `#autocad`, `#automation`, `#bot`, `#โครงการ`:
  - Click opens and focus is on `getByRole("combobox", { name: "Search tags" })`.
  - Type `auto` → visible options are `All tags`, `#autocad`, `#automation`, and the active option is `#autocad`.
  - `#AUTO` → the same; `โครง` → `#โครงการ`.
  - `zzz` → only `All tags` and the text `No matches`. Enter → `onChange` is not called, the list closes, and focus is on the button.
  - Escape → closed, value unchanged, focus on the button.
  - On the closed button, `keyDown` `b` → open, the field value is `b`, and `#bot` is active.
- [ ] **Step 2: Run it.** `pnpm -C packages/app-ui exec vitest run test/select.test.tsx` should FAIL on the new cases only.
- [ ] **Step 3: Implement in `Select.tsx`.** Use a `shown` list of the original indices in place of `options` wherever the open list is drawn and navigated. Keep the closed-button behaviour and the placement code as they are.
- [ ] **Step 4: Wire the Board.** In `BoardTab.tsx:345-346`, pass `filter={{ placeholder: t.searchTags, empty: t.noMatch }}` and `filter={{ placeholder: t.searchFolders, empty: t.noMatch }}`. Add one case to `apps/desktop/test/board-tab.test.tsx`: open the tag filter, type part of a tag, choose it, and only that tag's notes show.
- [ ] **Step 5: Run.** `pnpm -C packages/app-ui exec vitest run test/select.test.tsx && pnpm -C apps/desktop exec vitest run test/board-tab.test.tsx` should PASS.
- [ ] **Step 6: Commit.** `feat(board): type to search the tag and folder filters`

### Task 6: Finder / File Explorer drop of a `.md` file (spike first, go/no-go)

**Files:**
- Spike only: `apps/desktop/src-tauri/tauri.conf.json` (`dragDropEnabled`, line 22)
- If go: `apps/desktop/src-tauri/src/lib.rs` (`on_window_event`, ~line 1085; `open_paths`, ~line 663), `apps/desktop/src/main.tsx:18-29`

**Interfaces:**
- Consumes: `open_paths(app, Vec<PathBuf>)` (it already checks `.md`/`.markdown` with `thoth_host::opened::check_opened` and routes to a tab or a window).

- [ ] **Step 1: Spike** on macOS with `pnpm -C apps/desktop tauri dev` and `dragDropEnabled: true`. Check by hand, and write each answer in the PR:
  - (a) Sidebar drags still work: reorder, move into a folder, Private → workspace.
  - (b) Tab drags still work: reorder, split, out to a new window.
  - (c) Board note drags still work.
  - (d) An image dropped from Finder still lands in a page (ADR-0028).
  - (e) `WindowEvent::DragDrop(DragDropEvent::Drop { paths, .. })` arrives.
  - Windows (f): WebView2 is known to stop HTML5 drag-and-drop when native drop is on. Without a Windows PC, treat Windows as **no-go** and leave it off there with a `tauri.windows.conf.json` override.
- [ ] **Step 2: Decide.**
  - **Go** only if (a)-(e) all pass on macOS.
  - **No-go:** set it back to `false`, add "Finder drop of .md files" to `docs/backlog.md` with the spike's findings, and skip to Task 7. Tell the owner in the PR body.
- [ ] **Step 3 (go): Write the failing test.**
  - A Rust unit test for `fn dropped_markdown(paths: &[PathBuf]) -> Vec<PathBuf>`: it keeps only `.md` / `.markdown` (any case) and keeps their order.
  - The input `["a.md", "b.png", "C.MARKDOWN"]` → `["a.md", "C.MARKDOWN"]`.
- [ ] **Step 4 (go): Implement.**
  - On `DragDrop(Drop { paths, .. })`, call `open_paths(window.app_handle(), dropped_markdown(&paths))`.
  - Log only the count of other files ignored.
  - If spike (e) showed the webview still gets `dragover` for files: in `main.tsx`, while files are dragged, show a `DragChip` with `kind="window"` and `tree.across.openFile` ("Open in Thoth", th `เปิดใน Thoth` // REVIEW). Otherwise show none, and say so in the PR, because the spec's refused chip for other files then cannot be drawn.
  - Image drops keep reaching the page only if spike (d) passed, which it must have for a go.
- [ ] **Step 5 (go): Run.** `cargo test -p thoth-desktop --lib dropped_markdown && cargo clippy -p thoth-desktop --all-targets -- -D warnings` should PASS.
- [ ] **Step 6: Commit.** `feat(desktop): open a Markdown file dropped on a window`, or `docs(backlog): Finder .md drop needs native drag-drop` on no-go.

### Task 7: Release 0.12.4 files

**Files:** `apps/desktop/package.json`, `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/Cargo.toml` (then `cargo update -p thoth-desktop --offline`), `apps/server/package.json`, `CHANGELOG.md`, `CHANGELOG.th.md`

- [ ] **Step 1: Bump** 0.12.3 → 0.12.4 in the four files and `Cargo.lock`.
- [ ] **Step 2: Changelog.** Add `## [0.12.4] - <date>` / `### Added` with one line per shipped feature (drag chip and outlines; Board filter search; the Finder drop only if Task 6 was a go). Use the same number of entries in Thai, each marked `<!-- REVIEW -->`, plus the `[0.12.4]` compare link in both files.
- [ ] **Step 3: Check.**
  - `node scripts/release-notes.ts v0.12.4 --no-post` should PASS.
  - Full local check: `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`, `cargo test -p thoth-host -p thoth-desktop`, `pnpm -s typecheck`, `pnpm -C packages/app-ui exec vitest run`, `pnpm -C apps/desktop exec vitest run`. All should PASS.
- [ ] **Step 4: Commit** `release: 0.12.4`. Then open the PR and stop. Tagging waits for the owner's go.
