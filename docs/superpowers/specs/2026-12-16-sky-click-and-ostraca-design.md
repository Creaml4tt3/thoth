# The Sky: look before you open, and scrolls as ostraca

Date: 2026-12-16. Status: draft for the owner's approval.
Builds on: ADR-0066 (Board Sky), [the atlas design](2026-12-16-sky-atlas-design.md) (its section 9, Scrolls, is replaced by part 2 here).

## Why

Two things the owner found using the Sky with real data:

1. **A click takes you away from the Sky.** Today a click on a star or scroll flies to it and then opens the page in the same tab. The Board tab becomes the page. Back brings the Board back, but the Sky starts again from the intro, so your place is lost twice.
2. **The scrolls feel flat and plain.** Paper rectangles between two flat bars: no light, no shadow, all the same.

Research (in the conversation, sources there) backed a "look first, then open" click: Obsidian's graph opens on click and its users complain enough that plugins exist to keep the graph open; Miro, Figma and Heptabase select on click and open on a second action; Notion boards open a side peek; Google Maps shows a card and keeps the map. Thoth's own Notes view already selects on click and opens on double-click or Enter. The Sky is the odd one out.

For the look, the owner compared seven materials (Roman roll, papyrus, hanging scroll, stela, Moon tablet, wax tablet, ostracon) and chose the ostracon: the limestone flake Egyptian scribes used for everyday notes. It fits the atlas (Egyptian, ink), it is literally a note, and every page can have its own shape.

## Goals

- A first click never leaves the Sky. Opening is always a deliberate second action.
- Coming back to the Board shows the Sky exactly as you left it.
- The Sky and the Notes view click the same way.
- Scrolls look like real objects with depth, and no two pages look alike, while staying as readable as today.

## Non-goals

- Opening pages in a side panel beside the Sky (option C). Wanted later; this design must not block it.
- Changing how stars, memory marks, the Moon or the band look.
- Changing which scrolls show, their size rules, their order, or where they sit.

## Anti-goals (fail even if it works)

- Any way to open a page by accident with one plain click.
- A scroll whose look suggests a meaning it does not have (this is why pottery sherds were dropped).
- Text harder to read than today, at any zoom where scrolls show.
- Pick and paint disagreeing: a click must land on what is drawn there (ADR-0066 rule).
- Orange anywhere but today, the current page and live events.

## Constraints

- Canvas Sky (`sky-draw.ts` paints and picks; `SkyView.tsx` handles input and state). Pick and paint share their geometry.
- Performance: the Sky bench at 10,000 pages stays within its budget (p95 frame under 32.7 ms; about 30 fps still; no frames with reduced motion).
- Reduced motion and `motionOff()`: no flights (the camera jumps), no draw-ons.
- Day and night themes; Thai text (no letter tracking, wrapping as today).
- Accessibility: everything reachable by keyboard and screen reader, WCAG 2.2 AA, the hover card hoverable (1.4.13).
- New UI strings in en and th; th strings carry a `// REVIEW` note for the owner.

## Approaches considered

**Clicking.**

- **A. Click to look, click again to open. Chosen.** Matches the Notes view, maps and canvases; small change.
- B. Every click opens a new tab. You never leave the Sky, but tabs pile up while exploring, and it breaks Thoth's rule that a plain click stays in the tab (Cmd-click already opens a new tab).
- C. Open in a side panel beside the Sky (Notion's side peek). Read and edit with the Sky in view. The most work: Thoth has no side-panel editor yet. Chosen for later, on top of A.

**The scrolls' look.** Paper options (Roman roll, papyrus with rubric, hanging scroll) and carved ones (stela, Moon tablet, wax tablet) were sketched against the ostracon. **Ostracon chosen.** Within it, pottery sherds were dropped (a different-looking page would suggest it is special) and so was "ghost writing" under the text (hurts reading, means nothing). Sketches: `/tmp/sky-polish/scrolls.html`, `stones.html`, `ostraca.html` (local, not in the repo).

## Part 1: look before you open

### Words

- **Selected**: the page or memory you chose with a click, Space or search. Its card stays up. One at a time. This is the existing `selected` state, but set only by those actions (see Keyboard).
- **Focused**: the Sky item that has keyboard focus. New, separate from selected, as in the Notes view (`BoardView` keeps `focused` apart from `selected`).
- **Lit** (the code's `current`): what the Sky highlights in orange, its links drawn and on top: the hovered item, else the focused one, else the selected one. The Sky does not know which page is open in the editor, and this design does not change that.

### Pointer

| Action | Today | New |
|---|---|---|
| Click a star, scroll or memory that is not selected | fly to it, then open it | fly to it and select it; nothing opens |
| Click the selected one again | (n/a) | open it in the same tab |
| Double-click a star, scroll or memory | fly, open | open it in the same tab, at once (no flight) |
| Cmd/Ctrl-click | new tab at once | unchanged |
| Click a constellation name | fly to the constellation | unchanged |
| Click empty sky | clears the selection | unchanged |
| Press and hold, drag | pans | unchanged; a press that becomes a drag never selects or opens |

- The flight on selecting uses today's `flyTo` with today's zoom rule (at least 1.3, never zooming out). With reduced motion the camera jumps.
- During the selecting flight the star slides under the pointer. A click opens when it lands on the selected item where it is drawn now, or when it comes within 500 ms of the selecting click and within 8 px of where that click was (a slow double-click). Any other click during the flight does what it does today (stops the flight; on another item it selects that one; on empty sky it clears). *My call.*
- The press-and-hold open of today (a flight that opens when the press ends) goes away: no path opens a page without a second action.

### The card

- While something is selected its card stays up and becomes a real, reachable element (today it is `aria-hidden`). It sits where today's selected card sits when nothing is hovered: fixed at the top right of the Sky (`placeCard`), so it never has to chase the star during pans and flights.
- It gains an **Open** button. Cmd/Ctrl-click on Open opens a new tab, like any open in Thoth.
- Hovering another star still shows that star's card for the moment; when the pointer leaves, the selected card is back.
- Escape clears the selection (and the card), as Escape already cancels a flight.

### Keyboard and screen readers

- **Enter** on a focused star or scroll opens it, as today and as in the Notes view. Cmd/Ctrl+Enter opens a new tab.
- **Space** selects (flies to it, shows the card), as in the Notes view, where "Enter opens, Space selects".
- A screen reader's press on a Sky item is a click: it selects. Enter opens.
- **Focus no longer selects.** Today `onItemFocus` selects the star; it will set *focused* instead, which lights the item and shows its card like hover (so a keyboard user still sees what is focused), but a later click on it is a first click, not a second. Arrows, Home and End move focus as today. *My call, matching the Notes view; otherwise one plain click on a star you had just arrowed to would open it.*
- Status announcements: selecting says the page's name and how to open it ("… selected. Press Enter or click again to open."); opening is announced as today.

### Search ("Find a page")

- Choosing a result selects it and flies there; it does not open. Focus moves to the card's **Open** button, so Enter again opens and Escape returns to the search field. *My call: it keeps "look first" the same everywhere (picking a result is often "where is it?"), and focus on Open avoids a new key rule in the search field and works for a star that is off screen or beyond the button limit.*

### Coming back

- The Sky keeps, per Board (the same per-board `BoardKeep` the Notes view uses, a new `sky` field): the camera (x, y, zoom) and the selection.
- Mounting with a kept camera skips the intro and the fit, and shows that camera. The very first visit in a session still plays the intro.
- If the kept selection no longer exists (deleted, filtered out), nothing is selected; the camera stays.
- The tag, folder and date filters are not kept: they reset on return as today (`BoardTab` state). Out of scope; worth a follow-up if the owner wants them kept.

### Memories

Memory marks follow the same rules: click selects, click again or Enter opens.

## Part 2: scrolls as ostraca

Each page at the Scrolls zoom is a flake of limestone written in ink. It replaces the paper and rods; the content stays.

### Shape

- **Outline from the page's path**: a chipped polygon (straight facets) seeded by a hash of the path, so a page keeps its shape every time and pages differ. About 14 points, four per side minus corners, each pushed inward by a random amount; one or two corners chipped deeper.
- The outline fits inside the box the scroll occupies today (`scrollBox`), so layout, overlap rules, order and the star cross-fade do not change.
- **The writing keeps today's room.** The text area is exactly today's (142 units wide, `CARD_W - 26`, and today's lines). Chips, wear and the varying proportions only eat into the margin around it, never into the text area, at every size and age. Readability beats variety: where the margin is too thin for a deep chip, the chip is shallower. *My call.*
- A slight turn, about ±2.3°, from the same seed.
- Proportions vary a little from the seed, within the box and outside the text area.

### Light and depth (as the rest of the Sky: light from the upper left)

- **Thickness**: the flake's edge shows on the lower right, about 3 × 4 px at the Scrolls zoom, darker than the face.
- **Rim**: the chipped edge is lit on the upper left and in shade on the lower right (a gradient stroke clipped to the face).
- **Face**: a gentle gradient, lighter at the upper left; fine limestone grain (speckle, soft mottling, a few pits) laid over it.
- **Shadow** on the sky, offset down and to the right, softer and lighter by day.

### Colour and age

- **Tint**: one of a few close limestone whites, chosen by the seed. All read as the same material.
- **Age** (from the page's last edit, the same `days` the Sky uses): new pages are white and crisp; older ones turn buff, the ink fades a little and the corners wear (deeper chips). Full effect at about two and a half years. This repeats the Sky's rule that farther out is older. Faded ink never drops below 4.5:1 contrast against its face (WCAG AA), title and excerpt alike. *My call.*
- **No pottery sherds, no ghost writing.**

### Writing

- Title: up to two lines, ink (near-black, warm), semibold, as today's size rules.
- A brushed underline under the title (replaces the double rule).
- Excerpt: up to two lines, lighter ink.
- Foot: one tag in the folder's colour (italic), and the link count with a small class-star glyph.
- **The scribe's tick** before the title, in the folder's colour; **orange on the lit scroll** (hovered, focused or selected), the only orange on a scroll. It replaces today's orange stroke on the lit scroll.
- Sizes follow today's rules (`scrollBox`, by links). No flake is enlarged for being lit.

### Pick

- A click is on a scroll when it is inside that flake's turned outline (the same function draws and picks). Today's rule of who wins at an overlap stays (the one drawn last, the current page on top).
- The cross-fade threshold with stars (`PICKABLE`) is unchanged.

### Performance

- Grain is one small cached tile used as a pattern. The outline and turn are computed once per page and size, not per frame. Whether a flake's whole face is cached as a sprite is the builder's call, judged by the bench.

## Tests and checks

- Outline: the same path gives the same outline; different paths differ; the deepest chip never enters the text area (property test over many paths and ages).
- Pick: inside a chipped corner's gap is not the scroll; inside the face is; turned flakes pick where drawn.
- Clicks: first click selects without opening; second click, double-click, Enter and Open each open once; Cmd/Ctrl opens a new tab; a drag never selects; Escape clears; search selects.
- Coming back: unmount and remount keeps camera and selection and skips the intro.
- e2e: the board tests that click a star to open must now click twice (or press Enter).
- Bench: within budget at 10,000 pages.
- A text-only visual check of screenshots, night and day, at the Scrolls zoom.

## Left to the builder

- Exact sizes, insets, the grain tile, gradient stops and shadow values, within the look above and the sketch.
- Whether to cache flake faces as sprites.
- How the card's Open button is styled (the app's button styles).
- Wording of new strings, following the house voice; the owner reviews th.

## Later: the side panel (C)

When it comes, "open" from the Sky (second click, Enter, Open) can open the page in a panel beside the Sky instead of in the tab. Nothing here should assume opening always leaves the Sky.
