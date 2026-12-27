# Use Thoth from the terminal

The `thoth` command reads your notes and memories from a terminal, a script or an agent that has a shell but no MCP.
It asks Thoth the same way a connected app does, so the same rules apply: only the Private Spaces you share, your
Allow or Deny, and your review of every page change.

## Turn it on

1. In **Settings → Connected apps**, turn on **Let other apps read my notes** and tick the Private Spaces to share.
2. Turn on **Use Thoth from the terminal**. Thoth says what it changed:
   - macOS and Linux: a link (in an AppImage, a copy) at `~/.local/bin/thoth`. If your terminal does not look in
     `~/.local/bin` yet, Thoth shows the line to add to your shell's profile, such as
     `export PATH="$HOME/.local/bin:$PATH"` in `~/.zshrc`.
   - Windows: Thoth's folder in your PATH, for you only. Open a new terminal to use it.
3. Run `thoth status`. The first command that reads your notes makes Thoth ask **Let “Thoth CLI” read your notes?**.
   Choose **Allow**.

Turning the switch off removes only what Thoth added. A `thoth` that was already there is never replaced.

## Commands

| Command | What it does |
|---|---|
| `thoth status` | Whether Thoth answers, the Connected apps switches, and whether OCR and meaning search are installed. Works with Thoth closed. |
| `thoth search <words> [--limit N]` | Searches the shared Private Spaces. |
| `thoth read <path or id>` | Prints a page's Markdown, such as `thoth read Projects/Plan.md`. |
| `thoth ls [folder]` | Lists the pages, or those in one folder. |
| `thoth new <path> [--file F]` | Proposes a new page, with the text from the file or piped in. |
| `thoth append (<path> \| --today) [--heading H] [text]` | Proposes text to add to a page or to today's daily note. |
| `thoth recall [words] [--project P] [--kind K]` | The memories that fit. |
| `thoth remember <text> --kind K [--topic T] [--tag X]` | Saves a memory, as your switches allow. |
| `thoth memories [--kind K]` | Lists your memories, newest first. |
| `thoth tasks [--due overdue\|today\|upcoming\|none] [--folder F] [--limit N]` | Lists the open tasks, overdue first ([tasks.md](tasks.md)). |
| `thoth open <file.md>` | Opens a Markdown file in Thoth. |
| `thoth connect [app]` | Lists the AI apps on this computer, or sets one up. Works with Thoth closed. |

The request limit is 2,162,688 bytes (2 MiB + 64 KiB), including arguments, JSON escaping and the line ending.
The CLI reads at most that much from stdin or a file. Escaping may reduce how much text fits. Answers are at most 1 MiB.

Every command takes `--json`, which prints the answer as JSON for scripts, and `--space <name>` for one Private Space.
`thoth <command> --help` explains each one.

`thoth new` and `thoth append` never write anything themselves. Each change waits under the bell until you choose
**Apply** or **Decline**, and the command prints **Waiting for your review in Thoth**. There is no command that edits,
deletes or forgets.

```sh
echo "- called the bank" | thoth append --today --heading Done
thoth recall "release steps" --project thoth --json
```

## Set up an AI app

`thoth connect` lists the AI apps found on this computer. `thoth connect cursor` sets one up, as **Set up** does in
Settings: it names each file it will change, says which one gets a backup, and asks `Continue? [y/N]`. Anything but `y`
changes nothing. The apps are `claude-code`, `codex` (Codex and ChatGPT), `claude-desktop` and `cursor`.

- It never shares a Private Space and never allows an app. Do both in Thoth.
- Outside a terminal, such as in a script, it says what it would change and changes nothing (exit code 1). With `--json`
  it prints the same as JSON.
- An entry you changed by hand is left alone. An older one from another copy of Thoth is brought up to date.
- In a Linux AppImage, use Settings → Connected apps instead.

## Exit codes

| Code | Meaning |
|---|---|
| 0 | Done. |
| 1 | Something failed; the message says what. |
| 2 | Thoth is not running, or Connected apps is off. |
| 3 | You chose Deny for Thoth CLI. Allow it under Settings → Connected apps. |
| 4 | Saved as a proposal that waits for your review in Thoth. |

## While Thoth is closed

Only `status`, `open` and `connect` work, unless you turned on **Let agents use my memory folder while Thoth is closed**. Then
`recall`, `memories` and `remember` (a new memory) work too, as they do for other agents. An alternate socket specified
with `--socket` is for live connections only.
