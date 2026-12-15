# Favorite folders (Quick Access for folders)

- **Date:** 2026-12-15
- **Asked by:** users, through the owner: "pin or favorite a folder, like Quick Access in Finder or File Explorer".
- **Amends:** ADR-0027 (see rule 12 below).

## What people do elsewhere

- **Finder:** drag a folder into the sidebar's Favorites; click opens it; "Remove from Sidebar".
- **File Explorer:** "Pin to Quick access" on a folder's menu; pinned folders sit above the recent files; click opens
  the folder.
- **Obsidian:** core Bookmarks plugin bookmarks files and folders in one list; clicking a folder reveals it in the
  file explorer.
- **Notion:** Favorites hold pages, and a page with sub-pages works as a folder.

Common ground: one menu item on the folder; the folder shows in the same Favorites list as files; clicking takes you
to the folder in the navigator.

## Decisions (revised after Codex's review)

1. **Same words, same place.** A folder's row menu, in the Private Space tree and in a workspace tree, gets the item
   pages already have: "Add to Favorites" / "Remove from Favorites". Boards (`.canvas`) stay out, as now. The header
   star, the command palette, Cmd/Ctrl+D and the tab menu stay about the open page.
2. **Folders first.** In each space's group, starred folders come first, then starred pages, each with its own icon
   (the tree's folder icon in the folder's label colour). Each kind is its own stored list, so a reorder
   (Alt+Shift+Up/Down, the menu, a drag) moves a folder among that group's folders and a page among its pages, by key
   and never by a slot in a mixed list.
3. **Click, Enter or Space shows the folder in the sidebar** (as Obsidian does, and as a folder link already does,
   ADR-0049). A modified click or a middle click does the same; a folder has no new-tab gesture and no new-tab hint.
   - If the folder belongs to another space than the window shows, Thoth first switches to that space (`switchSpace`,
     which brings back that space's own tabs; no page is opened).
   - Then it shows the sidebar, unfolds the space's section, the folder and the folders above it, and focuses the
     folder's row once it is drawn.
   - Private Space: `openFolder(path, { openFirstPage: false })`, whose reveal now also unfolds the section and
     focuses the row.
   - Workspace: `requestRevealWorkspacePage`, which now keeps a request that no mounted tree took (the space was just
     switched) until that workspace's tree mounts.
   - A folder row's menu: Show in sidebar, Move up, Move down, Remove from Favorites.
4. **Private Space record: a file of its own,** `.thoth/folder-favorites.json`:
   `{"version":1,"folders":["Projects","Projects/2026"]}`. These are vault paths in the person's order, unique,
   validated as safe vault paths, at most 200. It's a separate file so an older Thoth, which rebuilds
   `favorites.json` from `version` and `pages`, can't erase folder stars. The file uses the same compare-and-swap retry
   as `favorites.json`, goes on the durable record allowlist (`recordPath`), and is kept by backups and restores
   (`RECORDS`). Paths, not ids, because a folder has no file to carry a stable id (ADR-0003).
   - **Rename or move in Thoth:** after the filesystem move, one compare-and-swap step rewrites, on the latest record,
     each exact path and each path under it to the new spelling. That includes case-only renames and the folders
     inside a moved folder. This step never fails the move. If it can't be written, the tree and tabs still
     refresh, and the star stays on the old path, shown as missing (see 5), which is how the person learns of it.
   - **Delete in Thoth:** deleting a folder from the tree removes its star and the stars of the folders inside it.
5. **Missing is not removed.** A starred folder that isn't there (renamed or deleted outside Thoth, still syncing,
   moved away by a transfer) stays in the list, dimmed, with "Not found" and its path in the tooltip. Clicking it
   says so; it can be removed. It comes back when that exact path exists again. Thoth never drops one by itself, so
   a sync gap or another window's write can't lose it. A folder that returns at another path needs a new star. A
   new folder at the old path inherits it.
6. **Workspace record:** starred folders (folder page ids) go under their own localStorage key,
   `thoth.favorites.workspace-folders`, in the same shape (changed after Codex's code review: an older tab rewriting
   the pages key would have erased a `folders` field). The kind is stored, and a folder that is briefly gone (Trash
   and restore keep the id) isn't purged the way a gone page is. It stays dimmed until it is back or removed. Lists with only folders are kept. 200 folders and 200
   pages per workspace.
7. **The cap is told, not hidden.** Adding a 201st folder (or page) writes nothing and says "Favorites can hold 200
   folders. Remove one to add another." The list and the announcement follow what was written, not what was asked.
8. **Transfers:** stars stay with their source space. A copy starts unstarred. When a move's cleanup leaves the
   source folder in place, its star still works. When the source folder is gone, rule 5 applies.
9. **Home and New Tab** list favorite pages only, in both clients. A Home row opens a page.
10. **Words and accessibility:** "Added Projects to Favorites" / "Removed …" as for pages. A folder row's accessible
    name is the folder's name and "folder" ("โฟลเดอร์"); a missing one adds "not found". After a removal, focus
    moves to the next favorite, or to the section's header when the list empties. New strings in English and Thai
    (Thai marked for review): Show in sidebar, folder, not found, the cap message.
11. **Web client:** workspace folder stars through the same tree, list and store, and its Favorites open a folder by
    revealing it, with no page opened.
12. **ADR-0027** is amended for rules 1 (folders), 3 (folders first), 4 (reorder by kind), 5 and 6 (the records), 7
    (missing folders kept) and 8 (web), and records the difference between a Private Space folder's path and a
    workspace folder's stable id.

## Not doing (now)

- Dragging a folder from the tree onto the Favorites section. (The menu covers it. Dragging can come later.)
- Unfolding a favorite folder's contents inside the Favorites section (that would need a second tree).
- Favorite searches or headings (Obsidian has them).
- Cmd/Ctrl+D on a folder row (the shortcut belongs to the open page).

## Tests

- local-store: `folders` is read, written, capped, kept loose; `renameInFavorites` follows renames, moves and nested
  folders; unknown fields survive a write.
- app-ui: the list puts folders first, keeps moves within folders or pages, and gives folder rows their name and menu;
  the workspace move keeps the pages' positions.
- desktop: the folder menu stars and unstars; clicking a favorite folder unfolds and focuses it in the tree; renaming
  a starred folder keeps it starred; deleting it drops it.
