<p align="center">
  <img src="design/brand/app-icon-dark.svg" width="96" height="96" alt="">
</p>

<h1 align="center">Thoth Notes</h1>

<p align="center">
  Notes as Markdown files you own, shared when you choose, and remembered by your AI agents.<br>
  <a href="https://thothnotes.com">Website</a> ·
  <a href="https://thothnotes.com/#download">Download</a> ·
  <a href="https://thothnotes.com/app/">Web app</a> ·
  <a href="https://thothnotes.com/changelog/">Changelog</a> ·
  <a href="https://thothnotes.com/blog/">Blog</a>
</p>

<p align="center"><b>English</b> · <a href="README.th.md">ภาษาไทย</a></p>

<p align="center">
  <a href="https://github.com/Creaml4tt3/thoth/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/Creaml4tt3/thoth?label=release"></a>
  <a href="LICENSE"><img alt="License: Apache-2.0" src="https://img.shields.io/badge/license-Apache--2.0-blue"></a>
  <img alt="macOS, Windows, Linux" src="https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-lightgrey">
</p>

Thoth is a local-first, open-source knowledge workspace. Your notes are Markdown files you own. Workspaces for
working with others are optional, run on a server anyone can host, and speak an open protocol. AI assistants run on
the command-line tools you already have, and the page changes they propose wait for your approval.

<p align="center">
  <img src="docs/media/review-before-it-is-written.gif" width="820" alt="Claude Code proposes changes to a page. Thoth shows them as a diff and writes nothing until Apply is pressed.">
  <br>
  <sub>Page changes wait for your yes.</sub>
</p>

<p align="center">
  <a href="https://thothnotes.com/#video"><img src="docs/media/showcase-poster.jpg" width="820" alt="Thoth's showcase video: a Markdown page in the Blocks editor, with the sidebar of a Private Space. Opens the video on thothnotes.com."></a>
  <br>
  <sub>▶ <a href="https://thothnotes.com/#video">Watch the 90-second tour</a> (English and Thai, with captions)</sub>
</p>

## Features

- **A memory your agents share.** Claude Code, Codex, Cursor and other MCP clients keep what they learn about you
  as Markdown in your notes, and any of them can recall it. Optional local meaning search finds a memory by what it
  means, in English and Thai, without a server. By default agents save memories on their own; you can undo them, or
  choose to review each one first.
- **Your notes are files.** A Private Space is a folder of Markdown files on your computer. It works offline, needs
  no account, and stays readable in any text editor, even if you stop using Thoth.
- **Blocks and Plain, one file.** Write with blocks, a slash menu and toggles, or switch to Plain to edit the
  Markdown itself with a live preview. Switching never rewrites text you did not touch.
- **Bring your notes.** Import a Notion export or an Obsidian vault. Links are kept, and a report lists anything that
  could not come across.
- **Shared workspaces.** Copy or move pages and whole folders into a workspace to work with others, as owners,
  editors or viewers. Earlier versions of each page are kept.
- **No silent overwrites.** Thoth saves only if the page is still the version you opened. If someone or another app
  changed it, you choose: keep mine, keep theirs, or keep both.
- **AI edits you review first.** The Agent Hub runs Claude Code or Codex, which you install yourself, on the pages
  you pick. Each proposed change is shown as a diff, and nothing is written until you choose Apply.
- **Connected apps.** An MCP server lets AI tools such as Claude Desktop or Cursor search and read the pages you
  share, and propose changes that you review in Thoth before anything is written, unless you approve all changes from
  one app. Off until you switch it on.
- **An open protocol.** Clients and servers talk over a documented REST API with an OpenAPI description and a
  conformance suite, so anyone can build another server or client.
- **English and Thai**, in the apps and on the website.

## Install the desktop app

Download the latest version from **[thothnotes.com](https://thothnotes.com/#download)** or the
[GitHub releases](https://github.com/Creaml4tt3/thoth/releases/latest). The app tells you when a new version is out
and can update itself.

| Platform | File |
| --- | --- |
| macOS 11 or later (Apple silicon and Intel) | `Thoth_<version>_universal.dmg` |
| Windows x64 | `Thoth_<version>_x64-setup.exe`, or `Thoth_<version>_x64_en-US.msi` |
| Linux x64 | `Thoth_<version>_amd64.AppImage`, or `Thoth_<version>_amd64.deb` for Debian and Ubuntu |

Every release has a `SHA256SUMS` file next to the installers.

The builds are not signed with a paid developer certificate yet, so the first launch asks once:

- **macOS** may say it cannot check the app for malicious software. Open **System Settings → Privacy & Security**
  and choose **Open Anyway**.
- **Windows:** Edge may hold the download ("isn't commonly downloaded"): choose **… → Keep → Show more → Keep anyway**.
  Then SmartScreen may warn about an unknown publisher: choose **More info → Run anyway**.
  [Why](https://thothnotes.com/code-signing/)
- **Linux AppImage:** make the file executable (`chmod +x Thoth_*.AppImage`), then run it.

To use the AI assistant, install [Claude Code](https://docs.claude.com/en/docs/claude-code/overview) or
[Codex](https://github.com/openai/codex) yourself and sign in to it; Thoth finds it and runs it for you.

## The MCP server

The app comes with an MCP server, `thoth-mcp`, so there is nothing more to install. In Thoth, open
**Settings → Connected apps** and choose **Set up** next to Claude Code, Codex and ChatGPT, Claude Desktop or Cursor. It
shares the Private Space you have open, and Thoth asks before an app reads it for the first time. The tools work while Thoth is open. The memory tools can
also work while it is closed, if you allow that. The [agents guide](docs/user/agents.md) has every step.

[![Thoth Notes MCP server – quality and maintenance score on Glama](https://glama.ai/mcp/servers/Creaml4tt3/thoth/badges/score.svg)](https://glama.ai/mcp/servers/Creaml4tt3/thoth)

You can browse the tools and their quality score on [Glama](https://glama.ai/mcp/servers/Creaml4tt3/thoth).

## Try the web app

The [web app](https://thothnotes.com/app/) opens workspaces on a free **demo server**. Sign in with Google or GitHub.
The demo has limits (3 workspaces per account, 10 members and 200 pages per workspace), accounts unused for 90 days are deleted, and
the demo may be reset, so keep anything important in your Private Space. The desktop app can use the demo server
too (Settings → Servers).

## Host your own server

The server is the same one that runs the demo, without its limits: one container (Node.js 24) and PostgreSQL 14 or
newer. Images for `linux/amd64` and `linux/arm64` are on `ghcr.io/creaml4tt3/thoth-server`. Docker and Podman both
work, and no checkout is needed:

```sh
mkdir thoth && cd thoth
curl -fsSLO https://raw.githubusercontent.com/Creaml4tt3/thoth/main/compose.yaml
printf 'THOTH_DB_PASSWORD=%s\n' "$(openssl rand -hex 24)" > .env && chmod 600 .env   # keep it: the database is created with it
docker compose up -d                                   # or: podman compose up -d
docker compose exec server node src/cli.ts create-user --name "Ada"                 # prints the user ID
docker compose exec server node src/cli.ts create-workspace --name "Team"           # prints the workspace ID
docker compose exec server node src/cli.ts add-member --workspace <workspace-id> --user <user-id> --role owner
docker compose exec server node src/cli.ts create-token --user <user-id> --out /data/ada.token
```

The server listens on `http://127.0.0.1:8080`. In the desktop app, open **Settings → Servers → Add server** with
its address and the token (`docker compose cp server:/data/ada.token .`).

**Already have PostgreSQL and a sign-in provider** (Keycloak, Authentik, Zitadel, Entra ID, Google, GitHub)? Use
[`compose.external.yaml`](compose.external.yaml) with a `server.env` from [`server.env.example`](server.env.example):
the server alone, and people sign in with their own accounts.

**[The self-hosting guide](docs/deploy/self-host.md)** covers both setups step by step, plus HTTPS (Caddy, nginx),
scheduled maintenance, backups and restore, upgrades and pinning a version, and a web client for your server. Every
setting is in [`apps/server/README.md`](apps/server/README.md); the hosted demo's own setup (Vercel and Neon) is in
[`docs/deploy/trial.md`](docs/deploy/trial.md).

## Build from source

Requires Node 24 or later, [pnpm](https://pnpm.io) (`corepack enable`), and Rust 1.94 or later with the
[Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your system.

```sh
git clone https://github.com/Creaml4tt3/thoth && cd thoth
pnpm install
pnpm --filter @thoth/desktop tauri dev     # run the desktop app
pnpm --filter @thoth/desktop tauri build   # build installers for this machine
```

Checks:

```sh
pnpm check          # typecheck, schema and OpenAPI drift checks, all unit and integration tests
pnpm test           # tests only
pnpm e2e            # Playwright: the real UI on the real Rust host (needs: npx playwright install chromium-headless-shell)
pnpm test:server    # the server against PostgreSQL in Podman
pnpm schemas        # regenerate protocol/schemas from the Zod schemas
```

Packages ship TypeScript source and run directly on Node's type stripping. Use erasable syntax only: no enums,
namespaces or parameter properties.

## Repository layout

```text
apps/
  desktop/              The desktop app: React UI (Vite) and src-tauri/, the Tauri 2 shell
  web/                  The web client for one workspace server
  server/               The reference workspace server: Fastify 5 and PostgreSQL, admin CLI, Containerfile
crates/
  thoth-host/           Rust host: scoped file access, SQLite, file watcher, agent runner, updates
  thoth-mcp/            The MCP server for other apps (ADR-0021, ADR-0048)
packages/
  domain/               IDs, paths, hashing, core entity schemas
  content/              Markdown and frontmatter parsing, link resolution and rewriting
  editor/               Tiptap schema and the byte-preserving Markdown serializer
  local-store/          The Private Space: atomic compare-and-swap writes, journal, SQLite and FTS5 index
  importer-core/        ZIP reader, safe sources, the staged and resumable import pipeline
  importer-notion/      Notion exports
  importer-obsidian/    Obsidian vaults
  transfer/             Copy and move between the Private Space and workspaces, with crash recovery
  workspace-protocol/   The workspace protocol's Zod schemas and route registry
  workspace-client/     A typed client for the protocol
  agent-core/           The Agent Hub: run records, context staging, review and apply
  agent-claude/         The Claude Code adapter
  agent-codex/          The Codex adapter
  platform/             The platform contract between the UI and the host
  app-ui/               UI shared by the desktop app and the web client, and the English and Thai strings
  ui/                   Design tokens ("Ink & Moon")
protocol/               openapi.yaml, JSON schemas and the conformance suite
docs/
  adr/                  Architecture decision records: why things are the way they are
  architecture/         Content contract, import research, the implementation plan
  protocol/             The workspace protocol and sign-in
  deploy/               Releasing, and the hosted demo
  legal/                Privacy notice and terms of the hosted demo and website
design/                 Brand files and the design notes
tests/                  End-to-end, port contract, protocol and release tests, and fixtures
```

## Documentation

- [Architecture decision records](docs/adr/README.md): every design decision and its reasons.
- [Workspace protocol](docs/protocol/README.md) and its [OpenAPI description](protocol/openapi.yaml).
- [Server](apps/server/README.md): configuration, sign-in, containers and the admin CLI.
- [Releasing](docs/deploy/release.md): how versions are built, signed and published.
- [Design notes](design/DESIGN.md): the look, the type and the motion rules.

## Contributing

Contributions are welcome. Read [`CONTRIBUTING.md`](CONTRIBUTING.md) first: commits need a DCO sign-off
(`git commit -s`), and a change to a recorded decision needs an ADR. Bugs and ideas are welcome as
[GitHub issues](https://github.com/Creaml4tt3/thoth/issues), or through **Send feedback** in the app.

To report a security problem, please do not open an issue: email **security@thothnotes.com** (see
[`SECURITY.md`](SECURITY.md)).

## License

[Apache-2.0](LICENSE). See [ADR-0011](docs/adr/0011-license-and-contribution-policy.md) for the license and
contribution policy.

Thoth is built by Teekayu Poongkawabutr (Creaml4tt3). How and why it was made:
[creaml4tt3.me/projects/personal-thoth](https://creaml4tt3.me/projects/personal-thoth).
