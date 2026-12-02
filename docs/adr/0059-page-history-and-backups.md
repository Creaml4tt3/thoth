# ADR-0059: Page history and backups on this computer

- **Status:** Proposed 2026-12-01
- **Date:** 2026-12-01
- **Deciders:** owner (the scope, the retention rule, the backup format and schedule, workspace history in the same
  version); design agent (the rest, marked "(this ADR)")
- **Refines:** ADR-0035 rule 5 (a deleted Private Space page can be brought back from its history; there is still no
  Trash in the app), ADR-0046 (the data folder also holds `spaces/<key>/`). **Answers:** ADR-0041's open question (a
  link from the change notice to the previous version). **Keeps:** ADR-0001 (nothing is added to the notes folder),
  ADR-0005 and ADR-0041 (compare-and-swap writes, `If-Match`).
- **Spec:** `docs/superpowers/specs/2026-12-01-reliable-history-and-backups-design.md`

## Context

Thoth keeps nothing older than the file on disk. A page overwritten by a bad paste, an applied agent proposal, a sync
tool or another editor is lost unless the system Trash or the user's own backup has it. The second-brain roadmap's
"Reliable" release answers "data must never be lost" with page history and a visible backup. The server already keeps
every workspace page revision and lists them (`GET …/pages/:pageId/revisions`), but no client shows them.

Facts the design rests on: every write from a window ends in the host's `fs.rename` (temp file to page), and during a
compare-and-swap the host reads the old file to hash it; deletes go through `vault.trash` or a rename into
`.thoth/tmp/`; the host's watcher sees outside changes; `thoth_id` is in the frontmatter of pages Thoth made, imported
or adopted, but not of every file.

## Decision

1. **Private Space page history lives in the app data folder**, one SQLite database per Space at
   `<data>/spaces/<key>/history.sqlite`, owner-only, no link followed, opened only by the host with fixed statements.
   Nothing about history is written into the notes folder.
2. **Versions are whole-file snapshots**, keyed by the SHA-256 of their bytes and stored once, deflate-compressed.
   Only `.md` files the vault walk reaches, up to 2 MiB each (this ADR).
3. **The host records versions** at `fs.rename` onto a page (with the old text kept when the host had not seen it),
   marks pages deleted at `vault.trash` and at a rename into `.thoth/tmp/`, follows moves at a page-to-page rename,
   records outside changes from the watcher and from a sweep at open, and records a first version of every page in the
   background the first time a Space is opened. Recording never fails the write it rides on.
4. **Who wrote it.** `fs.rename` and `vault.trash` take an optional `by`: you, an app (memory, proposal or assistant,
   with the cleaned app name), import, transfer or restore. The host adds "changed outside Thoth" (watcher), "changed
   while Thoth was closed" (sweep) and "first version Thoth saw". Missing means you.
5. **Saves are grouped** (this ADR, for the owner to confirm): a save by the same writer to the same page updates the
   newest version while it is under 5 minutes since its last save and under 15 minutes since it started.
6. **Retention:** every version for 7 days; then the newest per page per UTC day until 90 days; then deleted, except
   the newest version of a page that still exists. A page deleted more than 90 days ago is removed with its versions.
   **Cap** (this ADR): 1 GiB of blobs per Space; above it, versions of deleted pages go first, then day versions,
   then week versions (each page keeps its two newest), then the newest versions of pages unchanged for 90 days.
7. **Identity:** a rename or move inside Thoth moves the page's history. An outside move keeps it when the new file
   has the `thoth_id` of a page deleted in the last 10 minutes. An id proves a page only when one page row ever had
   it; otherwise only the exact text does, when exactly one row (live, missing or deleted) has it as its last version. Otherwise a new file is a new page.
8. **Which history** (this ADR): `<key>` is the SHA-256 of the Space's `vaultId` from `.thoth/config.json`, plus the
   copy id in `.thoth/history-id` once the folder was found to be a copy. A folder opened at a new root adopts the
   history only when it is proven to be the same folder moved: the same folder identity on its disk (device and inode
   on Unix, volume serial and file index on Windows). Anything else is a copy, including a folder whose old place is
   empty or unreachable (an unplugged drive may leave an empty mount point) and a move to another disk, which so
   starts a new history; the old one is kept for the old place. A copy gets a new copy id written into it, so
   its own history follows it when it moves. A missing id falls back to ADR-0046's root digest.
9. **Restore is a save.** It goes through the page session: pending edits are saved first, then the old text is written
   with compare-and-swap on the hash the session knows; a conflict writes nothing. The version before is in history,
   so a restore is undone by restoring that. A deleted page is brought back by an exclusive create at its last path or
   a free name.
10. **Backups** are a ZIP in a folder the user picks: every file the vault walk reaches plus `.thoth/order.json`,
    `.thoth/favorites.json` and a manifest `.thoth/backup.json`; no other `.thoth/` file, no index, no history. Named
    `<Space> - Thoth backup <YYYY-MM-DD HHmm> (<6 hex of key>).zip`, written as `.part` (named with the full Space key), read back, then renamed. The manifest carries the full Space
    key and is the first entry, stored, so rotation reads it from the file's first 64 KiB without the central
    directory. The newest 10 of this Space's backups are kept; a ZIP counts as this Space's only when its manifest carries
    that key, so a name alone never gets a file deleted; a file to delete is renamed to a hidden name, checked again
    there, and only then deleted (else put back by a hard link, never over a new file; one a crash left hidden is put back
    at the next rotation); nothing else in the folder is touched. A backup runs once a day while a
    window of the Space is open, and on "Back up now". Off until a folder is picked.
11. **A backup restore never overwrites.** It checks every entry first (relative, no `..`, no link, sizes as declared, the file count and bytes
    the archive comment records),
    unpacks into a new folder it creates, and opens that in a new window with a new Space id.
12. **Workspace history uses the existing server API.** The list is `GET …/revisions`; one version is
    `GET …/pages/:id?revision=`; restore is `PUT` with `If-Match` of the current revision and the old Markdown, so the
    new revision is the restorer's. No protocol change; no "restored from" field (the client shows "Same text as" by
    `contentHash`). Restoring a version whose kind (page or folder) differs is refused (this ADR).
13. **Privacy.** History never leaves the computer: not in problem reports, MCP or backups; the log names codes and
    counts only. Backups go only to the picked folder. "Delete page history…" removes a Space's database.

## Consequences

- Positive: any page can be put back as it was at any save in the last week and any day in the last 90 days,
  including after an agent's write or an outside change, whether or not the page was renamed, moved or deleted.
- Positive: one choke point (the host) sees every write, so a new write path gets history without extra code.
- Positive: backups are plain ZIPs anyone can open; restore cannot damage the live folder.
- Negative: a full copy of the Space's Markdown sits in the data folder (about 40 % of its size after compression),
  unencrypted like the search index.
- Negative: each computer has its own history; a Space synced between computers does not share it.
- Negative: an outside move of a file without `thoth_id` starts a new history (the old one is under Deleted pages).
- Negative: a new Rust dependency, the `zip` crate.
- Negative: daily full backups take space in the destination (10 × the Space's size).
- Follow-up: a "Remove from this list" action on Home that also deletes the Space's history and index; the 10k/50k
  benchmark as a CI gate; a per-revision agent label for workspace pages.

## Alternatives considered

- **A git-like object store, or libgit2.** Many small files on a big Space, a packing step, a large dependency, and
  features (branches, merges) Thoth does not need.
- **Per-page reverse diffs.** Smaller, but reading replays a chain, pruning rewrites neighbours, and one bad delta
  loses every version behind it. Can be added inside the blob store later.
- **Catching versions in the window after each write.** Two IPC calls per save, and outside changes would still need
  the host.
- **A history in `.thoth/`.** Rejected by ADR-0046's reasons: sync tools would copy a changing database, and SQLite
  over a network file system can corrupt it.
- **Keying history by the root path, as the index is.** A renamed or moved notes folder would lose its history.
- **A version per autosave.** Dozens to hundreds an hour of typing, for no state the user would pick. Preferable only
  if the owner wants every autosave kept.
- **Backups into the cloud by API.** Credentials, quotas and a new privacy surface; a synced folder does the same job.
- **A "restored from" field in the workspace protocol.** A migration and a conformance change for a label the client
  can derive from `contentHash`.

## Spec references

Section 2 (locked decisions: Markdown is the source of truth, local-first), section 6.2 (the Private Space store).

## Open questions

- Grouping of autosaves (rule 5) and the cap (rule 6) wait for the owner's confirmation. They do not block building;
  they are constants.
- Removing a Space from this computer (see Follow-up). Does not block 0.14.0.
- Which agent wrote a workspace revision. Needs a server change; does not block 0.14.0.
