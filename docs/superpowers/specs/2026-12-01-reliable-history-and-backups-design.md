# Reliable (0.14.0): page history, backups, and history for workspace pages

- **Date:** 2026-12-01
- **Owner's decisions (2026-12-01, given to the design agent):** the scope below. Page history for Private Space pages
  kept in the app data folder; every saved version for 7 days, then one a day for 90 days, then deleted; versions from
  every write, with who wrote them; history survives renames, moves and deletes. A visible backup in Settings: a folder
  the user picks, a dated ZIP of the Markdown and attachments, the last 10 kept, once a day while the app is open plus
  "Back up now"; restore unpacks into a new folder. Workspace pages get the same history view, in the desktop and the
  web app.
- **Background:** the "Reliable" row of `2026-11-19-second-brain-roadmap.md` ("data must never be lost"), its "Not
  decided yet" line (settled here), and the two history lines of `docs/backlog.md` ("History, export and sync").
- **Decision record:** ADR-0059 (`docs/adr/0059-page-history-and-backups.md`, Proposed).
- **Status:** draft for the owner. The calls marked "(my call)" are the design agent's and open to review.

## Intent

People keep their second brain in Thoth only if they trust it. Today a page that is overwritten (a bad paste, an
agent's applied proposal, a sync tool, another editor) is gone unless the system Trash or the user's own backup has
it. Thoth keeps nothing older than the file on disk.

This version makes three things true:

1. Any Private Space page can be put back to how it was at any save in the last week, and to how it was on any day in
   the last 90 days. That includes pages that were renamed, moved or deleted.
2. The user can see, in Settings, when the Private Space was last backed up and where, make a backup now, and bring a
   backup back without risking the live folder.
3. Workspace pages show the history the server already keeps, with the same view.

**Success:** a user's agent rewrites a page badly. The user opens History from the page, sees "Codex (proposal you
applied)" at 10:42, compares it with the version before, and restores that one in two clicks. The restore shows up in
History too, so it can be undone the same way.

## Goals

- One History view for both kinds of page: a list of versions, a compare view (the version against the page now), and
  Restore.
- Restore is an ordinary save: it goes through the same compare-and-swap as every other write, and never overwrites an
  edit that is newer than what the user compared against.
- Versions say who wrote them where Thoth knows it.
- The save path stays as fast as it is now. History work on a 50,000-page Space runs in the background.
- Backups are files the user can open without Thoth (a plain ZIP of Markdown and attachments).

## Non-goals (this version)

- Version history inside the notes folder, or synced between computers. Each computer keeps its own history.
- History of attachments (images, PDFs), boards (`.canvas`) or the `.thoth/` records. Only Markdown pages.
- Restoring one page from a backup ZIP. Page history covers single pages; a backup restore brings back a whole Space.
- Incremental or encrypted backups, backups to a cloud API, backups while Thoth is closed, a schedule other than daily.
- Backups of workspaces. The backlog's "Export a whole workspace as a Markdown ZIP" stays where it is.
- Agents reading history through MCP. No new MCP tool.
- A "restored from" field in the workspace protocol (see §3: not needed).
- Named versions or checkpoints ("Save as a version"). Also blame per line.

## Anti-goals (a failure even if it works)

- **Silent overwrite.** A restore, a "bring back" or a backup restore replaces text that changed after the user looked
  at it. Every write keeps the `expectedHash` rule (`page-session.ts` header; `fs.rename` `replaceHash` in
  `crates/thoth-host/src/lib.rs`), and a backup restore never writes into an existing folder.
- **History makes saving fail.** A full disk, a broken history database or a slow store must never turn a save into an
  error. The page is the user's data; history is a copy.
- **Thoth deletes the user's files.** Backup rotation deletes only ZIPs it can prove are this Space's: the name matches
  and the manifest inside carries this Space's full key. A name alone is never proof. History
  pruning deletes only rows in its own database. Nothing in the notes folder is removed by either.
- **A copy leaves the machine because of Thoth.** History never leaves the app data folder: it is not in problem
  reports (ADR-0040), not in MCP, not in backups. Backups go only to the folder the user picked.
- **Names in logs.** Local log lines name error codes and counts only, never page paths, titles or folder names.
- **A backup that cannot be restored, reported as good.** "Last backup" shows a time only after the ZIP was written in
  full and read back.
- **Nagging.** One quiet notice when backups are on and stale; nothing for people who never set backups up.

## Constraints

- ADR-0001: the Markdown files are the source of truth. ADR-0046: Thoth's own databases live in the app data folder
  (`HostConfig::data_dir`), owner-only, no link followed, SQLite on a local disk.
- ADR-0003: a page's stable identity is `thoth_id` in its frontmatter. Pages without one have a provisional id derived
  from the path (`packages/domain/src/ids.ts`), which changes when the file moves.
- ADR-0035: Private Space deletes go to the system Trash; Thoth has no Trash of its own. This version adds no Trash
  either: deleted pages can be brought back from their *history* (ADR-0059 refines ADR-0035 rule 5).
- ADR-0048 and ADR-0052: proposals and memory writes are applied by the window through `vault.writePage`. The app
  name is the MCP client's self-reported `clientInfo.name`, cleaned by the host (`mcp/mod.rs` `app_name`).
- ADR-0041 and ADR-0005: workspace writes are `PUT` with `If-Match`; a stale write answers 412 `revision_conflict`.
- ADR-0042: a hidden page's history is as hidden as the page (the revisions route already calls `assertVisible`).
- Every new string in English and Thai; Thai strings marked `// REVIEW`, Thai Markdown marked `<!-- REVIEW -->`.
- The page-session rule "operations run one at a time" (`page-session.ts`) holds for restore too.
- New host commands follow the existing registration: `COMMANDS` and `call_as` in `crates/thoth-host/src/lib.rs`,
  `Commands` in `packages/platform/src/ipc.ts`, `TAURI_COMMANDS` and the capability file in `apps/desktop/src-tauri`,
  and the contract tests that check all four agree.

## Approaches considered

**How versions are stored**

1. **Whole-file snapshots, content-addressed, compressed, in one SQLite database per Space (picked).** Each version
   points at a blob keyed by the SHA-256 the app already computes for compare-and-swap. The same text is stored once
   however many versions or pages have it. Blobs are deflate-compressed with `flate2`, which the host already depends
   on. Any version is readable alone; pruning is "delete rows, then delete blobs nothing points at". The cost is a
   full copy per distinct version, which the coalescing rule below keeps small. A typical page is a few KB.
2. **A git-like object store (loose files plus packs, or libgit2).** Rejected: hundreds of thousands of small files in
   the data folder on a big Space (slow on Windows, scanned by antivirus), a packing and GC step to write, and a large
   new dependency for features we do not need (branches, merges).
3. **Per-page diffs (a base plus reverse deltas).** Smaller on disk. Rejected for now: reading an old version replays a
   chain, pruning a version in the middle means rewriting its neighbours, and one bad delta loses every version
   behind it. It can come later inside approach 1 (store some blobs as deltas) without changing the API.

**Where versions are caught**

1. **In the host, at the one place every write passes (picked).** Every window write ends in the host's `fs.rename`
   (temp file to page, `writeFileAtomic` in `packages/local-store/src/vault.ts`); every delete in `vault.trash` or a
   rename into `.thoth/tmp/` (`deleteFileAtomic`); every outside change in the host's watcher (`watch.rs`). During a
   compare-and-swap the host already reads the old file to hash it, so it can keep the old text too, even for a page
   it never saw before. The window adds one optional field, `by`, to say who is writing.
2. **In the window (local-store), after each write.** Two calls per save, a second copy of the bytes over IPC, and the
   watcher's outside changes would still need the host. Rejected.

**Which key finds a Space's history**

1. **The Space id in `.thoth/config.json` (`vaultId`), checked against the folder (picked, my call).** A history must
   survive the user renaming or moving their notes folder; ADR-0046's path digest would lose it (acceptable for a
   rebuildable index, not for history). The copy problem ADR-0046 raised (two folders with one id) is handled by the
   rule in §1.5.
2. **The canonical path digest, as for the index.** Rejected for the reason above.

## Design

### 1. Page history for Private Space pages

#### 1.1 The store

One SQLite database per Private Space at `<data>/spaces/<key>/history.sqlite` (with `-wal` and `-shm`), next to that
Space's backup settings (§2). `<data>/spaces/` and `<data>/spaces/<key>/` are made with the same owner-only, no-link
helper as the Connected apps folder (`mcp::private_dir`, ADR-0046 rule 2); on Windows the reparse-point check of
`index_home::refuse_links` runs on the folder and the database files. The connection uses the `Sql::open` flags
(`NOFOLLOW`, WAL, busy timeout) but none of the `sql.*` commands can reach it: only fixed statements in the host run
on it.

Schema, format 1 (the builder may rename columns; the rules are what matter):

```sql
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);          -- format, vault_id, root, created, baseline
CREATE TABLE pages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  thoth_id TEXT,                    -- from the frontmatter when the page has one
  path TEXT NOT NULL,               -- vault-relative, NFC, as the host already normalises it
  deleted_at INTEGER,               -- ms; null while the file exists
  deleted_by TEXT,                  -- writer JSON, see 1.3
  size INTEGER, mtime INTEGER, hash TEXT   -- what the host last saw on disk, for the sweep
);
CREATE UNIQUE INDEX pages_live ON pages(path) WHERE deleted_at IS NULL;
CREATE INDEX pages_id ON pages(thoth_id) WHERE thoth_id IS NOT NULL;
CREATE TABLE blobs (hash TEXT PRIMARY KEY, size INTEGER NOT NULL, data BLOB NOT NULL);   -- deflate of the bytes
CREATE TABLE versions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  page INTEGER NOT NULL REFERENCES pages(id),
  hash TEXT NOT NULL REFERENCES blobs(hash),
  path TEXT NOT NULL,               -- where the page was when this version was saved
  started INTEGER NOT NULL,         -- ms, first save of this version
  saved INTEGER NOT NULL,           -- ms, last save of this version
  writer TEXT NOT NULL,             -- JSON, see 1.3
  sealed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX versions_page ON versions(page, saved DESC);
CREATE INDEX versions_hash ON versions(hash);      -- which pages had a text (identity, 1.4)
```

`auto_vacuum = INCREMENTAL` is set when the file is made, so pruning can give space back without a full `VACUUM`.
Only pages that the vault walk reaches are versioned (`.md` and `.markdown`, the vault's `isMarkdownPath`) (the walk skips `IGNORED_DIRS` in `vault.ts`: `.thoth`,
`.obsidian`, `.git`, `.trash`, `node_modules`). A file over **2 MiB** is not versioned (my call); History says so for
that page.

#### 1.2 When a version is made

The host records a version in these places. Recording never fails the call it rides on: an error is logged with its
code only, and the write goes on as today.

| Where | What the host does |
| --- | --- |
| `fs.rename` from `.thoth/tmp/` (or `.thoth/operations/imports/`) onto a page, with `replaceHash` | Before the rename, once the hash check passed: the old bytes it read for the check are recorded as a sealed version if that hash is not the page's newest (the page changed outside Thoth since, or Thoth never saw it), so a crash between the rename and the history write cannot lose them. A failure there is logged and the save goes on. After the rename: the new bytes are a version by `by` (default "You"). |
| The same with `noReplace` (a new page: create, duplicate, import, transfer, bring back) | A new `pages` row, or the deleted row with the same `thoth_id` comes back (1.4); the bytes are its first version. |
| `fs.rename` from a page path to another page path (a move or rename, `Vault.move`) | The `pages.path` of that file, or of every page under a moved folder, changes. No version (the text did not change). |
| `fs.rename` from a page path into `.thoth/tmp/` (`deleteFileAtomic`), and `vault.trash` | The page (or every page under the folder) is marked deleted, `deleted_by` = `by`. Its versions stay. |
| The watcher (`watch.rs`), for a changed `.md` path | Reads the file. A hash that differs from the page's newest version is a version by "Changed outside Thoth". A path that is gone marks the page deleted ("Deleted outside Thoth"). Thoth's own writes arrive here too and are dropped because the hash already matches. |
| At open, after the index is ready (the sweep) | A stat-only walk (`VaultFs::scan` with stats). Only files whose size or mtime differ from `pages` are read. New text is a version by "Changed while Thoth was closed"; missing files are marked deleted. A watcher `rescan` (more than 10,000 paths) runs the same sweep. |
| First open of a Space with no history yet (the baseline) | In the background after the sweep: every page gets a first version, "First version Thoth saw". 256 files per batch, one thread, yielding to saves. Settings shows its progress. On macOS a file iCloud has not downloaded (`SF_DATALESS`), and on Windows one with `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` (OneDrive), is skipped, so the baseline never downloads a whole cloud folder; it gets a version when it next changes. (Checked; see "Platform details checked".) |

Writes made by the MCP helper while the app is closed (`mcp/closed.rs`) are not recorded by that process (my call:
one writer per database). The next open's sweep records them; the memory history (ADR-0052) still names the app.

**Saves are grouped (my call).** The desktop autosaves one second after typing stops (`App.tsx` `autosaveMs: 1000`),
so "every save" would mean a version per pause. A save by the same writer to the same page *updates* that page's
newest version, instead of adding one, while:

- the newest version is not sealed, and
- it was last saved less than **5 minutes** ago, and
- it started less than **15 minutes** ago.

So an hour of steady typing makes about 4 versions; a quick fix after a pause makes a new one. A version is sealed
when a different writer writes the page, and before and after a restore. Every version shown is a state the file
really had. The owner should check this rule against "keep every saved version": the alternative is a version per
autosave, which is one per pause in typing (dozens to hundreds an hour).

The store keeps blobs by hash, so a version that goes back to earlier text costs nothing extra. Blobs no version
points at are deleted by the next prune.

#### 1.3 Who wrote it

`fs.rename` and `vault.trash` gain an optional `by`. The window sends what it knows; the host adds the two kinds only
it can know. Missing `by` means "You". The host checks the shape and runs `app` through `app_name` (64 characters).

```ts
type Writer =
  | { kind: "you" }
  | { kind: "app"; app: string; via: "memory" | "proposal" | "assistant" }
  | { kind: "import" }
  | { kind: "transfer" }
  | { kind: "restore"; from: number; at: number }   // the version id and its saved time
  | { kind: "outside"; closed: boolean }            // host only
  | { kind: "first" };                              // host only
```

| Writer | Who sets it | English label | Thai label |
| --- | --- | --- | --- |
| you | the editor, rename, duplicate, Connections, Board, everything else | You | คุณ |
| app, memory | `commitMemory` (`packages/local-store/src/memory.ts`), with the app name from `memory_change` | {app} | {app} |
| app, proposal | `applyProposal` (`apps/desktop/src/features/connected-apps/apply.ts`), `proposal.app` | {app} (proposal you applied) | {app} (ข้อเสนอที่คุณนำไปใช้) |
| app, assistant | Agent Hub apply (`packages/agent-core/src/apply.ts`), the run's provider name | {app} (assistant) | {app} (ผู้ช่วย) |
| import | `packages/importer-core/src/pipeline.ts` (the staged rename) | Import | การนำเข้า |
| transfer | `packages/transfer/src/engine.ts` | Moved from a workspace | ย้ายมาจากเวิร์กสเปซ |
| restore | History's Restore and Bring back | You restored the version of {date} | คุณกู้คืนฉบับวันที่ {date} |
| outside | the watcher, and old text a write found that differs from the page's newest version | Changed outside Thoth | แก้ไขนอก Thoth |
| outside, closed | the open sweep | Changed while Thoth was closed | แก้ไขขณะที่ Thoth ปิดอยู่ |
| first | the baseline, and old text first seen at a write on a page with no versions yet | First version Thoth saw | ฉบับแรกที่ Thoth เห็น |

A Space kept in sync on two computers: each keeps its own history, and the other computer's edits arrive as "Changed
outside Thoth". The docs say so.

#### 1.4 Renames, moves and deletes

- A rename or move inside Thoth is a host rename, so the host moves the `pages.path` it already has. Identity does not
  need `thoth_id` for this.
- A move outside Thoth (Finder, `git mv`) reaches the watcher as one path gone and one path new. When the new file has
  a `thoth_id` that a page deleted in the last 10 minutes has, it is that page again: the row comes back with the new
  path and its versions. Without a `thoth_id` the new file starts a new history, and the old one stays under "Deleted
  pages" until pruned. Pages Thoth created, imported, duplicated or adopted have a `thoth_id` (ADR-0003); files made
  elsewhere may not. The host reads `thoth_id` with the frontmatter reader `closed.rs` already has.
- The order the paths arrive in does not matter. The watcher's batch (sorted by name) is handled as: a folder renamed
  whole (a gone folder whose every live page has a file at the same place under a new folder in the batch) moves each
  page whose new file proves to be it, by the rule below for a `thoth_id` on more than one page. The same names are no
  proof (an unrelated new folder can have them), so a page without proof is deleted with the old folder and its new
  file starts a new history. Then gone paths are marked deleted; then new and changed files are recorded; then the
  pages in new folders. A new file whose `thoth_id` a live page has, at a path whose file is gone, is that page moved
  (the old path's event can come in a later batch). The sweep marks missing files deleted before it records new ones.
- A page brought back from the system Trash comes back as a new file with its `thoth_id`, so its history continues the
  same way, whenever it comes back within the 90 days. So the 10-minute limit applies only to a page that went missing
  outside Thoth; a page Thoth deleted (`vault.trash`, a delete in the app) and a Bring back continue at any age.
- A new file at a deleted page's path, without the same `thoth_id`, is a new page. The deleted one keeps its history.
- A `thoth_id` is proof only when exactly one page row in the store (live, missing or deleted) has ever had it. On two
  or more rows (a duplicated file) it proves nothing, and only the text can: the new file continues a candidate (a
  deleted page that may be revived, or for a move a live page whose file is gone) only when exactly one row of any
  state has the file's exact text as its last version and that row is the candidate. A second row with that text, a
  live copy on disk among them, means the file could be a copy of it, so it is a new page. One function
  (`Store::continues`) makes this decision for a revived deleted page, a moved file and a folder renamed whole. A Bring back names the version it
  restores, so it continues that version's page when the text is that version's, whatever other pages share the id.

#### 1.5 Which history a Space uses

`<key>` is the hex SHA-256 of the Space's identity: its `vaultId` (`.thoth/config.json`, a UUIDv7 the vault writes on
first open), and, once Thoth has found the folder to be a copy, the copy id in `.thoth/history-id` (32 random hex
characters Thoth writes there at that moment; key `sha256(vaultId + "\ncopy\n" + copy id)`). Both files travel with
the folder, so the identity does too. The folder name says nothing readable. `meta` holds the `vault_id`, the
canonical root it was last opened at (`root`), and that folder's identity on its disk (`root_file`: device and inode
on Unix, volume serial number and file index on Windows; empty when it cannot be read).

A history opened at another root than `meta.root` decides, in this order:

1. The old root still holds this identity (the same `vaultId` and the same copy id, or both without one): this folder
   is a **copy**.
2. This folder is the one the history saw (the same, non-empty `root_file`): it was **moved** or renamed, or its drive
   came back at another mount point. Use the history and update `meta.root`.
3. Anything else is treated as a **copy**: another folder on the same disk, a folder on another disk, a folder whose
   identity cannot be read. An empty or missing old place proves nothing (an unplugged drive can leave its mount
   point behind, empty), so it never gets the other folder's history. A real move to another disk therefore starts a
   new history (the moved folder gets a copy id); the old one stays in the data folder, pruned by retention, and is
   used again by the folder that had it if that folder is opened at its old place (a drive plugged in again).

A copy gets a new copy id written to its `.thoth/history-id` and so a history of its own, which then follows it when
it is moved. If that file cannot be written (a read-only folder), the copy uses
`<data>/spaces/<sha256(vaultId + "\n" + canonical root)>/` for this place instead. Known limit: that key is the
place, so when such a read-only copy is moved, or its path changes, it starts another history (the earlier one is
kept and pruned by retention). Nothing can travel with a folder Thoth cannot write to.

| Case | What happens |
| --- | --- |
| Moved or renamed on one disk | Rule 2: the history follows. |
| Moved to another disk | Rule 3: a new history; the old one is kept for the old place (pruned by retention). |
| Copied | Rule 1: the copy gets a copy id and its own history; the original keeps its own. |
| Copied, then the copy moved | The copy's id travels with it: rule 2 for the copy id's history, which follows (on one disk). |
| Copied, then the original moved, the copy opened first | Rule 3: the copy gets its own; the moved original keeps the history (rule 2). |
| Original offline (unplugged drive, even with an empty mount point left), copy opened | Rule 3: the copy gets its own; the original keeps its history when it is back. |
| Original offline and the same folder opened at a new mount point | Rule 2 when its identity is the same (on Linux a device number can change between plugs); otherwise rule 3, a new history (the old one is kept in the data folder, not deleted). |

- A missing or malformed `vaultId`: the key is ADR-0046's root digest.

A host without a data folder (a test harness, or a start where Tauri found none) keeps **no** history and says so in
Settings (my call). ADR-0046's temporary folder suits a rebuildable index, but a history that vanishes at exit would
mislead.

Two windows on one folder share one `History` (the host keeps a map by key, as it shares the index). Reading the
copy id, deciding and writing a new one happen under that map's lock, so two windows opening a copy at once decide
once. The id file is created exclusively; if it appeared since it was read, the id in it is used. Only a file that
still holds the id read before (it came with the copied folder) or an unreadable one is replaced. A database that
fails its integrity check at open is renamed to `history.sqlite.broken-<date>` (kept, never deleted by Thoth) and a
new one is started; Settings says when that happened.

This trusts `config.json` only as a lookup key: an edited id can at most make this computer show one of its own other
histories under this Space, which the "old root still has that id" check makes unlikely. ADR-0059 records the trade.

#### 1.6 How long versions are kept, and the size cap

A prune runs at open (after the sweep), once an hour while the Space is open, and when the store passes its cap. Days
are UTC days (my call: a time zone change never reshuffles what is kept).

1. A version saved in the last **7 days** is kept.
2. Older than 7 days and up to **90 days**: the newest version of each page for each day is kept; others are deleted.
3. Older than 90 days: deleted, except the newest version of a page that still exists. That one is the page as it is
   now, and the "before" of its next outside change. The newest version of a page deleted in the last 90 days stays
   too (until rule 4 removes the page), so "Deleted pages keep their history for 90 days" holds for a page that had
   not changed for months before it was deleted.
4. A page deleted more than 90 days ago is removed with all its versions.
5. Blobs no version points at are deleted; then `PRAGMA incremental_vacuum`.

**Cap: 1 GiB per Space (my call).** A 50,000-page Space of 5 KB pages takes about 100 MB for its baseline (deflate
keeps roughly 40 % of Markdown), so 1 GiB leaves years of normal editing. When the store's blobs pass 1 GiB, the prune
deletes, in this order, until they are under 900 MiB:

1. versions of deleted pages, the oldest deletion first;
2. day versions (rule 2), oldest first;
3. week versions (rule 1), oldest first, always keeping each page's two newest;
4. the newest version of pages unchanged on disk for 90 days (it equals the file).

What never goes: the two newest versions of a page that changed in the last 7 days. Settings shows the size and says
when the cap pruned early ("History is full, so Thoth kept fewer old versions").

#### 1.7 Host commands

```ts
"history.list":    { args: { vault: string; path?: string; page?: number }; result: HistoryList };
"history.read":    { args: { vault: string; version: number }; result: Bytes };            // in BYTE_RESULTS
"history.deleted": { args: { vault: string }; result: DeletedPage[] };                    // newest 500
"history.status":  { args: { vault: string }; result: HistoryStatus };
"history.clear":   { args: { vault: string }; result: null };

interface VersionSummary { id: number; path: string; started: number; saved: number; size: number; hash: string; by: Writer }
interface HistoryList { page: number | null; tooLarge: boolean; versions: VersionSummary[] }  // newest first
interface DeletedPage { page: number; path: string; deletedAt: number; deletedBy: Writer | null; versions: number; newest: number }
interface HistoryStatus { off: boolean; bytes: number; pages: number; versions: number; capped: boolean;
                          baseline: { done: number; total: number } | null; brokenAt: number | null }
```

`fs.rename` and `vault.trash` gain `by?: Writer`. Restore needs no new command: it is a write.

#### 1.8 Restore and Bring back

**Restore (page exists).** History opens from an open page (1.9), so a page session exists. `PageSession` gains
`restore(source: string, from: VersionSummary): Promise<"restored" | "conflict" | "error">`, which runs in the
session's one-at-a-time queue:

1. `flush()`: pending edits are saved first (and so recorded). A conflict here opens the normal conflict dialog and
   the restore stops.
2. Write `source` with the hash the session now knows (`store.write(source, known)`), with `by: restore`.
3. On success, load the restored text into the editor, as a reload does.
4. On `CONFLICT` (the page changed in the moment between), nothing is written; History says "The page changed while
   restoring, so nothing was restored", reloads its list, and the editor runs `checkDisk()`.

The version before the restore is in History (step 1 sealed it). The status line after a restore says "Restored the
version from {date}." with **Undo**, which writes back, the same way, the exact text the page had right before the
restore: the session's text after step 1 saved pending edits, which the session returns from its restore. That can be
a newer version than the Current the list showed when Restore was pressed. The editor's own undo stack is reset
by the load, as it is on any reload.

**Bring back (deleted page).** From the Deleted pages dialog (1.9): write the chosen version with `expectedHash: null`
at its last path, or at `<name> 2.md` when that path is taken (the helper new pages use), with `by: restore`, then open
it. A missing folder is made. Because the text carries the page's `thoth_id`, the history continues on the same page.

#### 1.9 The interface

**Where History lives.**

- A clock button, "History", in the page header's `page-actions` (next to Favorite and Download,
  `apps/desktop/src/features/editor/PageView.tsx`), for Private Space and workspace pages. One shared `HistoryButton`
  in `packages/app-ui/src/history/`.
- Command palette: "Page history" (`page.history`; keywords history, versions, restore, undo, revisions, and the Thai
  ประวัติ, ฉบับ, กู้คืน). Shortcut **Alt+Shift+V** ("versions"; free in `SHORTCUTS`, not in `BROWSER_RESERVED` or
  `OS_RESERVED`; my call. Mod+Alt+H is macOS "Hide others", Mod+Y is redo on Windows, Mod+Shift+Y is Firefox's
  Downloads).
- "History…" in the tree's page menu (Private and workspace trees; for workspace viewers too) and in the tab menu's
  extras (`Shell.tsx` `tabMenuExtras`).
- On workspace pages, the "Edited … by …" line under the title opens History too, and the "changed by" notice of
  ADR-0041 gets a **See what changed** link (Thai: ดูสิ่งที่เปลี่ยน) that opens History with the revision before it
  selected. That answers ADR-0041's open question.
- "Deleted pages" in the command palette and in Settings → Private Space (desktop only).

**The History dialog** (`HistoryDialog`, shared by both kinds of page, wide like `ConflictDialog`):

```
History of Roadmap                                                     [×]
┌ Today ───────────────┐  ( Changes to now | This version )
│ 10:42 Codex (prop…)  │  12 lines added, 3 removed
│ 10:15 You         ●  │  ─────────────────────────────────────────────
│ Yesterday            │    ## Goals
│ 18:03 You            │  − Ship in March
│ 30 Nov               │  + Ship in April
│ 21:40 Changed outs…  │    … 40 unchanged lines
└──────────────────────┘
          [Copy text]  [Restore this version]
```

- The list is a `listbox`, newest first, grouped under day headings ("Today", "Yesterday", then the date). The newest
  row is "Current". It opens with the second row selected (the one people usually want). Each row: the time (the
  version's last save) and the writer label (1.3).
- The right side compares the selected version with the page now, using the `diff` package's `diffLines` (already used
  by `ConflictDialog`), with its `timeout` option at 1 s (jsdiff 9 returns `undefined` when it gives up). Runs of more
  than 6 unchanged lines fold to "… N unchanged lines" (a button that opens them). Added and removed lines carry a
  visible `+`/`−` and screen-reader text, never colour alone. A summary line ("12 lines added, 3 removed") is read out
  politely when the selection changes. "This version" shows the version's Markdown read-only.
- **Restore this version** (disabled on "Current", hidden for workspace viewers). **Copy text** copies the version's
  Markdown.
- Empty: "No earlier versions yet. Thoth keeps one each time the page is saved." Too large: "This page is larger than
  2 MB, so Thoth doesn't keep its history." Too different: "Too different to compare line by line. Showing this
  version instead." Broken store: "Page history isn't working right now. Your page is safe." with a link to Settings.
- Keyboard: ↑/↓ move in the list and update the compare side (after 100 ms), Tab goes list → view switch → the
  compare region (scrollable, focusable) → Copy text → Restore. Esc closes. Focus returns to the History button or the
  editor. Axe passes in light and dark.

**Deleted pages dialog.** The same two-pane layout. The list shows deleted pages (path, "Deleted {date}", and "outside
Thoth" when the watcher saw it), newest first, with a filter box. Selecting one shows its versions as above; **Bring
back** writes the selected version (1.8). A line says the page may also be in the system Trash.

**Settings → Private Space**, a "Page history" block under the search index:

- "Thoth keeps earlier versions of your pages on this computer: every version for 7 days, then one a day for 90 days.
  Using {size}."
- While the baseline runs: "Saving a first copy of each page… {done} of {total}".
- **Deleted pages…** and **Delete page history…** (a confirm dialog: "Delete every earlier version of this Private
  Space's pages from this computer? Your pages stay as they are. This can't be undone."). After it, history starts
  again with the next change; the baseline is not repeated.

### 2. Backups

#### 2.1 What a backup is

A ZIP file in the folder the user picked, named

```
<Space folder name> - Thoth backup 2026-12-01 0930 (3fa2c1).zip
```

`3fa2c1` is the first 6 hex characters of the Space key (§1.5), so people can tell two Spaces called "Notes" apart in
one folder. It is not what rotation trusts: a user's file or another Space's backup can share the name pattern and
the 6 characters, so rotation reads the full key from the manifest (2.2). The time is local, minutes only, no `:`
(Windows).

Inside, paths relative to the Space root, UTF-8 names:

- every file the vault walk reaches (Markdown, attachments, boards, anything else), skipping `IGNORED_DIRS` and links
  (a link is counted, not followed);
- `.thoth/order.json` and `.thoth/favorites.json` (the user's tree order and stars, ADR-0016, ADR-0027);
- `.thoth/backup.json`, the **first** entry and stored (not deflated): `{ "format": 1, "app": "0.14.0", "created":
  "<ISO>", "space": "<name>", "key": "<full Space key>" }`. The key is the hex SHA-256 the history folder is named by
  (§1.5), never the `vaultId` itself. Being first and stored, it can be read from the file's first bytes without the
  central directory (2.2, step 5). The counts, known only at the end, are the archive comment: `{ "files": N,
  "bytes": N }`.

Not inside: the rest of `.thoth/` (`config.json`, so a restored copy gets its own Space id; `sync/`, so it is not
linked to workspace pages twice; journals, temp files, agent run records), the index, the history.

Text files are deflated; files that are already compressed (by extension: images, PDF, ZIP, audio, video) are stored.
Names and sizes beyond the old ZIP limits use ZIP64 (more than 65,535 entries or 4 GiB). Modification times are kept.

**A new dependency: the `zip` crate** (currently 9.x), default features off, deflate through `flate2`. Writing ZIP64
and reading archives safely is not a few lines, and the host has no ZIP code (`yazl` is a JavaScript dev dependency;
importer-core reads ZIPs in TypeScript). The builder pins the exact version and checks its ZIP64 and CRC behaviour
against its docs.

#### 2.2 Making one

`backup.run` on a host thread, one at a time per Space (a lock in the `spaces/<key>` entry, shared by windows):

1. Check the folder: it exists, is a folder, is not inside the Space root, is not the app data folder. Otherwise stop
   with a reason (2.4).
2. Write `<name>.zip.<full Space key>.part` in that folder, reading each file once through `VaultFs` (no link followed). A file that
   changes during the walk is taken as it is when read; each file is whole because Thoth writes by rename.
3. Read the ZIP back: every entry's CRC, the entry count and the bytes read against what was written and the archive
   comment, and `backup.json` the way rotation reads it.
4. Rename `.part` to `.zip`. Only now is it the "last backup".
5. Delete the oldest of this Space's backups beyond **10**, by the date in the name. A file counts only when its name
   matches this Space's pattern **and** its first entry is a stored `backup.json` of at most 64 KiB, with a good CRC,
   carrying this Space's full key. Only that local header and those bytes are read, never the central directory, so a
   large or hostile file in the folder costs at most 64 KiB to look at. A file laid out otherwise, without a key or
   with another key is left alone and not counted. Nothing else in the folder is
   touched. A file to delete is first renamed to a hidden name only this run knows (`.<name>.<full Space key>.<pid>-<ns>.rotating`),
   checked again there, and only then deleted; if the check fails (a sync client put another file at that name after
   the count), it is put back under its name, or under `<name> (1).zip` when a file appeared there meanwhile. Putting
   back uses only a hard link, which never replaces; a disk without hard links (FAT, exFAT) leaves the file under its
   hidden name, logged, never deleted. Each rotation first puts back this Space's hidden files (by the full key in the
   name) the same way, so a file a crash left between the rename and the delete is counted again. The window left:
   another program replacing the file under the hidden name between the check and the delete.

A failed or cancelled run deletes its `.part` and leaves the old backups as they are. Stray `.part` files of this Space
older than a day are deleted at the next run: only names that carry this Space's full key (an unfinished ZIP has no
readable manifest, so the full key is in its name). Progress is `running { done, total }` in `backup.status`, which a window
asks for while a run goes on (built so: every call runs on its own thread in the desktop shell, so no event is
needed, and a second window sees the same progress).

#### 2.3 When it runs

- **Once a day while the app is open.** The window of a Space calls `backup.run { auto: true }` 2 minutes after the
  index is ready and then every hour (the updates service's timer pattern, `apps/desktop/src/features/updates/service.ts`).
  The host runs it only when backups are on and the last good backup is more than 24 hours old. Two windows on one
  Space make one backup.
- **Back up now** runs it regardless of age.
- Backups are off until the user picks a folder. Nothing runs while Thoth is closed.

#### 2.4 Settings → Backups

A new Settings section, "Backups", right after "Private Space" (`SettingsView.tsx`, `set-backup`, a new icon). Desktop
only.

- Off: "Back up this Private Space to a folder you choose: another folder, an external drive, or a folder in iCloud
  Drive or Google Drive." **Choose a folder…**
- On:
  - "Backups go to {path}." **Change folder…** · **Stop backing up** (forgets the folder; the ZIPs stay) · **Show in
    Finder** (the platform's own label; reuses the reveal strings).
  - "If this folder is in iCloud Drive, Google Drive or a similar folder, that service uploads your backups."
  - "Last backup: {when}, {files} files, {size}." or "No backup yet."
  - On failure: "The last backup didn't work: {reason}. Last good backup: {when}." Reasons: the folder isn't there (is
    the drive connected?); the folder's disk is full; Thoth isn't allowed to write there; something went wrong (see
    the log).
  - **Back up now**, with "Backing up… {done} of {total} files" while it runs.
  - "Once a day while Thoth is open. Thoth keeps the last 10."
- **Restore from a backup…** (always shown).

When backups are on and the last good one is more than 3 days old, one notice goes to the notifications list (ADR-0018)
at most once a day: "Your last backup of {space} was {n} days ago." It opens Settings → Backups. (Built: a folder that
never had a good backup gets no notice; Settings shows its failure.)

Settings are kept per Space and per computer in `<data>/spaces/<key>/backup.json` (`write_private`): the folder, the
last run (time, result, reason) and the last good backup (time, file name, files, bytes). The folder is picked through
the host's picker (`Picker::pick_source(true)`) inside `backup.choose`, so the window never hands the host a path.

```ts
"backup.status":  { args: { vault: string }; result: BackupStatus };
"backup.choose":  { args: { vault: string }; result: BackupStatus | null };      // null: cancelled
"backup.stop":    { args: { vault: string }; result: BackupStatus };
"backup.run":     { args: { vault: string; auto: boolean }; result: BackupStatus };
"backup.reveal":  { args: { vault: string }; result: null };
"backup.restore": { args: { vault: string }; result: RestoreResult | null };
```

`BackupStatus.kept` counts the backups in the folder the way rotation does: the name pattern and a first-entry
manifest (at most 64 KiB read) carrying this Space's full key.

#### 2.5 Restore

**Restore from a backup…**:

1. Says first: "Thoth unpacks the backup into a new folder and opens it in a new window. Your current Private Space
   is not changed."
2. The user picks the ZIP (a new `Picker::pick_backup(start)` that opens in the backup folder when there is one, and
   `--pick-backup` on the stdio harness), then a parent folder (`pick_source(true)`).
3. The host refuses a ZIP without `.thoth/backup.json` ("This ZIP isn't a Thoth backup. To bring in other files, use
   Import.") and checks every entry before writing anything: a relative path, no `..`, no absolute or drive path, no
   backslash, no link entry, nothing under `.thoth/` except the two records, at most 500,000 entries, each entry no
   bigger than it says (reading stops at its declared size), and the entries other than the manifest matching the
   archive comment's `files` and `bytes` (declared sizes). A ZIP whose comment is missing or disagrees is refused
   ("The backup is incomplete or damaged"): a copy that lost an entry is never restored as if it were whole.
4. It makes `<parent>/<Space name> (restored 2026-12-01)` exclusively (`… 2` when taken), unpacks into a `.part`
   sibling, then renames it into place. It never writes into an existing folder, the live Space or any open Space.
5. Names this computer cannot hold (Windows: `< > : " / \ | ? *`, trailing dots or spaces, `CON`, `NUL`…; on a
   case-insensitive disk, two names that differ only in case) get a safe name (`_` for the character, ` 2` for a
   clash). Clashes are found for folders too, not only whole file paths: `Plan/a.md` and `plan/b.md` go to `Plan/` and
   `plan 2/`, never into one merged folder, and a file and a folder of one name are two names. Every file whose path
   changed is listed. The result lists them: "{n} files had names this computer can't use and were renamed:", then says
   "Links to the renamed pages were not changed, so a link to an old name may need fixing." (a restore rewrites no
   page's text).
6. The new folder is added to the host's picked folders (`picked_vaults`) and to the recent list (the shell opens a
   new window only on a recent Space), and opened in a new window (`windows.open({ root })`; "Open it" in this window
   when there is no window shell). It gets a new Space id and its own history.
7. A parent folder inside an open Private Space is refused ("Choose a folder outside your open Private Spaces"), so a
   restore never writes into a live Space. Restore works with backups off; the ZIP dialog then opens where the system
   chooses.

A failure removes the `.part` folder and says why; nothing else changes.

### 3. History for workspace pages

**The server needs no change.** `GET /api/v1/workspaces/:ws/pages/:page/revisions` (`apps/server/src/routes/core.ts`)
lists revisions newest first with a cursor (`limit` 1–200, default 50), each `{ id, pageId, parentId, createdAt,
authorId, title, size, contentHash }`. It checks read access and folder visibility (`assertVisible`), so viewers can
read history and hidden pages stay hidden. `GET …/pages/:page?revision=<id>` returns one revision's Markdown.

**Restore is an ordinary update.** `PUT …/pages/:page` with `If-Match: "<current revision>"` and the old revision's
Markdown, through the page session's `restore()` like a Private Space page (`workspacePageStore.write`). A stale
`If-Match` answers 412, which `restore()` treats as a conflict (1.8, step 4). The new revision is authored by the person
who restored. `parentId` and `position` are left out, so the page does not move. The title follows the text: the
store's `titleFor` keeps the current title unless the restored text implies another.

- **No "restored from" field.** The protocol has none, and adding one means a migration, schema and conformance
  change. The client instead marks a revision whose `contentHash` equals an older one in the loaded list: "Same text
  as {date}". That is enough to see a restore.
- **Kind changes.** The server derives `kind` from the Markdown, so restoring a version from when a page was a folder
  (or the other way) would change what it is. Restore refuses that with "This version was a folder, so it can't
  replace a page." (and the other way round) (my call).
- **Pruned revisions.** Servers with `limits.revisionRetentionDays` drop old revisions; the dialog then says "This
  server keeps earlier versions for {n} days."
- **Names.** `authorId` → a member name through the workspace directory (`directory.memberName`), falling back to
  `listMembers`, then "A former member". The person's own revisions say "You".
- **Agents.** Team memory writes are authored by a person (`routes/team-memory.ts`); the dialog shows that person. A
  per-revision agent label would need the server to expose `memory_proposals.applied_revision_id` per revision. Left
  out.
- **Paging.** 50 at a time; "Show older" at the end of the list fetches the next cursor.
- **Trash.** A page in the workspace Trash has no History (the route answers 404); it comes back with its history when
  restored from the Trash (ADR-0043).

**Client.** `WorkspaceClient.listPageRevisions(workspaceId, pageId, { cursor?, limit? }): Promise<RevisionList>` next to
`getPage` in `packages/workspace-client/src/client.ts`, one page per call like `listChanges`.

**Where.** The shared `HistoryButton` goes into `WorkspacePage`'s own actions (`packages/app-ui/src/workspace/WorkspacePage.tsx`),
so the desktop (`WorkspacePageView.tsx`) and the web app (`apps/web/src/WorkspaceApp.tsx`) both get it; "History…" in
`WorkspaceTree.tsx`'s menu for writers and readers; "Page history" in the web command palette with the same
shortcut (Alt+Shift+V is not browser-reserved).

### 4. The shared History model

`packages/app-ui/src/history/` holds the parts both kinds of page use:

```ts
export interface HistoryEntry { id: string; at: number; label: string; size: number; hash: string; current: boolean; note?: string }
export interface HistorySource {
  list(cursor?: string): Promise<{ entries: HistoryEntry[]; next: string | null; tooLarge?: boolean; retentionDays?: number }>;
  read(id: string): Promise<string>;
  /** Through the page session (1.8): CAS on the hash the session knows. */
  restore(entry: HistoryEntry, text: string): Promise<"restored" | "conflict" | "error">;
}
export function groupByDay(entries: HistoryEntry[], now: Date): { day: string; entries: HistoryEntry[] }[];
export function compare(before: string, after: string): { rows: DiffRow[]; added: number; removed: number } | "too-different";
```

`privateHistorySource` (desktop, over `history.*`) and `workspaceHistorySource` (app-ui, over the client) implement
it. `compare` reuses `ConflictDialog`'s `lineDiff` with the fold and the timeout added.

## Privacy

- **Where history lives.** `<data>/spaces/<key>/history.sqlite`, in the app data folder Tauri names after
  `com.thothnotes.desktop` (macOS `~/Library/Application Support/com.thothnotes.desktop/`, Windows
  `%APPDATA%\com.thothnotes.desktop\`, Linux `~/.local/share/com.thothnotes.desktop/`; the builder confirms these
  against Tauri's `app_data_dir`). Owner-only folders and files. It holds full copies of page text, like the search
  index already does. It is not encrypted; disk encryption (FileVault, BitLocker, LUKS) protects it at rest.
- **Nothing leaves the computer.** History is never uploaded, never in a problem report, never served over MCP, never
  in a backup. The log gets error codes and counts only.
- **Backups** go only to the folder the user picked. Thoth uploads nothing; if that folder is synced by iCloud Drive,
  Google Drive, OneDrive or Dropbox, that service uploads the backups, and Settings says so under the path.
- **Deleting.** "Delete page history…" in Settings removes the Space's database. "Stop backing up" forgets the folder;
  the ZIPs are the user's files and stay. Deleting the app data folder removes all history. Thoth has no "remove this
  Space from the list" action today (ADR-0046 noted the same for indexes); see Open questions.
- **Privacy notice.** `docs/legal/privacy.md` and `.th.md` get a line about page history and backups, marked
  `<!-- REVIEW: owner -->`.

## Performance (10,000 to 50,000 pages)

| What | Budget |
| --- | --- |
| A save (`fs.rename` of a 20 KB page) | at most 5 ms more at p95 than today (one deflate, one insert, one read of the temp file) |
| Opening a Space that has history | no wait: the sweep and prune run after the index, on a host thread |
| The sweep on a later open | stat-only; under 3 s for 50,000 files on an SSD; reads only changed files |
| The baseline on first open | background, 256 files a batch, one thread; about 2 minutes for 50,000 pages on an SSD; saves are never queued behind it |
| Store size | about 40 % of the Space's Markdown for the baseline, plus edits; capped at 1 GiB |
| Opening History for a page with 1,000 versions | under 50 ms to list, under 100 ms to show the first compare for a 50 KB page |
| A backup | on a host thread; a 50,000-page Space with 1 GB of attachments in a few minutes, limited by the destination disk |

The benchmark the backlog asks for ("10k and 50k-page Private Spaces") gets its first part here: an opt-in
`HISTORY_BENCH=1` e2e, like `board-memories-bench.e2e.ts`, that prints these numbers. It is not a CI gate yet.

## Windows, macOS and Linux

- **Folder protection:** `0700`/`0600` and `NOFOLLOW` on macOS and Linux; on Windows the owner check
  (`pipe::owned_by_me`) and the reparse-point check before SQLite opens the files (ADR-0046 rule 2).
- **Watchers:** FSEvents coalesces and can report a folder instead of files; ReadDirectoryChangesW can overflow. Both
  end in the host's `rescan`, which runs the sweep.
- **Cloud placeholders:** the baseline skips files not on disk (iCloud `SF_DATALESS`, OneDrive recall-on-access). A
  backup reads them, which downloads them; the docs say so.
- **Backup folders:** an unplugged drive is a missing folder ("is the drive connected?"). On Windows a drive letter can
  change (E: to F:): the same message, and "Change folder…". macOS may ask once for access to a removable volume (the
  builder checks the prompt in a real window). Google Drive for desktop is a virtual drive (`~/Library/CloudStorage/…`,
  `G:`); a `.part` file there may start uploading before it is renamed; that is harmless.
- **Restore names:** Windows reserved names and characters, and case clashes on case-insensitive disks (macOS by
  default, Windows), get safe names (2.5). Names are compared in NFC before case-folding, since macOS also takes the
  composed and decomposed forms of a name (`café`, `cafe` + combining accent) for one; on Windows, which keeps them
  apart, such a pair is renamed without need, which is harmless and listed. Long paths on Windows: the builder checks that unpacking a 250-character
  path works, and if not, refuses that entry with a clear name in the result.
- **Times:** ZIP stores local times with 2-second steps; the backup also writes the extended timestamp field so a
  restore gets exact times where the reader supports it.

### Platform details checked (while building)

- **macOS `SF_DATALESS`:** `0x40000000`, "file is dataless object", a synthetic read-only flag in `st_flags`
  (`<sys/stat.h>` in the macOS SDK). The host reads it with `symlink_metadata` (no download) and skips the file in the
  baseline.
- **Windows placeholders:** `FILE_ATTRIBUTE_RECALL_ON_DATA_ACCESS` is `0x00400000` ("not fully present locally …
  reading the file … will cause at least some of the file … to be fetched from a remote store"), per Microsoft's
  "File Attribute Constants". `FILE_ATTRIBUTE_RECALL_ON_OPEN` (`0x00040000`) appears only in directory enumeration, so
  the host checks `RECALL_ON_DATA_ACCESS` and also `FILE_ATTRIBUTE_OFFLINE` (`0x00001000`, "data … not available
  immediately").
- **The `zip` crate:** pinned at `=9.5.1` (released 2026-11-10, three weeks before this build), default features off,
  `deflate-flate2` only. It writes the ZIP64 end records by itself past 65,535 entries (a test writes 70,000 and reads
  them back) and its reader checks each entry's CRC-32 when the entry is read to its end, which the read-back uses.
  The extended timestamp (`0x5455`, flags `1`, mtime) goes in through `add_extra_field`, which puts it in the local
  and the central header. A file the vault cannot read (gone meanwhile, or over the vault's 1 GiB read limit) is left
  out and counted, rather than failing the whole backup.
- **Windows long paths:** Win32 file functions stop at `MAX_PATH` (260) unless a path has the `\\?\` prefix
  (Microsoft, "Maximum Path Length Limitation"). Rust's `std::fs` on Windows adds that prefix itself to an absolute
  path that is too long (`maybe_verbatim` in the standard library's Windows path code), and the restore only joins
  absolute paths, so a deep entry unpacks; `unpacks_a_250_character_path` runs on every OS (CI runs Windows).
- **Case on macOS:** APFS is case-insensitive by default but can be formatted case-sensitive; the restore treats
  macOS and Windows as case-insensitive always, so on a case-sensitive volume a clash is renamed that did not need to
  be. Harmless; the result lists it.
- **The history's durability:** the database runs with `synchronous = NORMAL` in WAL mode, so a save does not wait
  for a disk flush (measured: about 1 ms added at p95 for a 20 KB page in a release build, against 8 ms with the
  default `FULL`). A power cut may lose the last versions, never the database.

## Tests

- **Rust (`crates/thoth-host`):** the store (record, dedup by hash, the grouping rule at 4:59 and 5:01 and at 15
  minutes, sealing on another writer and on restore, the "before" text kept at a write, files over 2 MiB skipped);
  identity (rename and folder move update paths, trash and `deleteFileAtomic` mark deleted, an outside move with
  `thoth_id` within 10 minutes revives, a new file at a deleted path without the id is new); retention with a fake
  clock (7 days, one a day to 90, the newest of a live page kept, deleted pages gone at 90 days, the cap order, blobs
  collected); the key rules (moved folder adopts, copied folder gets its own and keeps it when moved, an offline
  original is never taken for moved, missing id falls back); a broken database
  is moved aside; a history failure never fails `fs.rename` (a read-only store); the watcher and sweep labels; links
  refused and folders owner-only. Backups: name pattern, 10 kept and other files untouched, `.part` removed on failure
  and cancel, the read-back check, refusing a folder inside the Space, ZIP64 above 65,535 entries; restore refuses
  `..`, absolute, backslash, link and oversize entries and a ZIP without `backup.json`, never writes into an existing
  folder, renames Windows-invalid names and case clashes.
- **TypeScript:** `by` passes through `writePage` and reaches `fs.rename` from each caller (proposal, memory, Agent Hub,
  import, transfer); `PageSession.restore` (flushes first, CAS on the known hash, a conflict writes nothing, a
  workspace 412 is a conflict); `groupByDay`, `compare` (fold, timeout gives "too different"); `HistoryDialog`
  (keyboard, labels, Restore disabled on Current and hidden for viewers, Undo after restore, "Same text as");
  `listPageRevisions` in `packages/workspace-client/test/client.test.ts`; Settings → Backups states; the daily timer
  asks the host once per window per hour; the language test still passes (same keys in Thai).
- **e2e (`tests/e2e`, real host through the stdio harness):** edit a page three times, open History, compare, restore,
  see the restore in History, undo it; a restore while another window changed the page writes nothing; delete a page
  and bring it back; Back up now into a picked folder, then restore it into a new folder that opens in a new window
  (picker flags on `thoth-host-stdio`); workspace page history in the web client against the reference server
  (restore as a new revision, viewer sees no Restore); axe on both dialogs in light and dark.
- **Bench:** `HISTORY_BENCH=1`, 10,000 and 50,000 pages.

## Docs

- `docs/user/using-thoth.md` and `.th.md`: new `## Page history` (after "Pages and folders": open it, compare, restore,
  deleted pages, how long versions are kept, that history stays on this computer and each computer has its own) and
  `## Backups` (choose a folder, what is inside, the last 10, restore into a new folder, cloud folders upload).
  The same `##` headings in the same order in Thai.
- `docs/user/workspaces.md` and `.th.md`: `## Page history` next to "The workspace Trash" (who can see and restore, the
  server may keep versions for a limited time).
- `docs/user/getting-started.md` and `.th.md`: one line under "Your Private Space" pointing at Backups.
- `docs/legal/privacy.md` and `.th.md`: the line in Privacy above.
- ADR-0059 and its row in `docs/adr/README.md`; ADR-0035's status line notes "rule 5 refined by 0059"; ADR-0046's
  status line notes "the data folder also holds `spaces/` (0059)"; ADR-0041's open question ("a link from the notice to the
  previous version") is marked answered by 0059.

## CHANGELOG lines

`CHANGELOG.md`, under `## [0.14.0] - <date>`:

```markdown
### Added

- Page history: open History from a page (the clock button, "Page history" in the command palette, or Alt+Shift+V) to see its earlier versions, compare one with the page as it is now, and restore it. Thoth keeps every version for 7 days and one a day for 90 days, on this computer only, and says who made each change: you, an agent such as Codex, or a change made outside Thoth.
- Deleted pages keep their history for 90 days: open "Deleted pages" to bring one back, even after it was renamed or moved first.
- Backups: Settings → Backups saves a ZIP of your Private Space's pages and attachments to a folder you choose (another folder, an external drive, or iCloud Drive or Google Drive) once a day while Thoth is open, keeps the last 10, and shows when the last one ran. "Back up now" makes one at once, and "Restore from a backup" unpacks one into a new folder without touching your current Private Space.
- Workspace pages have History too, in the desktop and the web app: see every saved revision and who wrote it, compare, and restore one as a new revision.
```

`CHANGELOG.th.md`, the same version, date and number of entries:

```markdown
### Added

- ประวัติของหน้า: เปิดประวัติจากหน้าใดก็ได้ (ปุ่มนาฬิกา, "ประวัติของหน้า" ในแถบคำสั่ง หรือ Alt+Shift+V) เพื่อดูฉบับก่อนหน้า เทียบกับหน้าตอนนี้ และกู้คืน Thoth เก็บทุกฉบับไว้ 7 วัน และวันละฉบับจนครบ 90 วัน บนเครื่องนี้เท่านั้น พร้อมบอกว่าใครเป็นคนแก้: คุณ เอเจนต์อย่าง Codex หรือการแก้ไขนอก Thoth <!-- REVIEW -->
- หน้าที่ลบแล้วยังเก็บประวัติไว้ 90 วัน: เปิด "หน้าที่ลบแล้ว" เพื่อนำกลับมาได้ แม้หน้านั้นจะเคยถูกเปลี่ยนชื่อหรือย้ายมาก่อน <!-- REVIEW -->
- การสำรองข้อมูล: ตั้งค่า → การสำรองข้อมูล จะบันทึกไฟล์ ZIP ของหน้าและไฟล์แนบใน Private Space ไว้ในโฟลเดอร์ที่คุณเลือก (โฟลเดอร์อื่น ไดรฟ์ภายนอก หรือ iCloud Drive / Google Drive) วันละครั้งขณะที่ Thoth เปิดอยู่ เก็บไว้ 10 ชุดล่าสุด และบอกว่าสำรองครั้งล่าสุดเมื่อไร "สำรองเลย" ทำได้ทันที และ "กู้คืนจากไฟล์สำรอง" จะแตกไฟล์ลงในโฟลเดอร์ใหม่โดยไม่แตะ Private Space ปัจจุบันของคุณ <!-- REVIEW -->
- หน้าในเวิร์กสเปซก็มีประวัติแล้ว ทั้งในแอปเดสก์ท็อปและเว็บ: ดูทุกฉบับที่บันทึกไว้และใครเป็นคนเขียน เทียบ และกู้คืนเป็นฉบับใหม่ <!-- REVIEW -->
```

## Strings (English and Thai)

New keys go in `packages/app-ui/src/strings/{en,th}.ts` (History dialog, shared) and `apps/desktop/src/strings/{en,th}.ts`
(Settings, Deleted pages). Every Thai string ends with `// REVIEW`. Labels of 1.3 are in its table.

| English | Thai |
| --- | --- |
| History | ประวัติ |
| Page history | ประวัติของหน้า |
| History of {title} | ประวัติของ {title} |
| Today · Yesterday · Current | วันนี้ · เมื่อวาน · ปัจจุบัน |
| Changes to now · This version | สิ่งที่เปลี่ยนจนถึงตอนนี้ · ฉบับนี้ |
| {n} lines added, {m} removed | เพิ่ม {n} บรรทัด ลบ {m} บรรทัด |
| … {n} unchanged lines | … {n} บรรทัดที่ไม่เปลี่ยน |
| Restore this version · Copy text | กู้คืนฉบับนี้ · คัดลอกข้อความ |
| Restored the version from {date}. · Undo | กู้คืนฉบับวันที่ {date} แล้ว · เลิกทำ |
| The page changed while restoring, so nothing was restored. | หน้านี้เปลี่ยนไประหว่างกู้คืน จึงยังไม่ได้กู้คืนอะไร |
| This is the page as it is now. | นี่คือหน้าตามที่เป็นอยู่ตอนนี้ |
| No earlier versions yet. Thoth keeps one each time the page is saved. | ยังไม่มีฉบับก่อนหน้า Thoth จะเก็บไว้ทุกครั้งที่บันทึกหน้า |
| This page is larger than 2 MB, so Thoth doesn't keep its history. | หน้านี้ใหญ่กว่า 2 MB Thoth จึงไม่เก็บประวัติของหน้านี้ |
| Too different to compare line by line. Showing this version instead. | ต่างกันมากเกินกว่าจะเทียบทีละบรรทัด จึงแสดงฉบับนี้แทน |
| Page history isn't working right now. Your page is safe. | ประวัติของหน้าใช้งานไม่ได้ในตอนนี้ หน้าของคุณยังปลอดภัย |
| Show older · Same text as {date} | แสดงฉบับที่เก่ากว่า · ข้อความเหมือนฉบับวันที่ {date} |
| This server keeps earlier versions for {n} days. | เซิร์ฟเวอร์นี้เก็บฉบับก่อนหน้าไว้ {n} วัน |
| This version was a folder, so it can't replace a page. | ฉบับนี้เคยเป็นโฟลเดอร์ จึงใช้แทนหน้าไม่ได้ |
| This version was a page, so it can't replace a folder. | ฉบับนี้เคยเป็นหน้า จึงใช้แทนโฟลเดอร์ไม่ได้ |
| A former member | อดีตสมาชิก |
| Deleted pages · Bring back · Deleted {date} | หน้าที่ลบแล้ว · นำกลับมา · ลบเมื่อ {date} |
| It may also be in the system Trash. | หน้านี้อาจยังอยู่ในถังขยะของระบบด้วย |
| Thoth keeps earlier versions of your pages on this computer: every version for 7 days, then one a day for 90 days. Using {size}. | Thoth เก็บฉบับก่อนหน้าของหน้าต่าง ๆ ไว้บนเครื่องนี้: ทุกฉบับเป็นเวลา 7 วัน จากนั้นวันละฉบับจนครบ 90 วัน ใช้พื้นที่ {size} |
| Saving a first copy of each page… {done} of {total} | กำลังเก็บสำเนาแรกของแต่ละหน้า… {done} จาก {total} |
| History is full, so Thoth kept fewer old versions. | พื้นที่ประวัติเต็ม Thoth จึงเก็บฉบับเก่าไว้น้อยลง |
| Delete page history… | ลบประวัติของหน้า… |
| Delete every earlier version of this Private Space's pages from this computer? Your pages stay as they are. This can't be undone. | ลบฉบับก่อนหน้าทั้งหมดของหน้าใน Private Space นี้ออกจากเครื่องนี้หรือไม่ หน้าของคุณยังอยู่เหมือนเดิม และย้อนกลับไม่ได้ |
| Backups | การสำรองข้อมูล |
| Back up this Private Space to a folder you choose: another folder, an external drive, or a folder in iCloud Drive or Google Drive. | สำรอง Private Space นี้ไว้ในโฟลเดอร์ที่คุณเลือก: โฟลเดอร์อื่น ไดรฟ์ภายนอก หรือโฟลเดอร์ใน iCloud Drive หรือ Google Drive |
| Choose a folder… · Change folder… · Stop backing up | เลือกโฟลเดอร์… · เปลี่ยนโฟลเดอร์… · หยุดสำรองข้อมูล |
| Backups go to {path}. | ไฟล์สำรองจะอยู่ที่ {path} |
| If this folder is in iCloud Drive, Google Drive or a similar folder, that service uploads your backups. | ถ้าโฟลเดอร์นี้อยู่ใน iCloud Drive, Google Drive หรือบริการคล้ายกัน บริการนั้นจะอัปโหลดไฟล์สำรองของคุณ |
| Last backup: {when}, {files} files, {size}. · No backup yet. | สำรองล่าสุด: {when} {files} ไฟล์ {size} · ยังไม่มีการสำรอง |
| The last backup didn't work: {reason}. Last good backup: {when}. | สำรองครั้งล่าสุดไม่สำเร็จ: {reason} สำรองที่สำเร็จล่าสุด: {when} |
| the folder isn't there (is the drive connected?) | ไม่พบโฟลเดอร์ (เสียบไดรฟ์อยู่หรือเปล่า) |
| the folder's disk is full | ดิสก์ของโฟลเดอร์นี้เต็ม |
| Thoth isn't allowed to write there | Thoth ไม่มีสิทธิ์เขียนในโฟลเดอร์นี้ |
| something went wrong (see the log) | เกิดข้อผิดพลาด (ดูในบันทึก) |
| Back up now · Backing up… {done} of {total} files | สำรองเลย · กำลังสำรอง… {done} จาก {total} ไฟล์ |
| Once a day while Thoth is open. Thoth keeps the last 10. | วันละครั้งขณะที่ Thoth เปิดอยู่ Thoth เก็บไว้ 10 ชุดล่าสุด |
| Restore from a backup… | กู้คืนจากไฟล์สำรอง… |
| Thoth unpacks the backup into a new folder and opens it in a new window. Your current Private Space is not changed. | Thoth จะแตกไฟล์สำรองลงในโฟลเดอร์ใหม่และเปิดในหน้าต่างใหม่ Private Space ปัจจุบันของคุณจะไม่ถูกเปลี่ยน |
| This ZIP isn't a Thoth backup. To bring in other files, use Import. | ไฟล์ ZIP นี้ไม่ใช่ไฟล์สำรองของ Thoth หากต้องการนำไฟล์อื่นเข้ามา ให้ใช้การนำเข้า |
| Restored {n} files into {folder}. | กู้คืน {n} ไฟล์ลงใน {folder} แล้ว |
| {n} files had names this computer can't use and were renamed: | มี {n} ไฟล์ที่ใช้ชื่อเดิมบนเครื่องนี้ไม่ได้ จึงเปลี่ยนชื่อให้: |
| Your last backup of {space} was {n} days ago. | สำรอง {space} ครั้งล่าสุดเมื่อ {n} วันก่อน |

## Release

All three parts ship together as **0.14.0**, a feature release. Phase 2 of the second-brain memory work, which the
0.13.0 spec pointed at 0.14.0, moves to the next minor version. The owner approves the release as usual; the builder
does not tag.

## Left to the builder

- Exact icon (a clock), dialog sizes and styling, within Papyrus Black and the `.diff` classes in `editor.css`.
- Thread and channel shape of the history worker in the host.
- Whether `HistorySource.list` for Private pages pages its results (one call returns all versions of one page; a few
  hundred at most under the retention rules).

## Open questions

1. **Grouping autosaves** (1.2): 5 minutes idle / 15 minutes long, or a version per autosave as the owner's words read?
2. **The 1 GiB cap** and the prune order (1.6).
3. **Removing a Space from this computer.** There is no "remove from the list" action, so a Space's history and backup
   settings stay until "Delete page history…" or the data folder is cleared. A later "Remove from this list, and delete
   its history" item on Home would close this and ADR-0046's open question about old indexes.
4. **Which agent wrote a workspace revision.** Needs the server to expose the team-memory proposal per revision.
5. **Backups of a Space inside iCloud Drive** download every evicted file daily. A later version could skip files iCloud
   keeps (they are in iCloud already) with a line in Settings.
