# Reliable (0.14.0) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Private Space pages get a history (list, compare, restore, deleted pages brought back) kept in the app data
folder; Settings gets a visible daily backup to a folder the user picks, with restore into a new folder; workspace
pages get the same History view over the server's existing revisions, in the desktop and the web app.

**Architecture:** Bottom-up. (1) A history store in the Rust host (`crates/thoth-host/src/history/`): one SQLite file
per Space under `<data>/spaces/<key>/`, content-addressed deflated blobs, grouping, retention and cap. (2) The host
records versions where every write already passes (`fs.rename`, `vault.trash`, the watcher, a sweep at open), with an
optional `by` from the window. (3) `history.*` commands, then local-store passes `by` from each caller. (4) A shared
History model and dialog in `packages/app-ui/src/history/`, a `restore()` on the page session, wired for Private pages
in the desktop. (5) Workspace history through a new `listPageRevisions` client method, in `WorkspacePage` so both apps
get it. (6) Backups in the host (`crates/thoth-host/src/backup/`, the `zip` crate), `backup.*` commands, Settings →
Backups, the daily timer, restore. (7) e2e, bench, docs, release files.

**Tech Stack:** Rust (`crates/thoth-host`, rusqlite 0.37 bundled, `flate2`, `sha2`, new `zip`), TypeScript + React 19
(`packages/app-ui`, `packages/local-store`, `packages/platform`, `packages/workspace-client`, `apps/desktop`,
`apps/web`), `diff` 9 (jsdiff), Vitest, cargo test, Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-01-reliable-history-and-backups-design.md` (§1 Private history, §2 backups,
§3 workspace history, §4 the shared model). **ADR:** `docs/adr/0059-page-history-and-backups.md` (Proposed). Read
both first; section numbers below are the spec's.

## Global Constraints

- Nothing about history is written into the notes folder. History and backup settings live in
  `<data>/spaces/<key>/`, owner-only, no link followed (`mcp::private_dir`, `index_home::refuse_links`).
- A history failure never fails a save, a rename or a delete. The local log gets the error code only, never a path,
  title or folder name.
- Every write keeps compare-and-swap: restore writes on the hash the page session knows; bring back is an exclusive
  create; a workspace restore sends `If-Match`. A conflict writes nothing.
- Backup rotation deletes only names matching this Space's pattern; a backup restore only ever writes into a folder it
  just created.
- History never leaves the computer: not in problem reports, MCP, or backups.
- Constants (spec §1.2, §1.6, §2): grouping 5 min idle / 15 min long; 7 days all, one per UTC day to 90 days; 2 MiB
  per page; 1 GiB cap, prune to 900 MiB; 10 backups; daily = last good older than 24 h; stale notice after 3 days.
  Put them in one place per module so the owner's answers to the open questions are one-line changes.
- Shortcut Alt+Shift+V for "Page history" (desktop and web); `packages/app-ui/test/shortcuts.test.ts` must pass.
- Every new string in English and Thai (spec "Strings"); Thai marked `// REVIEW`; Markdown Thai `<!-- REVIEW -->`.
  `apps/desktop/test/language.test.tsx` must pass.
- New host commands registered in all four places (`COMMANDS` + `call_as` in `crates/thoth-host/src/lib.rs`,
  `Commands` in `packages/platform/src/ipc.ts`, `TAURI_COMMANDS` in `apps/desktop/src-tauri/build.rs`,
  `capabilities/main.json`); the tests `every_contract_command_has_a_tauri_command_and_permission` and
  `capability_grants_exactly_the_host_and_shell_commands` and `tests/ports/tauri-transport.test.ts` must pass.
- Before each commit: `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
  `cargo test --workspace`, `pnpm check`. The e2e suite (`pnpm e2e --workers=2`) before Tasks 15–17's commits.
- No tag, no release. Version 0.14.0; the owner approves the release.

## Review Focus

1. **A restore while the page changed in another window or on disk** → nothing written, a plain message, the editor
   reloads. A workspace restore against a newer revision → 412 handled the same way. (Tasks 8, 10, 15.)
2. **A history store that is read-only, full or corrupt** → every save still succeeds; a corrupt file is moved aside
   and a new one started. (Tasks 1, 4, 5.)
3. **Grouping and retention at the edges** (4:59 vs 5:01 idle, 15 minutes, day boundaries in UTC, the newest version
   of a live page older than 90 days, the cap's order). (Tasks 1, 3.)
4. **Backup rotation in a folder that holds other files, and two Spaces with the same name** → only this Space's files
   rotate, never more than beyond 10, never the one just made. (Task 11.)
5. **A hostile or broken ZIP at restore** (`../x`, `/etc/x`, `C:\x`, a link entry, an entry larger than declared, no
   `backup.json`, Windows-invalid names, case clashes) → refused or renamed before anything is written outside the new
   folder. (Task 13.)
6. **A folder copied next to the original** → the copy gets its own history; a moved folder keeps its history.
   (Task 4.)

---

### Task 1: The history store (Rust, no IPC)

**Files:**
- Create: `crates/thoth-host/src/history/mod.rs` (`History`, constants), `crates/thoth-host/src/history/store.rs`
- Modify: `crates/thoth-host/src/lib.rs` (`mod history;`)
- Test: unit tests in `store.rs`

**Interfaces:**
- Produces:
  ```rust
  pub enum Writer { You, App { app: String, via: Via }, Import, Transfer, Restore { from: i64, at: i64 }, Outside { closed: bool }, First }
  pub struct VersionSummary { pub id: i64, pub path: String, pub started: i64, pub saved: i64, pub size: u64, pub hash: String, pub by: Writer }
  pub struct Store { /* rusqlite::Connection */ }
  impl Store {
      pub fn open(path: &Path, now: i64) -> HostResult<Store>;          // creates schema format 1, auto_vacuum=INCREMENTAL
      pub fn record(&self, path: &str, bytes: &[u8], by: &Writer, now: i64) -> HostResult<Option<i64>>; // None: unchanged or > 2 MiB
      pub fn record_before(&self, path: &str, bytes: &[u8], now: i64) -> HostResult<()>;               // sealed, only if not newest
      pub fn list(&self, path: &str) -> HostResult<(Option<i64>, bool, Vec<VersionSummary>)>;          // page, tooLarge, newest first
      pub fn read(&self, version: i64) -> HostResult<Vec<u8>>;
  }
  ```
  `Writer` serialises to the JSON of spec §1.3 (`{"kind":"app","app":"Codex","via":"proposal"}`).

- [ ] **Step 1: Write the failing tests:** `records_a_first_version`, `same_bytes_twice_is_one_version`,
  `two_pages_with_the_same_text_share_one_blob`, `a_save_within_5_minutes_by_the_same_writer_updates_the_newest`
  (4:59 → one version, 5:01 → two), `a_burst_longer_than_15_minutes_starts_a_new_version`,
  `another_writer_seals_the_version`, `restore_seals_before_and_after`, `record_before_keeps_text_thoth_never_saw`
  (and does nothing when it is already the newest), `a_file_over_2_mib_is_not_versioned` (list says tooLarge),
  `read_returns_the_exact_bytes` (deflate round trip, non-UTF-8 bytes too), `writer_json_round_trips`.
- [ ] **Step 2: Run** `cargo test -p thoth-host history::store` — Expected: FAIL (missing module).
- [ ] **Step 3: Implement** the schema of spec §1.1, deflate with `flate2` (default level), times as ms passed in (no
  clock inside the store, so tests set it). Open with `OpenFlags::SQLITE_OPEN_READ_WRITE | CREATE | NO_MUTEX | NOFOLLOW`,
  WAL, `busy_timeout` 5 s, `foreign_keys=ON`.
- [ ] **Step 4: Run** `cargo test -p thoth-host history::store` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(history): a per-Space store of page versions, deduplicated and grouped`

### Task 2: Renames, moves, deletes and identity

**Files:**
- Modify: `crates/thoth-host/src/history/store.rs`; `crates/thoth-host/src/mcp/closed.rs` (make its frontmatter
  reader `pub(crate)` if it is not)
- Test: unit tests in `store.rs`

**Interfaces:**
- Produces on `Store`: `moved(&self, from: &str, to: &str) -> HostResult<()>` (a file or every page under a folder
  prefix), `deleted(&self, path: &str, by: &Writer, now: i64) -> HostResult<()>` (file or folder prefix),
  `deleted_pages(&self, limit: usize) -> HostResult<Vec<DeletedPage>>`, `list_page(&self, page: i64)`.
  `record` with a `thoth_id` in the bytes revives a page deleted less than 10 minutes ago with that id; a create at a
  deleted page's path without that id makes a new page.

- [ ] **Step 1: Write the failing tests:** `a_rename_keeps_the_versions`, `a_folder_move_moves_every_page_under_it`
  (and not `Notes 2/` when `Notes/` moves), `a_case_only_rename_keeps_the_page`, `trash_marks_deleted_and_keeps_versions`,
  `deleted_folder_marks_every_page`, `an_outside_move_with_thoth_id_within_10_minutes_revives`,
  `after_10_minutes_it_is_a_new_page`, `a_new_file_at_a_deleted_path_without_the_id_is_new`,
  `bring_back_with_the_same_thoth_id_continues_the_history`, `deleted_pages_lists_newest_first_capped`.
- [ ] **Step 2: Run** `cargo test -p thoth-host history::store` — Expected: FAIL.
- [ ] **Step 3: Implement.** Read `thoth_id` with the `closed.rs` frontmatter reader (only the leading `---` block;
  a malformed block is "no id").
- [ ] **Step 4: Run** `cargo test -p thoth-host history::store` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(history): history follows renames and moves, and outlives deletes`

### Task 3: Retention and the size cap

**Files:**
- Create: `crates/thoth-host/src/history/prune.rs`
- Test: unit tests in `prune.rs`

**Interfaces:**
- Produces: `pub fn prune(store: &Store, now: i64, cap: u64) -> HostResult<PruneReport>` where
  `PruneReport { versions_deleted: u64, pages_deleted: u64, blobs_deleted: u64, capped: bool }`. The cap is a
  parameter (tests pass a small one).

- [ ] **Step 1: Write the failing tests** (fake clock, spec §1.6): `keeps_every_version_of_the_last_7_days`,
  `keeps_the_newest_per_utc_day_from_7_to_90_days` (two versions either side of 00:00 UTC are two days),
  `deletes_older_than_90_days_except_the_newest_of_a_live_page`, `removes_a_page_deleted_more_than_90_days_ago`,
  `deletes_blobs_nothing_points_at`, `the_cap_prunes_deleted_pages_first`, `then_day_versions_oldest_first`,
  `then_week_versions_keeping_each_pages_two_newest`, `then_newest_of_pages_unchanged_for_90_days`,
  `stops_under_900_of_1000`, `never_deletes_the_two_newest_of_a_page_changed_this_week`, `reports_capped`.
- [ ] **Step 2: Run** `cargo test -p thoth-host history::prune` — Expected: FAIL.
- [ ] **Step 3: Implement** with plain SQL (window functions for "newest per page per day"), then
  `PRAGMA incremental_vacuum`.
- [ ] **Step 4: Run** `cargo test -p thoth-host history::prune` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(history): keep 7 days of versions, one a day to 90 days, within 1 GiB`

### Task 4: Where a Space's history lives

**Files:**
- Create: `crates/thoth-host/src/history/key.rs`
- Modify: `crates/thoth-host/src/history/mod.rs` (`History::for_root`, a map by key shared by windows),
  `crates/thoth-host/src/lib.rs` (`VaultEntry` gains its history, opened at its first use rather than in `vault.open`: on a Space's first open the window writes `.thoth/config.json` after `vault.open`, so the id is not there yet; wired in Task 5)
- Test: unit tests in `key.rs` and `mod.rs`

**Interfaces:**
- Produces:
  ```rust
  pub fn space_key(data: &Path, root: &Path, vault_id: Option<&str>) -> HostResult<PathBuf>; // <data>/spaces/<key>/
  impl Histories {   // the map by key shared by windows
      pub fn for_root(&self, data: Option<&Path>, root: &Path, config: Option<&[u8]>, now: i64) -> HostResult<Option<Arc<History>>>;
  }
  ```
  No data folder (test harness without one): history is off, every call is a no-op and `history.status` says so
  (the scratch-folder idea of ADR-0046 rule 3 is wrong here: a history that vanishes at exit misleads).

- [ ] **Step 1: Write the failing tests:** `same_id_same_root_reuses`, `a_moved_folder_adopts_its_history`
  (old root gone), `a_copied_folder_gets_its_own` (old root still has the id), `a_missing_or_bad_id_uses_the_root_digest`,
  `two_windows_share_one_history`, `the_folders_are_owner_only_and_a_link_is_refused` (Unix: `0700`, `0600`; a symlink
  at `spaces/` or `spaces/<key>` → `UNAVAILABLE`), `a_corrupt_database_is_moved_aside_and_a_new_one_started`
  (`history.sqlite.broken-<date>` kept; `brokenAt` set), `no_data_folder_means_history_off`.
- [ ] **Step 2: Run** `cargo test -p thoth-host history::` — Expected: FAIL.
- [ ] **Step 3: Implement** with `mcp::private_dir` and `index_home::refuse_links`; `PRAGMA quick_check` at open.
- [ ] **Step 4: Run** `cargo test -p thoth-host history::` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(history): one history per Private Space in the app data folder, kept across folder moves`

### Task 5: The host records every write, delete and outside change

**Files:**
- Create: `crates/thoth-host/src/history/sweep.rs` (sweep and baseline worker)
- Modify: `crates/thoth-host/src/lib.rs` (`fs.rename`, `vault.trash`, `vault.open`), `crates/thoth-host/src/watch.rs`
  (feed changed `.md` paths and `rescan` to the worker)
- Test: unit tests in `sweep.rs`; host tests in `lib.rs`'s test module (as the existing `fs.rename` CAS tests)

**Interfaces:**
- Consumes: `Store` (Tasks 1–3), `History` (Task 4), `VaultFs::scan` with stats.
- Produces: `fs.rename` and `vault.trash` accept `by` (spec §1.3; `outside` and `first` from a window are refused with
  `BAD_ARGUMENT`; `app` cleaned with `mcp::app_name`). In `fs.rename` with `replaceHash`, the bytes already read for
  the hash are kept and passed to `record_before`; the `from` file is read before the rename and recorded after it,
  outside the `replace` lock. The worker: sweep at open (after the window's first `watch.start`), prune at open and
  hourly, baseline when `meta.baseline` is unset (256 files per batch, skipping dataless files: macOS `st_flags &
  SF_DATALESS`, Windows `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS`; verify both against the platform docs).

- [ ] **Step 1: Write the failing tests:** `a_cas_rename_records_the_new_text_by_you`, `by_app_proposal_is_kept`,
  `a_window_cannot_claim_outside`, `the_old_text_is_kept_when_thoth_never_saw_it`, `a_create_records_a_first_version`,
  `a_page_to_page_rename_moves_history`, `a_rename_into_thoth_tmp_marks_deleted`, `vault_trash_marks_deleted`,
  `a_read_only_history_never_fails_the_rename` (chmod the store's folder read-only; the rename succeeds; one log
  line with the code only), `the_watcher_records_an_outside_change`, `the_watcher_ignores_thoths_own_write`,
  `the_sweep_reads_only_changed_files` (count reads), `the_sweep_labels_closed`, `the_baseline_records_every_page_once`,
  `the_baseline_skips_dataless_files` (macOS only, `#[cfg]`), `a_rescan_runs_the_sweep`,
  `a_save_adds_under_5_ms` (20 KB page, 200 saves, p95, `#[ignore]` by default and run in Step 4).
- [ ] **Step 2: Run** `cargo test -p thoth-host history` — Expected: FAIL.
- [ ] **Step 3: Implement.** One worker thread per `History`, a channel for watcher paths, a stop flag dropped with the
  last `VaultEntry`.
- [ ] **Step 4: Run** `cargo test -p thoth-host history` and `cargo test --release -p thoth-host --lib history_tests -- --ignored a_save_adds_under_5_ms` (release: deflate and SHA-256 unoptimised in a debug build cost more than the budget on their own)
  — Expected: PASS.
- [ ] **Step 5: Commit** `feat(history): the host keeps a version of every write, delete and outside change`

### Task 6: `history.*` commands and `by` from every writer

**Files:**
- Modify: `crates/thoth-host/src/lib.rs` (`COMMANDS`, `call_as`), `apps/desktop/src-tauri/build.rs`,
  `apps/desktop/src-tauri/capabilities/main.json`, `packages/platform/src/ipc.ts` (`Writer`, `VersionSummary`,
  `HistoryList`, `DeletedPage`, `HistoryStatus`, the five commands, `by` on `fs.rename` and `vault.trash`),
  `packages/platform/src/stdio.ts` (`history.read` in `BYTE_RESULTS`), `packages/platform/src/remote.ts` and
  `index.ts` (a `history` port), `packages/local-store/src/vault.ts` (`writeFileAtomic`, `writePage`,
  `deleteFileAtomic`, `trash` take `{ by?: Writer }`), and the callers: `packages/local-store/src/memory.ts`
  (`commitMemory`, `commitForget`: `app, memory`), `apps/desktop/src/features/connected-apps/apply.ts`
  (`app, proposal`), `packages/agent-core/src/apply.ts` (`app, assistant`), `packages/importer-core/src/pipeline.ts`
  (`import`), `packages/transfer/src/engine.ts` (`transfer`)
- Test: `tests/ports/contract.ts` (+ `rust-host.test.ts`), `packages/local-store/test/` (a fake port records `by`),
  one test per caller in its package's tests

**Interfaces:**
- Produces the commands of spec §1.7 and `VaultConnection.history` (the commands take the vault handle, so the port
  sits on the open connection rather than on `Platform` with a root): `{ list({ path } | { page }), read(version),
  deleted(), status(), clear() }`. The host's `memory_commit` request carries the cleaned `app`, so `commitMemory` and
  `commitForget` can name it.

- [ ] **Step 1: Write the failing tests:** contract: `history.list` after two writes returns two versions newest first
  with `by.kind "you"`; `history.read` returns the bytes; `history.deleted` after `vault.trash`; `history.clear` empties
  it; `by` reaches the host from `writePage(..., { by })`. Callers: an applied proposal records `app/proposal` with its
  app name; `commitMemory` records `app/memory`; Agent Hub apply records `app/assistant`; an import records `import`; a
  transfer records `transfer`.
- [ ] **Step 2: Run** `pnpm vitest run tests/ports packages/local-store packages/agent-core packages/importer-core packages/transfer apps/desktop/test/connected-apps-apply.test.ts`
  and `cargo test -p thoth-desktop` — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS. Then `pnpm check`.
- [ ] **Step 5: Commit** `feat(history): history commands, and every writer says who it is`

### Task 7: The shared History model and dialog

**Files:**
- Create: `packages/app-ui/src/history/model.ts` (`HistoryEntry`, `HistorySource`, `groupByDay`, `compare`),
  `packages/app-ui/src/history/HistoryDialog.tsx`, `packages/app-ui/src/history/HistoryButton.tsx`,
  `packages/app-ui/src/history/index.ts`
- Modify: `packages/app-ui/src/editor/ConflictDialog.tsx` (export `lineDiff` from the model instead, unchanged
  behaviour), `packages/app-ui/src/strings/en.ts`, `th.ts` (`history` block), `packages/app-ui/src/editor.css`
  (fold row), `packages/app-ui/src/ui/Icon.tsx` (clock)
- Test: `packages/app-ui/test/history-model.test.ts`, `packages/app-ui/test/history-dialog.test.tsx`

**Interfaces:**
- Produces the §4 types. `compare` uses `diffLines(before, after, { timeout: 1000 })`; `undefined` → `"too-different"`.
  `HistoryDialog({ title, source, canRestore, onClose, onRestored })`.

- [ ] **Step 1: Write the failing tests:** model: `groupByDay` (today, yesterday, older dates, in the user's locale),
  `compare` counts added/removed, folds runs over 6 unchanged lines, returns `"too-different"` on timeout (inject a
  0 ms timeout). Dialog: opens with the second row selected; ↑/↓ change the compare side; the summary is in a polite
  live region; `+`/`−` are in the text; Restore is disabled on Current and absent when `canRestore` is false; a
  `"conflict"` result shows the conflict message and reloads the list; after `"restored"` the status shows Undo,
  which restores the entry that was Current before; "Same text as {date}" on an entry whose hash matches an older one;
  empty, too-large and broken messages; Esc closes and focus returns; axe has no violations.
- [ ] **Step 2: Run** `pnpm vitest run packages/app-ui/test/history-model.test.ts packages/app-ui/test/history-dialog.test.tsx`
  — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, and `pnpm vitest run packages/app-ui` (nothing else that used `lineDiff` changed) —
  Expected: PASS.
- [ ] **Step 5: Commit** `feat(app-ui): a History dialog to list, compare and restore versions of a page`

### Task 8: Restore through the page session, and History for Private pages

**Files:**
- Modify: `packages/app-ui/src/editor/page-session.ts` (`restore`), `packages/app-ui/src/keyboard/shortcuts.ts`
  (`page.history`, Alt+Shift+V), `packages/app-ui/src/keyboard/commands.ts` (`CommandActions.history`, `add(...)`),
  `apps/desktop/src/features/editor/vault-store.ts` (`write` passes `by`), `apps/desktop/src/features/editor/PageView.tsx`
  (`HistoryButton` in `page-actions`), `apps/desktop/src/features/shell/Shell.tsx` (palette action, shortcut handler,
  `tabMenuExtras`), `apps/desktop/src/features/shell/PrivateTree.tsx` ("History…"), `apps/desktop/src/strings/en.ts`,
  `th.ts`
- Create: `apps/desktop/src/features/history/private-source.ts`
- Test: `packages/app-ui/test/page-restore.test.ts` (new; page sessions are tested through `session-pool.test.ts`'s
  helpers today, reuse them), `apps/desktop/test/history.test.tsx`

**Interfaces:**
- Produces: `PageSession.restore(source: string, by: Writer): Promise<"restored" | "conflict" | "error">` (spec §1.8;
  `PageStore.write` gains an optional third `by` argument the workspace store ignores);
  `privateHistorySource(platform, root, path, session): HistorySource`.

- [ ] **Step 1: Write the failing tests:** session: `restore` flushes pending edits first; a flush conflict opens the
  normal conflict and writes nothing more; it writes with the known hash and `by.kind "restore"`; a `ConflictError`
  on that write returns `"conflict"`, writes nothing and runs `checkDisk`; on success the editor holds the restored
  text. Desktop: the History button, the palette command and Alt+Shift+V open the dialog for the active page; the tree
  and tab menus have "History…"; the dialog lists the vault's versions with the labels of spec §1.3 (Codex proposal,
  outside, first seen); restore then Undo leaves the page as before; `shortcuts.test.ts` passes.
- [ ] **Step 2: Run** `pnpm vitest run packages/app-ui/test/page-restore.test.ts packages/app-ui/test/session-pool.test.ts apps/desktop/test/history.test.tsx packages/app-ui/test/shortcuts.test.ts`
  — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(desktop): History for Private Space pages, with restore as an ordinary save`

### Task 9: Deleted pages, and the history block in Settings

**Files:**
- Create: `apps/desktop/src/features/history/DeletedPages.tsx`, `apps/desktop/src/features/history/HistorySettings.tsx`
- Modify: `apps/desktop/src/features/settings/SettingsView.tsx` (the block under the search index in `set-vault`),
  `apps/desktop/src/features/shell/Shell.tsx` (palette "Deleted pages"), `packages/app-ui/src/keyboard/commands.ts`,
  strings
- Test: `apps/desktop/test/deleted-pages.test.tsx`, `apps/desktop/test/history-settings.test.tsx`

**Interfaces:**
- Consumes: `history.deleted`, `history.list({ page })`, `history.read`, `history.status`, `history.clear`,
  `vault.writePage(path, text, { expectedHash: null, by: restore })`, the new-page name helper (`<name> 2.md`).

- [ ] **Step 1: Write the failing tests:** the list shows deleted pages newest first with "outside Thoth" when the
  watcher saw it, and filters; Bring back writes the chosen version at the old path, or `<name> 2.md` when taken, makes
  a missing folder, opens the page, and the page's History continues; Settings shows the size, the baseline progress,
  "History is full…" when capped, and a broken-store line; Delete page history asks first and then empties the list.
- [ ] **Step 2: Run** `pnpm vitest run apps/desktop/test/deleted-pages.test.tsx apps/desktop/test/history-settings.test.tsx apps/desktop/test/shell.test.tsx`
  — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same — Expected: PASS.
- [ ] **Step 5: Commit** `feat(desktop): bring back deleted pages from their history; history in Settings`

### Task 10: History for workspace pages (desktop and web)

**Files:**
- Modify: `packages/workspace-client/src/client.ts` (`listPageRevisions`), `packages/app-ui/src/workspace/workspace-store.ts`
  (`write` ignores `by`), `packages/app-ui/src/workspace/WorkspacePage.tsx` (`HistoryButton` in its actions; the
  page-info line and the ADR-0041 "changed by" notice open History), `packages/app-ui/src/workspace/WorkspaceTree.tsx`
  ("History…" for writers and readers), `apps/web/src/WorkspaceApp.tsx` (palette action and shortcut),
  `apps/desktop/src/features/shell/Shell.tsx` (palette action when a workspace page is active), strings
- Create: `packages/app-ui/src/history/workspace-source.ts`
- Test: `packages/workspace-client/test/client.test.ts` (extend), `packages/app-ui/test/workspace-history.test.tsx`

**Interfaces:**
- Produces: `WorkspaceClient.listPageRevisions(workspaceId: string, pageId: string, options?: { cursor?: string; limit?: number }): Promise<RevisionList>`;
  `workspaceHistorySource({ client, workspace, page, session, directory, me, limits }): HistorySource` (spec §3: names
  through `directory.memberName` then `listMembers`, "You", "A former member"; 50 per page with "Show older";
  `retentionDays` from `limits.revisionRetentionDays`; restore refused when the version's kind differs).

- [ ] **Step 1: Write the failing tests:** client: the path and query (`limit`, `cursor`), the parsed list, a 404 as
  `ProblemError`. Source and dialog: entries newest first with member names; "Show older" fetches the next cursor;
  "Same text as" on a restored revision; restore sends `If-Match` of the current revision with the old Markdown and
  no `parentId`/`position`; a 412 is `"conflict"`; a viewer sees no Restore; a folder-kind version is refused with the
  message; the retention note shows when the server sets days.
- [ ] **Step 2: Run** `pnpm vitest run packages/workspace-client/test/client.test.ts packages/app-ui/test/workspace-history.test.tsx`
  — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, then `pnpm check` (the web app's typecheck is part of it) — Expected: PASS.
- [ ] **Step 5: Commit** `feat(workspaces): History for workspace pages in the desktop and the web app`

### Task 11: The backup writer (Rust)

**Files:**
- Create: `crates/thoth-host/src/backup/mod.rs` (constants, `BackupSettings`), `crates/thoth-host/src/backup/write.rs`,
  `crates/thoth-host/src/backup/names.rs`
- Modify: root `Cargo.toml` and `crates/thoth-host/Cargo.toml` (`zip`, exact version, `default-features = false`, the
  deflate feature that uses `flate2`; check the feature names in the crate's docs), `Cargo.lock`,
  `crates/thoth-host/Cargo.toml` (`chrono` as a direct dependency with `clock`, already in `Cargo.lock` through `trash`,
  for the local time in the name), `crates/thoth-host/src/lib.rs` (`mod backup;`), and whatever
  `scripts/third-party-licenses.ts` regenerates for the new crate
- Test: unit tests in `write.rs` and `names.rs`

**Interfaces:**
- Produces:
  ```rust
  pub fn backup_name(space: &str, key_hex: &str, at: chrono::DateTime<chrono::Local>) -> String;   // "<space> - Thoth backup YYYY-MM-DD HHmm (abcdef).zip"
  pub fn is_ours(name: &str, key_hex: &str) -> Option<Timestamp>;
  pub fn write_backup(fs: &VaultFs, root_name: &str, dest: &Path, key_hex: &str, now: chrono::DateTime<chrono::Local>,
                      progress: &mut dyn FnMut(u64, u64), cancel: &AtomicBool) -> Result<Written, Failure>;
  pub fn rotate(dest: &Path, key_hex: &str, keep: usize, just_made: &str) -> HostResult<u32>;
  pub enum Failure { Missing, Full, Denied, Inside, Cancelled, Failed(String) }
  ```

- [ ] **Step 1: Write the failing tests:** `the_name_has_no_colon_and_parses_back`, `is_ours_rejects_another_spaces_name`
  (same space name, other key) `and_other_files`; `the_zip_has_every_walked_file_and_the_two_records_and_backup_json`;
  `it_skips_ignored_dirs_and_links` (and counts links); `text_is_deflated_and_images_are_stored`;
  `a_failure_leaves_no_part_file` (dest made read-only mid-run via a fake writer) `and_cancel_too`;
  `the_read_back_catches_a_bad_crc` (corrupt a byte before the check); `a_dest_inside_the_space_is_refused`;
  `a_missing_dest_is_missing`; `zip64_above_65535_entries` (`#[ignore]`, run in Step 4);
  `rotate_keeps_10_newest_by_the_name_date_and_touches_nothing_else`; `rotate_never_deletes_the_one_just_made`;
  `stray_part_files_of_this_space_older_than_a_day_are_removed`.
- [ ] **Step 2: Run** `cargo test -p thoth-host backup` — Expected: FAIL.
- [ ] **Step 3: Implement** (spec §2.1–2.2). Mtime into the ZIP's DOS time and the extended timestamp field.
- [ ] **Step 4: Run** `cargo test -p thoth-host backup`, `cargo test -p thoth-host backup -- --ignored zip64` and
  `pnpm vitest run tests/third-party-licenses.test.ts` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(backup): a dated ZIP of the Private Space, checked before it counts`

### Task 12: Backup commands, the daily run and Settings → Backups

**Files:**
- Modify: `crates/thoth-host/src/backup/mod.rs` (`backup.json` with `write_private`, a lock per key, the due rule),
  `crates/thoth-host/src/lib.rs` (`backup.status`, `.choose`, `.stop`, `.run`, `.reveal`; progress as `running` in `backup.status`, polled while a run goes on, not a `backup.progress` event: no Tauri event wiring needed),
  `crates/thoth-host/src/bin/thoth-host-stdio.rs` (the event; `--pick-source` already answers `choose`),
  `apps/desktop/src-tauri/build.rs`, `capabilities/main.json`, `apps/desktop/src-tauri/src/lib.rs` (event wiring),
  `packages/platform/src/ipc.ts`, `remote.ts`, `index.ts`, `apps/desktop/src/app/VaultHost.tsx` (start the timer),
  `apps/desktop/src/app/App.tsx` and `context.ts` (`backupDelayMs: 120_000`, `backupIntervalMs: 3_600_000`),
  `apps/desktop/src/features/settings/SettingsView.tsx` (`set-backup` after `set-vault`; the `section` union and
  `TabTarget` in `packages/app-ui/src/tabs/model.ts` gain `"backup"`), the notifications source for the stale notice,
  strings, `Icon.tsx`
- Create: `apps/desktop/src/features/backup/service.ts`, `apps/desktop/src/features/backup/BackupSettings.tsx`
- Test: host tests in `backup/mod.rs`; `tests/ports/contract.ts`; `apps/desktop/test/backup-settings.test.tsx`,
  `apps/desktop/test/backup-service.test.ts`

**Interfaces:**
- Produces the `backup.*` commands of spec §2.4 (without `restore`, Task 13) and
  `BackupStatus { folder: string | null; last: { at: number; ok: boolean; reason?: "missing" | "full" | "denied" | "failed" } | null;
  lastGood: { at: number; file: string; files: number; bytes: number } | null; running: { done: number; total: number } | null; kept: number }`.

- [ ] **Step 1: Write the failing tests:** host: `run_auto_does_nothing_when_off`, `run_auto_waits_24_hours_after_the_last_good`,
  `run_now_always_runs`, `two_windows_make_one_backup` (concurrent calls, one ZIP), `a_failure_keeps_last_good`,
  `stop_forgets_the_folder_and_keeps_the_zips`, `backup_json_is_owner_only`. Service: asks `run({ auto: true })` 2 min
  after start and every hour, stops on unmount. Settings: the off state and Choose a folder; the on state with path,
  cloud line, last backup, Back up now with progress; a failure line with its reason and last good; the stale notice
  after 3 days, at most once a day, opening Settings → Backups.
- [ ] **Step 2: Run** `cargo test -p thoth-host backup` and `pnpm vitest run apps/desktop/test/backup-settings.test.tsx apps/desktop/test/backup-service.test.ts tests/ports`
  — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** the same, and `cargo test -p thoth-desktop` (the command and capability tests) — Expected: PASS.
- [ ] **Step 5: Commit** `feat(backup): Settings → Backups, once a day while Thoth is open, and Back up now`

### Task 13: Restore a backup into a new folder

**Files:**
- Create: `crates/thoth-host/src/backup/restore.rs`
- Modify: `crates/thoth-host/src/lib.rs` (`backup.restore`, `Picker::pick_backup(start: Option<&Path>)` with a `None`
  default, the restored root added to `picked_vaults`), `crates/thoth-host/src/bin/thoth-host-stdio.rs`
  (`--pick-backup`), `apps/desktop/src-tauri/src/lib.rs` (`DialogPicker::pick_backup`, a `.zip` filter, the start
  folder), `packages/platform/src/ipc.ts`, `remote.ts`, `apps/desktop/src/features/backup/BackupSettings.tsx`
  (Restore from a backup…, the result, `windows.open({ root })`), strings
- Test: unit tests in `restore.rs`; `apps/desktop/test/backup-settings.test.tsx` (extend)

**Interfaces:**
- Produces: `backup.restore { vault } → RestoreResult { root: string; files: number; renamed: { from: string; to: string }[] } | null`.

- [ ] **Step 1: Write the failing tests:** `refuses_a_zip_without_backup_json`, `refuses_dotdot`, `refuses_absolute`
  (`/x`, `C:\x`, `C:/x`), `refuses_backslash_names`, `refuses_a_link_entry`, `stops_an_entry_larger_than_declared`,
  `refuses_more_than_500000_entries`, `drops_thoth_files_other_than_order_and_favorites`,
  `makes_a_new_folder_and_never_writes_into_an_existing_one` (`(restored 2026-12-01) 2` when taken),
  `a_failure_leaves_no_part_folder`, `renames_windows_invalid_names` (run the name rules on every OS; the result lists
  them), `renames_case_clashes_on_a_case_insensitive_disk` (`#[cfg(any(target_os = "macos", windows))]`),
  `keeps_mtimes`, `the_restored_root_is_allowed_to_open`, `a_round_trip_of_write_backup_restores_every_file_byte_for_byte`.
  UI: the intro line before picking; the result with renamed files; it opens a new window on the new root.
- [ ] **Step 2: Run** `cargo test -p thoth-host backup::restore` and `pnpm vitest run apps/desktop/test/backup-settings.test.tsx`
  — Expected: FAIL.
- [ ] **Step 3: Implement** (spec §2.5).
- [ ] **Step 4: Run** the same and `cargo test -p thoth-desktop` — Expected: PASS.
- [ ] **Step 5: Commit** `feat(backup): restore a backup into a new folder, never over the live one`

> Built with two additions the plan left out: the restored folder also joins the recent list (the shell's
> `window_open` opens a window only on a recent Space), and a parent folder inside an open Space is refused (`INSIDE`).
> Restore is shown with backups off too; without a window shell the result offers "Open it" in this window.

### Task 14: Benchmark (opt-in)

**Files:**
- Create: `tests/e2e/history-bench.e2e.ts`
- Test: itself

- [ ] **Step 1: Write the bench** like `board-memories-bench.e2e.ts`: skipped unless `HISTORY_BENCH=1`; `BENCH_PAGES`
  (default 10,000; run 50,000 by hand) pages of about 5 KB. It prints: first-open baseline time, a later open's sweep
  time, p95 save time with history on vs `history.clear` and off, store size after baseline, History open time for a
  page with 1,000 versions, a Back up now time.
- [ ] **Step 2: Run** `HISTORY_BENCH=1 pnpm e2e history-bench` and `HISTORY_BENCH=1 BENCH_PAGES=50000 pnpm e2e history-bench`
  — Expected: the numbers meet the spec's Performance table. If one does not, fix it before Task 15; write the numbers
  in the PR.
- [ ] **Step 3: Commit** `test(history): an opt-in benchmark on 10k and 50k-page Private Spaces`

> Built (2026-12-01, Apple Silicon SSD, `BENCH_HOST` = a release `thoth-host-stdio`; the e2e harness is a debug build,
> 2–4 times slower at deflate and SQLite). Two fixes the bench found: the e2e bridge did not pass `history.read` as
> bytes (History in the e2e window said "isn't working"; the Tauri and stdio transports were right), and History now
> starts reading the two texts of its first compare while the list renders. The bench writes `.thoth/config.json` and
> calls `watch.start` as the window does: history opens on the config's id, and its worker starts with the watcher.
> Its pages differ line by line (a repeated line deflates to 2 %, real notes about 40 %).
>
> | What | 10,000 pages (43 MB) | 50,000 pages (222 MB) | Budget |
> | --- | --- | --- | --- |
> | Baseline (first open) | 2.9 s | 65 s | ~2 min for 50k |
> | Store after baseline | 16 MB (37 %) | 81 MB (37 %) | ~40 % |
> | Save p95: on / after clear / off | 7.2 / 6.8 / 5.3 ms (+1.9) | 6.0 / 6.4 / 5.2 ms (+0.8) | +5 ms |
> | Later open's sweep, 10 changed | 124 ms | 571 ms | < 3 s |
> | `history.list`, 1,000 versions | 5 ms | 4 ms | — |
> | History window, 1,000 versions of 50 KB: list / first compare | 47 / 97 ms | (same page) | 50 / 100 ms |
> | Back up now | 0.9 s | 4.8 s | minutes |

### Task 15: e2e

**Files:**
- Create: `tests/e2e/page-history.e2e.ts`, `tests/e2e/backups.e2e.ts`
- Modify: `tests/e2e/web-client.e2e.ts` or a new `tests/e2e/workspace-history.e2e.ts` (reference server, as
  `workspace-server.e2e.ts` starts it), `tests/e2e/bridge.ts` if the new picker flag needs passing

- [ ] **Step 1: Write the tests** (real host, Chromium): edit a page three times with pauses past the grouping window
  (inject the clock through the harness or set the constants by a test-only flag), open History by the button and by
  Alt+Shift+V, compare, restore, see "You restored…" in the list, Undo; a restore while a second window changed the
  page writes nothing and says so; delete a page in the tree and bring it back from Deleted pages; choose a backup
  folder (`--pick-source`), Back up now, see "Last backup", restore it (`--pick-backup`, `--pick-source`) and see the
  new window on the new folder; a workspace page in the web client: History lists revisions with names, restore makes
  a new revision, a viewer has no Restore. Axe in light and dark on both dialogs and Settings → Backups.
- [ ] **Step 2: Run** `pnpm e2e page-history backups workspace-history` — Expected: PASS.
- [ ] **Step 3: Run** the whole suite as CI does: `pnpm e2e --workers=2 --retries=1` — Expected: PASS.
- [ ] **Step 4: Commit** `test(e2e): page history, backups and workspace history`

> Built without a clock: the versions come from different writers (you, a change outside Thoth, you again), so each
> save is its own version without waiting out the grouping window. The restore that meets a newer write holds the
> restore's `fs.rename` (`bridge.holdNext`) and changes the file on disk meanwhile, which is what a second window's
> save does to the host, and deterministic. Two bugs found and fixed here: in the web app History said the person's
> own name instead of "You" (the server list was read before `getMe` answered, so the server's info had no account;
> the web app now asks for the account first), and after Restore the focus fell out of the dialog (the pressed button
> is disabled while it runs), so Esc no longer closed it; History puts the focus back on its list.

### Task 16: Docs, ADR status lines and the privacy notice

**Files:**
- Modify: `docs/user/using-thoth.md`, `docs/user/using-thoth.th.md` (`## Page history` and `## Backups` after
  `## Pages and folders`), `docs/user/workspaces.md`, `docs/user/workspaces.th.md` (`## Page history` after
  `## The workspace Trash`), `docs/user/getting-started.md`, `.th.md` (one line under "Your Private Space"),
  `docs/legal/privacy.md`, `privacy.th.md` (history and backups, `<!-- REVIEW: owner -->`),
  `docs/adr/0035-delete-pages-and-folders.md`, `docs/adr/0046-index-outside-the-notes-folder.md`,
  `docs/adr/0041-safer-editing-together.md` (status lines / open question, spec "Docs"), `docs/adr/README.md` (their
  rows), `CHANGELOG.md`, `CHANGELOG.th.md` (a `## [Unreleased]` with the four `### Added` lines of the spec)

- [ ] **Step 1:** Write the sections from the app's real labels (check each against `en.ts`/`th.ts`). Say plainly:
  history stays on this computer and each computer has its own; how long versions are kept; restore never overwrites a
  newer edit; backups go only to the folder you pick, and a synced folder uploads them; restore makes a new folder.
  Same `##` headings in the same order in Thai; every Thai paragraph ends with `<!-- REVIEW -->`.
- [ ] **Step 2: Run** `pnpm vitest run tests/release` (the changelog parity test) — Expected: PASS.
- [ ] **Step 3: Commit** `docs: page history and backups`

> The CHANGELOG lines go under `## [Unreleased]` here; Task 17 dates them.

### Task 17: Release files for 0.14.0 and the backlog

**Files:**
- Modify: `CHANGELOG.md`, `CHANGELOG.th.md` (`## [Unreleased]` → `## [0.14.0] - <date>`, compare links at the end),
  `apps/desktop/package.json`, `apps/desktop/src-tauri/tauri.conf.json`, `apps/desktop/src-tauri/Cargo.toml`
  (then `cargo update -p thoth-desktop --offline`), `Cargo.lock`, `apps/server/package.json` (the four version
  places, `docs/deploy/release.md` step 2), `docs/backlog.md`, `docs/superpowers/specs/2026-11-19-second-brain-roadmap.md`

- [ ] **Step 1:** Set 0.14.0 in the four places. Date the changelog sections the same in both files.
- [ ] **Step 2:** In `docs/backlog.md` delete the two shipped lines under "History, export and sync":
  - "Page history for workspace pages: list, diff, restore (M). The server has `GET …/pages/:pageId/revisions`; no client uses it."
  - "Local version history for Private Space pages (M), kept in the app data folder (ADR-0046), not the notes folder."

  Add under "Ideas not decided yet" the follow-ups this version left (spec "Open questions" 3–5): "Remove a Private
  Space from this computer's list, with its history and index (S), ADR-0059"; "Which agent wrote a workspace
  revision (S–M), ADR-0059"; "Backups of a Space in iCloud Drive skip files iCloud keeps (S), ADR-0059". In the
  roadmap, mark the Reliable row shipped in 0.14.0 and replace its "Not decided yet" line with a pointer to ADR-0059.
- [ ] **Step 3: Run** `cargo fmt --check`, `cargo clippy --workspace --all-targets -- -D warnings`,
  `cargo test --workspace`, `pnpm --filter @thoth/desktop build`, `pnpm check`, `pnpm test:server`,
  `pnpm e2e --workers=2 --retries=1`, `node scripts/release-notes.ts v0.14.0 --no-post` — Expected: all PASS
  (`tests/release/versions.test.ts` checks the four versions agree).
- [ ] **Step 4: Commit** `release: 0.14.0` (tagging waits for the owner).

> Built in part (the owner's brief for this run): the backlog edit only. The version numbers, the dated changelog
> section and the roadmap's "shipped in 0.14.0" wait for the owner's release; the changelog stays `[Unreleased]`.
