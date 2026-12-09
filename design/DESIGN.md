# Thoth design system — "Papyrus Black"

Status: **Accepted** (v0.2, 2026-11-15, ADR-0053; v0.1 "Ink & Moon" 2026-10-20). Tokens: `packages/ui/src/tokens.css`.
Brand files: `design/brand/`. The early research, mockups and concept art are kept outside this repository.

## 1. Idea

Thoth, the Egyptian god of writing and knowledge, is a scribe with an
ibis head and a moon crown. The product is a calm place to write, inside a
cinematic, confident shell and agent surface.

Influences: the quiet pages of document editors such as Notion, and the dark,
cinematic look of today's AI product sites. Thoth takes a feeling from them,
not their assets or code, and builds it from its own idea: a scribe's paper
and ink by day, the night sky and the moon by night.

- **Papyrus**: by day, writing surfaces are papyrus paper `#FEFAF3` (sidebar
  `#F8F0E2`) with warm ink `#1F1B14`. Text steps down from one warm ink, the way
  ink thins on paper, never a set of cool greys.
- **Black**: by night, a soft ink black `#0E0C0B` with raised steps `#171514`
  and `#211F1C`, and warm text `#E8E2D8`. It is warm without reading brown.
- **Moon**: the brand anchor, lunar orange `#E8590C`: primary actions, the
  mark, the agent avatar, running badges and focus. As text it uses its role
  tones, `#B64201` on paper and `#FF8C5F` on black.
- **Blue, secondary only**: links, Workspace badges, mention chips and your own
  chat messages (`#3F6088` / `#A5CAF7`). Never a page fill, a primary action or a
  button: secondary buttons are neutral (ADR-0053 amendment 2026-11-16).
- **Colour that means something**: the eight folder and tag colours, the tip,
  warning and danger callouts, and status use Material-style tonal ramps (ADR-0053
  rule 4). Note, info and quote callouts are ink on a warm tint. Colour is never
  the only signal: a badge also has a word, a status also has an icon.

Space types have their own badges, so users always know where content lives,
which matters for the private-to-workspace transfer UX:

| Space | Badge | Colour |
|---|---|---|
| Private Space | `Local` | warm ink variant (`--thoth-text-secondary`) |
| Workspace | `Workspace` | secondary blue |
| Agent Hub | `Running` | moon |

## 2. Mark: Moon Ibis

The mark is a full lunar disc (Thoth's moon crown) with the ibis head, neck
and long decurved beak cut out as one negative-space silhouette, plus the eye
as a disc island. It is a single closed shape, monochrome, and uses
`currentColor`.

| File | Use |
|---|---|
| `mark.svg` | Inline UI; inherits `color` |
| `mark-white.svg`, `mark-ink.svg` | Fixed-colour exports |
| `favicon.svg` | ≤16px. Same shape with a slightly larger eye (r 16 instead of 11.4) so the eye still reads at 16px. |
| `app-icon.svg` | The app icon (since 2026-11-16, the owner's pick "B2"): the mark in paper `#FFF8F1` on a Moon tile lit from the top (`#F7752E` to `#D84D0B`, a faint top glow, a thin light edge). The light is on the tile, never on the mark. |
| `app-icon-dark.svg`, `app-icon-light.svg` | Earlier 1024 tiles, Night or Paper; kept for the site and press until they move to `app-icon.svg` |

Rules:

- Minimum size is 16px (favicon variant) or 20px (full mark).
- Clear space is ¼ of the disc diameter.
- The beak always points right, toward the text and reading direction.
- Never outline, rotate, or put a gradient on the mark. Never place it on
  busy imagery.
- In the hero, the mark sits **inline in the headline** at cap height
  ("Meet ◐ Thoth"), so the moon rises in the sentence itself.
- Wordmark: "Thoth" in the UI sans, weight 600, tracking −0.03em. The gap
  between mark and word is 0.35× the mark size.

Verified rendering: 256 / 96 / 48 / 24 / 16px on Night and Paper. Not yet done:

- ~~PNG/ICNS/ICO rasters.~~ Generated from `app-icon.svg` with `resvg` and `tauri icon` (2026-11-16).
- An optical-weight review by a human designer.

## 3. Type

- **Sans**: Inter Variable, with Noto Sans Thai as fallback (Thai is a
  first-class script in fixtures and search): a plain, readable family that
  stays out of the way of writing. Headlines get their confidence from the
  `display` token: 600 weight, −0.035em. Since 0.15.0 (ADR-0063) Inter's files
  carry the optical-size axis (`opsz` 14–32) with weight, and `body` sets
  `font-optical-sizing: auto`, so large titles take Inter's display cut on
  their own. Same subsets (latin, latin-ext), same files in the web client.
- **Serif (optional reading mode)**: Newsreader / Noto Serif Thai, per page.
- **Mono**: JetBrains Mono for code, diffs and agent logs.

| Token | Spec |
|---|---|
| display | 600, 40–72px, 1.02 (onboarding's headline: 700, 44–76px, like the site) |
| h1 / h2 / h3 | 40 / 28 / 20px, weight 600 (interface and the page title); the page title tracks −0.022em (`--thoth-tracking-h1`) |
| doc-h1 / doc-h2 | 32px 700 / 22px 600: headings inside a page, in both editors; H3–H6 17px 600. An H2 tracks −0.012em (`--thoth-tracking-h2`) with 32px above and 8px below in Blocks |
| body | 16px / 1.7, both editors |
| UI | 450 14px / 20px: Settings rows, dialogs, forms |
| chrome | 450 13px / 20px: the sidebar, the tab bar, menus, the ⌘K list, cards |
| small | 450 12px / 16px: crumbs, sub-lines, kbd |
| label | 600 11px / 1, uppercase, tracking 0.06em: group labels ("PAGES"). Thai: no tracking, no uppercase (`:lang(th)` sets `--thoth-tracking-label` and `--thoth-label-case`) |

Thai at 13px: Noto Sans Thai has stacked marks above and below, so chrome rows are 28px and Thai text in them is
never clipped; `:lang(th)` keeps its looser line height (`apps/desktop/src/fonts/fonts.css`).

In Blocks the page's first `# ` heading is its title, in the h1 style. Paragraphs and lists have 12px below them. A
to-do box is 20px (`--thoth-check`) in a 24px target, and its tick pops in on the spring. A quote sits on a soft panel
(the hover wash, 8px corners, 12px by 16px inside). The crumb and the page's dates share one quiet line above the
title. Plain keeps the body sans and its line height.

Tables in a page have row lines only, with grey header text.

The editor's content column is 720px.

## 4. Shape and depth

- Content (blocks, menus, inputs) uses small radii: 4, 6, 8 and 12px, so
  text keeps the straight edges of a page.
- **Actions** (buttons, chips, context pills, CTA) are full pills (9999px),
  round like the moon, so anything that does something reads apart from content.
- Feature cards and the marketing window use a 20px radius.
- Hairlines are mostly gone (0.15.0): borders are 8% ink where one is still needed.
  Depth comes from three shadows: `--thoth-shadow-panel` (the floating page),
  `--thoth-shadow-pop` (menus, popovers) and `--thoth-shadow-modal` (dialogs).
- **Selected** is one look everywhere: a raised paper chip (`--thoth-bg` with
  `--thoth-selected-shadow`, a 1px border ring and a 2px soft shadow) for the
  current tab, tree row, segmented pill and Settings section.
- At night `--thoth-glow` puts a faint Moon light behind the space mark only.
- **Sizes** (4px grid; 2px only for hairline insets): `--thoth-row` 28px for chrome
  controls (tree rows, tabs, icon buttons, segmented controls, one-line menu rows),
  `--thoth-control` 32px for buttons and inputs, `--thoth-bar` 44px for the top
  bar, `--thoth-indent` 24px for child rows, `--thoth-edge` 16px for the one left
  edge, `--thoth-space-10` 40px for the page's padding.

### Board

The Board (ADR-0056) is the one place where the paper desk is drawn literally. Styles: `packages/app-ui/src/board/board.css`.

- **Paper:** the page background with a faint dot grid (12% ink, 24px at 100%); soft black at night.
- **Sticky notes:** 160×120px, small radii with a curled bottom-right corner, a small resting shadow. Its paper is its
  folder's colour from the sidebar (the nearest coloured parent folder's, else cream), as the `--thoth-note-*` tokens,
  light and dark; text is `--thoth-note-ink` and `--thoth-note-ink-muted`, checked on every paper in `contrast.test.ts`.
  Title 13/600, first line 12/400, two lines each, wrapping anywhere (Thai included).
- **Pin and tags:** a Moon push pin at the top centre (the handle for drawing string); up to three tag chips in the Moon
  soft wash (`--thoth-accent-soft` / `--thoth-accent-ink`), pill-shaped.
- **String:** ink at 35%, sagging slightly; the selected note's strings turn Moon (`--thoth-moon`), with a slight glow
  at night. A suggestion is a faded note (55% paper, dashed outline) whose text never fades.
- **Motion:** a dragged note lifts (larger shadow, ~3° tilt) and settles with a 300ms wobble; a drawn string snaps taut.
  Reduced motion removes the tilt, wobble, glow and string animation: positions change at once.

## 5. Where each influence applies

| Surface | Base theme | Notes |
|---|---|---|
| Marketing site | Follows the system (Papyrus or Black) | Hooded ibis in front of its moon, Moon pill CTA, notebook-cover intro |
| Editor, sidebar, page views | Follows the chosen theme | Document layout: sidebar 260px, breadcrumbs (no `.md`), properties row, callouts on a warm tint; page headings 32/700 and 22/600 (the page title above them is 40/600); the current tab a raised paper chip (ADR-0063); selection otherwise neutral (ADR-0053 amendment 2026-11-16) |
| Onboarding, import wizard | Follows the chosen theme | Moon primary pill, neutral secondary pills |
| Agent Hub, agent side panel | Follows the chosen theme | Your messages in the secondary container; the agent's answers on the container in ink with a 3px Moon rule at the left (calmer than a Moon wash in long chats; owner's pick 2026-11-15); Apply/Discard pills |
| Transfer review (Private → Workspace) | Modal on the raised step | Shows destination workspace and members before commit (spec §12) |

## 6. Accessibility

- Every text and background pair is checked by `packages/app-ui/test/contrast.test.ts` (AA: 4.5:1 text, 3:1 large
  text, meaningful borders and focus rings) in light, night and system-dark. A new pair gets a check in the same commit.
- Body text: ink on papyrus and warm text on black are both above 15:1.
- The `#E8590C` seed is about 3.4:1 on papyrus, so it is a fill, never small text. Small orange text uses the role
  tone (`#B64201` light, `#FF8C5F` dark).
- Focus rings use the moon colour, 2px, with a 2px offset.
- Night ink is a real two-step ramp: primary 0.94, secondary 0.82, tertiary 0.66 of the warm ink. Tertiary is the AA
  floor (4.62:1 at worst, over the Moon wash on the sidebar); the selected row is a translucent Moon wash
  (`rgb(232 89 12 / 0.31)`, the lowest alpha that still stands out from the page at 1.5:1) with `#FFDBCE` text on it.
- Light selected-row text (`--thoth-accent-ink`, `--thoth-moon-ink`) is a mid Moon brown `#7A2E00` (7.1:1 on `#FED7C9`)
  where a Moon wash is still used: text highlights, drop targets, the chosen option in pickers, the Running badge
  and the excerpt chip. Rows that are selected or hovered (tree, favourites, settings, Agent Hub, menus, search) and
  pressed toolbar buttons use the neutral `--thoth-bg-active` since 2026-11-16 (ADR-0053 amendment).
- The current tab is a raised paper chip (ADR-0063): primary ink on `--thoth-bg`, with the usual accent focus ring
  (3:1 or more on paper). Tertiary ink keeps 4.5:1 at the 13px chrome size on the sidebar ground (also on the darkest
  grain pixel at 4.5% by day and the lightest at 0.8% at night), on the chip and on a card.
- `prefers-reduced-motion` removes motion: the motion duration and distance tokens become 0, the press scales 1, and
  `ui.css` forces animation and transition off everywhere in the app.

### Motion

Calm, quick and purposeful. Tokens: the "Motion" note in `packages/ui/src/tokens.css`; checked by
`packages/app-ui/test/motion.test.ts`.

- Durations: instant 80ms (dense list hover), fast 140ms (menus, tabs, tree), base 200ms (dialogs, banners), slow
  280ms (first-run screens only). Press 100ms and release 160ms, both ease-out.
- Easings: ease-out for arriving, a linear fade for leaving (`--thoth-ease-in` is `linear`), ease-in-out for something
  moving on screen, an overshoot-free spring for dialogs.
- Press scales, pointer only: 0.96 icon buttons, 0.97 pills and chips, 0.985 wide controls (Search, the space button,
  tree rows, tabs, Timeline rows, Board notes, Settings sections); a switch 0.94, a checkbox 0.88.

The ten rules (ADR-0063):

1. Match motion to how often a thing happens. Things done hundreds of times a day (keyboard actions, ⌘K, page and tab
   switches, typing) do not animate. Occasional things (menus, toasts, cards, dialogs) animate briefly. Rare moments
   (the first Ask of a session) may delight.
2. Nothing waits for an animation. Input is accepted at 0ms.
3. Enter is ease-out. Exit is a linear opacity fade of 100ms or less. Something moving on screen uses ease-in-out.
4. Only transform and opacity move. Two exceptions stay: the height of an opening tree folder and the width of a tab
   opening or closing.
5. Popovers grow from their trigger, from scale 0.96 to 0.98, never from 0.
6. Press feedback is sized to the control (above), for the pointer only.
7. Hover shows at once and fades out (120ms).
8. Loading shows a skeleton in the shape of the real rows, only after 200ms, for at least 400ms. Working is a small
   moon that fills once over the expected wait (`--thoth-dur-working`, 2 s; `ui/WorkingMoon.tsx`), then stays full,
   beside the words that say what is going on. Nothing spins or loops. Under reduced motion it is a still half moon.
9. One signal per event. An agent's request shows the card and adds 1 to the bell. Nothing else moves.
10. Reduced motion: every animation and transition is off, and nothing depends on motion to be understood.

## 7. Open design questions

- ~~Moon Ibis or an alternative direction?~~ Decided 2026-10-22: Moon Ibis
  (direction A).
- ~~Orange or silver-blue accent?~~ Decided 2026-10-22: lunar orange. Silver-blue
  was too close to the Workspace badge blue.
- ~~A richer, more colourful system?~~ Decided 2026-11-12/15: Papyrus Black (ADR-0053).
- ~~New app icons in Papyrus Black?~~ Decided 2026-11-16: the Moon tile `app-icon.svg` (option B2). Since 2026-12-03
  (owner) the website's favicon is the mark on the Moon tile; `favicon.svg` itself stays the plain mark, and the site
  adds the tile.
- Do we license a custom display face later? For now, Inter is a deliberate,
  free choice for an OSS project.
