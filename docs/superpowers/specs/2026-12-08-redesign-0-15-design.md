# Thoth 0.15.0 redesign: the design

- **Date:** 2026-12-08
- **Owner's goal (2026-12-03):** "more clean, simple, fast, beauty and rich like Ardia app." Make every existing
  feature feel thoughtfully designed, polished and delightful. "The goal is not to add more features."
- **Approved:** the owner approved the mock-up and said "start the redesign plan" (2026-12-08). Scope by level was
  approved on 2026-12-05.
- **Source of truth:** `.tmp/redesign/DECISIONS.md` in the main checkout. It is git-ignored, so it is not in the repo.
  Where the mock-up and DECISIONS.md disagree, DECISIONS.md wins. The disagreements are listed in part 2.
- **Mock-up:** `.tmp/redesign/head.html` (CSS and tokens), `body.html` (markup), `script.html` (behaviour), built into
  `thoth-redesign.html`. Research: `.tmp/redesign/research/report.md`. The mock-up is throwaway test code. The build
  keeps its rules and its look, not its code.
- **Builds on:** ADR-0053 (Papyrus Black), ADR-0054 (the mascot), ADR-0018 (notifications), ADR-0019 (tabs),
  ADR-0029 (Home), ADR-0037 (the space switcher), ADR-0048 (connected apps propose changes), ADR-0056 (Board),
  ADR-0059 (page history), ADR-0010 (import). ADR-0063 records this design (Proposed).
- **Plan:** `docs/superpowers/plans/2026-12-08-redesign-0-15.md`.

Paths below are relative to the repo root. "Today" means the code at `fb6efd56`.

## 1. Goals, non-goals, anti-goals

**Goals**

- One calm frame: the page is one rounded sheet floating on a tinted sidebar ground, with one thin top bar and no
  hairline dividers.
- Every control answers at once: hover is instant, press shrinks a little by size, page switches are a 100 ms fade.
- One look for "selected" everywhere: a raised paper chip.
- Things that need you are easy to notice and easy to answer, and never take your cursor or cover your writing.
- Every Poka Yoke rule in DECISIONS.md is proven by a test.
- English and Thai both look right, at 13 px chrome text.

**Non-goals**

- New features. Where the mock-up shows one, it is listed in part 9 for the owner.
- Rebuilding the Board or the editors. They get the new look and the Poka Yoke rules only.
- Changing the colour system. Papyrus Black (ADR-0053) stays. Only a few alpha steps and shadows move.
- The website and the web client. They share tokens, so they pick up token changes, but their layouts are not
  redesigned.

**Anti-goals (a failure even if it looks good)**

- Any change that loses or overwrites a page, or makes an Undo take back the user's own typing.
- A card, toast or bubble that covers the line being written.
- A focus steal: nothing moves focus unless the user asked for it.
- Motion that makes the user wait. Nothing waits for an animation before it takes input.
- A screen that passes in Chromium but breaks in WebKit (macOS and Linux) or WebView2 (Windows).

## 2. Where the sources disagree

DECISIONS.md wins over the mock-up. Where an earlier ADR also disagrees, the item is marked "ADR".

| # | Mock-up or today | DECISIONS.md or the constraint | This spec |
|---|---|---|---|
| 1 | Mock-up: Browse Private Spaces is ⌘⇧H. Today it is Alt+Shift+H (`packages/app-ui/src/keyboard/shortcuts.ts:149`). | DECISIONS.md says both "Cmd+Shift+H" and, in the mock-up notes, "keeps its shortcut". | Owner decision O7. Until then, keep Alt+Shift+H. |
| 2 | Mock-up: a 20 px window corner around a 12 px page. | DECISIONS.md: "20 px window radius around a 12 px page". | The OS draws the real window's corner, and Thoth keeps native windows. The 12 px page with its 8 px gap is built. The 20 px corner applies only where Thoth draws the frame itself (it does not today). Listed so nobody fights the OS. |
| 3 | Mock-up: tabs sit next to the window buttons. | DECISIONS.md: "one thin toolbar". | macOS only, with an overlay title bar (part 4.1). Windows and Linux keep the native title bar above the frame. Making those frameless would mean drawing our own window buttons, which is a new feature. |
| 4 | Mock-up: grain on the whole window ground, 4.5% light / 0.8% dark. Today: grain on the shell, sidebar and tab strip, 2.5% / 1.2% (`packages/app-ui/src/shell.css:462`). ADR. | DECISIONS.md: "paper grain on the sidebar only". | Grain on the sidebar ground only, never under the page. The strength must pass the contrast test (part 3.7). ADR-0053's amendment is changed by ADR-0063. |
| 5 | Mock-up: the current tab is a raised paper chip. Today, and ADR-0053's amendment of 2026-11-16, it is filled with Moon (`packages/app-ui/src/tabs/TabBar.tsx:108`). ADR. | DECISIONS.md: "raised paper-chip selection". | Raised chip. ADR-0063 amends ADR-0053. |
| 6 | Mock-up: Plain mode is monospace. Today Plain uses the body sans with live preview (`packages/app-ui/src/plain.css:2`). | DECISIONS.md: the editor "keeps all features and gets the new type and spacing". | Plain keeps its sans font. The mock-up's monospace was a stand-in. |
| 7 | Mock-up: below 860 px the sidebar becomes an overlay drawer. Today it stacks above the page below 600 px, for 200% zoom (WCAG 1.4.10, `packages/app-ui/src/shell.css:9`). | DECISIONS.md is silent. | Keep today's tested rule. The drawer is not built. |
| 8 | Mock-up: tabs are as wide as their title, up to 190 px. Today they open at 202 px (ADR-0019 amendment, `tests/e2e/sidebar-ui.e2e.ts:286`). ADR. | DECISIONS.md is silent. | Follow the mock-up, which the owner approved later: content width, 190 px at most, the close button over the end. The e2e test changes. |
| 9 | Mock-up: every answer's Undo is on the toast for 8 s, "then under the bell". | DECISIONS.md: "every answer has an Undo toast". | The toast is built. Undo under the bell is a new feature: owner decision O4. |
| 10 | Mock-up Settings rows that do not exist today: "Play a sound" (Notifications), "Install updates when you quit" (Updates), "Doze when quiet" (Assistant), a Daily note on/off switch (Today). | DECISIONS.md: "not more features". | Owner decision O3: Doze when quiet (30 s), Play a sound and the Daily note switch are built in 0.15.0; Install updates when you quit waits for 0.16.0. |
| 11 | Mock-up and today: reduced motion turns every animation off. The research suggests keeping opacity fades. | DECISIONS.md is silent. | Keep today's rule: everything off (`packages/app-ui/src/ui.css`, the last `@media` block). |

## 3. Tokens

All tokens live in `packages/ui/src/tokens.css` and `apps/desktop/src/fonts/fonts.css`. Components keep using roles,
never hex values (ADR-0053 rule 5). `design/DESIGN.md` parts 3, 4 and 6 are updated in the same PR.

### 3.1 Colour

Only these change. Every other colour role keeps its value.

| Token | Today light / dark | 0.15.0 light / dark | Why |
|---|---|---|---|
| `--thoth-bg-hover` | ink .045 / .05 | ink .05 / .055 | The mock-up's hover reads on the deeper sidebar ground. |
| `--thoth-bg-active` | ink .08 / .09 | ink .085 / .095 | Same. |
| `--thoth-border` | ink .09 / .09 | ink .08 / .08 | Softer lines. Hairlines are mostly gone. |
| `--thoth-ink-primary` | ink .94 / .94 | ink .92 / .94 | The mock-up's body ink on paper. |
| `--thoth-accent-soft`, `--thoth-moon-soft` (dark) | Moon .31 | Moon .28 | The mock-up's dark wash. |
| `--thoth-tab-active-bg` | `--thoth-accent` | `--thoth-bg` | Raised chip (part 2, row 5). |
| `--thoth-tab-active-ink` | `--thoth-on-accent` | `--thoth-ink-primary` | Same. |
| `--thoth-tab-active-line` | `--thoth-accent` | `--thoth-border` | The chip's 1 px ring. |
| New `--thoth-selected-shadow` | none | `0 0 0 1px var(--thoth-border), 0 1px 2px rgb(var(--thoth-ink) / .06)` | One raised-chip look for the current tab, tree row, segmented pill and Settings section. |
| New `--thoth-shadow-panel` | none | light: `0 0 0 1px ink/.07, 0 1px 2px ink/.05, 0 8px 28px -12px ink/.16`; dark: `0 0 0 1px white/.06, 0 10px 30px -12px black/.7` | The floating page. |
| `--thoth-shadow-pop` | light `0 0 0 1px ink/.06, 0 8px 24px -6px ink/.16`; dark `… white/.08, 0 12px 32px -8px black/.7` | light `0 0 0 1px ink/.07, 0 10px 30px -8px ink/.22`; dark `… white/.08, 0 14px 36px -8px black/.75` | The mock-up's menus. |
| New `--thoth-glow` | none | light `none`; dark `radial-gradient(380px 240px at 70px 30px, rgb(255 140 95 / .085), transparent 70%)` | "Moonlight at night", behind the space mark only. |
| Palette scrim (`.modal-scrim-palette::before`, `packages/app-ui/src/ui.css`) | ink 12% / black 40% | ink 18% / black 45% | The mock-up's ⌘K. Dialogs that must be answered keep 45% black. |

Blue stays the secondary role only. Moon stays for the one main action, ticks, the caret, focus rings and the mark.

### 3.2 Type

| Token or style | Today | 0.15.0 |
|---|---|---|
| Inter file | `inter-latin-wght-normal.woff2` and `-ext-`, weight axis only (`apps/desktop/src/fonts/fonts.css:8-24`) | Inter with the optical-size axis (`opsz` 14–32 and `wght`), same subsets, with `font-optical-sizing: auto` on `body`. Large titles then use Inter's display cut on their own. The web client uses the same files, so it gets this too. |
| New `--thoth-text-chrome` | none (chrome uses `--thoth-text-ui`, 450 14px/20px) | 450 13px/20px: the sidebar, the tab bar, menus, the ⌘K list, cards. Thai must pass the check in part 3.8. |
| `--thoth-text-ui` | 450 14px/20px | Unchanged, for Settings rows, dialogs and forms. |
| `--thoth-text-small` | 450 12px/16px | Unchanged (crumbs, sub-lines, kbd). |
| New `--thoth-text-label` | none | 600 11px/1, uppercase, tracking .06em: group labels ("PAGES", "ON THIS MAC", the Ask box head). Thai gets no tracking and no uppercase (`:lang(th)`). |
| `--thoth-text-h1` (the page title) | 600 40px/1.15, tracking −.015em | 600 40px/1.15, tracking −.022em. |
| `--thoth-text-doc-h1`, `--thoth-text-doc-h2` | 700 32 / 600 22 | Unchanged. H2 tracking −.012em. |
| `--thoth-text-body` | 400 16px/1.65 | 400 16px/1.7. Both editors. |
| Empty-state title | varies | 650 18px/1.3 (Board, Timeline, History empty states). |

### 3.3 Spacing and sizes

The 4 px grid stays (`--thoth-space-*`, `packages/ui/src/tokens.css:112-119`). 2 px is used only for hairline insets
(the segmented control's padding). New size tokens, so the numbers are not repeated in every file:

| New token | Value | Used by |
|---|---|---|
| `--thoth-space-10` | 40px | the page's padding (top and sides) |
| `--thoth-row` | 28px | chrome controls: tree rows, tabs, icon buttons, the segmented control, menu rows of one line |
| `--thoth-control` | 32px | buttons, inputs, Search, toast actions, card buttons |
| `--thoth-bar` | 44px | the top bar |
| `--thoth-indent` | 24px | child rows in the tree |
| `--thoth-edge` | 16px | the one left edge: window buttons, the space mark, Search and the tree's icons line up on it |

Today's heights, for comparison: `.btn` is about 34 px (`padding: 10px 18px`, `packages/app-ui/src/ui.css`), `.btn-sm`
about 29 px, `.input` about 40 px, a tree row about 28 px with 6 px corners, a tab label about 34 px. The sidebar's
default width stays 260 px and stays resizable; the mock-up's 252 px is not a rule.

### 3.4 Radius

The scale is unchanged (4, 6, 8, 12, 20, pill). Where each is used changes:

- Page panel 12 (`lg`), with an 8 px gap to the window edge.
- Tree rows, tabs, menu rows, Search, segmented controls: 8 (`md`). Tree rows are 6 today.
- Menus, popovers, the ⌘K palette, cards, toasts: 12 (`lg`). Toasts are 20 today.
- Dialogs keep 20 (`xl`). Buttons and chips keep pills.
- The window: see part 2, row 2.

### 3.5 Motion values

Durations stay 80 / 140 / 200 / 280 ms. New values:

| Token or rule | Today | 0.15.0 |
|---|---|---|
| `--thoth-ease-in` (exits) | `cubic-bezier(.4, 0, 1, 1)` | `linear`, opacity only, 100 ms or less |
| New `--thoth-dur-press` / `--thoth-dur-release` | `.btn` uses 80 ms | press 100 ms, release 160 ms, both ease-out |
| New `--thoth-press-icon` / `-pill` / `-wide` | `.btn:active` 0.97 only (`packages/app-ui/src/ui.css`) | 0.96 icon buttons, 0.97 pills and chips, 0.985 wide controls (Search, the space button, tree rows, tabs, Timeline rows, Board notes, Settings sections). Switch 0.94, checkbox 0.88. Pointer only, never keys. |
| Hover | eased in and out | in at once (0 ms), out over 120 ms |
| Page switch | none (DESIGN.md says "page fade 140 ms") | 100 ms opacity fade; none when the switch came from the keyboard |
| Skeleton | none | shown only after 200 ms, kept at least 400 ms, 120 ms crossfade to the content |
| Menus | pop in 140 ms | in 140 ms from where they were opened, out 80 ms linear |
| Card arriving | none | 300 ms, ease-out, from 12 px lower and scale 0.98 |
| Toast | in 200 ms spring | unchanged |
| Ask Thoth | the bubble opens with the mascot | the bubble opens at 0 ms; the flight (at most 360 ms, `--thoth-ease-emphasized`) runs alongside, only on the first open of a session; later opens fade and scale from 0.96 over 160 ms; no flight from the keyboard |
| Mascot home | none (it stays out) | 200 ms fade and scale, no arc |
| Blink | none | 140 ms, every 4 to 8 s at random, only while out and idle |

`--thoth-pop-scale` (0.97), `--thoth-exit-scale` (0.985), `--thoth-shift` (6 px) and the spring stay.

### 3.6 Cursor

`cursor: pointer` goes from buttons, rows, tabs and menu items in `packages/app-ui/src/*.css` and the feature CSS.
Real links keep it. The Board's pin keeps `crosshair` and the mascot keeps `grab`.

### 3.7 Grain and glass

- Grain sits on the sidebar ground only, never under the page, menus or dialogs. The tile stays
  (`packages/app-ui/src/textures/`), with new alpha so the light grain reads like the mock-up's 4.5% and the dark like
  0.8%. Today's contrast proof (tertiary ink above 5:1 on the darkest pixel, ADR-0053 amendment) is redone at the new
  strength and at 13 px, in `packages/app-ui/test/contrast.test.ts`. If 4.5% fails, the strength drops until it passes.
- On macOS the native Sidebar material stays (`apps/desktop/src-tauri/tauri.macos.conf.json:14`). The page panel is
  opaque paper floating on it. Windows and Linux keep opaque grounds.
- Reduced transparency, more contrast, forced colours and print turn grain, glass and glow off, as today
  (`packages/app-ui/src/shell.css:477-483`).

### 3.8 Thai at 13 px

Noto Sans Thai has stacked marks above and below. Rule: chrome rows are 28 px, and Thai text inside them must not be
clipped. `:lang(th)` keeps its looser line height (`apps/desktop/src/fonts/fonts.css`, the last rule). A test renders
the tree, a tab, a menu row and a card button with the longest Thai labels from `packages/app-ui/src/strings/th.ts` and
checks that no text overflows its box. The owner looks at one Thai screenshot of each Level 1 screen before the frame
PR merges.

## 4. Motion rules

These replace the "Motion" note in `packages/ui/src/tokens.css` and DESIGN.md part 6.

1. Match motion to how often a thing happens. Things done hundreds of times a day (keyboard actions, ⌘K, page and tab
   switches, typing) do not animate. Occasional things (menus, toasts, cards, dialogs) animate briefly. Rare moments
   (the first Ask of a session) may delight.
2. Nothing waits for an animation. Input is accepted at 0 ms.
3. Enter is ease-out. Exit is a linear opacity fade of 100 ms or less. Something moving on screen uses ease-in-out.
4. Only transform and opacity move. Today's two exceptions stay: the height of an opening tree folder and the width of
   a tab opening or closing.
5. Popovers grow from their trigger, from scale 0.96 to 0.98, never from 0.
6. Press feedback is sized to the control (part 3.5), for the pointer only.
7. Hover shows at once and fades out.
8. Loading shows a skeleton in the shape of the real rows, only after 200 ms, for at least 400 ms. Working is a small
   moon that fills once over the expected wait. Nothing spins or loops.
9. One signal per event. An agent's request shows the card and adds 1 to the bell. Nothing else moves.
10. Reduced motion: every animation and transition is off, and nothing depends on motion to be understood.

## 5. Level 1: redesigned

Status: **exists** (the behaviour is in the app; only the look changes), **partly**, or **new**.

### 5.1 The frame

**Changes**

- The page is one rounded panel (12 px, `--thoth-shadow-panel`) with an 8 px gap on top, right and bottom, on the
  sidebar ground. No hairline between the sidebar and the page.
- One 44 px top bar inside the panel: sidebar toggle, tabs, new tab, then the page tools on the right (favourite,
  Versions, Export, Blocks/Plain).
- On macOS the window uses an overlay title bar, so the window buttons sit on the sidebar ground and the sky line
  runs under them.
- The sky line: a 2 px line under the window buttons, coloured like the sky across today from midnight to midnight,
  with a sun dot by day and a Moon dot by night at "now". Hidden with the sidebar.
- Moonlight (the dark `--thoth-glow`) behind the space mark at night. Grain on the sidebar ground by day.
- Page switches fade in over 100 ms, and not at all from the keyboard.

**Today**

- Translucent sidebar and grain: exists (`apps/desktop/src-tauri/tauri.macos.conf.json:14-16`,
  `packages/app-ui/src/shell.css:462-475`).
- Floating panel: new. `.main` is a flat column (`packages/app-ui/src/shell.css:77`) and the sidebar has a hairline
  (`packages/app-ui/src/shell.css:7`).
- Overlay title bar: new. No `titleBarStyle` is set in `apps/desktop/src-tauri/tauri.conf.json` or
  `tauri.macos.conf.json`.
- Sky line, glow and page fade: new.
- ⌘\ hides the sidebar: exists (`packages/app-ui/src/ui/sidebar-hidden.ts`, `apps/desktop/src/features/shell/Sidebar.tsx:305`,
  the Show sidebar button in `packages/app-ui/src/tabs/TabBar.tsx:382`).
- Narrow widths: exists, kept (part 2, row 7).

**Poka Yoke**

- The overlay title bar's drag region is only empty bar space. A tab, a button or the tab strip's drop zone is never a
  drag region, so dragging a tab never moves the window.
- The panel's bottom padding grows by the card's height plus 16 px while a card shows (part 5.8), so nothing covers the
  last lines.

### 5.2 The sidebar

**Changes**

- The space button on top: the Moon Ibis mark (24 px), the space name, "Private Space" or the workspace's server under
  it, and an up-down chevron.
- Search (32 px, ⌘K) under it.
- A three-way switch: Home, Timeline, Board. The current view is a raised pill that slides on a spring. Home's icon is
  the filled Moon Ibis at 15 px, orange when current.
- "PAGES" label with the one New page button (⌘N) on its right.
- The tree: 28 px rows, 13 px text, 24 px child indent, the current page a raised chip.
- The footer: the bell, the gear, and the Assistant button on the right.

**Today**

- Space button: exists, new look (`apps/desktop/src/features/shell/SpaceSwitcher.tsx:68-86`).
- Search: exists (`apps/desktop/src/features/shell/Sidebar.tsx:308`).
- Three-way switch: partly. Timeline and Board are separate sidebar links (`Sidebar.tsx:312`, `:316`). Home is the
  view of a new tab (`apps/desktop/src/features/shell/Shell.tsx:603`), reached by ⌘K "Go home"
  (`packages/app-ui/src/keyboard/commands.ts:167`).
- One New page button: partly. Today it is in the footer with New folder and Import
  (`Sidebar.tsx:325-327`). New folder stays in the tree's context menus and ⌘K; Import stays in Settings › Import and
  export and ⌘K. Both lose their footer buttons.
- "All Private Spaces" house button: exists twice, in the tab bar (`TabBar.tsx:383`) and in the switcher
  (`SpaceSwitcher.tsx:59`). The tab bar one goes.
- Tree rows: exist (`apps/desktop/src/features/shell/PrivateTree.tsx`, `packages/app-ui/src/workspace/WorkspaceTree.tsx`),
  new look.
- Assistant button: new (part 5.11).

**Poka Yoke**

- Removing a button never removes a way to do a thing. New folder, Import and Browse Private Spaces each stay reachable
  by menu, ⌘K and keyboard. A test lists each one.
- The switch is a group of toggle buttons with `aria-pressed`; the arrow keys do not move the tree.

### 5.3 Tabs

**Changes**

- Tabs are as wide as their title, up to 190 px, 28 px tall, 8 px corners.
- The current tab is a raised paper chip. Others are plain ink.
- The close button (20 px to see, 28 px to hit) fades in on hover over a short fade at the tab's end. It is always
  visible on the current tab. No room is kept for it on other tabs.
- Pinned tabs and split panes keep working as today.

**Today**: exists, new look. Tab bar, close, pinned tabs and their ⌘W note, split panes
(`packages/app-ui/src/tabs/TabBar.tsx:379-471`, `Shell.tsx:262`, `packages/app-ui/src/tabs/Panes.tsx`). Fixed 202 px
width (`packages/app-ui/src/shell.css:266`). Moon fill on the current tab (`TabBar.tsx:108`).

**Poka Yoke**

- The close button takes no pointer while it is hidden, so a click on a tab's end opens the tab and never closes it.
- A pinned tab still has no close button and still answers ⌘W with its note.

### 5.4 The space switcher

**Changes**

- Opens 4 px under its button, on the checked row.
- "Type to find" at the top. Typed letters filter the rows; the typed text resets after 500 ms without a key.
- "ON THIS MAC": each Private Space with its folder path under its name.
- Each server is its own group ("STUDIO TEAM · Connected", with a state dot), listing its workspaces with their member
  count.
- Then: Browse Private Spaces (with its shortcut), Add a Private Space, Connect to a server ("Or try the free demo
  server").
- Choosing a space swaps the tree, the tabs and the page together. Each space keeps its own tabs.

**Today**

- Recent Private Spaces (up to 6, by folder name, no paths), "Open a folder you already use…", flat workspace rows, and
  "All Private Spaces" (`SpaceSwitcher.tsx:17`, `:50-60`): partly.
- Server groups and the Connected state: new.
- Type to find: new. `packages/app-ui/src/order/ContextMenu.tsx:40` handles only arrows, Enter and Esc.
- Connect and the demo: new in the switcher; they live in Settings › Servers today
  (`apps/desktop/src/features/servers/ServersSettings.tsx`, `packages/app-ui/src/workspace/starter.ts:19`).
- Each Private Space keeps its own tabs: exists (`apps/desktop/src/app/tabs-store.ts:1-5`).
- A workspace swapping the tree, tabs and page: new. Choosing a workspace today opens its section in the same sidebar
  (`SpaceSwitcher.tsx:36-43`), and workspace tabs mix with Private Space tabs. Tabs are kept in `localStorage` per
  vault folder, so per-workspace tabs need a key per workspace but no host change.

**Poka Yoke** (DECISIONS.md, "Space switcher")

- It opens on the checked row, 4 px under its button.
- Type-ahead resets after 500 ms.
- Tab leaves the menu through the button.
- It is `inert` while closed.
- It closes when the sidebar hides.
- Choosing a space never leaves the old space's page open beside the new space's tree.

### 5.5 Home

**Changes**: one quiet column. The crumb line shows tonight's real moon phase ("Waxing gibbous"). Recent rows in a
two-column grid (time, then title and where). The Today card and favourites stay.

**Today**: recent rows, favourites and Today exist (`packages/app-ui/src/home/HomeView.tsx:27-140`, `Shell.tsx:456-513`).
Moon phase is new and pure TypeScript: days since a known new moon over the synodic month. No host work.

**Poka Yoke**: the moon phase is computed for the local date, so it never shows tomorrow's moon after midnight in
another time zone. Tested on fixed dates.

### 5.6 Timeline

**Changes**: day labels in the label style; rows in a 52 px time column and a title column; a skeleton in the same
shape while loading (part 4, rule 8).

**Today**: the Timeline exists (`packages/app-ui/src/timeline/TimelineView.tsx`). Loading is a "Loading…" line
(`TimelineView.tsx:135-136`): the skeleton is new.

**Poka Yoke**: a load under 200 ms shows no skeleton. A skeleton, once shown, stays 400 ms, so it never flickers.

### 5.7 Page top bar

**Changes**: favourite star, Versions, Export and the Blocks/Plain switch as 28 px icon buttons and a segmented
control with a sliding pill. The crumb and the dates share one quiet line above the title.

**Today**: all exist (`apps/desktop/src/features/editor/PageView.tsx:105-107`,
`packages/app-ui/src/editor/PageFrame.tsx:31-58`, `:153`, `:285-287`). Versions moves into "…" below 560 px, which
stays.

### 5.8 Approval cards (things that need you)

**Changes**

- A card at the bottom of the page panel for each thing that waits: an agent that finished with changes ("Weekend
  plans +2 −1"), a connected app that proposes changes, or an app that asks permission.
- Its buttons: Review changes (main), Apply all, Decline; or Allow, Don't allow. A "Later" button folds it into a pill.
- Several things page through "1 of 2" with arrows.
- The card shows the asking app's icon in a 36 px tile with an "App" badge. Thoth's face only on Thoth's own requests.
- The toast stacks 10 px above the card. The Ask bubble anchors above both.
- Every answer gets an Undo toast (8 s, as today's toast with a button).
- The Allow toast says where to change it: "Claude Desktop may propose changes. Change this in Settings › Connected
  apps."

**Today**

- Connected-app proposals: an entry pinned at the top of the bell opens a wide modal with Apply, Decline, "Apply
  anyway" and "Apply all from <app>" (`apps/desktop/src/features/connected-apps/useProposalsEntry.tsx:36-39`,
  `ProposalsReview.tsx:79-171`). Partly: the actions exist, the card is new.
- Allow and Don't allow: modal dialogs, focus on the deny button
  (`apps/desktop/src/features/connected-apps/ConnectedAppsHost.tsx:242-293`). The host already stores the answer and
  can revoke it (`ConnectedAppsSettings.tsx:274`). Partly: the card is new, the store exists.
- Assistant runs: reviewed in their session tab with ticks, Apply (n) and Discard
  (`apps/desktop/src/features/agents/AgentSessionView.tsx:113`, `agents/Review.tsx`). Partly.
- Undo after Apply or Decline: new. Applying is compare-and-swap on the file
  (`apps/desktop/src/features/connected-apps/apply.ts:1-7`), so Undo can be written in TypeScript.
- The card naming its space: new. Proposals are only filtered to the window's Private Space
  (`useProposalsEntry.tsx:21`).
- Review keeping ticks: partly, in memory only (`apps/desktop/src/features/agents/service.ts:166`).

**Poka Yoke** (DECISIONS.md, "Agent cards")

- ⌘↩ works only with focus on the card, runs the main button, and never triggers Allow. Esc on the card means Later.
- A card names its space. Away from that space, it offers only Review.
- Undo takes back only the lines the agent added, found by their text, so it still works after a Plain edit and never
  removes the user's typing.
- The next card ignores clicks for 600 ms, so a double-click answers once.
- Review remembers ticks. The Ask box keeps its draft.
- The card stays until answered and never takes focus.
- Nothing covers the writing: the page reserves the card's height (part 5.1).
- Thoth's work goes to the page the user asked about, even after they moved to another page.

### 5.9 The bell

**Changes**: the bell's popover opens above it, lists waiting items first, then the rest. The count is an orange
badge on the bell.

**Today**: exists (`packages/app-ui/src/notifications/NotificationBell.tsx:52-58`, `:110-128`, `:160-178`). Waiting items
already come first and "Mark all read" leaves them. Agent reviews arrive as ordinary notifications, not pinned
(`apps/desktop/src/features/shell/Sidebar.tsx:329`): they become waiting items. Undo history under the bell is new
(owner decision O4).

**Poka Yoke**: one signal per event (part 4, rule 9). The mascot and the footer show nothing for other apps' requests.

### 5.10 ⌘K

**Changes**: the palette high on the window with a light scrim. Commands include "Ask the Assistant" and, when
something waits, "Show what is waiting for you" with its count. Opens with no animation.

**Today**: exists (`apps/desktop/src/features/shell/SearchPalette.tsx`, `packages/app-ui/src/keyboard/commands.ts:163`).
"Show notifications" exists without a count (`commands.ts:166`): partly.

### 5.11 The Assistant and the mascot

**Changes**

- The Assistant is a button on the right of the sidebar footer: the mascot's head and "Assistant".
- A click opens the Ask box at once, with the input focused. On the first open of a session, Thoth flies out to the
  page corner alongside it (at most 360 ms). Later opens just fade in. From the keyboard (⌘J or ⌘K) there is no
  flight.
- Out on the page it blinks now and then, shrinks to its head while the user types (as today), and after 20 quiet
  seconds dozes off: it closes its eyes in place, then after 1.4 s shrinks back into the footer button over 200 ms.
- A working run shows the filling moon instead of a spinner. The Ask box carries the Moon Ibis mark.
- The Ask placeholder is "Ask, or give a task…".

**Today**

- The mascot floats in a window corner, can be dragged, snapped and shrunk, and is turned on in Settings
  (`apps/desktop/src/features/mascot/Mascot.tsx`, `placement.ts`, `prefs.ts`, `MascotLayer.tsx:12`). Partly: the footer
  home is new; dragging and placement stay while it is out.
- A click opens the Ask bubble: exists (`Mascot.tsx:238`), with the draft kept (`agents/service.ts:156`).
- It reacts only to its own runs: exists (`apps/desktop/src/features/mascot/hooks.ts:65-70`).
- Sleep: after 3 minutes or when the window goes to the background, and it stays in place
  (`apps/desktop/src/features/mascot/state.ts:21`, `:46`). Partly.
- Flight, blink and the footer button: new. Blink needs new art (paper, night and head versions) next to
  `apps/desktop/src/features/mascot/art/`.

**Poka Yoke**

- Opening the Ask box never waits for the flight.
- The mascot never reacts to other agents' or apps' work.
- Dozing never drops the Ask draft.
- The Ask bubble never covers the card or the toast: it anchors above both.

### 5.12 Toasts and tooltips

**Changes**: toasts become raised paper (12 px corners, `--thoth-shadow-pop`, a small icon in a soft Moon circle)
instead of an inverted ink pill. Tooltips keep their timings.

**Today**: toasts exist with actions, 8 s with a button and 4 s without, pause on hover, up to 3 stacked
(`packages/app-ui/src/ui/toast.ts:32`, `:103`, `:123`). Tooltips wait 500 ms and warm up for 400 ms
(`packages/app-ui/src/ui/Tooltip.tsx:22-24`), the same as the mock-up.

**Poka Yoke**

- An info toast never shows Undo (DECISIONS.md, Settings).
- A newer choice about the same thing retires the older Undo and closes its toast (same list). Toast ids already
  update in place (`toast.ts`), so this is a rule on the callers.
- The toast timer pauses while the window is hidden, and resumes with the time left, not the full time.

## 6. Level 2: new layout, same features

### 6.1 Settings

**Changes**

- One screen: the section list on the left in four groups, "Find a setting" on top, the section on the right.
  - You: Appearance, Editor, Notifications.
  - This Private Space: Private Space, Backup, Today, Import and export.
  - Connections: Servers, Thoth assistant, Connected apps.
  - App: Modules, Updates, Help and feedback.
- Rows: label and hint on the left, controls on the right; controls drop below the label before the label is
  squeezed.
- Risky rows sit in a soft danger band.

**Today**

- The same 13 sections in one flat list, in another order (`apps/desktop/src/features/settings/SettingsView.tsx:76-90`,
  `packages/app-ui/src/ui/SettingsLayout.tsx:181-199`): partly.
- Search across every section's text: exists, labelled "Search settings" (`SettingsLayout.tsx:99-150`,
  `packages/app-ui/src/strings/en.ts:676-679`).
- Delete page history asks first with Cancel focused: exists
  (`apps/desktop/src/features/history/HistorySettings.tsx:94-106`).
- Remove server asks first, but focus lands on the dialog's close button: partly
  (`apps/desktop/src/features/servers/ServersSettings.tsx:198-215`, `packages/app-ui/src/ui/Modal.tsx:44`, `:84`).
- Sign out acts at once: new (`ServersSettings.tsx:156`).
- Signing out leaves workspace tabs open with a "Signed out" notice: partly
  (`apps/desktop/src/features/servers/WorkspacePageView.tsx:27`, `:67`).
- Editor mode per page, ⌘⇧E, default for new pages: exists (`packages/app-ui/src/editor/mode.ts:7-54`,
  `packages/app-ui/src/keyboard/shortcuts.ts:200`).
- Per Private Space: backup and page history exist (`crates/thoth-host/src/backup/mod.rs:1-3`,
  `crates/thoth-host/src/history/mod.rs:1-3`); daily note settings exist (`packages/local-store/src/daily.ts:21-27`);
  the index has a Rebuild button (`SettingsView.tsx:183-199`); the memory scope exists
  (`apps/desktop/src/features/settings/MeaningScopeSetting.tsx`).
- "Changes ready for review" can be turned off: today it is an ordinary checkbox
  (`apps/desktop/src/features/notifications/NotificationSettings.tsx:8-13`, `:36-40`).

**Poka Yoke** (DECISIONS.md, "Settings")

- One screen, 13 sections in four groups, "Find a setting".
- Sign out, remove server and delete page history ask first, with Cancel focused.
- The confirm button ignores a pointer click for 500 ms; after that, the pointer must have left the spot where the
  opener was.
- Buttons that flip in place ignore the second click of a double-click.
- The question goes away on Esc or when the user leaves the screen.
- A newer choice about the same thing retires an older Undo and closes its toast.
- Signing out closes the team's workspaces.
- Backup, page history, daily note, index status and memories are per Private Space.
- Editor mode is per page, ⌘⇧E switches, the default applies to new pages.
- Info toasts never show Undo. Rows let controls drop below labels.
- Requests that wait for an answer cannot be turned off in Notifications.

### 6.2 Board

**Changes** (look only; every feature stays)

- The board switcher as the bar's title (Overview with its Memories layer, each board, New board); Tag and Folder chips
  show which filter is on.
- The canvas is a dotted sheet inside the panel. Notes are cream paper with a small tilt, a Moon pin, and a "…" button
  always visible at the top right. Strings are Moon at 72% and run behind the notes.
- The zoom bar moves to the bottom right of the canvas. A hint line sits bottom left.
- List view rows get the same "…" menu.

**Today**: the canvas, pan and zoom, pins, strings, List view, memory cards and Obsidian canvas all exist
(`packages/app-ui/src/board/BoardView.tsx`, `apps/desktop/src/features/board/BoardTab.tsx`). The zoom controls are in a
top row (`packages/app-ui/src/board/board.css:4`).

**Poka Yoke** (DECISIONS.md, "Board"), with today's state:

| Rule | Today |
|---|---|
| Each board keeps its own view, selection and undo/redo, capped at 50. | Partly. Undo is per board slot (`BoardTab.tsx:83`, `:327-339`) but has no cap (`packages/app-ui/src/board/history.ts:10-35`). View and selection reset on remount (`BoardView.tsx:197-198`, `:245-250`). |
| Held arrow keys make one undo step. | New. Each keydown pushes a step (`BoardView.tsx:451-457`, `BoardTab.tsx:598`). |
| A press drifting under 4 px is a click. | Exists (`BoardView.tsx:78`, `:141`). |
| Arrow keys move only the selected note. | Exists (`BoardView.tsx:452`). |
| A cancelled drag changes nothing, also on a lost pointer or a space or screen switch mid-drag. | Partly. A link drag needs a real pointerup (`BoardView.tsx:380`). A note drag still places the note on pointercancel (`BoardView.tsx:399-406`). Switches are not handled. |
| A link drops only on the visible top note, never through the card or toast, never on itself. Dropping on empty space links nothing and says so. | Partly. The target is found by board geometry, so a card or toast over the note does not block it, and an empty drop says nothing (`BoardView.tsx:380-381`). |
| A link writes one line, never a duplicate line. | Exists (`apps/desktop/src/features/board/draw-link.ts:54-80`). |
| Undo and Redo find the link line by its text. Undo leaves a line the user edited. | Partly. Undo works only while the line is still last (`draw-link.ts:83-95`). |
| Every note has a "…" menu, also in List view; hidden below 50% zoom, where Shift+F10 and right-click open it. | Partly. Right-click and Shift+F10 exist (`BoardView.tsx:438-445`); no visible button; List rows have no menu (`BoardView.tsx:552-565`). |
| Add note goes to the right of everything; if a filter would hide it, the filter turns off. | Placement exists (`BoardTab.tsx:612-619`). Filters live only on the Overview, where Add note is not offered, so the second half is a guard for the future. |
| Removing a note says "the page stays". Removing the last note keeps Undo and focus. | New message (`packages/app-ui/src/strings/en.ts:1280`). Undo and focus probably hold (`BoardView.tsx:280-285`), untested. |
| Clicking empty canvas keeps focus on the board. A picker closes on Tab, Esc or a press outside. | Focus probably holds (`BoardView.tsx:337`, `:645-655`), untested. "Link to…" and Add note are Modals that trap Tab (`BoardView.tsx:822-864`): partly. |
| Fit may zoom below 40%. Toast and Thoth sit above the zoom bar. Strings run behind notes. | Fit: exists (`BoardView.tsx:106-122`). Above the zoom bar: new, with the zoom bar's move. Strings behind: exists (`BoardView.tsx:681`). |

### 6.3 Deleted pages and Versions

**Changes**: Deleted pages (Settings › Private Space) is a three-part screen: the list with "Find", the chosen page's
versions as chips, and the chosen version's text, with the action line under it saying exactly what will happen.
Versions in the page's top bar shows the same view for a live page.

**Today**

- Bring back never overwrites: exists (`apps/desktop/src/features/history/DeletedPages.tsx:27-42`). A taken name comes
  back as "Name 2" (`DeletedPages.tsx:33`): partly.
- A page whose folder is gone comes back at its old path, and nothing says so first: new.
- Undo after Bring back: new (`DeletedPages.tsx:117-129`).
- Undo after Go back: exists (`packages/app-ui/src/history/HistoryDialog.tsx:145-161`).
- Going back saves the current text first: exists (`packages/app-ui/src/editor/page-session.ts:365-380`).
- "You, before Undo": partly. Later edits are saved as "You" (`crates/thoth-host/src/history/store.rs:15-23`).
- Each Private Space has its own list: exists (`crates/thoth-host/src/history/mod.rs:1-3`).
- A workspace saying its history lives on the server: new in Settings; workspace pages already have a History dialog
  (`packages/app-ui/src/history/workspace-source.ts`).

**Poka Yoke** (DECISIONS.md, "Deleted pages and Versions")

- Nothing is overwritten. A taken name comes back as "Name (restored)". A page whose folder is gone comes back at the
  top, and the screen says where before the click.
- Every Bring back and Go back has Undo. Undo keeps later edits as a "You, before Undo" version.
- Going back saves the current text as a version first.
- Focus: after Bring back, focus goes to the toast's Undo; after Undo, back to the list row.
- Each Private Space has its own list. A workspace says its history lives on the server.

### 6.4 Import

**Changes**: five steps, Source, Scan, Where, Import, Done, shown as a step line. Two sources: "Notion export" and
"Obsidian vault or Markdown folder" ("A vault, a Bear export, or any folder of .md files"), with a "From Bear?" hint.
The scan says what won't come in, what comes in differently and what is good to know, each with what Thoth does
about it. Where: a new folder or a new Private Space, with the final name shown before Import.

**Today**

- Eight screens, "Step x of 8": source, instructions, pick, preview, destination, options, run, report
  (`apps/desktop/src/features/import/ImportWizard.tsx:18-19`, `:119`): partly.
- Sources "Notion" and "Obsidian", no Bear hint (`apps/desktop/src/features/import/steps/ChooseSource.tsx:33-37`):
  partly.
- The destination is a free-text folder, and Options offer "Keep both" or "Skip" per file, so an import can merge
  into an existing folder (`steps/Destination.tsx`, `steps/Options.tsx`, `apps/desktop/src/features/import/model.ts:13-23`):
  new rule.
- A taken folder name becomes "<name> 2" (`packages/importer-core/src/folder-name.ts:61`): partly.
- Stop keeps what was imported, with Resume (`en.ts:1412`, `steps/Report.tsx:67`): exists.
- Remove what was imported, one Undo for the whole import, and a guard on leaving mid-import: new. The Close button
  is only hidden while running (`ImportWizard.tsx:125`).
- Repeated input: partly; buttons disable while busy, with no 500 ms guard.
- App fix 1: hidden `.md` files are imported today. Only `.obsidian`, `.thoth`, `.git` and OS noise are skipped
  (`packages/importer-obsidian/src/provider.ts:10`, `packages/importer-core/src/pipeline.ts:36`,
  `packages/importer-core/src/source.ts:83-87`).
- App fix 2: a plain folder goes through the Obsidian importer, so its pages get `system: "obsidian"` in the hidden
  header (`packages/domain/src/entities.ts:17`, `:83`, `packages/importer-core/src/pipeline.ts:501-502`).

**Poka Yoke** (DECISIONS.md, "Import")

- Five steps: Source, Scan, Where, Import, Done.
- Always a new folder or space, never a merge: "Recipes (2)". The final name shows before Import.
- Stop keeps what was imported. "Remove what was imported" asks first. A partial Done keeps "Import the other N".
- One Undo covers the whole import, even after a resume, and keeps pages the user edited since.
- Leaving mid-import asks first.
- Repeated input never acts twice: a double-click, a slow second click, or a second Enter within 500 ms on the button
  focus just jumped to.

### 6.5 Not mocked: Templates picker, first run, the tour

These are Level 2 but have no mock-up. The rule was "each is mocked first". Owner decision O1.

- Templates picker: exists (`packages/app-ui/src/templates/TemplatePicker.tsx`,
  `apps/desktop/src/features/templates/TemplateRow.tsx`).
- First run: exists (`apps/desktop/src/features/onboarding/Onboarding.tsx`, `Intro.tsx`, `welcome.ts`).
- Tour: exists, seven steps anchored to CSS selectors such as `.side-actions`, `.search-trigger`, `.tabstrip .tablist`
  and `.ws-home` (`apps/desktop/src/features/tour/steps.ts:20-29`). The Level 1 work removes or renames several of
  them, so the tour must be re-pointed whatever the owner decides.

## 7. Level 3: theme and polish only

All exist today. They get the tokens, the 32 px controls, press feedback, the cursor rule, raised-chip selection and
Cancel-first focus on risky dialogs. No layout changes.

- Modules, with the OCR card and the new Meaning search card (`apps/desktop/src/features/modules/ModulesSettings.tsx`,
  `MeaningCard.tsx`).
- Backup (`apps/desktop/src/features/backup/BackupSettings.tsx`).
- Updates (`apps/desktop/src/features/updates/UpdateSettings.tsx`, `UpdateNotice.tsx`, `InstallPanel.tsx`).
- Feedback (`apps/desktop/src/features/feedback/Feedback.tsx`).
- Transfer (`apps/desktop/src/features/transfer/TransferDialog.tsx`, `packages/app-ui/src/transfer/`).
- Favorites (`apps/desktop/src/features/favorites/`, `packages/app-ui/src/favorites/`).
- The opened-file window (`apps/desktop/src/features/opened/FileWindow.tsx`).
- Small dialogs (`packages/app-ui/src/order/*Dialog.tsx`, `packages/app-ui/src/ui/Modal.tsx`). DeleteDialog already
  focuses Cancel (`packages/app-ui/src/order/DeleteDialog.tsx:51`).

### The editors (Blocks and Plain)

Every feature stays. They get the new body size and line height, the 40/600 title with tighter tracking, H2 spacing
(32 px above, 8 below), 20 px to-do boxes whose tick pops on the spring, blockquotes as a soft panel, and the Moon caret
(already `caret-color: var(--thoth-accent)`, `packages/app-ui/src/editor.css:3`). Plain keeps its sans font (part 2,
row 6).

## 8. What stays the same

- Papyrus Black, the Moon Ibis mark, the hooded ibis mascot and its states, the app icon.
- Every feature of every screen, and every keyboard shortcut except the one in owner decision O7.
- The Board's features, the editors' features, split view, pinned tabs, favourites.
- Native windows on every OS, the macOS sidebar material, and opaque grounds on Windows and Linux.
- Reduced motion, reduced transparency, more contrast and forced colours behave as today.
- The contrast floor: every text pair at 4.5:1, checked by `packages/app-ui/test/contrast.test.ts`.
- Tooltip timings, toast timings, the 28 px icon button target.
- Storage: files, `.thoth/`, the host's databases. Nothing in the mock-up changes a file format, except the import
  header fix in part 6.4 and the history label in part 6.3.

## 9. More than a new look

### 9.1 Needs host, importer or data work

| Item | Where | Size of the change |
|---|---|---|
| Overlay title bar on macOS, with drag regions | `apps/desktop/src-tauri/tauri.macos.conf.json`, the top bar | Config and markup. No Rust. |
| Inter with optical sizes | `apps/desktop/src/fonts/` | New font files (OFL, same licence). |
| Blink art | `apps/desktop/src/features/mascot/art/` | New art in three versions. |
| "You, before Undo" version | `crates/thoth-host/src/history/store.rs:15-23` | A new writer kind in Rust, or a label kept by the window. Plan task 18 picks the smaller one. |
| Hidden `.md` files skipped | `packages/importer-core/src/source.ts`, `packages/importer-obsidian/src/provider.ts` | Small TypeScript fix. |
| Plain folders tagged as a folder, not Obsidian | `packages/domain/src/entities.ts:17`, `:83`, `packages/importer-core/src/pipeline.ts:501` | A new enum value. The generated schemas change (`pnpm schemas:check`). Old import manifests must still resume. |
| Import always into a new folder, "Name (2)" | `packages/importer-core/src/folder-name.ts`, the wizard | TypeScript. |
| One Undo for a whole import, and Remove what was imported | `packages/importer-core` (the job's written paths plus a hash, so edited pages are kept) | TypeScript, medium. |
| Per-workspace tabs, and a workspace swapping the whole sidebar | `apps/desktop/src/app/tabs-store.ts`, `VaultHost.tsx`, `Shell.tsx`, `SpaceSwitcher.tsx` | Window code only, but a large session change. |
| Undo for agent and app answers, by text | `apps/desktop/src/features/connected-apps/apply.ts`, `agents/service.ts` | TypeScript on existing writes. |

### 9.2 Looks like a new feature

The owner said "not more features". These are in the mock-up or DECISIONS.md but add behaviour. Each is listed in the
owner decisions below, with what the plan does by default.

- Approved as rules in DECISIONS.md, but new code: Undo after every answer; Undo for Bring back; one Undo for a whole
  import and "Remove what was imported"; per-workspace tabs; the 3-way switch; type-to-find and Connect in the
  switcher; the bottom card with Later and paging; the Assistant's footer home, flight, blink and doze; the sky line,
  moon phase and filling moon.
- Only in the mock-up (not in DECISIONS.md): Undo under the bell; "Play a sound"; "Install updates when you quit";
  "Doze when quiet"; a Daily note on/off switch.

## 10. Owner decisions

The plan does not decide these. On 2026-12-09 the owner took the default for O1, O2, O4, O5 and O7, and answered O3 (ADR-0063).

- **O1. The Templates picker, first run and the tour were never mocked.** Option A: mock all three first (about 2 days
  of mock-up work), then build them as a 0.15.x or 0.16.0 task. Option B: a theme-only pass in 0.15.0 (they pick up
  the tokens, controls and cursor rule; the tour is re-pointed to the new frame) and a real redesign later. Default:
  B, because the tour breaks anyway and must be fixed in 0.15.0.
- **O2. Total size and a split.** About 75 build days across 25 build tasks (plan, "Size and split"). Option A: all of it in
  0.15.0. Option B: 0.15.0 is the new frame, all of Level 1, the Board look, Level 3 and the editors; 0.16.0 is the
  Level 2 layouts with their Poka Yoke rules (Settings, the Board rules, History, the Import wizard) and per-workspace
  tabs. Default: B.
- **O3. Mock-up-only Settings rows** ("Play a sound", "Install updates when you quit", "Doze when quiet", the Daily
  note switch). Default: not built. "Doze when quiet" needs no row if the 20 s doze is simply how it works.
  **Answered 2026-12-09:** Doze when quiet (after 30 s), Play a sound and the Daily note switch are built in 0.15.0;
  Install updates when you quit is 0.16.0.
- **O4. Undo under the bell.** Default: not built; Undo stays on the toast for 8 s.
- **O5. Per-workspace tabs and a workspace swapping the whole sidebar** (DECISIONS.md, "Space switcher"). It is a
  behaviour change with a large session cost. Default: built, in 0.16.0 if O2 is B.
- **O6. Fixes that could ship early as 0.14.x.** Some rules fix bugs in today's app: a note drag placing the note on
  pointercancel, held arrows making many undo steps, no undo cap, link Undo only while the line is last, Remove server
  focusing Close, Sign out not asking, hidden `.md` files imported, plain folders tagged as Obsidian. DECISIONS.md says
  fixes outside the new design ship as 0.14.x. Done: all eight shipped in 0.14.3 (PR #105).
- **O7. The Browse Private Spaces shortcut**: ⌘⇧H (DECISIONS.md) or Alt+Shift+H (today). Default: keep Alt+Shift+H.

## 11. How it is tested

- **Vitest and Testing Library (jsdom)**, next to each feature, as today: `apps/desktop/test/*.test.tsx` (with
  `openApp` from `apps/desktop/test/support/render.tsx`) and `packages/app-ui/test/*.test.ts(x)`.
- **Tokens**: `packages/app-ui/test/contrast.test.ts` gets every new pair (13 px chrome text on the sidebar with grain,
  the raised chip, the card, the paper toast) in light, night and system dark. `packages/app-ui/test/motion.test.ts`
  checks the new motion tokens and that reduced motion zeroes them.
- **Playwright e2e** (`tests/e2e/`, Chromium through the bridge to the real Rust host) for flows that cross screens:
  an approval from card to page to Undo; a space switch swapping tree, tabs and page; Board drag, link, undo; Settings
  risky actions; Import from Source to Undo; Deleted pages to Bring back to Undo. Axe checks in both themes, as
  `tests/e2e/sidebar-ui.e2e.ts:317` does.
- **Widths**: 1280, 1024, 860, 600 and 400 px, and 200% zoom.
- **WebKit**: e2e runs Chromium only (`tests/e2e/playwright.config.ts:15`). The plan adds a small WebKit smoke project
  for the frame and motion, and a manual check on macOS (WKWebView), Windows (WebView2) and Linux (WebKitGTK).
- **Thai**: part 3.8.

## 12. Risks

- **Board drag and links.** The cancelled-drag, link-target and undo-by-text rules touch the most delicate code.
  `tests/e2e/board.e2e.ts` and `apps/desktop/test/board-tab.test.tsx` must pass before and after.
- **Editor focus.** The card, the Ask box and page fades must never take focus from the editor or move its caret.
- **Tab drag versus the window drag region** on macOS.
- **Thai at 13 px** (part 3.8).
- **WebKitGTK on Linux** is older than Safari: `linear()` springs are already behind `@supports`; `:has()`, `inert`,
  `color-mix()` and `font-optical-sizing` need a check there.
- **The tour** points at selectors the frame removes.
- **Many e2e tests assert today's layout** (tab width, footer buttons, the house button). They change with the PR that
  changes the layout, never in a separate PR.
