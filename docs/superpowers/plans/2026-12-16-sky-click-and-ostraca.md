# Sky: look before you open, and ostraca scrolls — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A first click in the Sky selects and flies, opening needs a second action, the Sky keeps its place when you come back, and scrolls are drawn as limestone ostraca.

**Architecture:** Pure geometry for a flake (outline, turn, text area) lives in `sky-draw.ts` beside `scrollBox`, and both `paintSky` and `pickAt` use it. Selection rules live in `SkyView.tsx`: focus becomes separate from selection, flights never open, and every open goes through `openChecked`. The Sky's camera and selection are kept in the per-board `BoardKeep`.

**Tech Stack:** TypeScript, React, canvas 2D, Vitest (jsdom), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-12-16-sky-click-and-ostraca-design.md`

## Global Constraints

- Pick and paint agree: a click lands on what is drawn there (ADR-0066).
- Orange (`th.accent`) only on today, the lit item and live events. On a flake, only the tick of the lit scroll.
- No path opens a page with one plain click. Opens: the second click on the selected item, a slow double-click (≤ 500 ms and ≤ 8 px from the selecting click), Enter, the card's Open, Cmd/Ctrl-click (new tab).
- Reduced motion and `motionOff()`: the camera jumps, no draw-ons.
- Bench: `SKY_BENCH=1` p95 frame under 32.7 ms at 10,000 pages, about 30 fps still, 0 frames with reduced motion.
- Text area of a flake = today's text area: 142 units wide (`CARD_W - 26`), today's line counts. Faded ink at least 4.5:1 against its face.
- New strings in `packages/app-ui/src/strings/en.ts` and `th.ts`; every new th string ends with `// REVIEW`.
- Tests: `./node_modules/.bin/vitest run <explicit paths>` from the worktree root; e2e `CI=true pnpm e2e tests/e2e/<file>.e2e.ts --retries=0`. No prettier.
- Commits: `git commit -s`, ending `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A selected page deleted or renamed while its card is up: Open (or the second click) does not open and the status says it is gone.
2. Thai titles on a flake wrap inside the text area with no tracking, and never under a chip.
3. A window resize after coming back keeps the kept camera (no refit, no intro).
4. A double-click on a constellation name or empty sky opens nothing; a double-click on a memory opens it once.
5. A scroll in the star cross-fade (alpha just above `PICKABLE`): the turned outline picks it, and a click in a chipped corner's gap reaches the star or sky beneath.

Each line is pinned by a test in the task that owns the code (marked "RF n").

---

### Task 1: Flake geometry and pick

**Files:**
- Modify: `packages/app-ui/src/board/sky-draw.ts` (beside `scrollBox` at ~301; `pickAt` scroll part at ~403-411)
- Test: `packages/app-ui/test/sky-draw.test.ts` (new `describe("ostraca geometry")`; update "overlapping scrolls" and "scrolls at maximum zoom" only if they relied on box corners)

**Interfaces:**
- Produces:
  - `export interface Flake { pts: readonly (readonly [number, number])[]; turn: number; tint: number; wear: number }`. Points are in card units, origin at the paper's top-left (the same origin today's scroll text uses, where text starts at x = 13), before turning. `turn` is in radians. `tint` is an index 0–6. `wear` is 0–1.
  - `export function flakeOf(path: string, degree: number, days: number): Flake`. It is deterministic in (path, degree, days) and memoised per path, degree class and wear step (wear rounded to 0.05).
  - `export const FLAKE_TEXT = { x0: 13, y0: 12, x1: CARD_W - 13, y1: CARD_H - 4 }` (card units, before `cardScale`).
  - `export function inFlake(f: Flake, degree: number, sx: number, sy: number, s: number, px: number, py: number): boolean`. It tests the screen point against the flake drawn centred at (sx, sy) at zoom s.

- [ ] **Step 1: Write the failing tests**

```ts
describe("ostraca geometry", () => {
  const paths = Array.from({ length: 400 }, (_, i) => `F${i % 9}/Page ${i}.md`);
  it("the same page always gets the same flake, and pages differ", () => {
    expect(flakeOf("A/b.md", 3, 10)).toEqual(flakeOf("A/b.md", 3, 10));
    expect(flakeOf("A/b.md", 3, 10).pts).not.toEqual(flakeOf("A/c.md", 3, 10).pts);
  });
  it("no chip or wear ever reaches the text area, at any age or class (RF 2)", () => {
    for (const p of paths) for (const days of [0, 30, 400, 2000]) for (const degree of [0, 5, 40]) {
      const f = flakeOf(p, degree, days);
      // Every edge of the polygon stays clear of FLAKE_TEXT grown by 3 units.
      expect(polygonClearOf(f.pts, FLAKE_TEXT, 3)).toBe(true);
    }
  });
  it("turned, the flake stays inside today's scroll box", () => {
    for (const p of paths) for (const degree of [0, 40]) {
      const b = scrollBox(degree, 400, 300, 1.3);
      for (const [x, y] of screenPts(flakeOf(p, degree, 0), degree, 400, 300, 1.3)) expect(x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1).toBe(true);
    }
  });
  it("turn is within ±2.3°, tint 0–6, wear 0 when new and 1 at 900 days or more", () => {
    for (const p of paths) { const f = flakeOf(p, 2, 0); expect(Math.abs(f.turn)).toBeLessThanOrEqual(0.0402); expect(f.tint).toBeGreaterThanOrEqual(0); expect(f.tint).toBeLessThanOrEqual(6); expect(f.wear).toBe(0); }
    expect(flakeOf("x.md", 2, 900).wear).toBe(1);
  });
  it("a click in a chipped corner's gap is not the scroll; inside the face is (RF 5)", () => {
    // Find a corner whose nearest polygon point sits at least 4 units in from the box corner: a point between them is outside.
  });
});
```

`polygonClearOf` and `screenPts` are small test helpers in the test file. `screenPts` applies the same transform as `inFlake`: centre, `cardScale`, `CARD * s`, turn.

- [ ] **Step 2: Run them and check they fail**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-draw.test.ts -t "ostraca geometry"`
Expected: FAIL, because `flakeOf is not defined`.

- [ ] **Step 3: Implement `flakeOf`, `FLAKE_TEXT` and `inFlake` in `sky-draw.ts`**

The outline walks the paper rect grown by today's rod margins: x from −6 to `CARD_W + 6`, y from −9.4 to `CARD_H + 9.4` (card units, matching `scrollBox`). Shrink that rect by 4 units so the turn stays inside the box. The walk places 3 points on the top and bottom sides and 4 on the left and right. Each point is pushed inward by `rand * J` with `J = 6 + 9 * wear`, a corner point by `1.7×`. Then deepen one corner (two when `wear > 0.5`) toward the centre. Clamp every push so the point stays 3 units outside `FLAKE_TEXT`.

Seed with the existing FNV-1a style hash of the path into the mulberry32 RNG used in `/tmp/sky-polish/ostraca.html`. If a seeded RNG already exists in sky-draw, reuse it.

Other values:
- `turn = (rand − 0.5) × 0.0804`
- `tint = floor(rand × 7)`
- `wear = min(1, days / 900)`

`inFlake` maps the point into card units (undo the centre, the scale `CARD * s * cardScale(degree)` and the turn), then runs an even-odd point-in-polygon test.

- [ ] **Step 4: Pick with the flake**

In `pickAt`, replace the box test inside `if (cardsA > PICKABLE)` with `inFlake(flakeOf(st.path, st.degree, st.days), st.degree, X(st.x), Y(st.y), s, px, py)`. Keep "last one painted wins" (`scrollsOnScreen` order).

Check the existing "overlapping scrolls" and "scrolls at maximum zoom" tests. Where a point near a box corner was used, move it toward the centre of the overlap. Don't change what they assert.

- [ ] **Step 5: Run the Sky tests and check they pass**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-draw.test.ts packages/app-ui/test/sky-model.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

`git commit -s -m "feat(sky): ostraca geometry, picked by its turned outline"` (with the Co-Authored-By line).

---

### Task 2: Paint the ostraca

**Files:**
- Modify: `packages/app-ui/src/board/sky-draw.ts`:
  - `SkyTheme` and `readSkyTheme` (~41-110): add the stone fields
  - the scroll paint block (~2105-2195): replace it
- Test: `packages/app-ui/test/sky-draw.test.ts`:
  - update `describe("scrolls in two inks")` (~844)
  - update "paints every scroll in view…" (~508) if it counted rods

**Interfaces:**
- Consumes: `flakeOf`, `FLAKE_TEXT` (Task 1).
- Produces: `SkyTheme.stone: readonly string[]` (7 tints), `stoneEdge: string`, `stoneInk: string`, `stoneMuted: string`. Remove `rods`; keep `paper`, `paperInk` and `paperMuted` only if other code still reads them.

- [ ] **Step 1: Write the failing tests**

In "scrolls in two inks", rename it to "ostraca in two inks" and assert, with the recorder:
- No rod gradient is drawn: no `roundRect` that is 12 wide and `ch + 14` tall.
- The lit scroll's tick is stroked in `th.accent`, and no other stroke or fill on that flake uses `th.accent`.
- A scroll that isn't lit draws its tick in its folder's rubric colour and uses no `th.accent` at all.
- Tags are filled in the rubric colour, with no chips (as today).
- Faded ink on a 2,000-day flake has at least 4.5:1 contrast against `th.stone[tint]` blended to its age.

```ts
it("old ink stays readable: at least 4.5:1 on its aged face", () => {
  for (const tint of [0, 3, 6]) expect(contrast(agedInk(th, 1), agedFace(th, tint, 1))).toBeGreaterThanOrEqual(4.5);
});
```

Export `agedFace(th, tint, wear)` and `agedInk(th, wear)` from sky-draw. They are pure colour helpers, and the paint step uses them too.

- [ ] **Step 2: Run them and check they fail**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-draw.test.ts -t "ostraca in two inks"`
Expected: FAIL.

- [ ] **Step 3: Implement the theme fields and colour helpers**

Tints, close limestone whites, night and day alike (the face is lit stone either way): `#F3ECE0 #EFE6D4 #ECE2CC #F1E9DC #EADCC2 #EFE4DC #E9E4D8`.

Other values:
- Age blend: toward `#D9C39A` by `0.55 × wear`.
- `stoneEdge`: the face mixed 55 % toward `#6E5A3E`.
- `stoneInk`: `#1C1610` at alpha `0.94 − 0.22 × wear`.
- `stoneMuted`: the same ink at alpha `0.80 − 0.20 × wear`.
- If the contrast test fails, raise the alpha floor; don't change the tints.

- [ ] **Step 4: Replace the scroll paint block**

For each `p` in `scrollsOnScreen`, using `f = flakeOf(p.path, p.degree, p.days)`, translate to the scroll's centre, then rotate by `f.turn`, then scale by `k × cardScale`. Then draw, in order:
1. **Shadow:** fill the outline offset by (3, 4.4) in `stoneEdge`, with `shadowColor = th.shadow`, blur 18k, offset (7k, 11k).
2. **Thickness:** fill the outline at offsets i/4 × (3.2, 4.4) for i = 4…1, in `stoneEdge` darkening slightly per step.
3. **Face:** a linear gradient from the upper left (face lightened 35 %) to the lower right (face darkened 22 % toward `#A88F66`).
4. **Grain:** clip to the outline and multiply one cached 256 px limestone grain tile (speckle, soft mottles, small pits) at alpha `0.55 + 0.35 × wear`. Build the tile once, like `papyrus()`. Free it in `releaseSkySprites`.
5. **Rim:** stroke the outline, still clipped, with width 5 and a gradient: lit (`rgba(255,252,242,.85)`) at the upper left, clear at the middle, shade (`rgba(80,60,35,.45)`) at the lower right.
6. **Writing**, inside `FLAKE_TEXT`, with today's line rules:
   - the title (2 lines), indented 16 units past the tick
   - a brushed underline (one bezier curve) instead of the double rule
   - the excerpt (2 lines, 3 when `sz > 1.2`)
   - the foot: tags in the rubric (italic), and the link count with the four-point star
7. **Tick:** at the title's start, in the rubric, or `th.accent` when lit.

Dimmed scrolls (`quiet`): the stone at alpha 0.35 and no writing, as today. `cardsA` multiplies alpha as today.

- [ ] **Step 5: Run the Sky tests and check they pass**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-draw.test.ts packages/app-ui/test/sky-view.test.tsx`
Expected: PASS.

- [ ] **Step 6: Run the bench**

Run: `SKY_BENCH=1 CI=true pnpm e2e tests/e2e/sky-bench.e2e.ts --retries=0`
Expected: the printed p95 is under 32.7 ms, there are 0 frames with reduced motion, and about 30 fps while still. If p95 is over budget, cache each flake's stone layers (steps 1–5, without the writing) as a sprite keyed by (path, size step, theme, lit). Bound it like the star sprites (cap 400, cleared on theme or DPR change).

- [ ] **Step 7: Commit**

`git commit -s -m "feat(sky): scrolls drawn as ostraca"`.

---

### Task 3: Select first, open second

**Files:**
- Modify: `packages/app-ui/src/board/SkyView.tsx`:
  - the `current` line (~351)
  - `go` (~626-634)
  - `onPointerDown` and `clickAt` (~655-712)
  - `onItemFocus` (~921)
  - `onItemKeyDown` (~934)
  - the item button `onClick` (~1209)
  - `choose` (~974)
- Modify: `packages/app-ui/src/strings/en.ts` (~1387-1396) and `th.ts` (~1248-1254)
- Test: `packages/app-ui/test/sky-view.test.tsx`. Rewrite the flight-open tests at ~83-200, ~231, ~282 and ~446-515 to the new rules. Tests that no longer apply ("the flight opens when it lands", "a held press opens") are replaced by the ones below.

**Interfaces:**
- Produces (inside SkyView):
  - `select(path: string): void`: ripple, `setSelected`, `setDismissed(false)`, `announce(ts.selected(title))`, then `flyTo(at.x, at.y, Math.max(cam.s, 1.3))` with no `opens`.
  - `lastSelect: useRef<{ path: string; x: number; y: number; t: number } | null>`.
  - `lit = hoverPath ?? focusPath ?? selected` replaces `current`, which is passed to `paintSky` and `pickAt` as today.
- Removes:
  - `go`
  - the `opens` and `held` open paths in `flyTo` and `onPointerDown`, including `openIfThere`, `dropOpen` and `cancelOpen`'s open handling, and the `opening`/`stopped` announcements tied to flights
- Strings: `ts.selected(title)` is en `"${title} selected. Press Enter or click again to open."`. `ts.cardHint` becomes en `"Click again or press Enter to open."`. Add th for both, with `// REVIEW`.

- [ ] **Step 1: Write the failing tests**

```ts
it("a click on a star selects it and flies there; nothing opens", () => { /* click → open not called; selected card shows the star's title; status says selected */ });
it("a second click on the selected star opens it once, in the same tab", () => { /* click, click → open called once with (path) */ });
it("a slow double-click opens: the second click within 500 ms and 8 px of the first, wherever the star moved", () => {});
it("a click elsewhere during the flight selects that star or clears; it never opens", () => {});
it("Cmd/Ctrl+click opens a new tab at once, selected or not", () => {});
it("focus does not select: arrowing to a star lights it and shows its card, a click on it then only selects", () => {});
it("Enter opens the focused star at once; Cmd/Ctrl+Enter in a new tab; Space selects", () => {});
it("a screen reader's press on a star button selects it", () => {});
it("a double-click on a constellation name or empty sky opens nothing; on a memory it opens it once (RF 4)", () => {});
it("a selected page deleted before the second click does not open, and the status says it is gone (RF 1)", () => {});
it("a drag that starts on a star never selects or opens", () => {});
it("Escape clears the selection and its card", () => {});
```

Each one renders `SkyView` with the existing test fixtures and spies on `actions.open`. `open` is called as `open(path)` for the same tab and `open(path, { newTab: true })` for a new tab.

- [ ] **Step 2: Run them and check they fail**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-view.test.tsx`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

`clickAt(x, y, mods, pressed)`:
1. Pick the hit at release, as today.
2. Folder: fly as today.
3. A star or memory:
   - Cmd/Ctrl: `openNewTab(path)`.
   - Otherwise, open with `openChecked(path, false)` when either:
     - `hit.path === selected`, or
     - `lastSelect` is within 500 ms and 8 px, and its path still exists (in that case open `lastSelect.path`).
   - Otherwise `select(path)`, and record `lastSelect`.
4. No hit: clear the selection.

`onItemFocus` stops calling `setSelected`. `onItemKeyDown`'s Enter calls `openChecked(it.path, false)`. The button's `onClick` calls `select` (or `openNewTab` with Cmd/Ctrl). `choose(s)` calls `select(s.path)`; its focus is Task 4's.

- [ ] **Step 4: Run the tests and check they pass**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-view.test.tsx packages/app-ui/test/sky-draw.test.ts packages/app-ui/test/board-view.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -s -m "feat(sky): a click selects and flies; a second click, Enter or a slow double-click opens"`.

---

### Task 4: The card stays and offers Open

**Files:**
- Modify: `packages/app-ui/src/board/SkyView.tsx`. This covers the preview card block (~1000-1100) for the page and memory cards, `choose`, and the card's Escape.
- Modify: `en.ts` and `th.ts`. Add `ts.open` (en `"Open"`), and th with `// REVIEW`.
- Test: `packages/app-ui/test/sky-view.test.tsx`

**Interfaces:**
- Consumes: `select`, `lit` and `selected` from Task 3, and `openChecked` and `openNewTab`.
- Produces: the selected page's card as `<div role="group" aria-label={title} className="board-sky-card" data-fixed>` with a `<button type="button" className="board-tool">{ts.open}</button>`. While it only follows the pointer as a hover preview, it stays `aria-hidden` with no button (as today).

- [ ] **Step 1: Write the failing tests**

```ts
it("the selected page's card stays at the top right with an Open button; Open opens, Cmd/Ctrl+Open opens a new tab", () => {});
it("hovering another star shows its card for the moment; leaving brings the selected card back", () => {});
it("a selected memory's card also offers Open, next to its Link buttons", () => {});
it("choosing a search result selects it and puts focus on Open; Enter opens; Escape goes back to the search field", () => {});
it("Escape in a selected card from a star goes back to that star's button", () => {});
it("axe: no violations with a selected card open, light and dark", async () => {});
```

- [ ] **Step 2: Run them and check they fail**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-view.test.tsx`
Expected: the new tests FAIL.

- [ ] **Step 3: Implement**

When `cardPath === selected` and the card is not following the pointer, render the reachable group:
- The Open button: `onClick={(e) => openChecked(path, false)}`, or `openNewTab(path)` when `clickOpens(e)`.
- The memory card gets the same Open, before its mentions list.

`choose(s)`:
- Set a `focusOpen` ref.
- A `useLayoutEffect` focuses the card's Open button once it renders.
- A `fromSearch` ref makes the card's Escape go to `search.current`. Otherwise it goes to `focusItem(path)`.

- [ ] **Step 4: Run the tests and check they pass**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-view.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -s -m "feat(sky): the selected card stays and offers Open"`.

---

### Task 5: Coming back to the same place

**Files:**
- Modify:
  - `packages/app-ui/src/board/BoardView.tsx:82-86` (`BoardKeep`)
  - `packages/app-ui/src/board/SkyView.tsx` (props, the `cam`/`intro`/`fitted`/`selected` init ~276-322, and a write-back effect)
  - `apps/desktop/src/features/board/BoardTab.tsx:773` (pass `keep={keep}`)
- Test:
  - `packages/app-ui/test/sky-view.test.tsx`
  - `apps/desktop/test/board-tab.test.tsx` (one test, only if it has a Sky remount path; otherwise SkyView's test covers it)

**Interfaces:**
- Produces: `BoardKeep.sky?: { x: number; y: number; s: number; selected: string | null }` and a `SkyView` prop `keep?: BoardKeep`.

- [ ] **Step 1: Write the failing tests**

```ts
it("unmounted and mounted again with the same keep: the same camera and selection, no intro, no fit", () => {});
it("a kept selection that no longer exists is dropped; the camera stays", () => {});
it("a resize after coming back keeps the kept camera (RF 3)", () => {});
it("the first visit with an empty keep plays the intro as today", () => {});
```

- [ ] **Step 2: Run them and check they fail**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-view.test.tsx -t "keep"`
Expected: FAIL.

- [ ] **Step 3: Implement**

Init with `keep?.sky`:
- `cam = { x, y, s }`, clamped to `[sMin, MAX_ZOOM]`
- `intro.p = 1`
- `fitted.current = false`
- `selected = keep.sky.selected` if `info` or `cardOf` has it

Write back to `keep.sky` whenever the camera comes to rest (where `setView` runs after motion) and when `selected` changes, the way `BoardView` writes `keep.view`.

- [ ] **Step 4: Run the tests and check they pass**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-view.test.tsx apps/desktop/test/board-tab.test.tsx`
Expected: PASS.

- [ ] **Step 5: Commit**

`git commit -s -m "feat(sky): back to the Board shows the Sky where you left it"`.

---

### Task 6: End-to-end, docs and checks

**Files:**
- Modify:
  - `tests/e2e/board.e2e.ts:90-...`: "search and Enter open a page" becomes search, Enter selects (focus on Open), then Enter opens. Add one click-click open.
  - `tests/e2e/board-memories.e2e.ts` and `tests/e2e/redesign-tour.e2e.ts`: only where they click a Sky star to open.
  - `docs/superpowers/specs/2026-12-16-sky-atlas-design.md`: section 9 gets one line, "Replaced by 2026-12-16-sky-click-and-ostraca-design.md, part 2".
  - The Board's user docs page, if it describes clicking a star (search `docs/` for "click a star" and "Sky").

- [ ] **Step 1: Update the e2e tests and run them**

Run: `CI=true pnpm e2e tests/e2e/board.e2e.ts tests/e2e/board-memories.e2e.ts tests/e2e/redesign-tour.e2e.ts --retries=0`
Expected: all pass.

- [ ] **Step 2: Full unit run and typecheck**

Run: `./node_modules/.bin/vitest run packages/app-ui/test/sky-view.test.tsx packages/app-ui/test/sky-model.test.ts packages/app-ui/test/sky-draw.test.ts packages/app-ui/test/board-view.test.tsx packages/app-ui/test/board-memory-events.test.ts packages/app-ui/test/board-memory-model.test.ts packages/app-ui/test/board-model.test.ts packages/app-ui/test/board-canvas.test.ts packages/app-ui/test/board-history.test.ts packages/app-ui/test/board-layout.test.ts && pnpm -s typecheck`
Expected: all pass, typecheck exit 0.

- [ ] **Step 3: Screenshots and a text-only visual check**

Take Scrolls-zoom screenshots, night and day, with the harness (`node apps/desktop/.tmp/shoot.mjs <outdir> app`). A subagent reports in text:
- readability
- whether a chip ever touches text
- where orange appears
- whether the flakes read as stone with depth

- [ ] **Step 4: Commit and push**

`git commit -s -m "test(sky): e2e for select-then-open; docs"`, then `git push origin feat/board-sky`.
