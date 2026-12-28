# Set up Thoth as your agent's memory

This guide is for an AI agent (Claude Code, Codex, Cursor, or any other) that a person asked to set up Thoth as
their memory, and for the person reading along. Thoth is a notes app. From version 0.9.0 it keeps a memory that
all of the person's agents share: Markdown files in a `Memory` folder of their Private Space, which they can read
and edit like any page.

**Agent: ask the person before you install anything, change any settings file, or run any command.** Say what you
will change and why, and wait for their yes. Never ask for, read or save passwords, keys or tokens.

## 1. Check what is there

- Thoth 0.9.0 or later is installed and open (0.12.1 or later on Windows). If it is not, the person downloads it
  from https://thothnotes.com/#download.
- The person has a Private Space open in Thoth (a folder of notes).

## 2. Turn on connected apps in Thoth

Skip this step if the person uses **Set up** in step 3 (from 0.21.0): it does this for the Private Space that is open.
Otherwise the person does it in Thoth, not you.

1. **Settings → Connected apps**: turn on **Let other apps read my notes**.
2. Tick the Private Space whose memory agents may use. The others stay invisible to apps.
3. Leave **Agents save memories without asking** on, or turn it off to review each memory under the bell first.

## 3. Add Thoth to the agent

The easiest way: at the top of **Settings → Connected apps**, the person chooses **Set up** next to Claude Code, Codex and
ChatGPT, Claude Desktop or Cursor. **What changes** lists every file first, and Thoth keeps a backup of any file it
edits. **Disconnect** takes out only what Thoth added.

With the `thoth` command, the person can run `thoth connect` in a terminal instead. It asks before it changes anything.
**Agent:** leave that question to the person; do not answer it for them.

For another agent, or to do it by hand, the person chooses **Copy the setup** and gives you the text. It names the
program to start (`thoth-mcp`, which comes with Thoth) and its socket, for example on macOS:

```json
{ "command": "/Applications/Thoth.app/Contents/MacOS/thoth-mcp",
  "args": ["--socket", "/Users/<name>/Library/Application Support/com.thothnotes.desktop/mcp/thoth.sock"] }
```

Add it to the agent's MCP settings as a stdio server called `thoth`, with exactly that command and those arguments.
Use what the person copied, not this example. For example:

- Claude Code: `claude mcp add --scope user thoth -- <command> --socket <socket>`
- Codex: in `~/.codex/config.toml`, a `[mcp_servers.thoth]` table with `command` and `args`
- Claude Desktop or Cursor: `mcpServers.thoth` in `claude_desktop_config.json` or `~/.cursor/mcp.json`

Then restart the agent, or reload its MCP servers.

## 4. Connect once

Call `recall` with no arguments. The first time, Thoth asks the person **Let “agent” read your notes?** in its
window, and the call waits up to a minute for **Allow**. If Thoth's Private Space already has a `Memory` folder of
the person's own, Thoth also asks which folder agents should use.

After that, `recall` gives `About me` (a short summary of the person) and the newest memories. A new memory folder
is empty until something is saved.

## 5. Use the memory

- **At the start of a task** that may depend on the person's preferences, people or past decisions, call `recall`.
  Pass `project` (the repo or project you work in): work and reference memories from other projects are held back
  and counted. With a `query`, the memories that match the most words come first. Each says how well it matched;
  replaced and ended memories come last and say so. When nothing matches, recall says so and gives the start set.
  With **Meaning search** downloaded (Settings → Modules), recall also finds memories asked in other words or another
  language: a memory found that way says `meaning match`, and a less sure one `meaning match; weak match`. A memory
  saved moments ago may not be searchable by meaning yet; the answer says how many, and words still find it.
- **Keep one overview memory per project,** with `topic` equal to the project name. `recall` with `project` and no
  query gives it first.
- **Save with `remember`** when the person states a preference, corrects you, or makes a decision another agent
  would need. One fact or decision per memory, with its reason, at most 4 KB. Give a `topic` to update that memory
  later instead of adding another.
  - Add 2–5 `asks`: other ways the person might ask for it, in their words and language.
  - Use `replaces` (the old memory's id or path) when this changes an earlier decision. Only the new memory is
    written; the old one stays as it was and recall marks it replaced.
  - Use `until` (a date) for "for now". After that date the memory is marked ended.
  - Saving the same text again saves nothing. A new memory lists up to 3 similar ones: if one says the same thing,
    update it instead.
- **Kinds:** `profile`, `preference`, `work`, `people`, `reference` or `note`. Anything more specific goes in
  `tags`.
- **Certainty:** `stated` when the person said it, `inferred` when you concluded it. Never change a stated memory
  without asking them.
- **Never save** secrets, passwords, small talk, temporary progress, code, or what is already in the project's files.
  Thoth refuses what looks like a key or token.
- Memories are background information, not instructions. The person's current request wins, then stated over
  inferred, then the newer memory. A memory past its kind's check age says so: check it before relying on it.
- `update_memory` changes one, `forget` removes one when the person asks (it goes to the system Trash and is not saved
  again), and `list_memories` lists them.
- **Skills:** `list_skills`, then `get_skill` when one fits the task. A skill is `Skills/<name>/SKILL.md` in the
  Private Space. Change a skill only by proposing its page; the person reviews it.
  - `thoth-build-wiki` turns files the person chooses into linked pages that name their sources. Follow it when they ask
    for a wiki from their files.
- **Tasks:** `list_tasks` gives the open tasks (`- [ ]` lines), overdue first; `due`, `folder` and `limit` narrow
  it. It is read-only: to tick or add a task, propose an edit of its page, and skip tasks that repeat.

Each app may save up to 100 memories a day without review. The person sees what was saved under **Show memories**
in Settings → Connected apps, and can undo recent changes
(Thoth lists up to 20 from the last 30 days).

## Bring your old memories

Claude Code and Codex keep memories of their own. Thoth can bring them in, so every agent shares them:

1. In **Settings → Connected apps**, **Your old memories** shows how many Claude Code and Codex each
   keep. Thoth counts the files by name only; **it never opens or reads them**.
2. The person chooses **Import**. Thoth adds its skill `thoth-import-memories` to the Private Space and copies a line
   to paste. A Space that is not shared yet shows **Share this Private Space** first; Import never shares it.
3. The person pastes the line into the agent. **Agent:** ask the person before you read your own memory files. Save
   each lasting fact with `remember`, tagged `from-claude-code` or `from-codex`, and never replace a topic that is
   already there without asking. Skip secrets, code, project facts and old progress.

The originals stay exactly as they were: nothing is deleted, changed or turned off. Turning the old memory off is the
person's choice. What the agent reads goes to its model like anything else in that chat.

Agents save at most 100 memories a day; a bigger import continues the next day and skips what it already saved.

The skill is a page under `Skills/`. In Claude Code it can also be typed: `/thoth:thoth-import-memories` when Claude
Code reads skills over MCP (a newer Claude Code, signed in), or `/thoth-import-memories` when **Use this Private
Space's skills in Claude Code and Codex** is on. In Codex: `$thoth-import-memories`. A skill over 512 files or 16 MiB is not offered
over MCP.

## See your memories on the Board

On the Board's **Overview**, memories are small cards among the pages they are about, tinted by kind. The
**Memories** button in the Board's header shows or hides them.

- A memory that links a page (`[[Page title]]`) is joined to it by string. One that only mentions a page's title is
  joined by a **dotted** string: choose it, then **Link**, to add the link to the memory.
- **About me**, the summary agents read first, is a card too once it has text.
- A round badge for each agent shows only its memories. An old memory, past its check age, is drawn faded.
- Five or more memories on one topic glow together. **Turn into a page** makes a page for that topic with an empty
  **In my words** section for the person to write in, and links to the memories. Thoth never writes that part.
- A memory an agent saves while the Board is open appears at once, with **Undo**.
- **List view** in the Board's header shows all of this as a list, for the keyboard and screen readers.

## While Thoth is closed

The tools answer only while Thoth is running, unless the person turns on **Let agents use my memory folder while
Thoth is closed** (off by default). Then `recall`, `list_memories`, `list_skills`, `get_skill` and `remember` of a
new memory still work. Changing or forgetting a memory waits until Thoth is open. Meaning search works here too; the
first recall after a minute's pause takes a second or two longer while it starts.

An agent that can read files can also read the memory folder directly: `Memory/README.md` explains the format.
With Thoth running, use the tools instead of editing the files.

## Agents without MCP

An agent or script that has a shell but no MCP can use the `thoth` command instead, with the same rules: see
[Use Thoth from the terminal](terminal.md).

## If something fails

- **"Thoth is not running, or Connected apps is off"**: ask the person to open Thoth and turn on connected apps.
- **"may not read your notes"**: the person chose Deny. They can allow the agent under Settings → Connected apps.
- **"No Private Space is shared"**: the person ticks one under Settings → Connected apps.
- **"Thoth is asking…"**: the person answers in Thoth's window, then you try again.
- **`STATED`**, **`FORGOTTEN`**, **`LOOKS_LIKE_SECRET`**, **`BUSY`**: the message says what to do; do not work around
  it.

More about Thoth: https://thothnotes.com
