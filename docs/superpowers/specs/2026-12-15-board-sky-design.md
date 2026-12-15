# Board Overview: Thoth's Sky

- **Date:** 2026-12-15
- **Owner's decision (2026-12-15):** Thoth's Sky becomes the Board Overview (the Board tab with no `path`, ADR-0056).
  From the "Stacks" prototype it also takes: a stable place on the ring for each top-level folder (adding a folder
  must not reshuffle the others), filters for date, tag and folder, search that flies to a page and opens it with
  Enter, and a readable preview card. The desk-style Overview stays reachable as a view for now; removing it is a
  later decision.
- **Status:** written with the build; ADR-0066 records the decisions that change ADR-0056.
- **Background:** the prototypes live in the main checkout's untracked `.tmp/0170/board-proto` (Sky: `thoth.html`,
  `src/moon.js`, `src/engine2d.js`, `src/groups.js`, `SKY-STYLE.md`) and `.tmp/0170/board-astra` (Stacks). They are
  scratch and never committed. Codex's review set five release gates (§6 to §8).

## 1. Why

The Overview today is a desk of sticky notes laid out by links. It shows clusters, but not the two questions people
ask a big Space most: "what did I work on lately?" and "where did I put it?". The Sky answers both at a glance: recent
pages sit near the Moon, and each folder keeps one place on the ring that people learn by heart.

**Success:** someone opens the Board, sees this week's pages around the Moon in their folders, types part of a title,
presses Enter and is on the page, without panning or zooming. A screen-reader user does the same from the search box
or the List view.

## 2. The model

- **A star per page.** Distance from the Moon in the middle is the time since the page's file was last modified, on a
  log scale out to a year; anything older sits in one outer "Older" band, still in age order (it saturates at five
  years). Time rings are drawn and named: Today (at the Moon), A week ago, A month ago, Three months ago, A year ago,
  Older. Spreading crowded stars never moves one across a ring, so a star inside "A week ago" really is that recent.
- **Folders are constellations.** Each top-level folder owns a slice of the ring, named along an outer band. Pages at
  the top of the Space form their own constellation. Folder colours are the ADR-0037 colours (`readOrder` colours);
  a folder without one is cream ink.
- **Stable places.** A folder's home angle is a hash of its name (FNV-1a with murmur3's finaliser). Slice widths follow
  page counts (at least 2.5 % of the pages, in 10 % steps), and the slices are centred as near their homes as they can
  be without overlapping, in the order of their homes (an exact least-squares fit, pool-adjacent-violators). The
  slices take 82 % of the ring; the slack lets a new folder fit while the others stay near home. The top of the ring
  stays free for the ring names. A page's angle in its slice is a hash of its path, and stars are spread within their
  own folder only. Measured in the tests: adding a small folder moves another folder's middle by at most 0.19 rad
  (0.54 rad for one as big as the others), the order of folders never changes, and a new page never moves another
  folder's stars. The prototype ordered folders biggest-first, so any change could reshuffle the whole ring.
- **Three zoom levels.** Sky (the whole ring, folder names, rings), Stars (page names, the focused page's links, ring
  names), Scrolls (each page a small paper scroll with title, first line, up to two tags and its link count). Level
  buttons fly to each; the level is derived from the camera scale (`levelOf`).
- **Hover and focus show a card:** folder, title, first line, tags, links, "Edited 3 days ago", and the most linked
  pages it links with. Click, or Enter on a focused star, flies to the page and opens it. Cmd/Ctrl+Enter or
  Cmd/Ctrl+click opens it in a new tab, as on the desk.
- **Filters** (date: any, today, this week, this month, this year, older; tag; folder) dim what does not match and
  take it out of the DOM layer and the search. The folder filter keeps the Overview's meaning: the folder and every
  page below it, at any depth.
- **Search** is a combobox over titles (and paths), case-insensitive, Thai included: titles that start with the query
  first, then the most linked, then the most recent, seven at most. Arrow keys move through the results, Enter flies
  to the page and opens it, Escape clears. `/` focuses it from the Sky.

## 3. Views: Sky, Notes and List

The Overview gets a three-way switch in its bar: **Sky** (the default), **Notes** (the existing desk BoardView, as it
is today) and **List** (BoardView's List view: every page and its links as a plain list, memories grouped by kind).
The choice is remembered per Space for the session, in a module-level map keyed by the Space's root, like the
Memories toggle. User boards (`.canvas` files) have no switch and are unchanged.

## 4. Component split

- `packages/app-ui/src/board/sky-model.ts`: pure layout and helpers, no DOM. `skyLayout(pages, links, now)` returns
  stars (path, title, folder, x, y, angle, radius, days, degree, band), folder slices and rings. Helpers:
  `daysSince`, `editedAgo` (bucket keys; the words live in the strings), `skyFilter`, `skySearch`, `levelOf`,
  `levelScale`, `nearestInDirection` (roving arrow keys in screen space), `topFolder`.
- `packages/app-ui/src/board/sky-draw.ts`: canvas painting only (background, rings, folder band and names, link
  lines, stars batched by colour, labels, scrolls, the Moon). Takes the layout, a camera and a theme read from CSS
  tokens; returns hit boxes for the pointer.
- `packages/app-ui/src/board/SkyView.tsx`: the React component. One `<canvas>` (`aria-hidden`) under a DOM layer of
  real controls: the search combobox, filters, level buttons, Fit, the view switch, the preview card, and a button
  for each page in view.
- `apps/desktop/src/features/board/BoardTab.tsx`: reads the data as today, owns the view choice, and passes the
  Memory layer and the open actions to SkyView.

## 5. Data

`vault.graph()` (the link index) as the Overview uses now. Each page now carries `modifiedMs`, the file's modified
time as last indexed (`pages.mtime_ms`); the host already records it, so nothing new is read. The memory folder's
pages come from the same graph, patched as today (`patchMemories` sets `modifiedMs` from `pageByPath`). Folder
colours from `readOrder(vault).colors`. The layout is computed again when the set of pages, their times or links
change, and positions are never written.

## 6. Accessibility

- The Sky region is `role="application"` with instructions (`aria-describedby`), as BoardView's is: arrow keys move
  between stars, Enter opens, `/` searches, + and - zoom, 0 fits.
- **A real DOM layer.** The canvas is decoration (`aria-hidden`). Over it, each page in view is a real button placed
  on its star, with a roving tabindex (one Tab stop; arrow keys go to the nearest star in that direction). Its
  accessible name holds what its star or scroll shows: title, first line, tags, link count, then when it was edited
  (WCAG 2.5.3). The layer holds the pages in view only, capped, so the DOM stays small at 10,000 pages.
- **Direct open without navigating:** the search combobox (with a listbox of results) opens any page with Enter, and
  the List view lists every page. Neither needs a pan or zoom.
- Every control is a real `button`, `select` or combobox with a visible label or an accessible name. Announcements go
  to a `role="status"` region (a flight to a page, a filter's count).
- `prefers-reduced-motion` and the app's motion setting (`motionOff()`): flights become jumps, no intro, no breathing
  stars or travelling light.
- Light and dark: the night sky is the Papyrus Black ink (ADR-0053), the day sky is papyrus paper, not blue. Colours
  come from the theme tokens in `packages/ui/src/tokens.css`; Moon orange marks only what is current (the focused
  star, its links, Today). Type is Inter and Noto Sans Thai, no serif, no italics; Thai is never uppercased.

## 7. Memory layer in the Sky

The Memories toggle stays, on by default per Space for the session. A memory is a small mark near the pages it links
or mentions (the existing `placeNear` places, mapped onto the sky), with dotted lines for mentions. A memory just
saved by an agent is fresh (Moon ring for a few seconds); a forgotten one fades out. Its preview card shows the
memory and a Link button for each mention, through the same `linkMention` path as today. Agent badges, topic areas and
"Turn into a page" stay in Notes and List, where there is room for them.

## 8. Performance

- **Redraw on demand.** No `requestAnimationFrame` loop while idle. A frame is requested on input (pointer, wheel,
  keys), data or theme change, resize, and while an animation (a flight, the intro) runs; it stops when it ends.
- **10,000 pages.** The layout is a pure function with a bounded spreading pass (a hash grid, at most 60 passes, within
  each folder). The test lays out 10,000 synthetic pages in 12 folders with about two links each and three years of
  times: 80 to 90 ms in vitest on the build machine run alone, 260 ms alongside other suites, against a 1,500 ms
  budget; fewer than 1 % of stars have a
  same-band neighbour closer than 20 world units. Drawing batches tiny stars into one path per colour and skips what
  is off screen; its 10,000-page budget is measured in headless Chromium with the opt-in bench pattern
  (`tests/e2e/board-memories-bench.e2e.ts`).
- **Not measured:** the same frames in the Tauri app's WKWebView on macOS. There is no harness that drives the real
  webview, so the numbers above are Chromium and Node; the PR says so.

## 9. Deferred

- Removing the desk Overview (Notes): a later decision after people have used the Sky.
- A WebGL layer (glow on every star at 10,000).
- Stepping through a page's links with `[` and `]`.
- Meteors and ambient motion beyond the fly and a short intro.
- The Sky for user boards, and in shared workspaces or the web app (no link index there, ADR-0056 rule 8).

## 10. Open questions

- Modified time is the file's, so a sync tool or a mass rename that touches every file pulls all pages to "Today".
  The page's own date (`page_date`) or an edit history could be a later refinement.
- Folder names are hashed as written, so renaming a folder moves its constellation to a new home.
