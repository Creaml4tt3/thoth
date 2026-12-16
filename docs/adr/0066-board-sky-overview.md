# ADR-0066: The Board Overview becomes Thoth's Sky, drawn on a canvas with a real DOM layer

- **Status:** Proposed. The owner approved the direction on 2026-12-15 (the Sky as the Overview, with stable folder
  places, date, tag and folder filters, search that flies and opens with Enter, and a readable preview card from the
  Stacks prototype); the rest are the design's calls (`docs/superpowers/specs/2026-12-15-board-sky-design.md`).
- **Date:** 2026-12-15
- **Deciders:** project owner (the Sky as the Overview, what it takes from Stacks, keeping the desk view for now); the
  details are this ADR's.
- **Amends:** ADR-0056 rules 2 (what the Overview shows) and 6 (no `<canvas>` drawing). User boards are unchanged.

## Context

ADR-0056 drew the Overview as sticky notes, real DOM buttons on a plane moved by CSS, laid out by links. It shows
clusters, but not when a page was last touched or where a folder lives, and a link layout moves whenever links
change. The owner chose the Sky prototype: every page a star whose distance from the Moon is the time since its last
edit, each folder a constellation on the ring. At 10,000 pages that is 10,000 stars with glows, lettering set along
arcs and a level where each page is a small scroll. DOM or SVG nodes for all of them cannot pan and zoom smoothly, and
ADR-0056's own alternatives noted that a canvas is not accessible without a parallel DOM.

## Decision

1. **The Overview is the Sky.** Each page is a star. Its distance from the centre is the time since its file was last
   modified (the index's `pages.mtime_ms`, now on `Vault.graph()` pages as `modifiedMs`), on a log scale out to a
   year, then one outer "Older" band in age order. Named time rings (A week ago, A month ago, Three months ago, A year
   ago, Older) are never crossed when crowded stars are spread. Three zoom levels: Whole sky, Stars, Tablets (not
   "Sky", which names the view beside them; Tablets was Scrolls until the stone look). Stars and Tablets frame one hub (the selected page, else the most linked
   page of the last 30 days) with its nearest spokes, by one fixed rule in one pass over the pages; scored searches
   for a frame (with the Moon rising in it, or the most scrolls) were tried and dropped as fragile.
2. **Stable folder places.** Each top-level folder is a slice of the ring whose home angle is a hash of its name.
   Slices are as wide as their page counts (at least 2.5 % of the pages, in 10 % steps), centred as near their homes
   as they can be without overlapping, in the order of their homes, and take 82 % of the ring so a new folder fits.
   A page's angle in its slice is a hash of its path, and stars are spread within their own folder only. Adding a
   folder never changes the others' order. Adding a page rarely moves another folder's stars: only when it takes its
   folder's weight (or the 2.5 % floor) over a 10 % step, and then every slice resizes a little (in the tests, at most
   0.043 rad for a star, 0.03 rad for a folder's middle, never across a ring). Order and home angles always hold.
3. **One `<canvas>` draws the Sky** (amends ADR-0056 rule 6 for the Overview). The canvas is `aria-hidden` and is
   decoration only.
4. **A real DOM layer is required.** Every control is a real button, select or combobox. Each page in view is a real,
   focusable button on its star (roving tabindex, arrow keys to the nearest star in that direction), whose accessible
   name includes what the star or scroll shows: title, first line, tags, link count, edited time (WCAG 2.5.3). The
   region is `role="application"` with instructions. The layer holds at most 400 buttons (most linked first) and says
   so when there are more in view; the pointer is the stage's, which hit-tests the layout without a 2D context.
5. **Direct open.** A search combobox opens any page with Enter, and the List view lists every page and its links,
   so no page needs a pan or zoom to reach. *Amended 2026-12-16 (spec `2026-12-16-sky-click-and-ostraca-design.md`):
   look before you open. A click, Space or a search result selects a page or memory and flies there; its card stays at
   the top right with Open; a second click, a slow double-click (500 ms, 8 px), Enter on a focused star or Open opens
   it; Cmd/Ctrl opens a new tab at once. Flights no longer open anything, so the flight-open rules in 6 are gone. Coming
   back to the Board shows the Sky where it was left (camera and selection, no intro).*
6. **Motion only while it is seen** (amended 2026-12-16; it was "redraw on demand"). The sky moves on its own, as
   the approved prototype does (a meteor now and then along a real link between constellations, today's pages
   breathing, the far sky turning slowly, light running along the current page's links), but only while the Sky is
   on screen, the document is visible and the window is focused. Once nothing has moved for 3 s that loop paints at
   about 30 fps. Reduced motion (the OS setting or the app's `motionOff()`) stops it entirely, keeps the stills, and
   turns flights and the drag's glide into jumps. Outside the loop a frame is drawn on demand: on input, data, theme,
   size or font changes, and while a flight, a glide or the intro runs. Frames stay cheap: the far sky, the dust and
   the constellation glows are painted offscreen once per theme, size or scene, with gradients rather than
   `ctx.filter` (older WKWebView has none). A
   drag, the wheel or + / - during a flight stops it where it is (see 5: a flight opens nothing). The clock is read
   again at each local midnight and when the window comes back (timers do not count time asleep), so "Today" and the
   "Edited today" filter follow the day.
7. **Notes and List stay.** The Overview's bar switches between Sky (default), Notes (ADR-0056's desk, unchanged) and
   List, remembered per Space for the session. The Memory layer and its Memories toggle keep working in all three: in
   the Sky a memory is a focusable mark beside its page, whose card links its mentions; agent badges, topic areas and
   "Turn into a page" stay in Notes and List. The Sky places memory marks from its own layout, so the desk is laid
   out only once Notes or List shows. Switching views puts focus back on the switch's pressed button.
8. **Look:** Papyrus Black (ADR-0053): warm ink-black night, papyrus paper by day, cream ink, folder colours from
   ADR-0037, Moon orange only for what is current. Inter and Noto Sans Thai only, no serif, no italics.

## Atlas look (2026-12-16)

Spec: `docs/superpowers/specs/2026-12-16-sky-atlas-design.md`. The Sky is drawn as an engraved star atlas in a
scribe's two inks.

- **Shape grammar.** Each shape means one thing: four-point stars are pages, in five size classes by links (0, 1–2,
  3–5, 6–9, 10+; class 3+ outlined in ink, 4+ with short rays, 10+ a second contour and tracked capitals); shen rings
  (a ring, a knot facing its page, a dot) are memories; graduated circles are time; cartouches frame folder names.
  Nothing else may look like a small ring around a dot.
- **Two inks.** Ink (paper at night, warm black by day) carries structure; Moon orange only for today (the Moon and
  its ring of lunar days), the current page (with its reticle) and live events. Folder colours stay as tints. No
  always-on folder glows; the Milky Way is stipple. No `ctx.filter`.
- **Depth.** Layers sit at depths (far stipple −0.6, dust −0.3, rings and band 0, the Moon 0.5, stars 0.2–1 by class,
  memories 1.2) and drift by z × 4 px with the smoothed pointer, only on frames of the sky's own loop, easing back to 0
  when the pointer leaves, fading out toward the Scrolls, and never under reduced motion or `motionOff()`. Panning
  moves everything together. One light from the upper left: class 3+ stars and memory rings cast warm (day) or black
  (night) shadows down and right.
- **Pick shares `depthShift`.** `paintSky` and `pickAt` shift by the same `depthShift(z, drift)`, so what is drawn is
  what is clicked; names are placed unshifted and drawn at their star's shift; the DOM button layer ignores the ≤ 4 px.
- **Speed.** Stars of each class, colour, rotation, theme and size step are drawn from cached sprites (shadow, facet,
  outline and rays painted once), so the 10,000-page budget holds.

## Consequences

- Positive: recent work is where the eye lands first, and folders keep places people learn.
- Positive: 10,000 pages lay out in under 300 ms (Node, in the tests; about 90 ms alone) and draw without a DOM node per page.
- Negative: two renderers for the Board (the desk's DOM and the Sky's canvas), and the canvas's DOM layer must be kept
  in step with what is drawn.
- Negative: modified time is the file's, so a tool that touches every file pulls every page to Today.
- Negative: frame times in the Tauri webview (WKWebView) cannot be measured by the current harnesses; Chromium
  numbers stand in for them.
- Negative: an open, focused Sky now spends frames while still (about 30 a second, each about 4 ms of main-thread
  painting at 10,000 pages in Chromium with the GPU); a hidden, covered, unfocused or reduced-motion Sky spends none.
- No new dependency.

## Alternatives considered

- **SVG or DOM stars:** accessible for free, but 10,000 nodes with glows and arc lettering do not pan smoothly; the
  desk already shows the limit (squares below 40 % zoom).
- **WebGL:** smooth glow on every star, but more code, harder text, and a context that can be lost; deferred.
- **The Stacks shelves as the main view:** clear titles, but sampled shelves hide most pages at 10,000 and time reads
  only left to right; its best parts (stable places, filters, search, the card) are taken into the Sky instead.
- **Folders biggest-first round the ring** (the prototype): any new folder or page count change reshuffles the ring.

## Open questions

- Whether to remove the desk Overview once people have used the Sky.
- A page's own date (`page_date`) or edit history instead of file time.
- The Sky for user boards, shared workspaces and the web app.
