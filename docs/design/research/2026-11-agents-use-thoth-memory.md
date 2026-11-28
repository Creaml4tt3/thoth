# Making connected agents use Thoth's memory

Research note, 2026-11-23. Question: how can Thoth make agents that connect over MCP call `recall` before relying on
assumptions, and save with `remember` / `update_memory`, instead of using their own built-in memory or nothing?

## Summary

1. No client lets an MCP server *force* a tool call. MCP `instructions` are only a "hint" that a client "MAY" add to
   the system prompt. Claude Code and Codex pass them to the model, Gemini CLI puts them in its system instructions,
   and Claude Desktop drops them.
2. Two things work against Thoth today. Its own text never says "use Thoth *instead of* your built-in memory", while
   Claude Code's auto memory gives the model detailed save-here instructions in the system prompt. And under Claude
   Code's tool search, the model has to search for Thoth's tools before it can call `recall`.
3. The only *guarantee* available is a hook that runs a recall itself and injects the result as context, every
   session or every prompt (Claude Code, Codex, and Cursor via a command). No hook can make a model *save* a memory.
   A Stop hook can only ask again.
4. Cheap wins that need no user files: put "instead of your built-in memory" at the start of the server instructions,
   and set `anthropic/alwaysLoad` on `recall` and `remember`. Then update the marked CLAUDE.md/AGENTS.md block with
   the same wording.
5. **Recommendation:** do options 1–3 below now (all best-effort, low risk). Offer option 4, an opt-in recall hook
   with its own consent switch, as the one real guarantee for Claude Code and Codex. Turning off the client's own
   memory (option 6) stays a choice the user makes, with a link to the setting; Thoth never writes it.

## What Thoth does today

- **Server `instructions`** (sent on `initialize` and `server/discover`): "At the start of a task that may depend on
  the user's preferences… call recall… Save with remember when the user states a preference, corrects you, or makes a
  decision…" (`crates/thoth-mcp/src/main.rs:43-68`, sent at `:282` and `:291`). ADR-0052 rule 6 keeps them under 4,096
  characters, with the first 512 readable on their own (`docs/adr/0052-agent-memory-and-skills.md:118-120`). Nothing in
  them, or in the tool descriptions, says to prefer Thoth over the client's own memory.
- **Tool descriptions**: `recall` "Reads the user's memories…" and `remember` "Save when the user states a
  preference…" (`crates/thoth-mcp/src/tools.rs:223-255`). Annotations mark `recall` `readOnlyHint: true` and
  `remember` as a non-destructive write (`tools.rs:45-50`). No tool sets `_meta`.
- **Capabilities**: `tools` only, so no prompts and no resources (`main.rs:282`).
- **Installer** (`crates/thoth-host/src/mcp/install.rs`):
  - It adds the server to each app: `claude mcp add --scope user` (`:178`), `[mcp_servers.thoth]` in
    `~/.codex/config.toml` (`:279-294`), and `mcpServers.thoth` in Claude Desktop's and Cursor's JSON (`:225-240`).
  - On request (`instruct`, `:45-62`), it writes a 3-line block between `<!-- thoth:start -->` and
    `<!-- thoth:end -->` markers into `~/.claude/CLAUDE.md` or `~/.codex/AGENTS.md` (`:33-36`, `:64-71`).
  - It backs up every file it edits as `*.thoth.bak` and never touches a block the user edited (`:83-93`).
  - For Claude Desktop and Cursor the user copies the lines (`:68`).
- **Skills**: Settings can link Thoth skill folders into `~/.claude/skills/` and `~/.agents/skills/` (ADR-0052 rule 7;
  `crates/thoth-host/src/mcp/mod.rs:481-483`).
- **CLI**: `thoth-mcp` only takes `--socket`, `--version` and `--help` (`crates/thoth-mcp/src/main.rs:124-134`).
  Nothing outside an MCP session can ask it to recall.

## The MCP specification

- `InitializeResult.instructions`: "Instructions describing how to use the server and its features. This can be used
  by clients to improve the LLM's understanding of available tools, resources, etc. It can be thought of like a 'hint'
  to the model. For example, this information MAY be added to the system prompt."
  (https://modelcontextprotocol.io/specification/2025-11-25/schema)
- Tool annotations are hints too, and clients must not trust them from untrusted servers. Annotations steer approval
  UI, not whether a tool gets called (same schema page, `ToolAnnotations`).
- No protocol message lets a server make the client call a tool or put text into the conversation on its own
  (lifecycle: https://modelcontextprotocol.io/specification/2025-11-25/basic/lifecycle). Anything stronger than a
  hint has to come from the client: instruction files, hooks or plugins.

## Per client

### Claude Code

1. **`instructions`**: With tool search (the default), "Only tool names and server instructions load at session
   start". Server instructions and upfront tool descriptions are cut at 4,096 characters, and descriptions loaded
   through tool search at 16,384 (https://code.claude.com/docs/en/mcp, "Tool search for MCP server authors"). The docs
   frame instructions as telling Claude "when to search for your tools". Subagents do not get server instructions:
   anthropics/claude-code#29655 was closed as not planned on 2026-03-29 (GitHub issue, no first-party doc).
2. **Instruction files**: managed `CLAUDE.md`; `~/.claude/CLAUDE.md` (user, all projects); `./CLAUDE.md` or
   `./.claude/CLAUDE.md` (project); `CLAUDE.local.md`; `~/.claude/rules/*.md` (user rules, every project); `@path`
   imports. The user-scope `~/.claude/CLAUDE.md` loads its imports without a dialog. Claude gets the whole of each
   CLAUDE.md up to 4 MiB (https://code.claude.com/docs/en/memory). These are plain files the user owns, so an app can
   write them. The docs give no API for it.
3. **Built-in memory**: Auto memory is on by default in local sessions. It writes `~/.claude/projects/<project>/memory/`
   with a `MEMORY.md` index, and the first 200 lines or 25 KB load at every session start. It has four types: user,
   feedback, project and reference. You can turn it off with the `/memory` toggle (`autoMemoryEnabled` in
   `~/.claude/settings.json`), per project with `"autoMemoryEnabled": false`, or with `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`.
   `autoMemoryDirectory` redirects it to an absolute path (https://code.claude.com/docs/en/memory, "Auto memory").
   - This is the main competitor. It covers the same three triggers Thoth wants (preferences, corrections, decisions).
     In this very session, the system prompt carries a long auto-memory section that tells the model exactly where
     and how to save (observed in this session's context).
4. **Hooks**:
   - Events include `SessionStart`, `UserPromptSubmit`, `Stop` and `PreCompact`.
   - `additionalContext` (and plain stdout for `SessionStart`/`UserPromptSubmit`) is "wrap[ped]… in a system
     reminder" and capped at 10,000 characters. Docs advise writing it "as factual statements rather than imperative
     system instructions" to avoid prompt-injection defences.
   - Handler types are `command`, `http`, `mcp_tool`, `prompt` and `agent`. **`mcp_tool` calls an MCP tool directly**,
     and its text output is treated like stdout. But on `SessionStart` at launch (including `--continue`/`--resume`),
     "Claude Code skips their `mcp_tool` hooks without calling the tool", so use a `command` hook there.
   - A `Stop` hook can return `decision: "block"` with a `reason`, and Claude continues.
   - Hooks are configured in `~/.claude/settings.json`, in project settings, in a plugin's `hooks/hooks.json`, or in
     skill frontmatter (https://code.claude.com/docs/en/hooks).
5. **MCP features**:
   - Prompts become `/server:prompt` commands, typed by the user (https://code.claude.com/docs/en/mcp, "Use MCP
     prompts as commands").
   - Resources are attached only when the user `@`-mentions them, so they are never automatic (same page, "Use MCP
     resources").
   - A tool's `_meta["anthropic/alwaysLoad"]: true` loads it upfront instead of behind tool search. A server entry's
     `alwaysLoad` does the same for every tool of a server (same page, "per-tool alwaysLoad" and "Exempt a server from
     deferral"). Thoth ships neither today.
   - Tool results: Claude Code shows the model `structuredContent` (fixed in Thoth 0.12.2,
     `crates/thoth-host/src/mcp/tools.rs:571-572`).
6. **Plugins and skills**:
   - A plugin can bundle `mcpServers`, `hooks`, `skills`, commands and agents. Its MCP tools are named
     `mcp__plugin_<plugin>_<server>__<tool>`. A `CLAUDE.md` at the plugin root is *not* loaded: "put them in a skill"
     (https://code.claude.com/docs/en/plugins-reference).
   - Skills keep only their description in context (the description and `when_to_use` are cut at 1,536 characters),
     and the body loads when invoked. No setting always loads a skill body in the main session
     (https://code.claude.com/docs/en/skills).

### Codex CLI (and the ChatGPT desktop app, which shares `~/.codex`)

1. **`instructions`**: "Codex reads the MCP `instructions` field returned during initialization". Authors should
   "Keep the first 512 characters self-contained" (https://learn.chatgpt.com/docs/extend/mcp?surface=cli).
   - In source, a regular server's instructions become the tool namespace's description:
     `namespace_description: server_instructions.map(str::to_string)` (openai/codex `c983e8d`,
     `codex-rs/codex-mcp/src/rmcp_client.rs:1110-1129`).
   - A test checks that tool search returns them as the description of the `mcp__<server>` namespace
     (`codex-rs/core/tests/suite/search_tool.rs:1574-1660`).
   - I did not confirm whether the model sees them before it searches for tools when tools are deferred. Treat
     "always seen at start" as unverified for Codex.
2. **Instruction files**:
   - Global `$CODEX_HOME/AGENTS.md` (or `AGENTS.override.md`), then `AGENTS.md` files from the repo root down to the
     working directory.
   - Combined size is capped by `project_doc_max_bytes` (32 KiB default), and the global file counts toward it
     (https://developers.openai.com/codex/guides/agents-md).
   - Truncation used to be silent (openai/codex#7138).
3. **Built-in memory**:
   - "Local Codex memories are off by default". They are stored in `$CODEX_HOME/memories_v2/`, and `[features]
     memories = true` turns them on.
   - `memories.use_memories` controls injection and `memories.generate_memories` controls generation.
     `memories.disable_on_external_context` (alias `no_memories_if_mcp_or_web_search`) keeps chats that used MCP
     tools out of memory generation. `/memories` sets it per chat.
   - Codex's own note: "Treat memories as a helpful recall layer, not as the only source for rules that must always
     apply" (https://learn.chatgpt.com/docs/customization/memories.md?surface=app).
4. **Hooks**:
   - Events include `SessionStart`, `UserPromptSubmit` and `Stop`. Plain stdout from `SessionStart` and
     `UserPromptSubmit` "is added as extra developer context". `additionalContext` is accepted too.
   - "`command` and `mcp_tool` handlers are supported", but MCP hooks "don't start or reconnect servers".
   - A `Stop` hook with `decision: "block"` makes its `reason` a new user prompt.
   - Hooks live in `$CODEX_HOME/hooks.json`, `[hooks]` in `config.toml`, a plugin's `hooks/hooks.json`, or
     `requirements.toml`.
   - **Every non-managed hook must be reviewed and trusted by the user in `/hooks`.** The trust is tied to a hash, so
     an edited hook is skipped until trusted again (https://learn.chatgpt.com/docs/hooks.md).
5. **MCP features**: The MCP page documents tools, instructions and per-tool approval
   (`default_tools_approval_mode`, `tools.<tool>.approval_mode`). It says nothing about prompts or resources
   (https://learn.chatgpt.com/docs/extend/mcp?surface=cli).
6. **Plugins and skills**:
   - Plugins bundle skills, MCP servers, browser extensions and hooks, and install from a marketplace with `/plugins`
     (https://learn.chatgpt.com/docs/plugins).
   - Skills live in `$HOME/.agents/skills`, repo `.agents/skills` and `/etc/codex/skills`. Only their name and
     description load until used, within about 2% of the context window (https://developers.openai.com/codex/skills).

### Claude Desktop

1. **`instructions`**: Not passed to the model. There is no first-party statement either way.
   - anthropics/claude-code#23808 says "The instructions are silently dropped" in Claude Desktop. It was closed as not
     planned on 2026-06-05.
   - #43749 says `getInstructions()` has no call sites in the app. It was closed as a duplicate.
   - The same is reported for claude.ai in anthropics/claude-ai-mcp#131.
   - These are user reports, used only because nothing primary exists.
2. **Instruction files**: none that an app can write. Personal preferences and Project instructions are set in the
   app's UI. I found no file for them in the docs, so the user has to copy the text by hand (as `install.rs:68`
   already does).
3. **Built-in memory**:
   - Memory is on by default for Free, Pro, Max and Ultra. It is switched off in **Settings → Your Claude** (pause or
     reset), along with "Search and reference chats".
   - It can be switched off for one chat before the first message, or the user can use an incognito chat
     (https://support.claude.com/en/articles/11817273).
   - No setting redirects it.
4. **Hooks**: Plugin hooks run in Chat conversations on Claude Desktop 1.52386.0 or later, and in Cowork and Code
   sessions, as does a plugin the user uploads
   (https://claude.com/docs/third-party/claude-desktop/extensions, "Plugin hooks", "User extensions").
   - That page is written for third-party-provider deployments but says plugins work "as standard Claude Desktop does".
   - I did not test it on the consumer app.
5. **MCP features**: Tools only, for Thoth's purposes. MCPB desktop extensions have a `prompts` field, but no system
   prompt or instructions field outside Windows static responses
   (modelcontextprotocol/mcpb `MANIFEST.md`, "Tools and Prompts").
6. **Plugins**: A plugin bundles MCP connectors, skills, commands, hooks and sub-agents (same extensions page). That
   makes a Thoth plugin the only way to give Claude Desktop more than tool descriptions.

### Cursor

1. **`instructions`**: Cursor's MCP page lists tools, prompts, resources, roots, elicitation and apps, and says
   nothing about server instructions. "Cursor automatically uses MCP tools… when relevant"
   (https://cursor.com/docs/context/mcp). Unknown, so assume the model does not see them.
2. **Instruction files**:
   - Project rules are `.cursor/rules/*.mdc` files. With `alwaysApply: true` a rule is "applied to every chat
     session". `AGENTS.md` works in the project root and subfolders.
   - User Rules live only in the **Customize → Rules** UI. No file is documented, and there is no `~/.cursor/rules`
     (https://cursor.com/docs/context/rules).
   - An app therefore cannot write a global rule. It can only write per-project files or go through a plugin.
3. **Built-in memory**: Memories were removed from the current Cursor docs. Cursor forum moderators say the feature
   was removed in 2.1.x and can be exported to rules (forum posts only; no first-party page found). Nothing in Cursor
   competes with Thoth for saves today.
4. **Hooks**:
   - `~/.cursor/hooks.json` (user), `.cursor/hooks.json` (project), and enterprise and team locations.
   - `sessionStart` returns `additional_context`, "add[ed] to the conversation's initial system context". It is
     fire-and-forget, and cloud agents don't run it.
   - `beforeSubmitPrompt` can only block a prompt.
   - `stop` can return `followup_message`, auto-sent as the next user message, up to 5 times by default.
   - Hooks are command-based or prompt-based. **No hook type calls an MCP tool**, so a recall hook needs a CLI
     (https://cursor.com/docs/hooks).
5. **MCP features**: as in item 1. Resources and prompts are supported but not auto-attached.
6. **Plugins**: "Plugins package rules, skills, agents, commands, MCP servers, and hooks". A local plugin in
   `~/.cursor/plugins/local` is discovered after a reload if local imports are allowed, which is off by default on
   Enterprise (https://cursor.com/docs/plugins). This is the one way Thoth can ship an always-applied rule for Cursor
   without the user pasting anything.

### Others (brief, only checked where cheap)

- **Gemini CLI**: wraps each server's instructions as "The following are instructions provided by the tool server…"
  and adds them to its system instructions (google-gemini/gemini-cli `eecccfc`,
  `packages/core/src/tools/mcp-client-manager.ts:696-708`).
- **VS Code (Copilot agent mode)**: VS Code stores `serverInstructions` from `initialize` (microsoft/vscode `8743a64`,
  `src/vs/workbench/contrib/mcp/common/mcpServer.ts:1203-1216`). I did not trace whether Copilot Chat puts them in
  the prompt, and the user docs don't say (https://code.visualstudio.com/docs/copilot/customization/mcp-servers).
- **Windsurf, Zed, Cline**: not checked.

## What each client surfaces (summary)

| | Server `instructions` | Tool descriptions | Global instruction file an app can write | Own memory competes | Hook can inject recall | Hook can call MCP tool |
| :- | :- | :- | :- | :- | :- | :- |
| Claude Code | Yes, ≤4,096 chars, main agent only | Yes; deferred behind tool search unless `alwaysLoad` | `~/.claude/CLAUDE.md`, `~/.claude/rules/` | Yes, on by default | Yes (`SessionStart` command, `UserPromptSubmit`) | Yes, except `SessionStart` at launch |
| Codex | Yes, as namespace description; when the model sees it is unverified | Yes | `~/.codex/AGENTS.md` (32 KiB shared budget) | Only if enabled (off by default) | Yes, after the user trusts it in `/hooks` | Yes, if the server is connected |
| Claude Desktop | No (user reports) | Yes | No (UI only) | Yes, on by default | Via plugin hooks (not tested) | Through a plugin's Claude Code hooks |
| Cursor | Undocumented | Yes | No global file; per-project rules or plugin | No (removed) | `sessionStart` command only | No |

## Options for Thoth, least to most intrusive

"Guarantee" means it happens without the model choosing to. Everything else is best-effort: it raises the odds and
nothing more.

1. **Rewrite the server instructions and tool descriptions** (best-effort; no user files).
   - Lead with one line: "Thoth is the user's memory for all their agents: use recall/remember here instead of any
     built-in memory, memory file or memory tool you have." Keep it inside the first 512 characters, which Codex asks
     for (MCP page above).
   - Start `remember`'s description with the same line, because Claude Desktop shows only tool descriptions.
   - Change: `crates/thoth-mcp/src/main.rs:44`, `crates/thoth-mcp/src/tools.rs:225,239`. Risk: none beyond length.
   - Limit: in Claude Code, the auto-memory system prompt still sits higher and is more concrete.

2. **Load `recall` and `remember` upfront in Claude Code** (best-effort; no user files).
   - Add `"_meta": { "anthropic/alwaysLoad": true }` to those two tools, so the model can call them without a
     ToolSearch step first (https://code.claude.com/docs/en/mcp, "per-tool alwaysLoad").
   - Change: `crates/thoth-mcp/src/tools.rs` only.
   - Cost: two schemas always in context (a few hundred tokens). Other clients ignore unknown `_meta`.

3. **Strengthen the marked instruction block** (best-effort; already consented per app).
   - Add the "instead of your built-in memory" line, and an explicit "before you write to auto memory or a memory
     file, save it in Thoth with `remember`".
   - The existing marker logic replaces the old block in place and shows it as `outdated` (`install.rs:83-93`,
     `:98-117`), so no new installer code is needed.
   - Optional: write the same block as `~/.claude/rules/thoth.md`, a file Thoth fully owns, instead of editing the
     user's CLAUDE.md. Both load in every project (https://code.claude.com/docs/en/memory).
   - Risk: it conflicts with the user's own memory setup. The user still has to turn auto memory off themselves (see 6).

4. **Opt-in recall hook, the one real guarantee for recall** (Claude Code, Codex; Cursor with a CLI).
   - **Claude Code**: a `UserPromptSubmit` hook `{ "type": "mcp_tool", "server": "thoth", "tool": "recall", "input": {} }`
     in `~/.claude/settings.json`. Its output reaches the model as a system reminder on every prompt (hooks page,
     §mcp_tool).
     - Cheaper: run it once per session. `mcp_tool` is skipped on `SessionStart` at launch, so that needs a `command`
       hook, which needs a new `thoth-mcp --recall` mode that prints the About-me summary over the existing socket.
       That is new code, about the size of one flag in `main.rs:124-134`.
   - **Codex**: the same shape in `~/.codex/hooks.json`. The user must trust it in `/hooks`, which gives a consent
     step for free (hooks page, "Trust and review").
   - **Cursor**: a `sessionStart` command hook in `~/.cursor/hooks.json` returning `additional_context` needs the
     same CLI, because Cursor hooks can't call MCP tools.
   - **Installer**: a new `install::hook(app)` that adds one JSON entry with a `thoth` marker key and backs the file
     up. It reuses `write()` (`install.rs:359-382`) and the JSON merge style of `json_file` (`:225-240`).
   - **Guarantees**: the model *sees* the user's About me and newest memories every session or prompt.
   - **Doesn't guarantee**: targeted recalls, or saving. Output is capped at 10,000 characters in Claude Code, and
     every prompt waits on a tool call (default `UserPromptSubmit` timeout 30 s; hooks page).
   - **Risks**:
     - Hooks are executable config. Claude Code merges hooks across levels, so this adds to the user's own hooks
       without replacing them.
     - Memory text goes into every prompt, which is a prompt-injection surface ADR-0052 already names
       (`docs/adr/0052-agent-memory-and-skills.md:168-169`).
     - It needs its own switch in Settings, not part of "Add to Claude Code".
   - A `Stop` hook that asks "did the user state a preference you haven't saved?" can nudge saving. It costs a model
     turn every time and can loop, so it is **not recommended**.

5. **Ship Thoth as a plugin** instead of a bare server entry (best-effort, plus hooks if included).
   - One bundle carries the server, a "use Thoth memory" skill, and optionally the hook from option 4.
   - **Claude Code**: plugin hooks and skills load; plugin root `CLAUDE.md` does not
     (https://code.claude.com/docs/en/plugins-reference).
   - **Claude Desktop**: plugin hooks run in Chat conversations, which is the only route past dropped instructions
     (extensions page, "Plugin hooks").
   - **Codex**: install via `/plugins` from a marketplace (https://learn.chatgpt.com/docs/plugins).
   - **Cursor**: a local plugin in `~/.cursor/plugins/local` can carry an `alwaysApply` rule
     (https://cursor.com/docs/plugins). That is the only global, always-on text Thoth can give Cursor.
   - **Installer**: it writes a plugin folder, plus a local marketplace for Claude Code and Codex, instead of
     `mcp add`/`config.toml`.
   - **Risks**:
     - Tool names change to `mcp__plugin_thoth_thoth__*` in Claude Code, which breaks permissions users already
       granted to `mcp__thoth__*`.
     - It is more moving parts per client.
     - Desktop behaviour is documented for third-party deployments and not verified on the consumer app.

6. **Turn off or redirect the client's own memory** (removes the competitor; most intrusive). The settings are:
   - Claude Code: `"autoMemoryEnabled": false` in `~/.claude/settings.json`, or `CLAUDE_CODE_DISABLE_AUTO_MEMORY=1`
     (memory page).
   - Codex: leave `features.memories` off (the default), or set `memories.disable_on_external_context = true`
     (memories page).
   - Claude Desktop: UI only (support article).

   Thoth should **not** write these. They switch off a feature the user may rely on, and they change behaviour in
   every project. Show the user where the setting is, and import their existing memories first (ADR-0052 already
   lists this as an open question, `:200`).

   Pointing Claude Code's `autoMemoryDirectory` at Thoth's `Memory/` folder looks tempting but is not recommended:
   - Claude Code's files use its four types and a `MEMORY.md` index (memory page), not Thoth's six kinds and
     frontmatter (ADR-0052 rules 2–3).
   - Thoth would see foreign files in its folder, and saves would skip Thoth's secret check, history and Undo.

## Risks across all options

- **Overwriting user files**: keep the existing pattern of markers, a `.thoth.bak` backup, an atomic rename, and never
  touching an edited block (`install.rs:83-93`, `:359-382`). Files Thoth fully owns (`~/.claude/rules/thoth.md`, a
  plugin folder) are safer than edits inside the user's own files.
- **Conflict with the user's memory**: two memories split facts between them, and the client's auto memory loads
  first. Tell users plainly that Thoth works best with the client's memory off, and offer import.
- **Consent**: every write outside Thoth's own server entry needs its own visible switch. A hook additionally needs an
  explanation that it runs on every session or prompt. Codex enforces this itself through `/hooks` trust.

---

I did not check: Windsurf, Zed, Cline; whether Copilot Chat sends `serverInstructions` to the model; whether Codex's
model sees namespace descriptions before a tool search; plugin hooks on consumer Claude Desktop. Claude Desktop's
instruction handling rests on closed GitHub issues, because no first-party source exists.
