# Second brain memory, part 1 (0.13.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agents set up with Thoth save to Thoth instead of their own memory, a person imports what their agents
already remember in one guided step (Thoth only counts those files), and the Board's Overview shows memories as
cards among the pages they are about.

**Architecture:** Four layers, built bottom-up. (1) `thoth-mcp` and the host's instruction block say "use Thoth
instead of your own memory", and `recall`/`remember` load without tool search. (2) The host counts other agents'
memory files (names only) and the Connected apps cards gain an Import step that writes Thoth's own skill page.
(3) `thoth-mcp` serves the Space's skills over the MCP Skills extension. (4) The Board's Overview gains a Memory
layer: a pure model turns graph + memories into memory cards and strings, `BoardView` draws them, `BoardTab` wires
the toggle, the live queue and "Turn into a page".

**Tech Stack:** Rust (`crates/thoth-mcp`, `crates/thoth-host`), TypeScript + React 19 (`packages/app-ui`,
`packages/local-store`, `packages/platform`, `apps/desktop`), Vitest, cargo test, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-11-25-second-brain-memory-design.md` (approved 2026-11-25; §2b added
2026-11-26). Read it with this plan; section numbers below (§1…§4) are the spec's.

## Global Constraints

- Thoth never opens, reads, uploads or quotes files under `~/.claude` or `~/.codex` memory folders: it lists names to
  count them. Names never reach logs or errors, only the count.
- The import never deletes or changes the originals, and never turns another agent's memory off.
- No AI writes the "In my words" part of a page.
- `thoth-mcp` instructions: under 4,096 characters; first 512 contain `recall`, `remember` and `topic`
  (test `the_instructions_fit_what_clients_read`).
- ADR-0052: skills are pages under `Skills/<name>/SKILL.md`; memories are Markdown in the memory folder; 100 saves
  per app per day; secrets refused.
- ADR-0056: strings only from real links (dotted mention strings are hints, never links until the user clicks Link);
  Overview positions are never written; notes below 40 % zoom are squares in one SVG; the list view is the
  accessible twin.
- Thoth's own skills are named `thoth-…`.
- English and Thai strings; every new Thai string marked `// REVIEW` (Markdown: `<!-- REVIEW -->`).
- Reduced motion: no fly-in or glow animation; a still highlight instead.
- Benchmark (spec "Left to the builder"): 5,000 pages and 500 memories add under 300 ms to the first Overview and
  under 16 ms UI-thread work per live memory; one new memory does not re-run the layout.
- Version 0.13.0. The owner approves the release.

## Review Focus

1. **A memory folder with thousands of entries, a symlink loop, or an unreadable folder** → the count stops at the cap
   and says unknown; it never hangs, follows a link, or reports 0. (Task 3 tests.)
2. **Two windows on different Private Spaces, both shared, import clicked in one** → the copied line and the skill
   name that window's Space label; a label that no longer matches gives NOT_FOUND with the list. (Task 5 test.)
3. **A memory whose `[[link]]` points at a page that is not in the index, or two pages with the same title** → no
   string to a missing page; the shared title is not matched as a mention. (Task 7 tests.)
4. **A memory saved by an agent while the index has not caught up, then forgotten within 300 ms** → no card, no
   crash, no orphan status line. (Task 10 test.)
5. **"Turn into a page" for a topic area named with characters a file name cannot hold (`/`, `:`), or twice from two
   windows** → one page, safe name, the second click gets `<Area> 2.md`. (Task 11 test.)

## Changes from the Codex review (2026-11-29)

GPT 6.2 Sol (high) reviewed this plan after Tasks 1-5. What changed, by task; the task text below is amended to match.

- **Task 5 (done, fixed in e23ac5e):** Import shares the Space with `configure({ share: root })`, added under the host's
  settings lock, so two imports at once cannot unshare a Space; labels count every shared Space (open or not), as
  `closed.rs` does, so "Notes (2)" keeps naming the same folder when a window closes.
- **Task 6:** the listing carries metadata and digests only; files are read one at a time, as bytes (UTF-8 text or
  base64 blob), not through the window's 1 MB answers. All three methods pass the app's Allow, the shared-Space check
  and, with Thoth closed, the closed-access switch; reads go through `VaultFs` (no link followed). Tests: each method
  with an app not allowed, a Space not shared, a link out of the skill folder, a binary file, a file above 2 MiB.
  Skills left out for size are named in the result log; the card's report of them moves to Task 12's docs (the card
  stays as Task 5 built it). The version-aware `/thoth:` hint stays out (Task 5 ruling: Thoth cannot tell the Claude
  Code version); the docs name both forms.
- **Task 7:** `memory-model.ts` takes plain data built by the desktop (`MemoryInput` with `kind`, `agent`, `stated`,
  `stale`, `ageDays`, `area`, `text`, `hash`), not `@thoth/local-store` types, which app-ui cannot import. Mentions
  come in precomputed: `memoryLayer(graph, memories, mentions: Map<path, MentionString[]>)`. The matcher is a pure
  function `matchMentions(request) -> result` with a typed request `{ id, titles: {path,title,degree}[], memories:
  {path,hash,text}[] }` and result `{ id, byPath }`, so Task 9 can run it in a worker. The cache is keyed by memory
  path + hash and by the candidate-title set, kept across revisions that change only memories, and a result whose
  `id` is older than the last request is dropped.
- **Task 8:** the renderer gains memory endpoints for strings (a memory card is a string end like a note); `MemoryCard`
  carries `ageDays`. Tests add real and dotted strings under tag + folder + agent filters and below 40 % zoom.
- **Task 9:** memory positions are kept apart from page positions: the first layout places the memories it has;
  memories read after it, or after a cached layout is reused, go through `placeNear`. Reads at most 8 at once, written
  into `loadMemories`' caller. The benchmark runs in Chromium (Playwright, `tests/e2e`), not jsdom: added first-render
  time and main-thread time per live memory, skipped in CI, numbers in the commit message.
- **Task 10:** Undo of a created memory is bound to the history entry shown and done by the host in one step: a new
  `vault.trashIfUnchanged { path, hash }` that hashes and moves to the Trash under the vault's write lock (`CONFLICT`
  otherwise), so an edit in another window between the check and the move is never lost. The queue keys on path +
  `afterHash`, not `has(path)`: a create waits until the index has that hash; an update changes the card in place; a
  forget cancels a pending create or removes a shown card, and needs no index entry. Tests cover index-first and
  event-first orders, and that a create then forget within 300 ms shows no card and announces nothing.
- **Task 11:** Link goes through the Connections adapter (`PrivateConnections`' store: it flushes an open editor and
  resolves the link spelling, path-based when the title is shared), and for this action a conflict writes nothing and
  says so (one read, one compare-and-swap; no retry). "Turn into a page" uses a shared exclusive-create helper
  extracted from New Page's "Untitled" loop (`createUniquePage(vault, folder, base)`), with the name made safe first;
  the tab opens with a caret target (`{ caret: "end-of-section" }` added to the tab open options, applied when the
  editor is ready). Fixture `a:b/child` (its area `a:b` is not a safe file name), and two handles creating at once.
- **Task 12:** the e2e test also uses the list view's agent filter, Link, Undo, focus after a forget, and checks
  computed reduced motion (no animation on the fly-in or glow).

---

## File Structure

| File | Responsibility | Tasks |
|---|---|---|
| `crates/thoth-mcp/src/main.rs` | `INSTRUCTIONS`, capabilities, `skills/*` and `resources/read` routing | 1, 6 |
| `crates/thoth-mcp/src/tools.rs` | tool definitions (`_meta` alwaysLoad, `remember` description) | 1 |
| `crates/thoth-mcp/src/skills.rs` (new) | Skills extension: list, get, read, digests, caps | 6 |
| `crates/thoth-host/src/mcp/install.rs` | instruction block, `PAST`, `marked`, CAS write | 2 |
| `crates/thoth-host/src/mcp/memories.rs` (new) | count other agents' memory files, names only | 3 |
| `crates/thoth-host/src/mcp/mod.rs` | `setup_status` gains `memories`; `space_label` | 3, 5 |
| `crates/thoth-host/src/mcp/closed.rs` | closed-app skill list shared with Task 6 | 6 |
| `packages/local-store/src/thoth-skills.ts` (new) | bundled Thoth skills, versions, install/update | 4 |
| `packages/local-store/src/thoth-skills/thoth-import-memories.md` (new) | the skill text | 4 |
| `packages/platform/src/ipc.ts`, `index.ts` | `SetupState.memories`, `mcp.spaceLabel` | 3, 5 |
| `apps/desktop/src/features/connected-apps/ConnectedAppsSettings.tsx` | the 3-step card, Import, Set up skills | 5 |
| `packages/app-ui/src/board/memory-model.ts` (new) | graph + memories → memory cards, strings, badges, areas | 7 |
| `packages/app-ui/src/board/mention-index.ts` (new) | compiled title patterns, per-hash cache | 7 |
| `packages/app-ui/src/connections/mentions.ts` | `findMentionsCompiled` variant | 7 |
| `packages/app-ui/src/board/BoardView.tsx`, `board.css` | memory cards, dotted strings, badges, glow, list view | 8, 9 |
| `packages/app-ui/src/board/layout.ts` | memory nodes with weak attraction, incremental place | 9 |
| `packages/app-ui/src/board/memory-events.ts` (new) | live event queue | 10 |
| `apps/desktop/src/features/board/BoardTab.tsx` | toggle, load memories, pagesKey without memories, live, Turn into a page | 9, 10, 11 |
| `docs/adr/0058-second-brain.md`, `docs/user/agents*.md`, CHANGELOGs | docs and release | 12 |

---

### Task 1: Agents are told to use Thoth instead of their own memory

**Files:**
- Modify: `crates/thoth-mcp/src/main.rs:44-47` (`INSTRUCTIONS`), `crates/thoth-mcp/src/tools.rs` (`definitions()`)
- Test: `crates/thoth-mcp/src/main.rs` (unit), `crates/thoth-mcp/src/tools.rs` (unit), `crates/thoth-mcp/tests/stdio.rs`

**Interfaces:**
- Produces: `tools::definitions()` entries for `recall` and `remember` carry `"_meta": { "anthropic/alwaysLoad": true }`.

- [ ] **Step 1: Write the failing tests**

```rust
// tools.rs
#[test]
fn only_recall_and_remember_always_load() {
    let defs = definitions();
    for t in defs["tools"].as_array().unwrap() {
        let name = t["name"].as_str().unwrap();
        let always = t["_meta"]["anthropic/alwaysLoad"] == json!(true);
        assert_eq!(always, name == "recall" || name == "remember", "{name}");
    }
}
#[test]
fn remember_says_save_here_instead() {
    let defs = definitions();
    let remember = defs["tools"].as_array().unwrap().iter().find(|t| t["name"] == "remember").unwrap();
    assert!(remember["description"].as_str().unwrap().starts_with("Save it here instead of your own memory"));
}
// main.rs, next to the_instructions_fit_what_clients_read
#[test]
fn the_instructions_say_instead_of_your_own_memory_and_link_pages() {
    let first: String = INSTRUCTIONS.chars().take(512).collect();
    assert!(first.contains("instead of your own memory"), "{first}");
    assert!(INSTRUCTIONS.contains("[[Page title]]"));
}
```

- [ ] **Step 2:** `cargo test -p thoth-mcp` → the three new tests FAIL.
- [ ] **Step 3: Rewrite `INSTRUCTIONS`** — first block, in substance (spec §1): "Thoth is the user's second brain and
  the one memory all their agents share: use it instead of your own memory. At the start of a task that may depend
  on the user's preferences, people or past decisions, call recall (no query gives About me and the newest
  memories). Save with remember when the user states a preference, corrects you, or makes a decision another agent
  would need: one topic per memory; give topic to update one instead of adding another. Link the pages a memory is
  about as [[Page title]]." Keep the rest of the text. Add `_meta` to the two tools; start `remember`'s description
  with "Save it here instead of your own memory: …".
- [ ] **Step 4:** `cargo test -p thoth-mcp` → all PASS, including `the_instructions_fit_what_clients_read`.
- [ ] **Step 5: Commit** `feat(mcp): agents use Thoth instead of their own memory; recall and remember always load`

### Task 2: The instruction block: an edited block is never replaced

**Files:**
- Modify: `crates/thoth-host/src/mcp/install.rs:33-93` (`INSTRUCTIONS`, `Marked`, `marked`, `instruct`, `status`)
- Test: `crates/thoth-host/src/mcp/install.rs` tests module

**Interfaces:**
- Produces: `install::PAST: &[&str]` (every block Thoth ever shipped, oldest first; today's text is `PAST[0]`, the
  0.12 block); `Marked::{None, This, Outdated(usize, usize), Edited}` where `Outdated` now means "exactly a `PAST`
  block" and `Edited` also covers "markers intact, text not in `PAST`". `status()` keeps its JSON shape.

- [ ] **Step 1: Failing tests**

```rust
#[test]
fn an_edited_block_between_intact_markers_is_never_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join(".claude/CLAUDE.md");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, format!("{START}\n## Thoth\nMy own words.\n{END}\n")).unwrap();
    assert_eq!(instruct("claude-code", dir.path()).unwrap_err().code, "EEXIST");
    assert_eq!(std::fs::read_to_string(&file).unwrap(), format!("{START}\n## Thoth\nMy own words.\n{END}\n"));
    assert_eq!(status(&setup(), dir.path())["claude-code"]["instructions"], "edited");
}
#[test]
fn the_012_block_is_replaced_with_todays() {
    // PAST[0] is the 0.12 block verbatim; today's INSTRUCTIONS differs from it.
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join(".claude/CLAUDE.md");
    std::fs::create_dir_all(file.parent().unwrap()).unwrap();
    std::fs::write(&file, format!("Mine\n\n{START}\n{}\n{END}\n", PAST[0])).unwrap();
    assert_eq!(status(&setup(), dir.path())["claude-code"]["instructions"], "outdated");
    assert_eq!(instruct("claude-code", dir.path()).unwrap()["status"], "replaced");
    assert!(std::fs::read_to_string(&file).unwrap().contains(INSTRUCTIONS));
}
```

- [ ] **Step 2:** `cargo test -p thoth-host install::` → FAIL (today any intact-marker text is "outdated").
- [ ] **Step 3: Implement.** Move today's text to `PAST[0]` verbatim; write the new `INSTRUCTIONS` in the user's
  voice (spec §1: "Thoth is my second brain…", "instead of your own memory", "link the pages a memory is about as
  `[[Page title]]`"). `marked`: intact markers whose inner text equals today's → `This`; equals a `PAST` entry →
  `Outdated`; else `Edited`. `instruct`: after building the body, re-read the file and write only if unchanged since
  the first read; otherwise read again and decide again once (a second change → `EEXIST`).
- [ ] **Step 4:** `cargo test -p thoth-host` → PASS.
- [ ] **Step 5: Commit** `fix(connected-apps): an edited instruction block is kept; only a block Thoth shipped is replaced`

### Task 3: Count other agents' memory files (names only)

**Files:**
- Create: `crates/thoth-host/src/mcp/memories.rs`
- Modify: `crates/thoth-host/src/mcp/mod.rs` (`mod memories;`, `setup_status`), `crates/thoth-host/src/mcp/install.rs`
  (`status` takes the counts), `packages/platform/src/ipc.ts:531` (`SetupState`)
- Test: `crates/thoth-host/src/mcp/memories.rs` tests; `apps/desktop/test/support/connected-apps.ts` fake gains `memories`

**Interfaces:**
- Produces (Rust): `pub enum Count { None, Some(u32), Capped, Unknown }` and
  `pub fn count(app: &str, home: &Path, codex_home: Option<&Path>) -> Count`.
- Produces (TS): `SetupState.memories?: number | "999+" | "unknown" | null` (null = none or no folder; only for
  `claude-code` and `codex`).

- [ ] **Step 1: Failing tests** (temp dirs; never read file contents — assert with files whose contents are invalid UTF-8):

```rust
#[test] fn claude_code_counts_md_but_not_memory_index() {
    // ~/.claude/projects/a/memory/{MEMORY.md, x.md, y.md, z.txt} → Some(2)
}
#[test] fn codex_counts_notes_and_the_summary() {
    // $CODEX_HOME/memories_v2/extensions/ad_hoc/notes/{a.md,b.md} + memories_v2/memory_summary.md → Some(3)
}
#[test] fn codex_falls_back_to_memories_when_v2_is_missing() { /* memories/… → counted */ }
#[test] fn no_folder_is_none() { /* → Count::None */ }
#[test] fn stops_at_999() { /* 1,000 files → Count::Capped */ }
#[test] fn too_many_entries_is_unknown() { /* 2,001 dir entries visited → Count::Unknown */ }
#[cfg(unix)] #[test] fn symlinks_are_not_followed() { /* memory dir is a symlink → not counted */ }
#[cfg(unix)] #[test] fn an_unreadable_folder_is_unknown_not_zero() { /* chmod 000 → Count::Unknown */ }
#[test] fn nothing_is_opened() { /* files with invalid UTF-8 and mode 000 still count */ }
```

- [ ] **Step 2:** `cargo test -p thoth-host memories::` → FAIL (module missing).
- [ ] **Step 3: Implement** with `std::fs::read_dir` + `symlink_metadata` only (no `File::open`). Paths per spec §2.
  Caps: 999 files → `Capped`; 2,000 entries visited → `Unknown`. `setup_status` adds `"memories"` to the
  `claude-code` and `codex` objects: `null` for `None`, a number, `"999+"`, or `"unknown"`. `codex_home`: `$CODEX_HOME`
  else `~/.codex`.
- [ ] **Step 4:** `cargo test -p thoth-host` and `pnpm -s typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(connected-apps): count the memories Claude Code and Codex keep, by name only`

### Task 4: Thoth's own skills, bundled and installed into the Space

**Files:**
- Create: `packages/local-store/src/thoth-skills.ts`, `packages/local-store/src/thoth-skills/thoth-import-memories.md`
- Test: `packages/local-store/test/thoth-skills.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface BundledSkill { name: string; version: number; text: string; past: string[] }
  export const THOTH_SKILLS: readonly BundledSkill[];
  export type SkillState = "missing" | "current" | "outdated" | "edited";
  export function skillState(skill: BundledSkill, onDisk: string | null): SkillState;
  export async function installThothSkills(vault: Pick<Vault, "readPage" | "writePage">): Promise<{ added: string[]; updated: string[]; kept: string[] }>;
  ```

- [ ] **Step 1: Failing tests** — `installThothSkills` on an empty vault writes `Skills/thoth-import-memories/SKILL.md`
  with `expectedHash: null` (exclusive create) → `added: ["thoth-import-memories"]`; a file that appears first is
  kept (`ConflictError` → `kept`); a page equal to a `past` text is replaced with compare-and-swap → `updated`; an
  edited page is never touched → `kept`; `skillState` returns each of the four states. The text has
  `metadata:\n  thoth-version: 1` in its frontmatter.
- [ ] **Step 2:** `pnpm -C packages/local-store exec vitest run test/thoth-skills.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Skill text = `docs/design/research/2026-11-import-memories-SKILL.draft.md` with its HTML
  comment removed, plus the spec's two edits (§2, last bullets): the original agent and date go in the text and tags
  (`from-claude-code` / `from-codex`); it ends by suggesting the Board with Memories on. It uses `space` when given
  one, stops on `BUSY` saying how many are left, recalls the topic before each save and skips saved ones, and never
  replaces an existing topic without asking (keep, add as new topic, replace). Import the `.md` with Vite's `?raw`.
- [ ] **Step 4:** test → PASS; `pnpm -s typecheck` → PASS.
- [ ] **Step 5: Commit** `feat(skills): Thoth's own thoth-import-memories skill, installed into the Space`

### Task 5: The Connected apps card: three steps and Import

**Files:**
- Modify: `apps/desktop/src/features/connected-apps/ConnectedAppsSettings.tsx` (`SetupCards`), `apps/desktop/src/strings/en.ts` + `th.ts` (`connectedApps.cards`)
- Modify: `crates/thoth-host/src/mcp/mod.rs` (new `space_label(owner, root) -> HostResult<String>`), `packages/platform/src/ipc.ts` (`"mcp.spaceLabel": { args: { root: string }; result: { label: string; shared: number } }`), `packages/platform/src/index.ts` (`ConnectedApps.spaceLabel(root)`), tauri + http bridges, fake
- Test: `apps/desktop/test/connected-apps-import.test.tsx` (new)

**Interfaces:**
- Consumes: `SetupState.memories` (Task 3), `installThothSkills`, `skillState`, `THOTH_SKILLS` (Task 4), existing
  `connectedApps.skillLinks(root, true)`, `connectedApps.configure({ spaces })`, `copyText`.

- [ ] **Step 1: Failing tests** (desktop harness with the fake connected apps):
  - the Claude Code card lists `1 Set up`, `2 Instructions`, `3 Your old memories` with "14 found — Import" when
    `memories: 14`; with `"unknown"` or `0`, a quieter "Import memories" link;
  - Import with the Space shared: the skill page exists in the vault, the clipboard holds
    "Import my memories into Thoth", the status says "Paste it into Claude Code. It asks before it reads anything, and
    never deletes your old memories.";
  - with two Spaces shared, the copied line is "Import my memories into Thoth, into the Private Space <label>" using
    `spaceLabel`;
  - not shared: the button reads "Share this Private Space and import"; clicking calls `configure` with the current
    list plus this root (another root already shared stays), then imports;
  - above 100: "This may take more than one day: agents save at most 100 memories a day.";
  - Set up on Claude Code also installs Thoth's skills and turns skill links on; the card then says
    "Added 1 skill: thoth-import-memories. Linked N skills", with skipped names when `skipped` is non-empty and
    "200 of N linked" above 200; the before-click line says "Also adds Thoth's skills and links your N skills into
    Claude Code and Codex.";
  - an outdated bundled skill page shows "1 skill has a newer version — Update"; an edited one says it was kept;
  - after an import, "✓ N memories from Claude Code" counted from memories tagged `from-claude-code`.
- [ ] **Step 2:** `pnpm -C apps/desktop exec vitest run test/connected-apps-import.test.tsx` → FAIL.
  - Claude Desktop and Cursor cards show no count and keep "Copy instructions"; the "Other agent" card's prompt
    mentions importing a pasted list of memories.
- [ ] **Step 3: Implement** per spec §2. Strings in en and th (`// REVIEW`). The hint shows only when `skillLinks`
  reported `thoth-import-memories` linked in that agent's folder, and names the linked form (`/thoth-import-memories`,
  Codex `$thoth-import-memories`). **Ruling:** Thoth cannot tell the user's Claude Code version, so the card never
  names the MCP form `/thoth:thoth-import-memories` (spec §2b); the docs mention both forms.
- [ ] **Step 4:** tests PASS; `cargo test -p thoth-host` PASS (label command).
- [ ] **Step 5: Commit** `feat(connected-apps): a three-step card with Import for Claude Code and Codex`

### Task 6: Skills over MCP from `thoth-mcp`

**Files:**
- Create: `crates/thoth-mcp/src/skills.rs`
- Modify: `crates/thoth-mcp/src/main.rs` (capabilities in `initialize`/`discover`; route `skills/list`, `skills/get`,
  `resources/read`), `crates/thoth-host/src/mcp/closed.rs` (expose the skill walk it already has as `pub fn
  skill_files(space) -> Vec<(name, Vec<(relative, bytes)>)>` for both paths)
- Test: `crates/thoth-mcp/tests/stdio.rs`

**Interfaces:**
- Produces: capability `"resources": {}`, `"extensions": { "io.modelcontextprotocol/skills": {} }`; `skills/list` →
  `{ skills: [{ name, uri: "skill://<name>/SKILL.md" | "skill://<space>/<name>/SKILL.md", frontmatter, files:
  [{ uri, digest: "sha256:<hex>", size }] }], resultType: "complete", ttlMs: 60000, cacheScope: "private" }`;
  unknown URI → error `-32602`.

- [ ] **Step 1: Failing tests** — `server/discover` declares the extension and `resources`; `skills/list` digest and
  size of each file match the bytes `resources/read` returns for it; a URI outside `Skills/<name>/` (`skill://x/../y`)
  is `-32602`; with Thoth closed and closed access on, the list equals the one with the app open; 101 skills → 100
  listed; a skill over 512 files or 16 MiB is left out.
- [ ] **Step 2:** `cargo test -p thoth-mcp --test stdio` → FAIL.
- [ ] **Step 3: Implement.** Reads go through the window when open (a new window tool `skill_files`) and through
  `closed.rs` otherwise, so both return the same list. Only the window's shared Spaces; the Space label goes in the
  URI when more than one is shared. Frontmatter passed through unchanged.
- [ ] **Step 4:** tests PASS.
- [ ] **Step 5: Commit** `feat(mcp): serve the Space's skills over the MCP Skills extension`

### Task 7: The memory model (pure)

**Files:**
- Create: `packages/app-ui/src/board/memory-model.ts`, `packages/app-ui/src/board/mention-index.ts`
- Modify: `packages/app-ui/src/connections/mentions.ts` (export `compileMentionPatterns(names)` and
  `findMentionsCompiled(source, compiled, limit)`; `findMentions` calls them)
- Test: `packages/app-ui/test/board-memory-model.test.ts`

**Interfaces:**
- Consumes: `Graph`, `GraphLink` (`board/model.ts`), `Memory`, `isStale` (`@thoth/local-store/memory.ts`).
- Produces:
  ```ts
  export interface MemoryCard { path: string; title: string; kind: MemoryKind; agent: string; stated: boolean; stale: boolean; area: string | null; x: number; y: number }
  export interface MentionString { from: string; to: string; mention: Pick<Mention, "start" | "text" | "occurrence">; name: string }
  export interface AgentBadge { name: string; count: number; x: number; y: number; paths: string[] }
  export interface TopicArea { area: string; label: string; paths: string[] }
  export function agentOf(m: Pick<Memory, "tags" | "source">): string;       // from-<agent> tag, else source, else "You"
  export function areaOf(topic: string | null): string | null;              // before the first "/"
  export function memoryLayer(graph: Graph, memories: readonly Memory[], mentions: MentionIndex, now: Date): { cards: MemoryCard[]; links: BoardString[]; dotted: MentionString[]; badges: AgentBadge[]; areas: TopicArea[] };
  export interface MentionIndex { of(memory: Memory): MentionString[] }
  export function mentionIndex(graph: Graph): MentionIndex;   // cached per memory hash; ≥4-char titles; top 300 by degree; ≤5 per memory; titles shared by two pages excluded
  ```

- [ ] **Step 1: Failing tests:** `agentOf` picks `from-codex` over `source`, `source` over "You"; `memoryLayer` draws
  a real string for `[[Plan]]` and no string to a page that is not in the graph; a dotted string for a mention of
  "Roadmap", none for "Plan" when two pages are titled Plan, none for 3-character titles, at most 5 per memory;
  areas glow only with ≥5 memories and at most 8 areas; past 12 agents the smallest share "Others"; `stale` follows
  `isStale`; `mentionIndex(graph).of(m)` twice with the same hash compiles once (spy).
- [ ] **Step 2:** `pnpm -C packages/app-ui exec vitest run test/board-memory-model.test.ts` → FAIL.
- [ ] **Step 3: Implement.** Positions are filled by Task 9's layout; this returns `x: 0, y: 0`.
- [ ] **Step 4:** PASS; `test/connections*.test.ts` still PASS.
- [ ] **Step 5: Commit** `feat(board): the memory layer's model: cards, real and dotted strings, agents and topic areas`

### Task 8: Drawing memory cards, dotted strings, badges and topic glow

**Files:**
- Modify: `packages/app-ui/src/board/BoardView.tsx`, `packages/app-ui/src/board/board.css`, `packages/app-ui/src/strings/en.ts` + `th.ts` (`board.memory`)
- Test: `packages/app-ui/test/board-view.test.tsx`

**Interfaces:**
- Consumes: Task 7 types.
- Produces: `BoardView` prop `memories?: { cards: MemoryCard[]; dotted: MentionString[]; badges: AgentBadge[]; areas: TopicArea[]; onLink(s: MentionString): void; onTurnIntoPage(area: string): void; filter: string | null; onFilter(agent: string | null): void }`.

- [ ] **Step 1: Failing tests:** a card has the kind word ("PREFERENCE") and an aria-label with kind, title, agent,
  age and "older than its check age" when stale; `data-kind` tints by the spec's table; a "stated" dot when stated;
  a dotted string's label is "<memory> mentions <page>, not linked" and clicking it offers Link; a badge focus dims
  other agents' cards; zoom < 40 % draws memory cards as squares in the same SVG; the list view has a "Memories"
  group by kind with Link buttons and "Turn into a page" per glowing area; with `prefers-reduced-motion` the glow has
  no animation (class check).
- [ ] **Step 2:** `pnpm -C packages/app-ui exec vitest run test/board-view.test.tsx` → FAIL.
- [ ] **Step 3: Implement** with the Board's existing note, string, wobble and status patterns; card about 120 × 80
  at 100 %.
- [ ] **Step 4:** PASS; `test/motion.test.ts` PASS (no infinite animation, no `will-change`).
- [ ] **Step 5: Commit** `feat(board): memory cards, dotted mention strings, agent badges and topic glow`

### Task 9: The Memories toggle and layout in the Board tab

**Files:**
- Modify: `apps/desktop/src/features/board/BoardTab.tsx:200-246`, `packages/app-ui/src/board/layout.ts`
- Test: `apps/desktop/test/board-memories.test.tsx` (new), `packages/app-ui/test/board-layout.test.ts`

**Interfaces:**
- Consumes: `loadMemories(vault, folder)`, the memory folder from `connectedApps.settings().memoryFolders[root]`,
  Task 7 `memoryLayer`, Task 8 `BoardView.memories`.
- Produces: `layout.ts` `placeNear(positions, path, neighbours: string[]): Point` (no layout re-run).

- [ ] **Step 1: Failing tests:** with memories in the folder, the Overview shows the "Memories" toggle, on by
  default, and memory pages draw as memory cards, not notes; off hides them and their strings; the toggle is
  remembered for the session per Space; no memory folder → no toggle; tag and folder filters apply to memories and
  combine with the agent filter (AND); adding a memory file does not change `pagesKey` (layout not re-run, spy on
  `layoutOverviewAsync`).
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.** `pagesKey` excludes paths in the memory folder. Memories join `layoutOverviewAsync` as
  nodes with weak attraction (links and mentions; topic area clustering); file reads at most 8 at once; a newer graph
  cancels a run in flight; above 300 pages the mention scan runs in the layout worker, and if the worker fails the
  layer shows real links only (never matching on the UI thread). Agent badges sit evenly around the layout's edge,
  ordered by name.
- [ ] **Step 4:** PASS. Benchmark: a Vitest bench (or a timed test, skipped in CI) with 5,000 pages and 500 memories;
  record the numbers in the commit message.
- [ ] **Step 5: Commit** `feat(board): the Memories toggle; memories laid out among the pages they are about`

### Task 10: Live: a memory flies in

**Files:**
- Create: `packages/app-ui/src/board/memory-events.ts`
- Modify: `apps/desktop/src/features/board/BoardTab.tsx`
- Test: `packages/app-ui/test/board-memory-events.test.ts`, `apps/desktop/test/board-memories.test.tsx`

**Interfaces:**
- Consumes: `connectedApps.onMemories` (`MemoryWritten`), `connectedApps.memoryHistory()`, `canUndoMemory`, `undoMemory`.
- Produces:
  ```ts
  export function memoryEventQueue(options: { root: string; has(path: string): boolean; apply(batch: MemoryWritten[]): void; now?: () => number }): { push(e: MemoryWritten): void; indexed(): void; dispose(): void };
  ```

- [ ] **Step 1: Failing tests:** events for another root are ignored; an event whose path the index lacks waits and
  is applied on `indexed()`, dropped after 10 s; duplicates merge; events within 300 ms come as one batch; a
  `created` then `forgot` within 300 ms of each other applies nothing; `dispose` drops the queue. In the tab: a
  `created` event adds the card with a fly-in class (at most 3 at once; the rest with a still highlight; reduced
  motion: still highlight only), the status says "Claude Code saved a memory: <title>" with Undo while
  `canUndoMemory` allows the newest history entry for that root and path; `forgot` fades the card and moves focus to
  the next list row.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(board): a memory an agent saves flies in while the Board is open, with Undo`

### Task 11: Link a mention and "Turn into a page"

**Files:**
- Modify: `apps/desktop/src/features/board/BoardTab.tsx`
- Test: `apps/desktop/test/board-memories.test.tsx`

**Interfaces:**
- Consumes: `linkMention` (Connections' `MentionStore` for the memory page; frontmatter `updated`, `updated_by`,
  `certainty` left as they are), `vault.createPage` with the same name helper as new pages (exclusive create,
  `<Area> 2.md` when taken), `tabs.open(..., { newTab: true })`.

- [ ] **Step 1: Failing tests:** Link on a dotted string writes `[[Roadmap]]` into the memory text only, frontmatter
  unchanged byte for byte; a conflict says so and writes nothing. "Turn into a page" on `thoth` creates `thoth.md` at
  the top with a title, an empty "In my words" section with the cursor in it, and "From memories" listing each
  memory as a link by path; a second click (or a second window) makes `thoth 2.md`; an area named `a/b:c` still makes
  one page with a safe name; the memories are unchanged.
- [ ] **Step 2:** run → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** PASS.
- [ ] **Step 5: Commit** `feat(board): link a mention from the Board, and turn a topic into a page of your own`

### Task 12: Docs, ADR, e2e and release files

**Files:**
- Create: `docs/adr/0058-second-brain.md`; Modify: `docs/adr/README.md`, `docs/user/agents.md`, `docs/user/agents.th.md`,
  `CHANGELOG.md`, `CHANGELOG.th.md`, version files (`apps/desktop/package.json`, `apps/server/package.json`,
  `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/Cargo.toml`, `Cargo.lock`)
- Create: `tests/e2e/board-memories.e2e.ts`

- [ ] **Step 1: e2e test** (real host, Chromium): a vault with pages and a memory folder; the Overview shows memory
  cards next to linked pages; a memory written through the MCP harness while the Board is open appears; axe passes
  in light and dark.
- [ ] **Step 2:** `pnpm e2e board-memories` → FAIL before wiring is complete, PASS after.
- [ ] **Step 3:** ADR-0058 amends ADR-0052 (import open question, instructions, `alwaysLoad`, Skills over MCP) and
  ADR-0056 (memory cards, dotted strings, toggle). User docs gain "Bring your old memories" and "See your memories on
  the Board", saying plainly that Thoth never reads the other agents' files and the originals stay. Changelog lines
  in both languages (Thai `<!-- REVIEW -->`). Version 0.13.0.
- [ ] **Step 4:** `pnpm check`, `cargo test --workspace`, `cargo fmt --check`, `pnpm e2e --workers=2`,
  `node scripts/release-notes.ts v0.13.0 --no-post` → all PASS.
- [ ] **Step 5: Commit** `release: 0.13.0` (tagging waits for the owner).
