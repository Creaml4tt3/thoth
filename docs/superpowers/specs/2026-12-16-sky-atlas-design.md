# The Sky as an engraved atlas

Date: 2026-12-16. A visual pass on the Board Sky (ADR-0066, spec `2026-12-15-board-sky-design.md`), on PR #161 (`feat/board-sky`).

## Why

The owner wants the Sky to look as refined and rich as the prototype ("the demo"), or better. They found the memory diamonds plain, and asked for research on what every mark on the Sky could become. The research looked at:
- old star atlases (Bayer, Hevelius, Dunhuang, al-Sufi)
- Egyptian sky art (Dendera, Senenmut, Nut, Thoth's lunar disc, the shen ring, papyrus and the scribe's palette)
- data-visualisation glyphs (Bremer, Lutz, Lupi, Wu)
- sky apps

It found one language that fits Thoth: **an engraved star atlas written in a scribe's two inks**. The owner chose the shen ring for memories, then chose to apply the whole language to the Sky in one pass.

## The language

- **Line:** fine hairline strokes and stipple instead of soft glows and gradients. Sizes come in steps, as atlases group star brightness, not on a smooth scale.
- **Two inks:**
  - Ink (paper colour at night, warm black by day) carries structure.
  - Orange (`th.accent`) is the scribe's red ink: today, the current page and live events only.
  - Folder colours stay as tints.
- **Each shape means one thing:**
  - pointed stars: pages
  - rings: memories (the shen ring)
  - graduated circles: time
  - cartouches: folders

  Nothing else may look like a small ring around a dot, because that now means "memory".

## Goals, non-goals, anti-goals

**Goals:**
- Each mark below changes as described.
- Both themes, at every zoom.
- Reduced motion and `motionOff()` are respected.
- Pick and paint still agree.
- The 10k-page budget holds: sky-bench moving p95 within 10% of today's 27.1 ms, and no frames under reduced motion.

**Non-goals:**
- No change to layout (where stars sit), data, filters, the DOM button layer, the hover card, keyboard behaviour or copy.
- The one exception for copy: one new Moon string (en and th).

**Anti-goals:**
- Anything that reads as gamey or neon.
- Losing the Moon's real phase.
- A slower Sky.
- A ring around a dot that is not a memory.
- New blue on the sky.

## Approaches

**How far to go:**
1. The whole atlas in one pass. **Chosen by the owner.**
2. The four biggest marks first (background, time rings, stars, memories), then decide.
3. Memories only.

**Memory mark:**
- A. Shen ring. **Chosen.**
- B. Moonlet (phase shows age): rejected, because it blurs "the Moon = today".
- C. Cartouche bead: rejected, because it reads as a UI pill.
- D. Comet: rejected, because it clashes with the meteors and tangles in a crowd.

Sketches (throwaway): `/tmp/sky-polish/memory-marks.html` and `/tmp/sky-polish/sky-atlas.html`.

## The marks

### 1. Background (`deepSky`, the constellation glows)
- **Milky Way:** replace the gradient band with a **stipple band**.
  - About 6,000 seeded dots of 0.5–1.2 px along the same band path.
  - Night: paper colour at 5–17%.
  - Day: sepia (#7A5A3A) at 6–20%.
  - Painted once per theme into the same offscreen canvas `deepSky` uses today, so the cost per frame is unchanged.
  - Turning and parallax as today.
- **At night only:** one dark undulating "waterway" stroke along the band's spine (Nut's Milky Way), about 5 px at the offscreen's scale, rgba(6,5,4,.5).
- **Dust tile and the dither noise:** keep.
- **Constellation glows** (`nebula`, `cloud`): remove the always-on glow. Keep the hover glow on the hovered folder only, at about half its current strength, as hover feedback.
- **No `ctx.filter`.** Older WKWebView lacks it.

### 2. Time rings
- Replace the dotted `[1, 5]` rings with **solid hairlines** (0.7 px, `th.rimSoft`) carrying **graduation ticks** inward:
  - week: 7
  - month: 30
  - quarter: 13 (weeks)
  - year: 12 (months)
  - older: none
- Every fifth tick is longer (5 px against 2.5 px). The tick length does not grow with zoom.
- Each ring **breaks for its label**: the ring is not stroked under the arc where `ringLabelAt` sets the name.
- **Pointer brightening:** only the ring under the pointer brightens, as now, and its ticks within about ±20° of the pointer brighten more.
- **Intro:** a ring's ticks light as the wave passes, using today's `passing()`.

### 3. Page stars
- **Size classes.** `starRadius` quantises degree into 5 classes: 0, 1–2, 3–5, 6–9 and 10+. Each class uses a representative degree (0, 1.5, 4, 7.5, 12) in the existing formula. `pickAt`, label placement and the DOM layer all use `starRadius`, so they follow.
- **Shapes:**
  - All classes keep the four-point star; classes 1–2 never become a ringed dot.
  - From class 3 up, add a 0.6 px ink outline: by day #1A1715; at night paper at 40%.
  - Classes 4–5 add four short diagonal rays, between the points, from 0.45r to 0.85r, in the star's colour.
- **Night glow:** keep, at about two thirds of its current strength.
- **Rotation:** as today, from `hash01(path)`.
- **Edited today:** replace the **breathing ring** with four hairline **pointer rays** that continue each point out to about 2.6r, in the star's colour at 70%. They draw on once (about 600 ms) when the Sky opens or the page becomes "today", then stay still. The breathing rings and `MAX_BREATHS` go.
- **Cost:** if sky-bench regresses, cache one sprite per (class, colour, theme, rotation) and `drawImage` it. The tiny batched rects stay as they are.

### 4. Hub and current page
- **Hub** (degree 10 or more):
  - Class 5 plus a second contour, a 0.6 px outline of the same star at r + 2.4.
  - Its name is set in letterspaced capitals (tracking about 1.5 px, weight 600, a step smaller). Thai names are never capitalised or letterspaced; they keep weight 600.
- **Current page:**
  - Keep the 1.5× size and the orange.
  - Add four orange **reticle ticks** on the axes, from r + 3 to r + 7, at 1.2 px. They draw on over 200 ms when the page becomes current, and appear at once under reduced motion.

### 5. The Moon
- **Keep:** the real phase, the earthshine and the dark disc.
- **Halo:** replace the wide orange halo with:
  - A **hairline orange ring** just outside the disc (r × 1.3, 0.8 px, 80%).
  - **29 day ticks** on that ring, outward, clockwise from the top. The tick for today's day of the lunar month is longer and thicker.
- **Night glow:** keep a faint one, about a third of today's, so the Moon still lights the sky.
- **Cradle:** a faint **crescent cradle** under the disc (Thoth's disc on a crescent): an arc of the same ring offset down, at 20% or less.
- **Lettering:**
  - "TODAY" as now.
  - The phase line becomes the phase name plus the day, e.g. "Waxing crescent · day 9". This is a new `SkyWords.moonDay(day, waxing)` in en and th.
    - English counts day 1–29 of the lunar month.
    - Thai counts the Thai way: ขึ้น N ค่ำ while waxing, แรม N ค่ำ while waning, each 1–15. The Thai is marked `// REVIEW`.
    - `moonPhase` already knows whether the Moon is waxing.
  - The lit % goes.

### 6. Folder band
- **Already engraved** (two rules, hairlines, small stars in the gaps): keep all of it.
- **Cartouche:** each folder's **name** (not its slice) is framed by a thin cartouche, as Egyptian cartouches frame a name.
  - Two 0.6 px ink hairlines follow the band's arc just above and below the lettering.
  - They are joined at each end by a small half-circle cap, whose radius is half the name's line height.
  - It sits inside the band, so it never reaches into the gaps or the gap stars.
  - It follows the arc the name actually takes, including when a name runs past its own slice.
  - It fades in with the name.
- **Counts:** the page count moves to small numerals just inside the cartouche's end cap, on the same arc, instead of on a line below it. This only happens when it fits; otherwise it goes below as today.

### 7. Links
- Hairlines (0.7 px) stop about 2 px short of each star's radius.
- **Within a folder:** solid, as now.
- **Across folders:** still **not drawn** as standing lines, as today; they show only as meteors and as the current page's links. Of the current page's orange links, the ones that cross folders are dashed (2 on, 3 off).
- **The current page's orange links and their light:** otherwise keep as is. This is the only place the link light runs, as today.
- **Meteors:** keep their timing, but draw them as a tapered ink hairline in the target folder's colour, with no glow blob: an engraved streak, as in the 1833 Leonids plate. The arriving page's flare changes as in 8.

### 8. Motion marks
- **Flare** (a page reached or changed): instead of the star growing by up to 0.9×, its ink outline redraws around it over 400 ms and the star brightens briefly. There is no size bloom.
- **Click ripple:** keep, but as a single 1 px hairline that expands to 60 px and fades over 500 ms, so it never rests as a ring.
- **Intro:** keep the wavefront. The time ring ticks light as it passes (see 2).
- **Parallax:** keep.
- **Reduced motion and `motionOff()`:** no meteors, no flares, no ripple, no draw-on. Rays and ticks appear at once.

### 9. Scrolls
- **Replaced by `2026-12-16-sky-click-and-ostraca-design.md`, part 2** (scrolls drawn as ostraca). The rest of this section is history.
- **Keep:** the rods, the paper, the papyrus texture and the content.
- **Add:**
  - A double hairline rule under the title.
  - Tags set as "rubric" instead of chips: in the folder's day colour (ink for a folder with no colour). The accent is used only on the current page's scroll.
  - The link count gets a tiny class-star glyph before its numeral.

### 10. Memory marks: the shen ring
- **Shape:**
  - A stroked ring in the kind's colour, about 5 px radius at the Stars zoom, 1.5 px line.
  - A short straight bar (the shen's knot) tangent to it on the side facing its page.
  - A filled centre dot of 1.4 px.
  - A memory with no page sits outside the Moon, with its bar facing the Moon.
- **Size:** fixed on screen, about 3.5–5.5 px radius at every zoom. The hit area stays `markRadius(s) + 5`.
- **States:**
  - **normal:** solid ring.
  - **fresh:** a small orange four-point spark at the knot. The ring draws itself closed once (about 600 ms), and the centre dot breathes slowly while fresh.
  - **stale:** a dashed ring (`MemoryCard.stale` or `past`, newly carried on `SkyMark`).
  - **fading:** the ring opens about a quarter, at 35%.
  - **hovered or current:** accent, thicker.
- **Night vs day:** a faint kind-colour glow at night; none by day.
- **Lines:** unchanged, solid for a link and dotted for a mention.
- **Crowding:** memories about the same page are spaced evenly along the arc beside it, in path order, instead of at hashed angles.
- **Preference kind:** stays blue until the owner decides (open question).

### 11. Depth: layers and light (2.5D)

The owner asked for a slightly 2.5D Sky that doesn't feel flat. Two options were sketched (`/tmp/sky-polish/sky-depth.html`):
- A. Layers and light. **Chosen.**
- B. A tilted sky plane. Rejected: it would redo the arc lettering, picking and zoom framing, squash dense areas, and cost speed.

**Layers.** Each kind of mark has a depth `z`:

| Mark | z |
|---|---|
| Far stipple | −0.6 |
| Dust | −0.3 |
| Rings and band (the reference plane) | 0 |
| Moon | 0.5 |
| Stars, by class | 0.2 to 1.0 |
| Memories | 1.2 |

- **Pointer drift:** the smoothed pointer position (−1 to 1 on each axis, eased about 8% a frame) shifts each mark by `z × DRIFT`, where `DRIFT` is about 4 px.
  - When the pointer leaves, everything eases back to 0.
  - Drift fades out toward the Scrolls, so cards and their text never swim.
  - There is no drift under reduced motion or `motionOff()`, and none without the ambient clock.
- **No depth on pan:** panning still moves everything together, so a star's distance from the Moon (its age) stays true.
- **Shared shift:** one shared function, `depthShift(z, drift)`, gives the shift. `paintSky` and `pickAt` both use it, so what is drawn is what is clicked.
  - Labels move with their star when drawn; their placement is not recomputed per frame.
  - The DOM button layer ignores the drift: at most 4 px, well inside each button's hit box.

**Light.** One light comes from the upper left.
- **Moon:** its lit part is shaded as a sphere, with a radial gradient brightest toward the upper left and a soft terminator. The earthshine side stays as is.
- **Stars of class 3 and up:** a brighter facet on the lit half of each point, about 30% white at night and 20% by day.
- **Shadows**, offset down and right:
  - Stars of class 3 and up: `1 + 0.35 × class` px.
  - Memory rings: about 2 px.
  - Scroll cards: today's shadow, turned to the same light.
  - Colour: black at about 50% at night; warm ink at about 18% by day. Classes 1–2 cast none (cost).
- **Band and time rings:** an engraved feel, with a 1 px darker line under each band rule and a faint highlight above it.
- Light and shadows are static, so they stay under reduced motion.

**Cost:**
- Shadows add one fill per class 3+ star and memory.
- The facet adds one clipped fill. If sky-bench needs it, both go into the star sprites from §3.
- The budget in Goals still applies.

## Calls I made (owner can overrule)

- The always-on folder glows go. Only the hover glow stays.
- The breathing rings go, replaced by still rays.
- Meteors keep their timing and only change their look.
- The lit % on the Moon is replaced by the day of the lunar month.
- The shen ring's centre dot does not show the agent.
- Folder boundaries, dotted lines between slices as in Bode, are left out: the band's segments already separate folders, and more lines would clutter.
- Links between folders stay hidden except as meteors and on the current page, as today. Drawing them all would add thousands of lines at 10k pages.
- The cartouche frames the folder's name, not its whole slice of the band.
- Thai counts the Moon's days as ขึ้น / แรม N ค่ำ.
- Scroll tags use the folder's colour; orange only on the current page's scroll.
- Depth: the DOM buttons ignore the ≤4 px drift, and there is no depth on pan, so a star's distance from the Moon stays true.

## Constraints

ADR-0066 still holds:
- Pick and paint share `scrollsOnScreen` and `starRadius`.
- Opens go through `openChecked`.
- The ambient loop rules hold (amended rule 6).
- No `ctx.filter`.

Also:
- Fonts are set through the existing `font()` helper.
- Thai text is never letterspaced.
- The demo prototype is read-only and private: never copy its files into the repo.

## Left to the builder

- Exact alphas, stroke widths per zoom, and easings.
- Sprite caching, only if sky-bench needs it.
- How quantised classes look at the Scrolls cross-fade.

## Tests

- Update `sky-draw` and `sky-view` tests that the change breaks.
- Add one recorder test for the shen ring states:
  - stale draws dashed
  - fresh draws the spark
  - fading draws an open arc
- Add one test that `starRadius` is the same within a class.
- Run sky-bench with the budget above. Measure today's baseline again on the same machine first: the 27.1 ms figure comes from the e2e bench, which is not a CI gate.
- Visual check against the sketches, in both themes and at all three zooms, by a subagent reporting in text.
