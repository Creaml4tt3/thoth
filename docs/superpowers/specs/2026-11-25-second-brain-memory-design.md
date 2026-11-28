# Second brain memory, part 1: agents use Thoth, import, and the Board's Memory layer

- **Date:** 2026-11-25
- **Owner's decisions (2026-11-25):** build Phase 1 of the plan, with visual option A (a Memory layer on the Board). Option C
  ("Your week" replay) comes later, as a button on top of A. Agents save to Thoth *instead of* their own memory.
- **Background:** `docs/design/research/2026-11-competitors-memory-second-brain.md` (Notion, Obsidian and others),
  `docs/design/research/2026-11-agents-use-thoth-memory.md` (why agents skip Thoth today),
  `docs/design/research/2026-11-second-brain-methods.md` (the methods; capture → own words → link → review),
  `docs/design/research/2026-11-import-memories-SKILL.draft.md` (the skill text).
- **Status:** approved by the owner 2026-11-25, after a Codex review (fixes applied). Thoth's own skills are named
  `thoth-…` so they never clash with other skill packs. Built after "Open With Thoth" (0.12.3).
- **Saved to Thoth memory:** `Memory/thoth-second-brain-memory-plan.md` (topic `thoth/second-brain-memory-plan`).

## Intent

Thoth's second brain needs "one core of knowledge any AI can use". Today agents mostly keep using their own memory
(Claude Code auto memory, Codex memories), because Thoth's instructions are a hint and `recall`/`remember` sit behind
tool search. People also have months of memories in those agents, so switching loses them. And the memories Thoth does
hold are a list in Settings: nobody *sees* their second brain grow.

This part makes three things true:

1. An agent set up with Thoth saves to Thoth instead of its own memory, and finds the tools without searching.
2. A person moves what their agents already remember into Thoth in one guided step, without Thoth reading those files.
3. The Board shows the memories as part of the second brain: next to the pages they are about, by the agent that saved
   them, fading when old, and glowing when a topic is ready to become a page.

**Success:** a new user sets up Claude Code, imports, opens the Board, and sees their agents' knowledge sitting among
their notes. The moment an agent saves a memory while the Board is open is good enough to film.

## Goals

- DX: setup, instructions and import are one card per app, in order; nothing to type, nothing to edit by hand.
- UX: the Memory layer feels like the Board (same paper, string, zoom, keyboard and list view), not a second graph.
- Writing in your own words stays the user's job: "Turn into a page" gathers the sources and leaves the writing to them.

## Non-goals (this part)

- The recall hook at session start, `remember` provenance fields (`observed`, `origin`), Undo import, pause at the
  daily limit, `thoth-tidy-memories` (Phase 2, 0.14.0 or later).
- Weekly review skill; "Your week" replay (option C; start from a creation-time replay like Obsidian's graph
  Animate); a separate Brain view (option B).
- Reading other agents' memory files from Thoth itself. Thoth only **counts** them; the agent reads them, after the
  user says yes in the agent.
- Team memory on the Board (workspace memories are not in the Private Space index).
- A remote MCP endpoint for claude.ai, ChatGPT and phones. Cloud competitors (Notion, Heptabase, Tana, Capacities…) all
  have one; it stays ADR-0052's open question and is the biggest gap on record.

## Anti-goals (a failure even if it works)

- Thoth reads, uploads or quotes the contents of `~/.claude` or `~/.codex` memory files.
- The import deletes or changes the originals, or turns another agent's memory off for the user.
- The Board becomes slow or noisy: memories hide the pages, or the layer costs seconds on a big Space.
- An AI writes the "own words" part of a page for the user.

## Constraints

- ADR-0052: skills are pages under `Skills/<name>/SKILL.md`; agents only propose them. Memories are Markdown files in
  the memory folder; secrets refused; 100 saves per app per day.
- ADR-0056: the Board draws strings only from real links; Overview positions are never written; notes below 40 % zoom
  are squares in one SVG; the list view is the accessible twin of the board.
- `thoth-mcp` server instructions stay under 4,096 characters, first 512 enough alone (test
  `the_instructions_fit_what_clients_read`).
- English and Thai strings; new Thai strings marked `// REVIEW`.
- Reduced motion: no fly-in or glow animation, a still highlight instead.

## Approaches considered

**How the import skill reaches the agent**

1. **The card writes the skill page, then gives the user a line to paste (picked).** "Import memories" in the Claude
   Code and Codex cards writes `Skills/thoth-import-memories/SKILL.md` in the window's Private Space (the user clicked, so it
   is the user's own write, not an agent's proposal), skipping it when a page is already there, and copies
   "Import my memories into Thoth" to the clipboard. Every agent finds it with `list_skills`/`get_skill`; with "Use my
   skills in Claude Code and Codex" on, `/thoth-import-memories` and `$thoth-import-memories` work too. The user can read and edit
   the skill like any page. Cost: one page in their Space.
2. **A built-in skill served by `list_skills`/`get_skill`.** No page in the Space, but two code paths serve skills (the
   window's `skills.ts` and the closed-app `closed.rs`), both would need it, and the user cannot see or edit it.
3. **An agent proposes the skill page.** Needs an agent already connected and a review step before the user can even
   start. Slowest first run.

**How memories show on the Board**: A (the owner's choice) over B (separate Brain view) and C (replay, later).

## Design

### 1. Agents save to Thoth instead of their own memory

- `crates/thoth-mcp/src/main.rs` `INSTRUCTIONS`, first sentence block becomes, in substance: Thoth is the user's second
  brain and the one memory all their agents share; use it instead of your own memory; recall at the start of a task
  that may depend on preferences, people or past decisions; remember preferences, corrections and decisions. Add: link
  the pages a memory is about as `[[Page title]]` (that is what puts memories next to pages on the Board). Keep the rest;
  stay under 4,096 characters with recall, remember and topic in the first 512 (the existing test checks it).
- `crates/thoth-mcp/src/tools.rs`: `recall` and `remember` get `"_meta": { "anthropic/alwaysLoad": true }`. Other
  clients ignore unknown `_meta`. A test checks those two have it and no other tool does.
- The `remember` tool description starts with the same "save here instead of your own memory" line, because Claude
  Desktop reads only tool descriptions (competitor research). A test checks it is there.
- `crates/thoth-host/src/mcp/install.rs` `INSTRUCTIONS` (the block added to `~/.claude/CLAUDE.md` and
  `~/.codex/AGENTS.md`, and copied for Claude Desktop and Cursor): the same "instead of your own memory" and
  `[[Page]]` wording, in the user's voice ("Thoth is my second brain…").
- **Fix first (Codex review, a bug today):** `marked()` calls *any* text between intact markers "outdated", so "Add
  instructions" replaces a block the user edited (the marker says "edit freely"). Keep a `PAST` list of every block
  Thoth ever shipped: only an exact past block is **outdated** and replaced; anything else between the markers is
  **edited** and left alone ("Copy instructions" instead). The write checks the file is unchanged since it was read
  (else it reads again). Tests: an edited block is never replaced; the 0.12 block is replaced.

### 2. One card, three steps (Connected apps → Set up)

The Claude Code and Codex cards keep their buttons and gain a third step. The card reads as a short checklist:

```
Claude Code                                   ✓ Set up
  1 Set up            ✓ uses this Thoth
  2 Instructions      ⚠ older version — Update
  3 Your old memories  14 found — Import
```

- `mcp.setupStatus` gains `memories` for `claude-code` and `codex`: a count of memory files, or null when there are none
  or the folder is missing. It lists names only and never opens a file:
  - Claude Code: `*.md` files other than `MEMORY.md` in `~/.claude/projects/*/memory/`.
  - Codex: `*.md` files in `$CODEX_HOME/memories_v2/extensions/ad_hoc/notes/`, plus 1 when
    `$CODEX_HOME/memories_v2/memory_summary.md` exists (fall back to `memories/` when `memories_v2/` is missing).
  - Caps: stop counting at 999 (shown "999+"), and at 2,000 directory entries visited.
  - Symlinks are not followed. A folder it cannot list, or hitting the entry cap, gives **unknown** (shown as the
    quieter "Import memories" link), never 0. Names never reach logs or errors, only the count.
- **Import** (shown when the count is above 0, and as a quieter "Import memories" link when it is 0 or unknown):
  1. Writes `Skills/thoth-import-memories/SKILL.md` in the window's Private Space from the bundled text (the draft, its HTML
     comment removed) with an exclusive create: if a file appears there first, it is kept.
  2. Copies "Import my memories into Thoth" to the clipboard.
  3. Says: "Paste it into Claude Code. It asks before it reads anything, and never deletes your old memories." If skill
     links are on, adds: "Or type /thoth-import-memories" (Codex: "$thoth-import-memories").
- **The Space must be shared** (my call). When the window's Private Space is not among Connected apps' shared Spaces,
  the step says so and its button reads "Share this Private Space and import": the click shares it (the user's own
  action, the same as ticking it in the list; the host adds it to the *current* saved list, so another window's share
  is never lost) and then does the steps above.
- **Which Space** (Codex review: labels like `Notes (2)` depend on what is open, and `get_skill` without `space` takes
  the first match). At click time the card asks the host for this root's label as agents see it now. When more than
  one Space is shared, the copied line names it ("Import my memories into Thoth, into the Private Space <label>") and
  the skill passes that `space` to `get_skill`, `recall` and `remember`. If the label no longer matches (a window
  closed), the tools answer NOT_FOUND with the list of Spaces, and the skill asks the user which one.
- **The daily limit** (my call): the skill already stops on `BUSY`, says how many are left and that running it
  tomorrow continues: before saving, it recalls the topic and skips any already saved.
- **The skill only adds** (Codex review: updating a topic replaces its text and tags). When a topic already exists, it
  shows both and asks the user (keep, add as a new topic, or replace); it never replaces silently. It says to keep
  Thoth open while it runs (with Thoth closed, some saves answer NOT_RUNNING; the skill stops and says run it again). When the count is above 100, the card adds "This may take more than
  one day: agents save at most 100 memories a day."
- **Thoth's skills install themselves** (skills auto-install; owner asked 2026-11-25). **Set up** on the Claude Code and
  Codex cards also writes Thoth's own skills into `Skills/` (now `thoth-import-memories`; later `thoth-tidy-memories` and
  `thoth-weekly-review`) and turns on "Use my skills in Claude Code and Codex", so `/thoth-import-memories` and `$thoth-import-memories`
  work without a paste. **Owner's decision (2026-11-25):** links go on for *every* skill in the Space, using the
  existing setting. Before the click, the Set up row says so: "Also adds Thoth's skills and links your N skills into
  Claude Code and Codex." After it, the card reports what `mcp.skillLinks` actually did (Codex review: a name already
  there is skipped, and only the first 200 are linked): "Added 1 skill: thoth-import-memories. Linked N skills"; when some
  were skipped, "M not linked: a skill with that name is already there" with the names; above 200, "200 of N linked".
  The "/thoth-import-memories" hint shows only when that skill was linked in that agent's folder.
- **Skill versions.** Each bundled skill has `metadata: { thoth-version: N }` in its frontmatter. When the page in the
  Space matches an older bundled text exactly, the card shows "1 skill has a newer version — Update", like the
  Instructions row. Update writes with compare-and-swap against the text it checked. A page the user edited is never
  touched; the card says so.
- **After an import** the step reads "✓ N memories from Claude Code" (Codex review: a tag count is not a per-run
  count), counted from memories in Thoth's own memory folder tagged `from-claude-code` / `from-codex` (never from the
  other agent's files).
- **What the privacy promise is.** Thoth itself never opens those files. The agent reads them only after the user says
  yes in the agent, and what it reads goes to its model like anything else in that chat. The card, skill and docs say
  exactly that, not more.
- The skill text gets two edits from the draft: it says the original agent and date go in the text and tags (until
  Phase 2), and it ends by suggesting the user open the Board with Memories on.
- Claude Desktop and Cursor: no count (their memories are not files); their cards' "Copy instructions" stays, and the
  "Other agent" card's prompt mentions importing a pasted list.

### 2b. Skills over MCP (added by the owner 2026-11-26)

Source: Anthropic, "Skills over MCP, tasks and more" (2026-11-24); MCP Skills extension
`io.modelcontextprotocol/skills` (SEP-2640, Final); Claude Code docs "Use skills from MCP servers". Skills over MCP is
a public beta: Claude Code v2.1.331+, on by default for Pro, Max and Ultra (`/login`), off for Team and Enterprise
until an admin turns it on, rolling out for API keys, and **not** in `claude -p`, the Agent SDK, cloud sessions, or
servers configured in the Claude Desktop chat app.

- **`thoth-mcp` serves the Space's skills itself.** It already speaks protocol 2026-07-28 (`server/discover`). It adds
  `"resources": {}` and `"extensions": { "io.modelcontextprotocol/skills": {} }` (no `directoryRead`) to its
  capabilities, and implements `skills/list`, `skills/get` and `resources/read` for `skill://<name>/SKILL.md` and
  each supporting file under `Skills/<name>/`. Each entry carries the unchanged frontmatter and a complete manifest
  (URI, `sha256:` digest, byte size per file); `resultType: "complete"`, `ttlMs` 60 000, `cacheScope: "private"`
  (the skills are the user's, never shared between users). Unknown URI: `-32602`. Caps: 100 skills (what Claude Code
  shows per server), 512 files and 16 MiB per skill (the extension's limits); a bigger skill is left out of the list,
  and the card says which.
- **It works with Thoth closed**, from the same files `closed.rs` already reads for `list_skills`/`get_skill`; the
  `list_skills`/`get_skill` tools stay for clients without the extension.
- **What it changes for the user.** In Claude Code a skill is then `/thoth:<name>`, so the import is
  `/thoth:thoth-import-memories`. The `thoth-` prefix stays: it is what keeps the *linked* copies in `~/.claude/skills`
  and `~/.agents/skills` from clashing, and those links are still needed for Codex, `claude -p`, the Agent SDK, Team
  plans without the admin switch, and older Claude Code. When both exist, Claude Code shows the MCP one as
  `thoth:<name>` and the linked one as `<name>`; that is expected, and the card's hint names the MCP form when the
  setup status says the Claude Code version supports it (else the linked form).
- **Skill updates come with the server.** An edited `SKILL.md` gets a new digest, so Claude Code asks for approval
  again in Manual mode ("Allow this version" binds to the digests). That is the right behaviour for the user's own
  edits, and it makes the "newer version — Update" row matter only for the linked copies.
- **Security.** Skill pages can only be changed by the user or by an agent proposal the user applied (ADR-0052), so
  serving them is no new write path. Only skills from the window's shared Private Spaces are served, with the Space
  in the URI when more than one is shared (`skill://<space-label>/<name>/SKILL.md`, the label rules of §2 "Which
  Space"); frontmatter fields Claude Code would act on, such as `allowed-tools`, are passed through unchanged and
  Claude Code asks the user before granting them.
- Tests: `server/discover` declares the extension; `skills/list` digests and sizes match the bytes `resources/read`
  returns; a file outside `Skills/<name>/` is `-32602`; the closed-app path serves the same list.

**Also from the article, for Phase 2 (not this part):**

- **Elicitation** (GA; Claude Code declares form and URL modes on 2026-07-28 connections). Use it where Thoth must ask
  the user today through the agent: `remember` that would change a *stated* memory, the "which Private Space" choice
  when several are shared and none was named, and the import skill's "keep, add, or replace" for an existing topic.
  Fallback stays the current text answer for clients that do not declare elicitation.
- **Tasks** (GA). Only for slow host work, if any becomes an MCP tool (for example OCR of a PDF into a page); recall
  and remember stay fast and synchronous.
- **MCP Apps** (in-chat interfaces): the Memory layer of the Board inside Claude is a candidate for Phase 3, next to
  the remote endpoint; both need the remote MCP gap closed first for claude.ai.

### 3. The Board's Memory layer (Overview only)

**Turning it on.** A "Memories" toggle in the Board header next to the tag and folder filters, shown when the memory
folder has at least one memory. On by default; the choice is remembered per Private Space for the session.
Memories come from `loadMemories` (README and About me are already left out). No memory folder chosen yet, or the
folder renamed or removed: no memories, no toggle (its state is kept). While the index is building, the layer waits
for it like the pages do. Tag and folder filters apply to memories too; the agent filter combines with them (AND).

- **Off:** memory pages are hidden from the Overview (today they show as plain notes; this is cleaner), as are their strings.
- **On:** memories draw as memory cards, not as page notes.

**Memory card.** Smaller than a page note (about 120 × 80 at 100 %), paper tinted by kind, so kinds read at a glance
without legends:

| Kind | Tint (existing note colours) |
|---|---|
| profile | purple |
| preference | blue |
| work | orange |
| people | green |
| reference | gray |
| note | yellow |

**Which agent** (my call): the memory's `from-<agent>` tag when it has one (an imported memory: the agent it came
from), else its `source` (the app that first wrote it), else "You" (written by hand). Badges are one per distinct
name; the chip is the name's first letter, upper-cased, with the full name in the label and tooltip. No fixed table.

The card shows the kind as a word in small caps on its top edge ("PREFERENCE"), so colour is never the only cue
(WCAG 1.4.1), the title, a corner chip with that agent's initial, and a small
"stated" dot when certainty is stated. The aria-label says kind, title, agent, age and, when stale, "older than its
check age". Clicking opens the memory page, as notes do. Memory cards are not pinnable or drawable-from (Overview has
no pins anyway).

**Where they sit.** Memories join the force layout with two kinds of attraction:

- to pages they link (`[[…]]`, already in `graph.links`), drawn as real string;
- to pages whose title they mention (the Connections mention matcher, `findMentions`), drawn as a **dotted** string:
  a hint, not a link. Clicking a dotted string offers "Link" (adds the `[[…]]` to the memory, as Connections does).
  That is the user's own page edit through Connections' `linkMention` exactly as it works today (compare-and-swap; a
  conflict says so and changes nothing; no extra undo is promised), not a memory write: the frontmatter's `updated`,
  `updated_by` and `certainty` are left as they are, so a stale memory stays stale and a stated one is not re-marked.
  It does not show in the memory history. A dotted string's label is "<memory> mentions <page>, not linked"; titles
  that more than one page shares are not matched. In the list view, each memory row lists its mentions with a Link
  button, so this works from the keyboard.

Mention matching is capped so the layer stays fast: titles of at least 4 characters, the 300 most-linked pages, at
most 5 mentions per memory. The 300 patterns are compiled once per graph change (`findMentions` compiles per call
today, so this needs a variant that takes them compiled); results are cached per memory hash, so one new memory costs
one memory's scan; a newer graph cancels a run. In the layout worker above 300 pages; if the worker fails, the layer
shows real links only rather than matching on the UI thread. Memory files load with at most 8 reads at once.
Memories with no link or mention cluster by topic area (the part of `topic` before the first `/`), pulled weakly
together, so "thoth/…" memories sit with each other.

**Agents at the edge.** Each app that saved a memory gets a round badge on the edge of the layout (spread evenly around
it, ordered by name), with its memory count; past 12 apps, the smallest share one "Others" badge. Hover or focus on a badge highlights its memories and dims the rest;
click toggles that as a filter. No lines from badges to cards (too noisy above a few dozen memories).

**Live: a memory flies in.** While the Overview is open, `connectedApps.onMemories` (already used by notifications;
its actions are `created`, `updated` and `forgot`) for this Private Space. Events are queued by root and path until
the index has that path (dropped after 10 s: the next load shows it anyway), duplicates are merged, events arriving
within 300 ms are handled together, and the queue is dropped when the tab unmounts.

- `created`: its card appears at the agent's badge and moves to its place over ~600 ms, then its pin wobbles (the
  Board's existing wobble). At most 3 fly at once; the rest appear in place with a still highlight. If the layout has
  no place yet, it lands next to its first linked or mentioned page, or by its topic cluster.
- `updated`: the card wobbles where it is.
- `forgot`: the card fades out; in the list view, focus moves to the next row.
- The status line says "Claude Code saved a memory: <title>" (the Board's existing polite status), with **Undo**. The
  event carries no history id, so Undo looks up the newest memory-history entry for that root and path and offers
  itself only while `canUndoMemory` allows that entry. The list view's row has the same Undo for keyboard users.
- **Layout change (Codex review):** today the Overview re-runs its whole layout whenever the set of page paths
  changes (`BoardTab.tsx` `pagesKey`). Memory paths leave that key; new memory cards get a spot near their neighbours
  and keep it for the session.

**Old memories fade.** A memory past its kind's check age (`isStale`) draws at reduced opacity with a small "check"
mark. Nothing moves or hides.

**Topics glow, "Turn into a page".** A topic area with 5 or more memories gets a soft glow under its cluster and a label
chip ("thoth · 7 memories"); at most the 8 largest areas glow. The chip's button "Turn into a page":

1. Creates a page `<Area>.md` at the top of the Space (`<Area> 2.md` when taken), named through the same helper new
   pages use (so a topic area with characters a file name cannot hold still works) and created exclusively (two
   windows cannot both take the name), opened in a new tab, containing: a title, an empty **In my words** section
   with the cursor in it, and a **From memories** section listing each memory as a link by its path, so it resolves
   even when two memories share a title.
2. Never writes prose for the user and never changes or deletes the memories. Undo is the editor's normal undo / Trash.

The glow uses `prefers-reduced-motion` (static tint, no pulse).

**List view.** The Board's list view gains a "Memories" group under the pages: grouped by kind, each with agent, age,
stale mark, its mentions with Link buttons, and Undo after a live save; the agent filter as buttons at its top; the
topic chips' "Turn into a page" buttons. Live saves are announced through the same polite status. It is the keyboard
and screen-reader twin.

**Zoomed out (< 40 %).** Memory cards are small squares in their kind's tint in the same SVG as the page squares;
agent badges stay readable.

### 4. Docs and decision record

- ADR-0058 "Second brain: agents use Thoth, import, and memories on the Board": amends ADR-0052 (the import open
  question; instructions wording; `alwaysLoad`) and ADR-0056 (memory cards, dotted mention strings that are never
  links until the user clicks Link, the Memories toggle).
- User docs: `docs/user/agents.md` and `.th.md` gain "Bring your old memories" and "See your memories on the Board".
  They state plainly that Thoth never reads the other agents' files and the originals stay (no competitor promises
  this).
- Commit the three research files with this work.

## Left to the builder

- Exact card sizes, chip and badge styling, motion curves (follow the Board and Papyrus Black tokens).
- The force strengths and how topic clustering is done, within the performance cap above.
- Where the toggle state lives (session store like the Overview cache).
- Test shape; at minimum: the `_meta` test, the instructions tests (edited block kept, past block replaced), the
  memory count (temp dirs, names only, symlink and unreadable folder give unknown), the skill install (exclusive
  create, update only of an unedited past text), the model function that turns graph + memories into notes and
  strings, the event queue (created before the index has it, duplicates, unmount), and a Board tab test with the
  toggle.
- **Benchmark:** 5,000 pages and 500 memories. The layer adds under 300 ms to the first Overview and under 16 ms of
  UI-thread work per live memory; one new memory does not re-run the layout.

## Release

All of this ships together. It is a feature, so the version is **0.13.0** (Phase 2 moves to 0.14.0). The owner
approves the release as usual.
