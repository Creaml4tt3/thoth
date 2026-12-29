# Architecture Decision Records

This directory holds the Architecture Decision Records (ADRs) for Thoth. ADR
topics follow spec section 16 of the architecture handoff (v0.2). The spec's
section 2 ("Locked decisions") is the baseline; an ADR may refine it but must not
contradict it. Changing a locked decision requires a new ADR stating the
trade-off.

## Index

| No. | Title | Status |
| --- | ----- | ------ |
| [0001](0001-markdown-private-space-source.md) | Markdown as portable Private Space source | Accepted |
| [0002](0002-canonical-content-model-and-editor-serialization.md) | Canonical content model and editor serialization | Accepted (editor part accepted 2026-10-21) |
| [0003](0003-stable-logical-identity-vs-physical-location.md) | Stable logical identity vs physical location | Accepted |
| [0004](0004-workspace-protocol-and-capability-negotiation.md) | Workspace protocol and capability negotiation | Proposed (finalize in phase P2) |
| [0005](0005-revision-based-synchronization-and-conflict-resolution.md) | Revision-based synchronization and conflict resolution | Proposed; extended by 0041 |
| [0006](0006-transfer-lifecycle-idempotency-and-recovery.md) | Transfer lifecycle, idempotency, and recovery | Proposed (implementation phase P3) |
| [0007](0007-agent-adapter-contract-and-execution-security.md) | Agent adapter contract and execution security | Accepted for the Claude Code adapter, decisions of 2026-10-25 (owner to confirm); Proposed for Codex, OS-level sandboxing, answers and sessions, and conversations (2026-10-26) |
| [0008](0008-desktop-runtime-web-client-and-local-bridge.md) | Desktop runtime, web client, and local bridge | Accepted for Tauri 2 + Rust, shared React/TS/Vite UI, and Rust-hosted ports (2026-10-21); Proposed for the local bridge |
| [0009](0009-workspace-authorization-and-sharing-semantics.md) | Workspace authorization and sharing semantics | Proposed (phase P2) |
| [0010](0010-notion-obsidian-import-format-and-compatibility-policy.md) | Notion/Obsidian import format and compatibility policy | Accepted |
| [0011](0011-license-and-contribution-policy.md) | Open-source license and contribution policy | Accepted 2026-10-22: Apache-2.0, DCO |
| [0012](0012-plain-markdown-editor-mode.md) | Plain Markdown editor mode beside the block editor | Accepted 2026-10-22 |
| [0013](0013-authentication-hosted-trial-and-website.md) | Authentication (OIDC), a hosted trial server, and the project website | Accepted 2026-10-22 (limits and hosting in ADR-0014) |
| [0014](0014-hosted-trial-deployment-and-sign-in-broker.md) | Hosted trial deployment (Vercel + Neon) and the sign-in broker | Accepted 2026-10-22 |
| [0015](0015-website-web-client-and-analytics.md) | Website, trial-only web client, and analytics (GA4) | Accepted 2026-10-24 |
| [0016](0016-editor-ux-text-styles-order-tabs-and-themes.md) | Text styles, page order, folders, tabs and themes | Accepted 2026-10-24 |
| [0017](0017-page-kind-in-the-workspace-protocol.md) | Page kind in the workspace protocol | Accepted 2026-10-25 |
| [0018](0018-notifications.md) | Notifications: in-app list, mascot, system notifications | Accepted 2026-10-25; cards told outside the window by 0071 |
| [0019](0019-tab-order-and-windows.md) | Tab order and windows | Accepted 2026-10-26; amendment (live tab preview, tab width, sidebar sections) Proposed 2026-10-26 |
| [0020](0020-links-from-pasted-urls-and-link-previews.md) | Links from pasted URLs and link previews | Accepted 2026-10-26 |
| [0021](0021-connected-apps-read-only-mcp-server.md) | Connected apps: a read-only MCP server | Accepted 2026-10-26 |
| [0022](0022-update-notice.md) | Update notice: a popup when a new desktop version is out | Accepted 2026-10-26; rule 1 superseded by 0034 |
| [0023](0023-public-read-only-share-links.md) | Public read-only share links for workspace pages | Accepted 2026-10-25; SVG pictures amendment Proposed 2026-10-28 |
| [0024](0024-workspace-members-and-invite-links.md) | Workspace members and invite links | Accepted 2026-10-26 |
| [0025](0025-several-workspaces-per-account.md) | Several workspaces per account: create, rename, delete, restore | Accepted 2026-10-26 |
| [0026](0026-blog-and-changelog-on-the-website.md) | A blog and a changelog on the website | Proposed 2026-10-26 |
| [0027](0027-favorites-and-pinned-tabs.md) | Favorites and pinned tabs | Proposed 2026-10-26 |
| [0028](0028-images-in-pages.md) | Images in pages | Proposed 2026-10-26 |
| [0029](0029-home-tab-and-recent-pages.md) | Home tab and recent pages (desktop: Home is the Private Space picker, amendment 2026-10-28; a new tab lists recent pages and favorites, 2026-10-29; the last Private Space reopens at launch, 2026-11-20) | Proposed 2026-10-27, amended 2026-10-28, 2026-10-29 and 2026-11-20 |
| [0030](0030-split-view-two-panes.md) | Split view, two panes side by side | Proposed 2026-10-27 |
| [0031](0031-thothnotes-domain-and-bundle-identifier.md) | thothnotes.com, and the bundle identifier com.thothnotes.desktop | Proposed 2026-10-27 |
| [0032](0032-first-run-welcome-pages-and-tour.md) | First run: Welcome pages and a tour of the basic tools | Proposed 2026-10-27 |
| [0033](0033-feedback-from-users.md) | Feedback from users, in the apps and on the website | Proposed 2026-10-27 |
| [0034](0034-in-app-updates.md) | In-app updates: signed, downloaded when the person clicks Update | Accepted 2026-10-28 |
| [0035](0035-delete-pages-and-folders.md) | Deleting pages and folders: the system Trash, and workspace pages for everyone | Proposed 2026-10-29; rule 5 refined by 0059 |
| [0036](0036-download-a-page-as-markdown.md) | Download a page as Markdown: the host's Save as, the browser's download | Proposed 2026-10-29 |
| [0037](0037-sidebar-new-items-folder-colors-and-switcher.md) | New items from the trees' menus, the target folder, folder colors and the space switcher | Accepted 2026-10-29 |
| [0038](0038-moving-between-spaces-and-opening-links.md) | Moving pages between spaces, and opening links in a page | Proposed 2026-10-29 |
| [0039](0039-public-code-repository-and-private-website.md) | A public code repository, and the website in a private one | Proposed 2026-10-29 |
| [0040](0040-local-log-and-problem-reports.md) | A local log, and problem reports with it | Accepted 2026-10-31 |
| [0041](0041-safer-editing-together.md) | Safer editing together: change notices, presence and live updates (CRDT co-editing deferred) | Proposed 2026-11-01; open question answered by 0059 |
| [0042](0042-teams-manager-role-and-folder-visibility.md) | Teams in workspaces, a Manager role, and folder visibility | Proposed 2026-11-01 |
| [0043](0043-manager-rights-and-page-trash.md) | What managers may do, and a Trash for pages | Proposed 2026-11-01 |
| [0044](0044-shrinking-images-before-upload.md) | Shrinking images before they are uploaded to a workspace | Proposed 2026-11-02, not scheduled |
| [0045](0045-switching-from-obsidian-on-thoths-terms.md) | Switching from Obsidian, on Thoth's own terms | Accepted 2026-11-02; "no graph view" amended by 0056 |
| [0046](0046-index-outside-the-notes-folder.md) | The search index lives outside the notes folder | Accepted 2026-11-02; the data folder also holds `spaces/` (0059) |
| [0047](0047-duplicate-pages-and-folders.md) | Duplicating pages and folders | Proposed 2026-11-02 |
| [0048](0048-connected-apps-propose-changes.md) | Connected apps propose changes, reviewed in Thoth | Accepted 2026-11-02; rule 4 amended by 0071 |
| [0049](0049-at-links-to-pages-folders-and-people.md) | "@" to link pages, folders and people | Proposed 2026-11-01 |
| [0050](0050-connections-and-today.md) | Connections and Today | Proposed 2026-11-03 |
| [0051](0051-timeline-folders-you-use-and-daily-notes.md) | Timeline, a folder you already use, and daily notes your way | Proposed 2026-11-04 |
| [0052](0052-agent-memory-and-skills.md) | Agent memory and skills in Thoth | Accepted 2026-11-07; import and skills over MCP by 0058; setup (rule 10) by 0070 |
| [0053](0053-papyrus-black.md) | Papyrus Black, the colour system for the app and the site | Accepted 2026-11-15 |
| [0054](0054-hooded-ibis-mascot.md) | The hooded ibis replaces Moon Crown as the mascot | Accepted 2026-11-18 |
| [0055](0055-ocr-module.md) | The OCR module: engine, models, PDF renderer and the broken-text check | Accepted 2026-11-19 |
| [0056](0056-board.md) | Board, sticky notes for pages and string for their links (amends 0045's "no graph view") | Proposed 2026-11-20; memories on the Overview by 0058; rules 2 and 6 amended by 0066 |
| [0057](0057-opening-markdown-files-from-the-system.md) | Opening Markdown files from the system (Open With) | Accepted 2026-11-26 |
| [0058](0058-second-brain.md) | Second brain: agents use Thoth, import, and memories on the Board (amends 0052, 0056) | Accepted 2026-11-30 |
| [0059](0059-page-history-and-backups.md) | Page history and backups on this computer, and history for workspace pages (refines 0035, 0046) | Proposed 2026-12-01 |
| [0060](0060-page-templates.md) | Page templates: template or blank at "New page", starters written on first use (refines 0050, 0051) | Accepted 2026-12-03 |
| [0061](0061-memory-recall-phase-1.md) | Agent memory recall, Phase 1: coverage ranking, `asks`, replaced and ended memories, project scope (amends 0052) | Accepted 2026-12-07 |
| [0062](0062-memory-meaning-search.md) | Agent memory Phase 2: meaning search as a download, memories first, all notes per Private Space (amends 0055, 0061) | Accepted 2026-12-07 |
| [0063](0063-redesign-0-15.md) | The 0.15.0 redesign: a floating page, quiet selection, and mistake-proof answers (amends 0018, 0019, 0037, 0053, 0054) | Proposed 2026-12-08 |
| [0064](0064-thoth-cli.md) | The Thoth CLI: `thoth` over the Connected apps socket as "Thoth CLI", ten commands, exit codes, and a PATH switch | Accepted 2026-12-10; `connect` added by 0070 |
| [0065](0065-server-admin-page-stored-limits-and-pglite.md) | Server admin page at `/admin`, limits stored in the database with environment variables as defaults, and PGlite as a second database | Accepted 2026-12-11 |
| [0066](0066-board-sky-overview.md) | The Board Overview becomes Thoth's Sky, drawn on a canvas with a real DOM layer (amends 0056 rules 2 and 6) | Proposed 2026-12-15 |
| [0067](0067-password-sign-in-and-first-run-setup.md) | Built-in username and password sign-in as a provider of the broker, and a first-run setup (`ADMIN_PASSWORD`, or the setup code from the log) (amends 0014, 0024, 0065 rule 4) | Accepted 2026-12-16 |
| [0068](0068-tasks-across-pages.md) | Tasks across pages: a tasks index, hash-bound line edits inside the page session, and `list_tasks` | Proposed 2026-12-16 |
| [0069](0069-auto-detect-while-typing-and-pasting.md) | Lists, styles and tags are detected while typing and pasting | Accepted 2026-12-24 |
| [0070](0070-setting-up-and-disconnecting-ai-apps.md) | Setting up and disconnecting AI apps: one list, Disconnect, `thoth connect`, the wiki skill (refines 0021, 0052, 0058, 0064) | Accepted 2026-12-26 |
| [0071](0071-approve-all-changes-from-an-app.md) | "Approve all changes" from one app, and system notifications for what waits on a card (amends 0018, 0045, 0048) | Accepted 2026-12-30 |

Template: [0000-template.md](0000-template.md).

## Template

Every ADR uses the same sections, in this order (see `0000-template.md`):

1. **Title** - `ADR-NNNN: <title>`.
2. **Status** - `Proposed`, `Accepted`, or `Superseded by ADR-xxx`; may be scoped
   (for example "Accepted for the desktop runtime; Proposed for the rest").
3. **Date** - ISO date of the decision or last status change.
4. **Context** - the problem and constraints.
5. **Decision** - testable rules, only decisions actually made.
6. **Consequences** - positive, negative, and follow-up work.
7. **Alternatives considered** - options not chosen, with reasons.
8. **Spec references** - sections of the handoff spec implemented.
9. **Open questions** - unresolved items and what each blocks.

## Conventions

- Number ADRs sequentially; file names are `NNNN-kebab-case-title.md`.
- Do not rewrite an accepted decision. Supersede it with a new ADR and update the
  old ADR's status line and this index.
- Keep each ADR focused on one decision area; link to other ADRs with
  `ADR-NNNN` rather than repeating them.
- Where something is undecided, record it under "Open questions" instead of
  stating it as a decision.
- Do not invent third-party CLI flags, file formats or API behavior in an ADR;
  note that they must be verified against official documentation at
  implementation time.
