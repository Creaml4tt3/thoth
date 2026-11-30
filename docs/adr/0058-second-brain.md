# ADR-0058: Second brain: agents use Thoth, import, and memories on the Board

- **Status:** Accepted 2026-11-30.
- **Date:** 2026-11-30
- **Deciders:** project owner (asked for a second brain memory, chose to have Thoth's skills install themselves and
  to serve skills over MCP); the details are this ADR's (`docs/superpowers/specs/2026-11-25-second-brain-memory-design.md`,
  plan `docs/superpowers/plans/2026-11-29-second-brain-memory-part-1.md`, reviewed by Codex 2026-11-29).
- **Amends:** ADR-0052 (closes its import open question; the instructions' wording; `alwaysLoad`; skills over MCP) and
  ADR-0056 (memory cards, dotted mention strings, the Memories toggle on the Overview).

## Context

Since 0.9.0 Thoth keeps one memory that all of a person's agents share (ADR-0052), and since 0.11.0 a Board that
shows pages as sticky notes with string for their links (ADR-0056). Three gaps were left. Agents kept saving to
their own memory as well, because nothing told them Thoth replaces it. What Claude Code and Codex already remembered
stayed in their own files, with no way in (ADR-0052's open question). And memories showed on the Board only as plain
notes, with nothing to say which agent saved them or what they are about.

## Decision

1. **Agents are told to use Thoth instead of their own memory.** `thoth-mcp`'s instructions and the `remember` tool
   description say so first (Claude Desktop reads only tool descriptions), and ask agents to link the pages a memory is
   about as `[[Page title]]`. `recall` and `remember` carry `"_meta": { "anthropic/alwaysLoad": true }` so Claude Code
   loads them without tool search; other clients ignore it. The block added to `CLAUDE.md` / `AGENTS.md` says the same
   in the person's voice. Only a block Thoth itself shipped (an exact past text) is ever replaced; a block the person
   edited is kept, and the write checks the file did not change since it was read.
2. **Import, without Thoth reading anything.** The Claude Code and Codex cards in Settings → Connected apps count the
   memory files each keeps, **by name only**: Claude Code's `~/.claude/projects/*/memory/*.md` (not `MEMORY.md`),
   Codex's `memories_v2` notes and summary (`memories/` when there is no `memories_v2/`), under `CODEX_HOME` as the app
   sees it. Links are not followed; counting stops at 999 and at 2,000 entries; a folder that cannot be listed counts as
   unknown, never as 0; names never reach logs. **Import** writes Thoth's own skill `thoth-import-memories` into the
   Space (exclusive create: a page already there is kept), shares the Space if needed (added under the host's settings
   lock, so another window's share is never lost), and copies the line to paste. The agent then asks the person before
   it reads its own files, saves through `remember` with a `from-<agent>` tag, never replaces an existing topic without
   asking, and never deletes or changes the originals. What the agent reads goes to its model like anything else in
   that chat; the card, skill and docs say exactly that.
3. **Thoth's skills install themselves.** Set up on the Claude Code and Codex cards also writes Thoth's skills (named
   `thoth-…`) into `Skills/` and links the Space's skills into those agents. A page that matches an older bundled text
   exactly can be updated; an edited one is never touched.
4. **Skills over MCP.** `thoth-mcp` declares `io.modelcontextprotocol/skills` (SEP-2640, no `directoryRead`) and
   `resources`, and answers `skills/list`, `skills/get` and `resources/read` for `skill://` URIs of
   `Skills/<name>/SKILL.md` in the shared Spaces, with Thoth open or (with closed access on) closed. It reads the files
   itself through `VaultFs`. Only for an app already allowed. Caps: 100 skills, 512 files and 16 MiB per skill; a skill
   over them, with a name against the Agent Skills rules, or with frontmatter it cannot render exactly, is left out and
   named in the request log only. In Claude Code an MCP skill is `/thoth:<name>`; a linked one stays `/<name>`. Thoth
   cannot tell the Claude Code version, so the docs name both forms and the card names neither.
5. **Memories on the Board (Overview only).** A **Memories** toggle, on by default and kept per Space for the session,
   draws memories as smaller cards tinted by kind, with the kind as a word, the agent's initial and a "stated" dot.
   The agent is the `from-` tag, else the memory's `source`, else "You". A memory past its check age is drawn faded with
   a "check" mark. About me is a card too once it has text (owner, 2026-11-30); an empty one is not. Toggle off: memories and their strings are hidden.
   - **Strings:** a `[[link]]` is real string. A page title the memory only mentions (titles of 4+ characters, the 300
     most-linked pages, 5 per memory, titles shared by two pages left out) is a **dotted** string: a hint, never a link
     until the person clicks **Link**, which writes `[[…]]` into the memory's text with one compare-and-swap (a
     memory changed since writes nothing and says so; its frontmatter is left byte for byte). Mentions are matched in a
     worker above 300 pages; a failed worker shows real links only.
   - **Agents and topics:** one badge per agent (past 12, the smallest share "Others") filters its memories. A topic
     area (`topic` before the first `/`) with 5+ memories glows, at most 8, with **Turn into a page**: a new page
     `<Area>.md` (`<Area> 2.md` when taken, a safe name, exclusive create), opened with the caret under an empty
     **In my words**, and **From memories** linking each memory by path. Thoth never writes the person's words and
     never changes the memories.
   - **Live:** a memory an agent saves while the Overview is open appears (at most 3 fly in; the rest get a still
     highlight), with the status line and **Undo**. Undo moves the file to the Trash only if it is still the version
     that was saved (`vault.trash` with `expectedHash`, checked under the host's lock). Events wait until the index has
     that version, are batched over 300 ms, and are dropped after 10 s. A forgotten memory fades; focus moves to the next.
   - **Layout:** memory paths are not part of the page layout's key: a new memory gets a place near its neighbours and
     the layout is not run again. A change to memories alone patches the graph and reads only those memories.
   - Reduced motion: no fly-in, glow pulse or fade. The list view is the keyboard and screen-reader twin (memories by
     kind, agent filter buttons, Link and Undo buttons, topic buttons).

## Consequences

- Thoth replaces the agents' own memory only by asking; nothing of theirs is turned off, read by Thoth or deleted.
- The memory folder is read in one host call (`fs.readMany`, at most 256 files and 32 MiB per call), not one per file.
- A page whose link to a new memory only resolves after that memory arrives gets its string at the next full read
  (`patchMemories` adds the memory's own links only). Shortcut kept on purpose; a full read happens on any page change.

## Open questions

- Skills, `fs.readMany` and the hash-checked Trash are untested on Windows (connected apps are not on Windows yet).
- Codex's `CODEX_HOME` is read from the app's environment only; a value set in a shell profile is not seen.
- Which of Codex's `memories_v2` and `memories` folders to prefer if both exist and differ; today `memories_v2` wins.
- Skills left out over MCP for size are named only in the log; the card does not report them.
- Elicitation for "change a stated memory" and "which Private Space" (Phase 2).
