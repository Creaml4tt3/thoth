# ADR-0064: The Thoth CLI

- **Status:** Accepted 2026-12-10 (owner decision: CLI v1 ships in 0.16.0, option A)
- **Date:** 2026-12-10
- **Deciders:** owner (ship it, and how it reaches the notes); the details are this ADR's.
- **Builds on:** ADR-0021 (Connected apps), ADR-0048 (proposals), ADR-0052 (agent memory, closed mode), ADR-0057
  (opening files from the system).

## Context

Scripts and agents that have a shell but no MCP (cron, CI, sandboxed agents) cannot use Thoth's memory. Note apps
that ship a CLI put it inside the app and offer a PATH step. The question was how a CLI reaches the notes:

- **A.** The same socket and closed mode as `thoth-mcp`, so every Connected apps rule applies unchanged.
- **B.** Read the `.md` files directly: no consent, no sharing ticks, no review, and writes would race the app's
  compare-and-swap writes (ADR-0005).
- **C.** A team server's API: needs token storage and a consent story of its own.

## Decision

1. **Option A.** `thoth` is a second program of the `thoth-mcp` crate. It shares `relay.rs` (now in the crate's
   library) and `thoth_host::mcp::closed`, adds no dependency, and parses its arguments by hand. Each command is one
   request `{"v":1,"app":"Thoth CLI","tool","arguments"}` on the same user-only socket or pipe.
2. **Ten commands.** `status`, `search`, `read`, `ls`, `new`, `append [--today] [--heading]`, `recall`, `remember`,
   `memories`, `open`. Global `--json` (prints the tool's structured answer) and `--space <name>`; `--help` for each.
   `new`, `append` and `remember` read their text from stdin when it is not on the command line. (0.21.0, ADR-0070 rule 10:
   `connect [app]` is the eleventh. It sends no request, and changes an app's settings, never the notes.)
3. **Exit codes.** 0 ok; 1 error; 2 Thoth not running or Connected apps off; 3 this app is denied; 4 saved as a
   proposal waiting for review (it prints "Waiting for your review in Thoth").
4. **Safety rules**, the same as the MCP's:
   1. Same socket, same checks. No file of a Private Space is read or written by the CLI. With Thoth closed, only what
      `thoth_host::mcp::closed` serves, and only when the user ticked "while Thoth is closed".
   2. Same consent. The user allows or denies "Thoth CLI" in Thoth's window, like any app. Deny is exit 3; the CLI
      never retries around it. As ADR-0021 says, a name is consent, not authentication.
   3. Never bypasses review. `new` and `append` are proposals. There is no `--yes`, `--apply`, `edit`, `delete` or
      `forget`.
   4. Memories follow the user's switches. `remember` saves without review only when "Agents save memories without
      asking" and the app's own switch are on, else it is a proposal (exit 4). The 4 KB cap, the daily limit and the
      `LOOKS_LIKE_SECRET`, `FORGOTTEN` and `STATED` refusals are shown as messages, never worked around.
   5. Only shared Private Spaces: the app's answers never name the others, and `status` names none at all.
   6. Never prints secrets or anything of the socket but the answer. It stores no token. Control characters in an
      answer are shown as `�` on a terminal.
   7. The socket accepts at most 2,162,688 bytes (2 MiB + 64 KiB), including the JSON envelope, escaping and line ending.
      The CLI applies that cap to stdin and files before encoding the request. Answers are at most 1 MiB.
5. **`status`** works with Thoth closed: a socket probe, the saved switches (`thoth_host::mcp::switches`) and the
   modules' `state.json`. It reports whether Thoth answers, Connected apps, closed mode, whether "Thoth CLI" was
   allowed, and whether OCR and meaning search are installed. It sends no request.
6. **`open <file>`** hands the file to Thoth the way Open With does (ADR-0057), which checks it again: `open -b
   com.thothnotes.desktop` on macOS; on Windows and Linux the app's program with the file as its argument, which
   single-instance passes to a running Thoth.
7. **Bundled next to `thoth-mcp`** (`externalBin`, `scripts/build-mcp-sidecar.ts`; one `cargo build -p thoth-mcp`
   builds both). The Windows installer sets a running `thoth.exe` aside as it does `thoth-mcp.exe`.
8. **"Use Thoth from the terminal"** in Settings → Connected apps puts it on PATH without admin rights and says
   exactly what it changed:
   - macOS, and Linux outside an AppImage: a link `~/.local/bin/thoth`;
   - Linux AppImage: a copy there (the AppImage's folder changes on every run), made again when the app starts after
     an update, and the AppImage's path recorded for `thoth open`;
   - Windows: the app's folder added to the user's PATH (`HKCU\Environment`).

   If `~/.local/bin` is not on PATH (the app's own, or a shell profile that names it), the card shows the line to add
   and where. What was made is recorded in `<data>/mcp/terminal.json`; turning the switch off removes only that, and
   never a `thoth` or a PATH entry that was there before.

## Left for later

- Team server access, Team memory and workspace pages from the shell (option C).
- `proposals [id]`, so a script can wait for the user's Apply; added if v1 use shows scripts need it.
- `edit`, `forget`, `update_memory`, skills, export or backup, module install, OCR of a file, a TUI, shell completion,
  `help --json`, `--dry-run` (every page change is already a proposal).
- A link in `/usr/local/bin` with an admin prompt on macOS.
- Removing the Windows PATH entry when Thoth is uninstalled (the entry then names a missing folder, which is harmless).

## Consequences

- Agents with only a shell get the same memory with no setup file, under the same rules.
- `thoth` on Windows and Linux was checked by tests and type checks only, not on a Windows or Linux machine, until
  someone runs it there.
