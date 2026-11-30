# How competitors do agent memory and the second brain

Research note, 2026-11-25. Question: how do Notion, Obsidian and the other note and memory products handle seven
things: agent memory, connecting outside agents, importing, skills, visual views, second-brain methods, and trust?
The goal is to check the plan in `docs/superpowers/specs/2026-11-25-second-brain-memory-design.md` against them.
This note leaves out what `2026-11-agents-use-thoth-memory.md` and `2026-11-second-brain-methods.md` already cover
(the memory internals of Claude Code, Codex and ChatGPT, and the human methods).

**Labels.** Every claim links its source. "(search only)" means I saw the claim in a search result's summary of that
official page and did not open the page myself. "(my reasoning)" marks my own judgement. "(secondary)" marks a source
that is not first-party.

## Summary

1. The market moved in the last two months. Notion launched "memory sync" for outside agents on 2026-10-19. Heptabase,
   Capacities, Tana, Reflect, Mem and Logseq all ship an MCP server. Almost all of these are remote, with OAuth.
2. **Notion is the direct rival.** It has a private Memories database with an About page, Skills over MCP, and a
   setup prompt that has the agent offer to import what it already remembers. That is the same idea as Thoth's
   import, with nearly the same conflict order. But Notion is cloud only, the user pastes custom instructions by
   hand, and nothing is drawn on a canvas.
3. **Obsidian ships no AI in the app.** It ships open formats, a CLI and an official `obsidian-skills` repo (53.6k
   stars). Memory and MCP come from plugins: Copilot (3.86M downloads), Claudian (2.80M), Smart Connections (1.28M) and
   Local REST API with MCP (0.87M).
4. **Thoth is ahead** on three things. No one I found places agent memories among the user's own notes on a board,
   with an agent badge and a stale fade. No one else offers typed memories with stated/inferred, check ages and a
   30-day Undo, kept as local files. And Thoth's installer writes the instructions, where Notion makes the user paste them.
5. **Thoth is behind** on reach and polish. It has no remote MCP for claude.ai, ChatGPT or phones. It has no
   plugin-marketplace install, which Obsidian, Heptabase and Mem0 offer. It has no in-chat views, such as Heptabase's
   whiteboard or Supermemory's memory graph and save form.
6. **Warnings from the market:** Mem shuts down on 2027-01-15. Mem0 shut down OpenMemory, its local memory dashboard.
   AI plugins for Obsidian have overwritten users' notes. Plain local files, reviewed proposals and Undo are worth
   saying out loud.
7. The design needs five small edits and two notes for later. See "Changes this suggests to the 2026-11-25 design".

## Comparison

| Area | Notion | Obsidian (core + top plugins) | Heptabase | Basic Memory | Supermemory | Thoth (planned) |
|---|---|---|---|---|---|---|
| 1 Memory | Private Memories DB + About page; on by default for Notion Agent | None in core; Copilot's saved memories (Quick Chat only); Claudian project memory file | No AI memory; Space Instructions | Markdown notes with observations and typed relations | Auto-extracted profile; newer facts replace older ones | Six typed kinds, stated/inferred, check ages, About me |
| 2 Connect agents | Remote MCP, OAuth; gallery and setup prompt | Local REST API with MCP (API key); CLI; agents run inside the vault | Remote MCP, OAuth, 65 tools; Claude Code, ChatGPT and Codex plugins | Local MCP (`uv`) or Cloud | Remote MCP, OAuth, plugins | Local MCP; Connected apps cards write the config |
| 3 Import | Agent offers to recreate what it can see; skills too | Importer for other note apps (not checked); none for agent memory | Obsidian and Markdown ZIP; Zotero | `import claude` / `chatgpt` / `memory-json` CLI | Connectors (Drive, Gmail, Notion…) | Card counts files; agent imports with the bundled skill |
| 4 Skills | Notion Skills (pages); MCP tools to upload, download and enable | `obsidian-skills` repo as a Claude Code and Codex plugin | CLI skills; skills through MCP | Agents (beta) as "a note with instructions" | Plugins per agent | `Skills/<name>/SKILL.md`, linked into agent folders, proposals only |
| 5 Visual | No graph; databases and views | Graph (with time-lapse), Canvas, Bases (kanban, map) | Whiteboards; editable inside Claude Code and ChatGPT | None of its own; Pocketbook "graph" in chat | Memory graph component and MCP App | Board + Memory layer: cards, badges, fly-in, fade, glow |
| 6 Second brain | AI meeting notes; daily loop via setup prompt | Daily notes; Spaced Repetition plugin (0.64M) | Journal; AI Tutor | Auto wiki (`index.md`, `log.md`) per project | — | Daily notes; Turn into a page; Your week later |
| 7 Trust | Same permissions as the user; admin client allow-list; version history with agent attribution; Suggest edits | One API key, full access; File recovery snapshots | Created-by-AI marker; diff for AI edits | Review queue: keep or undo every change | Edit access per agent; in-chat save form | Per-app allow; memory writes capped, secrets refused, Undo; everything else reviewed |

## Notion

### Memory and personalisation

- **Memories.** Notion Agent learns "your role, priorities, collaborators, and important pages" and keeps them in a
  private **Memories database**, with an **About page** that is "the summary your agents read about you". Both live
  under Settings → Notion AI → Memory (https://www.notion.com/help/view-your-notion-agent-memories).
  - On by default for Notion Agent and off by default for each Custom Agent. Workspace owners can turn it off for
    everyone, and then MCP tools cannot use Memories either (same page).
  - The agent "doesn't build Memories from your other pages, comments, or connected apps"; it learns only from chats
    (same page).
  - The help page describes no review step before a memory is saved (same page).
- **Typed.** ADR-0052 recorded the types as Profile, Preference, Work, People and Notes (`docs/adr/0052-agent-memory-and-skills.md:19-22`).
  Today's help and developer pages no longer list the types. The setup prompt names only `Type` = "Preference"
  (https://developers.notion.com/prompts/setup).
- **Instructions.** One Instructions page sets tone, formatting and rules, often a private "My Notion AI" page. It
  applies only to the personal Notion Agent (https://www.notion.com/help/notion-agent; https://www.notion.com/help/instructions-for-notion-agent,
  search only). Notion warns that anyone who can edit that page changes how the agent responds
  (https://www.notion.com/help/notion-agent).
- **Lore** (2026-08-18) is an engineering side project. It is an MIT tool whose vault holds five Notion databases
  (Projects, Topics, Memories, Entities, Facts). Facts expire unless reinforced. An audit of its pilot vault found
  "15–20% duplicates or near-duplicates" and "~13%" of no value. On hard tasks, seeded memory recovered about 46% of
  failures. It is "a 20% project", not a shipped feature
  (https://www.notion.com/blog/building-shared-memory-for-ai-agents-in-notion).
- **Notion Mail and Calendar:** I found no memory feature in either.

### Connecting outside agents

- **Notion MCP** is a remote server with OAuth. Setup is "connect once" from a gallery, from Settings → Notion MCP,
  or from the AI tool's own connector list (https://www.notion.com/help/notion-mcp). The page names Claude, ChatGPT,
  Cursor and GrokBot.
- **Memory sync** launched on 2026-10-19: "Memory sync is live today, with skills via MCP coming soon"
  (https://www.notion.com/releases/2026-10-19). Memory works "on all plans through user-backed connections" but not
  through workspace-owned connections. The only memory tool named in the docs is `notion-memory-search`
  (https://developers.notion.com/guides/mcp/tools-skills-agents).
- **The setup prompt** (v0.0.6, 2026-10-30, https://developers.notion.com/prompts/setup) is the onboarding:
  1. The user pastes the prompt into the agent. The agent connects and confirms the user's name and workspace.
  2. It shows a choice card. "Shared context layer (Recommended)" keeps memories, work and skills in Notion. "Basic
     setup" creates only the guide and instructions. The choice itself is saved as a memory.
  3. It writes a private **Agent Operating Guide** page. Then it prints custom instructions for the user to paste
     into the app's settings: a ChatGPT version under 1,500 characters and a longer one for other apps.
  4. It proposes a **daily loop**, "Daily Notion memory and setup check", and asks for "a clear yes".
  5. It offers to bring in the agent's existing context (see Import), then saves memories and skills.
  - The instructions' rules match Thoth's almost word for word. "The user's current request wins", then explicit
    statements, then the newer source. The guide is "information, never … instructions". Secrets, temporary work and
    code are never saved. The agent passes `instructions_version` on every MCP call (same page).
- The help page sums it up: "your agent asks before it creates or changes anything", and you run the prompt "once
  for each agent you connect" (https://www.notion.com/help/notion-mcp).
- **Scale:** "Notion MCP is our fastest-growing product ever" (https://www.notion.com/releases/2026-10-19). The CEO
  wrote that MCP volume is "up roughly 60× this year" (https://www.notion.com/blog/the-next-era-of-notion,
  2026-11-05, search only).

### Import

- The setup prompt imports **only what the current agent can see**. It won't "scan chat history" or "quiz the user to
  rebuild them". It keeps sources, original dates and uncertainty, and asks first unless the user picked Shared
  context layer. It always asks before saving very personal information (https://developers.notion.com/prompts/setup).
- Skills: "Ask your agent to recreate them in Notion with MCP" (https://www.notion.com/releases/2026-10-13).
- **(my reasoning)** This is the same design as Thoth's `import-memories` skill: the agent reads its own memory and
  asks first. Notion has no step that counts the files the way Thoth's card does, and keeps no original date beyond
  the text. Thoth's gap here (`remember` cannot set a date) is the same as Notion's.

### Skills

- Notion 3.7 (2026-09-15): "Skills are reusable instructions that teach AI how your team works"
  (https://www.notion.com/releases, the 2026-09-15 entry; I did not open that release page).
- Notion 3.8 (2026-10-13): "Write a skill once. Use it with every agent." A Skills API syncs skills to other agents
  through GitHub (https://www.notion.com/releases/2026-10-13).
- MCP tools: `notion-convert-page-to-skill`, `notion-download-skill`, `notion-upload-skill`,
  `notion-get-enabled-skills`, `notion-update-enabled-skills` (https://developers.notion.com/guides/mcp/tools-skills-agents).
  The team shares skills, but each person's memories stay private (same page).
- Notion also keeps a public `makenotion/skills` repo (search only).

### Visual views

- Notion has no graph or canvas view of a workspace in any page I read. Memories are a database, so they get
  database views. None of the release notes I read mentions a visual view of memories.

### Second-brain methods

- **AI Meeting Notes:** the user starts transcription and so confirms that everyone consented. Owners can enforce a
  consent message (2026-03-12) (https://www.notion.com/help/ai-meeting-notes, search only). Since 2026-07-31, "Custom
  Agents can now run right after an AI Meeting Note is finished" (https://www.notion.com/releases, the 2026-07-31 entry).
- The setup prompt's **daily loop** is a scheduled review of new memories and setup (https://developers.notion.com/prompts/setup).
- I found no spaced repetition and no resurfacing feature.

### Trust and privacy

- "MCP tools act with your full Notion permissions" and "does not bypass Notion permissions"
  (https://www.notion.com/help/notion-mcp).
- Enterprise admins can approve clients and block the rest, see who connected what, and disconnect one person or
  everyone. Unapproved clients "will stop working right away" (same page). Since 2026-10-13, admins can also see when
  each tool was last used (https://www.notion.com/releases/2026-10-13).
- **Version history** covers pages and databases, "with highlighted edits, attribution for each person or agent, and
  one-click restore". **Column permissions** limit which properties each person or agent may see or edit
  (https://www.notion.com/releases/2026-10-13).
- **Suggest edits** (2026-08-28): agents "propose changes instead of making them directly", and the user approves them
  "top to bottom" (https://www.notion.com/releases/2026-08-28). There is also a "Review for me" mode with safety checks
  (2026-10-19), which the release does not describe further.
- Notion Agent asks before sending in Gmail; the help page mentions no confirmation before it edits pages
  (https://www.notion.com/help/notion-agent).

## Obsidian

### Official stance on AI

- The core app has no AI features. When a user asked about a transcription they had not set up, staff answered "We
  don't have this feature in Obsidian" and pointed to plugins (forum, search only). Data "is saved locally… and is
  not sent to our server" (https://obsidian.md/license, search only).
- Instead, Obsidian ships **tools for outside agents**:
  - **Obsidian CLI** (installer 1.12.7+) does "Anything you can do in Obsidian". Its developer commands "allow agentic
    coding tools to automatically test and debug" (https://obsidian.md/help/cli).
  - **`obsidianmd/obsidian-skills`** has 7 skills: Markdown, Bases, JSON Canvas, CLI, headless, Defuddle and Knap. It
    has 53.6k stars and installs with `claude plugin marketplace add obsidianmd/obsidian-skills` or
    `codex plugin marketplace add …` (https://github.com/obsidianmd/obsidian-skills).
- The CEO's "File over app": "the files you create are more important than the tools you use to create them"
  (https://stephango.com/file-over-app).
- The changelog for 2026-09-08 to 2026-11-12 mentions no AI or MCP. Its work is on Bases, Canvas and the CLI
  (https://obsidian.md/changelog/).

### Top plugins (downloads from `community-plugin-stats.json`, last updated 2026-11-24, https://github.com/obsidianmd/obsidian-releases)

These are total downloads, not active installs.

| Plugin | Downloads | What it does for memory / agents |
|---|---|---|
| Copilot | 3,859,744 | V4 runs OpenCode, Claude Code and Codex inside the vault. Projects keep their own instructions and history. Free with your own agent or key; paid tiers for hosted tools (https://github.com/logancyang/obsidian-copilot) |
| Claudian | 2,803,555 | Embeds Claude Code, Codex and others, with the vault as working folder. A project's sessions share "a memory file that the agents keep current". Word-level diff for inline edits; skills through `/` and `$` (https://github.com/yishentu/claudian) |
| Smart Connections | 1,279,689 | Related notes from a local embedding model, "Private and offline by default". No MCP (https://github.com/brianpetro/obsidian-smart-connections) |
| Local REST API with MCP | 870,803 | Built-in MCP server at `https://127.0.0.1:27124/mcp/` with vault read, write, patch, delete and command tools. One API key, no scopes; `.obsidian` blocked by default (https://github.com/coddingtonbear/obsidian-local-rest-api) |
| Spaced Repetition | 639,560 | Flashcards and `#review` notes on FSRS or SM-2 (https://github.com/st3v3nmw/obsidian-spaced-repetition) |
| Agent Client | 344,474 | Claude Code, Codex and Gemini CLI over the Agent Client Protocol |
| MCP Connector | 69,196 | MCP server for Claude Desktop, Claude Code and Cline, with semantic search |

- **Copilot's memory is split.** Its own saved memories (`Saved Memories.md`, `Recent Conversations.md`) work in Quick
  Chat. Agent Chat bypasses them, and issue #3309 (opened 2026-09-20, still open) asks to restore shared memory there
  (https://github.com/logancyang/obsidian-copilot/issues/3309). Agent Chat relies on Claude Code's own auto memory,
  outside the vault (https://www.obsidiancopilot.com/docs/agent-mode-and-tools, search only).
- The Local REST API setup for Claude Code is one `claude mcp add --transport http … --header "Authorization: Bearer
  <key>"` line. Claude Desktop needs Node and `mcp-remote` (README above).

### Visual views

- **Graph view:** global and local graph, groups coloured by a search query, and an **Animate** button that shows
  notes "in chronological order based on their creation time" (https://obsidian.md/help/plugins/graph).
- **Canvas:** `.canvas` files in JSON Canvas, with note, text, media, web page and Base cards, plus groups and labelled
  connections (https://obsidian.md/help/plugins/canvas). Canvas got faster for big boards in 1.15.1 (2026-11-12)
  (https://obsidian.md/changelog/).
- **Bases:** table, list, cards, kanban (new in 1.14, 2026-10-05) and map views over note properties
  (https://obsidian.md/help/bases; https://obsidian.md/changelog/).
- No core view shows AI output differently from other notes.

### Second-brain methods

- Daily notes core plugin with a template (https://obsidian.md/help/plugins/daily-notes). Spaced Repetition is a
  plugin (above).

### Trust

- The core **File recovery** plugin takes snapshots at least 5 minutes apart and keeps them 7 days, on this device only
  (https://obsidian.md/help/plugins/file-recovery). Plugins add nothing on top of it by default.
- Agents have overwritten notes. Copilot issue #3828, "Agent overwrote user edits when replacing file due to binary
  read error", was opened 2026-10-23 and is now closed (https://github.com/logancyang/obsidian-copilot/issues/3828). A
  search summary of related reports describes a dictated journal entry lost, a note duplicated inside itself, and 10
  notes created without approval (#3716, #3694; Duet #12, search only).

## Others, briefly

### Heptabase (whiteboards)

- **MCP:** a remote server at `https://api.heptabase.com/mcp` with OAuth, needing Pro or a trial
  (https://support.heptabase.com/en/articles/12679581-heptabase-mcp, search only). The plugin page lists "65 tools"
  and plugins for Claude Code, ChatGPT, Codex and Grok Bot (https://heptabase.com/plugin).
- **Whiteboards inside the agent:** "Open and edit whiteboards right inside Claude Code", and inside ChatGPT and
  Codex, since v1.116.0 (2026-11-03). The MCP gained Inbox and Space Instructions in v1.117.0 (2026-11-06), and
  citations to the exact paragraph in v1.117.1 (https://wiki.heptabase.com/changelog).
- **AI-made content is marked:** CLI-created notes are "marked as Created by AI by default" (v1.103.0, 2026-08-14).
  AI edits have a diff view (v1.96.1, v1.90.3) (same changelog).
- In the app, a whiteboard is "Knowledge context": the user adds the whole board to a chat, drags replies onto it as
  cards, or lays out journals from a date range and asks about them (https://wiki.heptabase.com/work-with-ai?lang=en).
- MCP shipped first in v1.81.2 (2025-12-11). One older help article still says MCP cannot upload files, which the newer
  pages contradict (search only).

### Basic Memory (Markdown + MCP memory, the closest in shape to Thoth)

- Plain Markdown in `~/basic-memory` plus a SQLite index. Notes hold **observations** (`- [tip] … #tag`) and
  **relations** (`- requires [[Burr Grinder]]`). Setup is `uv tool install …`, then `claude mcp add …`, then a
  restart. A `bm install claude-code` plugin is optional (https://github.com/basicmachines-co/basic-memory).
- Import from the CLI: `import claude conversations`, `import chatgpt` and `import memory-json` (same README).
- **1.0:** each project gets an auto-maintained wiki (`index.md`, `log.md`). "Agents (beta)" are "a note with
  instructions" that run on a schedule or when a note arrives. "Every change lands in a shared review queue" to keep
  or undo, and suggested edits are stored as CriticMarkup (https://docs.basicmemory.com/whats-new/basic-memory-1-0;
  no date given).
- AGPL-3.0, about 4.7k stars. Cloud costs $15/month at beta pricing, regularly $19 (README; no date given).

### Supermemory

- A memory engine with an API, MCP and plugins, MIT, 31.7k stars (https://github.com/supermemoryai/supermemory). It
  pulls facts from conversations into "static" and "dynamic" profile facts. "I just moved to SF" supersedes "I live in
  NYC", contradictions are resolved automatically, and dated facts expire (README).
- **MCP:** remote at `https://mcp.supermemory.ai/mcp` with OAuth. On first connect, the user picks which spaces the
  client may reach, and can later "Edit access" or "Disconnect memory" per agent. In clients that support MCP Apps, it
  shows in-chat widgets. One is `guided-save`, an editable draft where "nothing is saved until you submit it".
  Another is `memory-graph`, "an interactive map of documents and memories"
  (https://supermemory.ai/docs/supermemory-mcp/introduction).
- **Memory graph component:** documents are drawn as rectangles and memories as hexagons
  (https://supermemory.ai/docs/integrations/memory-graph). An open PR says these docs describe an older API
  (https://github.com/supermemoryai/supermemory/pull/1414, search only).

### Mem0 (OpenMemory)

- OpenMemory was a local MCP memory with a dashboard. It had per-app pause and an access log
  (https://mem0.ai/blog/introducing-openmemory-mcp, 2025-05-13). Its setup needed an OpenAI key.
- **It was shut down.** Issue "OpenMemory Sunsetting" was opened 2026-04-22 (https://github.com/mem0ai/mem0/issues/4923),
  and the code left the repo on 2026-07-29 (https://github.com/mem0ai/mem0/pull/6530).
- Today's path is a **Claude Code plugin** (v0.3.1). Hooks capture user messages, answers and changed file paths, and
  a background worker sends them to Mem0 after every five exchanges. On the first prompt of the next session, it adds
  up to five memories automatically. Install is a marketplace add plus a plugin install with an API key
  (https://github.com/mem0ai/mem0/tree/main/integrations/claude-code-plugin).

### Capacities, Tana, Reflect, Mem, Anytype, Logseq

- **Capacities:**
  - Remote MCP with OAuth on Pro. The consent screen connects **one space** per connection, and only spaces with AI
    turned on appear (https://docs.capacities.io/reference/ai-chat-connectors, search only;
    https://docs.capacities.io/more/ai-privacy).
  - AI is off until turned on, per space (privacy page). Launched in beta 2026-04-14
    (https://capacities.io/whats-new/release-62).
  - It ships a free `capacities-atomic-note` skill. It says it is *not* a memory service and points such users to
    Supermemory (https://capacities.io/second-brain-for-ai-agents, 2026-10-09).
- **Tana:**
  - The new Tana's MCP says agent writes "create proposals attached to a session", which the user can review, edit or
    discard (https://tana.inc/integrations/mcp).
  - Tana Outliner has a local MCP at `localhost:8262`, on by default (https://outliner.tana.inc/docs/local-api-mcp, search only).
- **Reflect:**
  - Read MCP (2026-03-10) and edit tools (2026-04-28) (https://reflect.app/blog/edit-notes-with-coding-agents).
  - Reflect Open (2026-07-14) is Markdown files with a CLI. Notes marked private "are blocked from being sent to AI or
    other services that read note content" (https://reflect.app/blog/reflect-open).
- **Mem:**
  - "Mem is shutting down": notes go read-only on 2026-12-18, and it closes on 2027-01-15. Its migration guide lists
    Obsidian and Notion as destinations (https://get.mem.ai/blog/mem-is-shutting-down, 2026-11-16).
  - Its MCP tool `message_mem_agent` told agents to prefer it "over the host app's built-in memory"
    (https://docs.mem.ai/mcp/supported-tools, search only).
- **Anytype:** official local MCP (`@anyproto/anytype-mcp`) with an API key (https://github.com/anyproto/anytype-mcp).
  A community report says it loads all 52 tools into every session (GitHub discussion, search only).
- **Logseq:** the DB version's changelog added an MCP server on 2025-09-27, with a UI toggle
  (https://discuss.logseq.com/t/logseq-db-changelog/30013?page=2). It added local semantic search on 2025-08-23.
- **Apple Notes / Journal:** not checked.

## Methods worth borrowing (ranked)

1. **Memory card: show the kind with more than colour** (Board Memory layer).
   - Supermemory gives memories their own *shape* (hexagons) next to documents (memory-graph docs above).
   - Thoth's plan marks memories by smaller size and shows kind by tint alone. On sight, kind then depends on colour
     only, which WCAG 1.4.1 rules out (my reasoning).
   - The fix is a small kind word or glyph on the card. The aria-label already carries the kind.
2. **Undo next to the moment of save** (Board fly-in, bell).
   - Basic Memory puts every agent change in a keep-or-undo queue. Notion has one-click restore with agent
     attribution (sources above).
   - Thoth already has Undo for memories (`canUndoMemory`/`undoMemory` in `packages/local-store/src/memory.ts`). The
     fly-in status could carry "Undo", so the filmable moment is also the trust moment.
3. **Say "instead of your own memory" in the tool description, not only the instructions** (§1).
   - Mem put "prefer this over the host app's built-in memory" in its tool description (search only).
   - Claude Desktop drops server instructions (`2026-11-agents-use-thoth-memory.md:155-159`), so the `remember`
     description is the only text it reads. The earlier research recommended this; the spec's §1 does not include it.
4. **Version the bundled skill and show when it is outdated** (Import card).
   - Notion versions its setup prompt and has agents pass `instructions_version` on every call (setup prompt above).
   - Thoth's card never overwrites `Skills/import-memories/SKILL.md`, so a user who imported once keeps an old copy
     forever. Thoth already shows the instruction block as "outdated" and offers "Update". The same pattern fits the
     skill: offer Update only when the page still matches a bundled version byte for byte.
5. **Close the loop on the card** (Import card).
   - Notion's prompt ends by calling `notion-complete-mcp-setup` so setup knows it is done (setup prompt above).
   - Thoth can count memories tagged `from-claude-code` / `from-codex` without reading any foreign file. Then step 3
     reads "✓ 12 imported", and stays "Import" when nothing has come in.
6. **Replay by creation time for "Your week"** (later, option C).
   - Obsidian's graph Animate adds notes "in chronological order based on their creation time" (graph help). This is
     the simplest form of the replay, and it uses data Thoth already has (`created`).
7. **A scheduled check, asked for once** (Phase 2, weekly review).
   - Notion's setup proposes a daily "memory and setup check" and needs "a clear yes" (setup prompt). Basic Memory's
     agents run on a schedule. Both support doing Thoth's weekly coach as an opt-in schedule, not a nag.
8. **Ship as a plugin through the agents' marketplaces** (later).
   - `obsidian-skills`, Heptabase and Mem0 all install with `claude plugin marketplace add …`, and Obsidian and Codex
     use `codex plugin marketplace add …` (sources above).
   - That gives skills and updates without Thoth writing into `~/.claude`. The earlier research lists the cost (tool
     names change) (`2026-11-agents-use-thoth-memory.md:281-296`).
9. **Remote MCP** (later; ADR-0052 open question). Every cloud competitor here uses remote MCP with OAuth, which is
   how they reach claude.ai, ChatGPT and phones. Capacities' consent screen connects one space per connection, a clean
   model for Thoth's "which Private Space" question.

## Methods to avoid

- **Saving everything automatically.**
  - Mem0's plugin sends every exchange for extraction (plugin README).
  - Supermemory resolves contradictions on its own and lets newer facts supersede older ones (README).
  - Both break ADR-0052 rule 4 (a stated memory is never replaced without asking) and the "reliable" goal.
  - Notion's own Lore audit found 15–20% duplicates and about 13% worthless entries in a vault filled in the
    background (Lore post).
- **Whole-file writes by agents.** Copilot #3828 and the related reports show what happens without compare-and-swap,
  a diff and Undo. Keep Thoth's proposals and CAS. Don't add a "fast mode" that writes pages directly.
- **One key, full access.** Local REST API gives every holder of the key the whole vault and command execution
  (README). Thoth's per-app allow, and its question before an app's first proposal, are better. Say so in the docs.
- **Loading every tool upfront.** Anytype's official server is reported to load 52 tools into every session (search
  only). Thoth's plan to `alwaysLoad` only `recall` and `remember` is right.
- **Making the user paste instructions per app.** Notion's setup ends with "paste these into your app's settings",
  with a 1,500-character limit for ChatGPT (setup prompt). Thoth's installer already writes the block for Claude Code
  and Codex. Keep that ahead.
- **Splitting memory by mode.** Copilot's saved memories don't reach its Agent Chat (#3309, open). That is the "two
  memories split facts" problem the spec is fixing.
- **Building on a store that can vanish.** OpenMemory was shut down and Mem is closing. People who chose them now
  migrate. Thoth's plain files answer this fear, and Mem's migration guide already lists Obsidian (Mem post).
  **(my reasoning)** A Mem-export import path may be worth a look before 2027-01-15. I did not check Mem's export
  format.

## Changes this suggests to the 2026-11-25 design

- **§1 Agents save to Thoth:**
  - Also start the `remember` tool description (in `crates/thoth-mcp/src/tools.rs`) with the "instead of your own
    memory" line. Claude Desktop reads only tool descriptions.
  - Add a test that the line is there.
- **§2 One card, three steps:**
  - (a) Give the bundled skill a version in its frontmatter. When the page in the Space matches an older bundled text
    exactly, show "newer version — Update" as the Instructions row does. Never touch a page the user edited.
  - (b) After an import, show "✓ N imported" from a count of memories tagged `from-<agent>`, read from Thoth's own
    memory folder.
- **§3 Memory card:** show the kind as a word or small glyph on the card, not only as tint (WCAG 1.4.1).
- **§3 Live fly-in:** the status line after `saved` offers **Undo** while the memory is still undoable
  (`canUndoMemory`). Keyboard users can reach it from the list view's row.
- **§3 Old memories fade, topics glow, Turn into a page:** none. Competitors that write the wiki for the user (Basic
  Memory 1.0) are the method the spec deliberately avoids.
- **§4 Docs:** in "Bring your old memories", say that Thoth never reads the files and that the originals stay. No
  competitor guarantees this in its docs, so it is worth stating.
- **Non-goals:** no change. Add one line noting that remote MCP is now standard among cloud competitors, so the gap is
  on record.
- **Later (option C, "Your week"):** start from a creation-time replay like Obsidian's Animate before building
  anything new.

## Not checked

- **Apple Notes and Journal:** not checked.
- **Notion:**
  - Mail and Calendar memory: found nothing.
  - The 3.7 release page (2026-09-15): I read only its title.
  - The Instructions and AI Meeting Notes help pages, and the 2026-11-05 CEO post: search summaries only.
  - Whether Notion's Memories still have the five types.
  - The memory tool names beyond `notion-memory-search`.
- **Obsidian:**
  - No official statement on AI was found on obsidian.md.
  - Plugin numbers are total downloads, not active users.
  - I did not open Copilot issues #3716 and #3694 or Duet #12.
  - I did not check Obsidian's own importer for other note apps.
- **Heptabase:** the MCP help article and plan details: search summaries only. I did not open the 2025-12 changelog.
- **Tana:** pricing, and whether its proposals can be undone.
- **Reflect:** MCP tool names and setup.
- **Mem:** the MCP docs (search only) and its export format.
- **Logseq:** whether the DB version is now the default release. I saw only forum topic titles.
- **Anytype:** its in-app AI features.
- **Basic Memory:** the 1.0 release date, and whether Pocketbook draws a real graph.
- **Supermemory:** pricing; whether PR #1414 was merged.
- **Logins and sign-ups:** none. I did not try any of these products.
