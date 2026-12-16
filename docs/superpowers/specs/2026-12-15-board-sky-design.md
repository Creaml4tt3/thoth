# Board Overview: Thoth's Sky

- **Date:** 2026-12-15
- **Owner's decision (2026-12-15):** Thoth's Sky becomes the Board Overview (the Board tab with no `path`, ADR-0056).
  From the "Stacks" prototype it also takes: a stable place on the ring for each top-level folder (adding a folder
  must not reshuffle the others), filters for date, tag and folder, search that flies to a page and opens it with
  Enter, and a readable preview card. The desk-style Overview stays reachable as a view for now; removing it is a
  later decision.
- **Status:** written with the build; ADR-0066 records the decisions that change ADR-0056.
- **Look, since 2026-12-16:** the marks are drawn as an engraved atlas (`2026-12-16-sky-atlas-design.md`); where this
  spec describes glows, dotted rings, breathing rings or memory diamonds, that spec wins.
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
  The time is read when the data changes, again at each local midnight (`useToday`), and on `visibilitychange` or
  window focus (a laptop asleep past midnight, whose timers did not run), so an Overview left open overnight moves
  yesterday's pages out of Today, and the "Edited today" filter follows.
- **Folders are constellations.** Each top-level folder owns a slice of the ring, named along an outer band. Pages at
  the top of the Space form their own constellation. Folder colours are the ADR-0037 colours (`readOrder` colours);
  a folder without one is cream ink.
- **Stable places.** A folder's home angle is a hash of its name (FNV-1a with murmur3's finaliser). Slice widths follow
  page counts (at least 2.5 % of the pages, in 10 % steps), and the slices are centred as near their homes as they can
  be without overlapping, in the order of their homes (an exact least-squares fit, pool-adjacent-violators). The
  slices take 82 % of the ring; the slack lets a new folder fit while the others stay near home. The top of the ring
  stays free for the ring names. A page's angle in its slice is a hash of its path, and stars are spread within their
  own folder only. Measured in the tests: adding a small folder moves another folder's middle by at most 0.19 rad
  (0.54 rad for one as big as the others), and the order of folders never changes. A new page rarely moves another
  folder's stars: only a page that takes its folder (or the 2.5 % floor) over a 10 % weight step does, and then every
  slice resizes a little (at most 0.043 rad for a star and 0.03 rad for a folder's middle in the test, never across a
  ring). The prototype ordered folders biggest-first, so any change could reshuffle the whole ring.
- **Three zoom levels.** Whole sky (the whole ring, folder names, rings; not "Sky", which names the view), Stars (page names, the focused page's links, ring
  names), Scrolls (each page a small paper scroll with title, first line, up to two tags and its link count). Level
  buttons fly to each; the level is derived from the camera scale (`levelOf`). Stars and Scrolls frame one hub and its
  spokes. The hub is the selected page, else the page with the most links among those edited in the last 30 days
  (the newer on a tie), else the most recently edited page (`skyHub`); its group is the hub and the pages it links to
  or from, the 12 nearest at most (`hubGroup`). Stars centres on the group's box at a scale that fits it in about 70 %
  of the stage, within the Stars' range; Scrolls keeps that centre at the Scrolls' scale and moves toward the hub only
  as far as keeps it on screen, so Stars → Scrolls never slides away from it; Whole sky → Scrolls lands in the same
  place (`groupFrame`). The Moon is not part of the frame. This applies from the middle of the sky, with a page
  selected, or from the hub's own Stars frame; elsewhere a level zooms to the nearest page.
- **Hover and focus show a card:** folder, title, first line, tags, links, "Edited 3 days ago", and the most linked
  pages it links with. Click, or Enter on a focused star, flies to the page and opens it. Cmd/Ctrl+Enter or
  Cmd/Ctrl+click opens it in a new tab, as on the desk.
- **Filters** (date: any, today, this week, this month, this year, older; tag; folder) hide what does not match: it
  is not drawn, has no button and is not found by the search. The layout is made from every page, so a filter never
  moves a star. The folder filter keeps the Overview's meaning: the folder and every page below it, at any depth. The
  same filters apply to the Notes and List views.
- **Search** is a combobox over titles (and paths), case-insensitive, Thai included: titles that start with the query
  first, then the most linked, then the most recent, seven at most. Arrow keys move through the results, Enter flies
  to the page and opens it, Escape clears. `/` focuses it from the Sky.

## 3. Views: Sky, Notes and List

The Overview gets a three-way switch at the end of its bar (a `role="group"` of three toggle buttons with
`aria-pressed`): **Sky** (the default), **Notes** (the existing desk BoardView, as it is today) and **List**
(BoardView's List view: every page and its links as a plain list, memories grouped by kind). On the Overview the
switch stands where BoardView's own "List view" toggle is on a board (BoardView takes a controlled `list` and a
`listToggle`). The choice is remembered per Space for the session, in a module-level map keyed by the Space's root,
like the Memories toggle. User boards (`.canvas` files) have no switch and are unchanged.

The desk is laid out (`layoutOverviewAsync`) only once Notes or List shows. The Sky places memory marks from its own
layout (`markPlace`), so a Space with memories opens the Sky without laying out the desk; `placeNear` gives each
memory its session place from the desk's positions once Notes or List shows. Each view renders its own bar, so after
a switch the new view's pressed switch button takes the focus back (it would otherwise fall to the document).

## 4. Component split

- `packages/app-ui/src/board/sky-model.ts`: pure layout and helpers, no DOM. `skyLayout(pages, links, now)` returns
  stars (path, title, folder, x, y, angle, radius, days, degree, band), folder slices and rings. Helpers:
  `daysSince`, `editedAgo` (bucket keys; the words live in the strings), `skyFilter`, `skySearch`, `levelOf`,
  `levelScale`, `nearestInDirection` (roving arrow keys in screen space), `topFolder`.
- `packages/app-ui/src/board/sky-draw.ts`: canvas painting only (background and dust, folder glows, rings, folder band
  and names, constellation lines, the current page's links, stars batched by colour, labels, scrolls, memory marks,
  the Moon in tonight's phase). `skyScene` builds what a frame needs once per data or filter change; `paintSky` draws
  a frame from it, a camera and a theme read from the CSS tokens (`readSkyTheme`, read again when `data-theme` or the
  system scheme changes). Hit testing (`pickAt`, `starRadius`, `scrollBox`) is pure, so it needs no 2D context.
- `packages/app-ui/src/board/SkyView.tsx`: the React component. One `<canvas>` (`aria-hidden`) under a DOM layer of
  real controls: the search combobox, filters, level buttons (Whole sky shows it all, like the `0` key), the view switch, the preview card, and a button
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
- **A real DOM layer.** The canvas is decoration (`aria-hidden`). Over it, each page and memory in view is a real
  button placed on its star (at least 24 px, a visible focus ring), with a roving tabindex (one Tab stop; arrow keys go
  to the nearest star in that direction, Home and End to the first and last in reading order). Its accessible name
  holds what its star or scroll shows: title, first line, tags, link count, then when it was edited, for example
  "Plan, See Notes., #work, 2 links, edited 3 days ago" (WCAG 2.5.3). The layer holds the pages in view only, at most
  400 (the selected and hovered first, then the most linked, then the most recent); past that a note says how many
  are in view and that search and the List view reach every page. Focus on a star pans just enough to show it with a
  margin (WCAG 2.4.11) and shows its card. The ranking is sorted once per data or filter change; a frame walks the
  stars once to pick the buttons, with no sort over all of them.
- **The pointer** is the stage's: the buttons take no pointer events (a click is never counted twice), and the stage
  hit-tests the last layout (circles at Sky and Stars, boxes at Scrolls, the band for a constellation). A screen
  reader's press or Space on a button does what Enter does.
- **The preview card** (hover, else the selected star) shows the folder, title, first line, tags, links, "Edited …",
  the three most linked pages it links with and "and N more". It is `aria-hidden`: the focused button's name already
  says the same. A constellation's card shows its name, page count and most linked pages.
- **Direct open without navigating:** the search combobox (with a listbox of results) opens any page with Enter, and
  the List view lists every page. Neither needs a pan or zoom.
- Every control is a real `button`, `select` or combobox with a visible label or an accessible name. Announcements go
  to a `role="status"` region (a flight to a page, a filter's count).
- `prefers-reduced-motion` and the app's motion setting (`motionOff()`): flights become jumps, no intro, no breathing
  stars or travelling light. A drag, the wheel or a zoom key during a flight stops it where it is, and the page it
  was flying to still opens, as "Opening …" said. A press holds that open until it ends: a drag or a click on empty
  sky runs it, a click on another star or memory opens that one instead. Escape (on the sky or in search, also while
  a press is down), a press cut short by a blur or by leaving the Board, a new-tab open from any input (Cmd/Ctrl
  click or Cmd/Ctrl+Enter, on the sky, a star or search), or a flight elsewhere (a constellation, a zoom level, Whole
  sky or the `0` key) drops the open, and the status says "Stopped, … not opened".
- Light and dark: the night sky is the Papyrus Black ink (ADR-0053), the day sky is papyrus paper, not blue. Colours
  come from the theme tokens in `packages/ui/src/tokens.css`; Moon orange marks only what is current (the focused
  star, its links, Today). Type is Inter and Noto Sans Thai, no serif, no italics; Thai is never uppercased.

## 7. Memory layer in the Sky

The Memories toggle stays, on by default per Space for the session, and the tag and folder filters apply to the
memories as before. A memory is a small diamond in its kind's colour (BoardView's `KIND_COLOR`), placed from the Sky's
own layout beside the page it links or mentions most (on a side hashed from the memory's path), or on a ring just
outside the Moon when it is about no page. Lines go to the pages it links, dotted to the ones it only mentions. A
memory just saved by an agent is fresh (a Moon ring, no motion); a forgotten one is drawn faded until it is gone.
Each mark is a button in the DOM layer named by the card label (`tm.cardLabel`); Enter opens the memory. While it is
selected, its card (a `role="group"`, not hidden) holds one real "Link <page>" button per mention, through the same
`linkMention` path as today, so mentions are linked from the keyboard. Escape in the card, or a link made (its button
goes), puts focus back on the memory's mark. Known difference: agent badges, the agent
filter, topic areas and "Turn into a page" stay in Notes and List, where there is room for them.

## 8. Performance

- **Motion only while it is seen** (ADR-0066 rule 6 as amended on 2026-12-16). An animation loop runs only while the
  Sky is on screen (an IntersectionObserver on the stage), the document is visible and the window is focused, and
  motion is allowed (`prefers-reduced-motion` or `motionOff()` stop it; the stills stay). For `STILL_MS` (3 s) after
  the last movement (input, a flight, a zoom easing, the glide after a drag, the intro) every frame paints; after
  that one frame in about 33 ms does (`frameDue`), on 60 and 120 Hz displays alike. Outside the loop frames are drawn
  on demand as before: input, data, theme, size and font loads (`document.fonts` `loadingdone`), and while a flight,
  a glide or the intro runs. The pointer asks for a frame only when the time ring under it changes.
- **Cheap frames.** The far sky (the Milky Way band, its dark lanes and 4,200 fine stars, 1,400 px) and the dust tile
  are painted once per theme; the constellation glows (one per group of stars round a most linked page, up to 14 a
  constellation) are painted once per scene and theme into a 1,024 px world-space texture, and drawn live, culled to
  the screen, only up close where a texel would show (more than 4 px). The band's blur is gradients, never
  `ctx.filter`. Measured in the dev harness at about 9,750 pages, 1440 × 900 at DPR 2, Chromium headless with Metal:
  main-thread paint p50 4.2 ms, p95 6.8 ms while dragging (3.9 and 4.7 before this change), frame intervals p50
  16.7 ms dragging and 33.3 ms still.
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
- Ambient motion and the painted Milky Way are no longer deferred (2026-12-16): meteors, breathing, the far sky's
  turn, the intro's light running outward with lines traced and names written in, links drawing out with light along
  them, the ring under the pointer brightening, the click ripple, the divider stars and drag inertia all follow the
  prototype. Still deferred: the light that runs along links at the Scrolls level in the day theme is a plain dot, not
  a glow (the glow sprite reads as a smudge on paper); the meteor never runs at the Scrolls level (it would cross
  text); and the intro plays on each mount of the Sky (no once-per-session memory yet), skipped by any input.
- The Sky for user boards, and in shared workspaces or the web app (no link index there, ADR-0056 rule 8).

## 10. Open questions

- Modified time is the file's, so a sync tool or a mass rename that touches every file pulls all pages to "Today".
  The page's own date (`page_date`) or an edit history could be a later refinement.
- Folder names are hashed as written, so renaming a folder moves its constellation to a new home.
