# Changelog

All notable changes to the Thoth desktop app, the web app and the server are listed here, newest first. The format
follows [Keep a Changelog 1.1.0](https://keepachangelog.com/en/1.1.0/), and versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

The website’s changelog page (https://thothnotes.com/changelog/) and each GitHub release’s notes are made from
this file (`scripts/release-notes.ts`). The Thai page reads `CHANGELOG.th.md`, which lists the same versions, dates
and number of entries. How to update both at a release: `docs/deploy/release.md`.

## [0.21.1] - 2026-12-30

### Added

- **Approve all changes**, for one AI app at a time. Turn it on in Settings → Connected apps, under **May propose changes**, and Thoth writes that app's changes at once. Changes to your skills, and to a page that changed meanwhile, still wait for you. The bell lists what the app changed, and page history keeps the text from before. It is off until you turn it on.

### Fixed

- When an AI app asks something or proposes a change while Thoth is in the background, your computer now shows a notification. Before, only Thoth's own window did.
- **Set up** for Claude Desktop now works when your organization runs Claude through its own gateway. Before, Thoth wrote to a folder that Claude does not read there. We have not tried this with a real one yet.
- An AI app no longer gets “Thoth did not answer in time” when only the search by meaning is slow: Thoth then answers from the words in your notes. When a memory takes long to save, Thoth waits longer, and tells the app to check before it saves again.

## [0.21.0] - 2026-12-30

### Added

- **Connect your AI apps** in one press each. After you choose your first Private Space, Thoth lists the AI apps on your computer: Claude Code, Codex and ChatGPT, Claude Desktop and Cursor. **Set up** does the steps for you, **What changes** lists the files first, and there is a question to try. The same list is in Settings → Connected apps, and Home tells you when it finds a new app. Each app still asks you before it reads your notes. We have not tried this with the real Claude Desktop and Cursor apps yet. For ChatGPT, we tested the Codex program inside the app, not the ChatGPT window itself.
- **Disconnect** takes Thoth out of an app again. It removes only what Thoth added and keeps your own changes.
- `thoth connect` in the terminal lists your AI apps and sets one up. It names the files and asks first.
- A **Build a wiki** skill for your AI apps. Ask your app to build a wiki from your files: it proposes linked pages that name the files they came from, and you review each one before it is written.

### Changed

- Setting up an AI app is safer. Thoth reads the app's settings again just before it writes them, leaves read-only files alone, and changes Codex's settings only when everything else in them stays the same. Before, some forms of that file could be broken.
- When Codex can't run safely on your computer, Thoth says so in one plain sentence, with the fix for your system.

### Fixed

- **Apply** in Review changes shows the new text in the page you have open. Before, the page could keep the old text and then ask which version to keep.
- Undo in Tasks brings the task back unticked, and tasks keep their names in a small window.
- Escape closes the Review window after you apply a change.
- In a small window, Settings keeps the section you chose in view and shows that there are more.
- After an update fails, **Check now** offers it again. Before, you had to reopen Thoth first.

## [0.20.1] - 2026-12-26

### Changed

- The desktop app, the web app and the server use newer versions of the parts they are built on. In the desktop app this brings security fixes, for example in SQLite, which keeps the search index.

### Fixed

- Cancelling an app update no longer sometimes leaves the popup on the download.

## [0.20.0] - 2026-12-24

### Added

- Lists, headings and styles turn real as you paste and type (Blocks mode). Paste an answer from ChatGPT, a README or a chat with `•` lines, and you get headings, lists, to-dos and tables instead of symbols; if you pasted plain text, undo once to get it back as it was. Typing works too: `1)`, `•`, `[x]`, `**bold**`, `*italic*`, `` `code` ``, `~~strike~~`, `==highlight==`, and web addresses. Paste with Cmd/Ctrl+Shift+V to keep the text as it is.
- `#tags` show as a soft pill in the text (Blocks mode). Your files do not change.

### Fixed

- Bold, italic and checkboxes copied from a web page are kept when you paste.
- Thai tags are read whole: `#งานที่บ้าน` was cut to `#งานท`, on the Board for example. Self-hosters: run `node src/cli.ts backfill-tags` once after the update, so pages written earlier get their whole tags.
- A line stays a line when you add a bullet under it and leave the page before typing. Before, it opened again as a heading.
- What is under a to-do stays under it when the to-do itself has no text. Before, deleting that text and opening the page again turned a to-do or a list below it into text such as `- [x] Book room`.
- Text no longer goes missing from the file when only a part of inline code is bold, a link or another style. Before, that part stayed on screen but was left out when the page was saved. A picture in a selection made code stays too, a link with a `|` in its address no longer breaks the table it is in, and typing over a part of a table’s header row no longer drops a cell from the rows below.

## [0.19.1] - 2026-12-24

### Fixed

- A new page is ready to write in as soon as it has its name: the cursor goes to the line under the title, unless you have gone on to something else, and clicking “Start writing…” or the blank space below the templates does the same. Before, the template buttons took that place and typing went nowhere.
- Renaming or moving a page you have open is safer: the page may stop taking changes while that happens, for longer when many pages link to it. Before, what you typed then could show up and disappear.
- Saving is safer when several things happen at once, such as an undo during a save, a page changed in another window or app just then, or quitting right after leaving a page in a Private Space.

## [0.19.0] - 2026-12-23

### Added

- Opening a big Private Space for the first time shows your pages within about a second while Thoth gets them ready: a read-only "Getting ready" view lists the tree (Spaces with 1,000 pages or more). Later opens are unchanged.
- Username and password sign-in on self-hosted servers. An admin creates accounts on the admin page, which shows a temporary password once (it works for 72 hours), and each person chooses their own password at first sign-in, in the desktop app or on the server's pages. It works on the server's own machine with no setup, and from other devices at `PUBLIC_URL` behind HTTPS with `TRUST_PROXY=true`. Admins reset forgotten passwords on the admin page; an admin's own is reset on the host with `node src/cli.ts reset-password`, and `list-admins` shows admins' usernames. `PASSWORD_SIGNIN=off` turns it off; the trial does not offer it.
- Export a page as a PDF from the print dialog, or as pictures sized for LINE, Facebook and Instagram (desktop app). Pick it from the page's “…” menu, the sidebar or the command palette. Click a preview to see the picture large, and show the saved pictures in Finder or your file manager.

### Changed

- Big Private Spaces get ready much faster. Thoth reads pages in background workers and no longer rescans its search index for every page it matches: a first open of 10,000 pages went from 8.2 minutes to about 15 seconds, and 50,000 pages are ready in about 70 seconds (the tree is visible after 1.5 seconds). Opening a big Space again is faster too: about 1 second at 10,000 pages and 4 seconds at 50,000, where it sometimes took 34. Opening a Space again after thousands of files changed (for example after a git pull) went from 62 seconds to 9 seconds for 5,000 changed pages of 10,000, and the tree stays smooth while it works.
- Attachments are read in batches of at most 32 MB, and closed folders in the sidebar no longer build their rows, so big Spaces open and scroll with less work.
- In both editors and in the rename and search fields, you can now move the cursor and delete Thai text one word at a time. Hold Option on a Mac or Ctrl on Windows and Linux. Use the left or right arrow to move, or Backspace or Delete to delete. A word jump could previously skip a whole Thai sentence. Lao, Khmer, Burmese, Chinese and Japanese work the same way. English is unchanged.
- Search shows pages whose full title matches your query first, allowing for differences in capitalization and extra whitespace. This applies in the desktop app, in the web app and for agents. If your self-hosted server has pages from before 0.19.0, run `node src/cli.ts backfill-title-keys` after upgrading so search can use the index for those pages. If you run multiple instances, run it again after the last older instance stops. See the self-hosting guide for the steps.
- The Home button goes to the New tab you already have open instead of opening another. If a template card's description is cut off, point at the card or focus it with the keyboard to see the full text.
- Quitting Thoth from the Dock, logging out or shutting down now saves every open page first (macOS).
- The first admin of a self-hosted server: instead of a setup link, the log gives a one-time setup code (`docker compose logs server | grep "admin setup code"`). Enter it at `/admin/setup`, then create a username and password, sign in with a provider or paste a token. Or set `THOTH_ADMIN_PASSWORD` in `.env` to have the admin from the first start, and remove it afterwards. Setup links no longer work. A desktop app that added your server earlier shows **Sign in** once you remove the server and add it again. The guide's nginx sample now redirects HTTP to HTTPS and keeps the port in `Host`; if you copied the old one, update it.

## [0.18.0] - 2026-12-16

### Added

- Tasks: a new view in the sidebar lists the open checkboxes from every page, grouped as Overdue, Today, Upcoming and No date. Tick a task or set its date right there (Thoth changes only that line, and Undo puts it back), or press Enter to open the page at the task. It reads the due dates Obsidian Tasks writes (`📅 2026-12-16`, `[due:: 2026-12-16]`), and repeating tasks are ticked in their page. Agents can read the list with `list_tasks`, and scripts with `thoth tasks`.
- The server admin page at `/admin` has a **Download backup** button on a PGlite server: one `.tar.gz` file with the database and every attachment, after signing in again if your admin session is more than 5 minutes old, and recorded in the audit log. `node src/cli.ts backup` writes the same file, and `restore --blobs-into` brings back both parts. A backup fails rather than leave out an attachment the database names, one runs at a time (the server holds the database part in memory while it is sent, so it needs free memory about twice the data folder's size), and restore checks the whole file before it moves anything in. A download is recorded as `backup.downloaded` only when the whole file was sent, and as `backup.failed` otherwise. A restore cut short leaves a marker, and the server will not start on that folder until it is dealt with. A backup made with 0.17.0 still restores. On PostgreSQL, the page shows the `pg_dump` command instead.

### Changed

- The server admin page is now on by default on every server. While no account is a server admin, a self-hosted server writes a one-time setup link to its log at start. To keep the page off, set `ADMIN_PAGE=off` (with the compose files, `THOTH_ADMIN_PAGE=off` in `.env`). **If your server has no admin yet:** after this upgrade, anyone who can read the server's log can use that link to make an account the admin, so run `make-admin` for your own account before upgrading, or set `ADMIN_PAGE=off` first. The setup link, like the admin page, works only over HTTPS or on the server's own machine.

## [0.17.0] - 2026-12-16

### Added

- The Board Overview is now Thoth's Sky: every page is a star, nearer the Moon the more recently you edited it, and each top-level folder is a constellation with a fixed place on the ring. Zoom from the whole Sky to Stars (page names, links, time rings) and Tablets, where each page is a carved stone tablet with its title, first line and a tag. Click a page to look at it: its card shows, and a second click, Enter or Open opens it; Cmd or Ctrl-click opens it in a new tab. Back from a page, the Sky is where you left it. Filter by date, tag or folder, and press / to find a page. It is drawn like an engraved star atlas: star sizes in five steps, graduated time rings, folder names framed along the rim, and a Moon ringed with the days of the lunar month ("day 9", or ขึ้น / แรม N ค่ำ in Thai). Memories show as small rings beside their pages. While the Sky is open and in front, it moves gently: a light now and then travels a link between constellations, the layers shift a few pixels as you move the pointer, and the far sky turns. Pages edited today show short rays. With reduced motion it stays still. The old Overview stays as the Notes and List views, and each Space remembers the view you chose.
- Self-hosting with PGlite: `compose.pglite.yaml` runs the server in one container with one volume and no database password, and `node src/cli.ts backup` and `restore` save and bring back the whole database as one file. The guide covers choosing PGlite or PostgreSQL, the admin page (`ADMIN_PAGE=on`) and its first admin, `PUBLIC_URL` behind a proxy, and upgrading several servers.
- Favorite folders: "Add to Favorites" in a folder's menu pins it to the Favorites section, like Quick Access in Finder or File Explorer. Folders come first, and clicking one shows it in the sidebar, unfolded. A starred folder follows a rename or move made in Thoth. One renamed or deleted elsewhere stays as "Not found" until it is back or you remove it. This works in your Private Space and in shared workspaces, on the desktop and on the web.

### Changed

- Self-hosted servers no longer limit how often one IP address opens invite pages or joins (they were 60 and 20 per window); like the other limits, none applies until you set one. To keep the old limits, set `INVITE_OPENS_PER_IP=60` and `INVITE_ACCEPTS_PER_IP=20`. The trial keeps its limits.

### Fixed

- Windows: Thoth now sets up the Microsoft Store copy of Claude Desktop in the folder it reads. Newer Store builds keep their settings in `AppData\Local\Claude-Data`, older ones in their own folder under `AppData\Local\Packages`, so Thoth's setup was not loaded. If yours wasn't, set up Claude Desktop again in Settings → Connected apps.

## [0.16.0] - 2026-12-11

### Added

- The `thoth` command. Turn on **Use Thoth from the terminal** in Settings → Connected apps, and scripts and agents without MCP can search, read, recall and remember. It follows the same rules as any connected app, and every page change waits for your review.
- Settings → Updates → "Install updates when you quit" (off by default): Thoth downloads a new version in the background, checks its signature, and installs it when you quit, after your changes are saved, without opening again. Restart now still works. Not with the Windows .msi installer, which asks for administrator rights.

### Changed

- Each workspace now keeps its own tabs. Choosing a workspace in the space switcher shows its pages, its tabs and its page together, and your Private Space's tabs are waiting when you come back.
- Settings is one screen in four groups (You, This Private Space, Connections, App) with "Find a setting" on top. Rows keep the name on the left and drop the controls below it in a narrow window. Sign out, Remove server and Delete page history ask first and ignore a stray click, and signing out closes that server's workspace tabs.
- Import takes five steps: Source, Scan, Where, Import and Done. It always makes a new folder or Private Space and shows its final name ("Recipes (2)") before you start. Stop keeps what came in, and leaving mid-import asks first. One Undo takes out the whole import, even after "Import the other N", and keeps pages you edited since.
- Deleted pages and Versions say what will happen before you click. Bring back never writes over a page: a taken name comes back as "Name (restored)", and a page whose folder is gone comes back at the top. Every Bring back has Undo, and edits made before an Undo are kept as a "You, before Undo" version.
- Board: a string dropped where no note shows (on paper, a toast or a card) links nothing and says "Nothing to link here". Each board keeps its zoom and selection when you come back, and "Link to…" and Add note open beside their button and close on Tab, Esc or a click outside.

## [0.15.1] - 2026-12-10

### Fixed

- Settings → Modules → Meaning search no longer stays on "Checking that it understands a test question…" after a
  download that worked: it shows the module as installed at once, without a restart.
- Settings → Modules has more room between a Remove button and the automatic-update switch under it, and Meaning
  search is set apart from OCR like the other parts of the page.

## [0.15.0] - 2026-12-10

### Added

- A new look: the page floats on the sidebar like a sheet of paper, with a slim top bar, a line of sky that follows the time of day, the Inter typeface and calmer controls. Reduced motion, more contrast and the high-contrast modes are kept.
- The sidebar starts with your space's button, then Home, Timeline and Board as one switch, and Pages with one New page button (Cmd/Ctrl+N).
- The space menu lists this computer's Private Spaces with their folders and each server with its state and workspaces. Type a name to jump to it.
- A new first screen, Ready screen and tour. After you leave a Private Space, "Where to next?" lists this computer's spaces, your servers and their workspaces, and lets you start, open or connect.
- Home shows a greeting with tonight's moon, then "New page in" this Private Space or one of your workspaces, with Blank, Today's page and your templates as cards, then Recent and Favorites side by side.
- The template picker shows a preview of each template, filled in as you would use it, and what each one is for. Using a template shows a toast with Undo.
- What waits for you (an agent's changes, a connected app's proposals or a request to read or propose) is one card at the bottom of the page instead of a dialog, with Undo after Apply all, Decline or Allow.
- The bell lists what waits first, and Cmd/Ctrl+K offers "Show what is waiting for you" with its count, and "Ask the Assistant".
- Thoth, the Assistant, lives in the sidebar's footer and comes out to the page when you ask. With "Doze when quiet" (on by default) it closes its eyes after 30 seconds and goes home.
- The Board has a new look, a "…" menu on every note and in List view, and "Remove from board" says the page stays.
- Settings → Notifications → "Play a sound", and Settings → This Private Space → "Daily note" to turn Home's Today card and its shortcut off.
- Backups: after "Stop backing up", "Turn back on" uses the same folder again.
- Modules: removing an OCR model is instant and offers Undo.
- Agents find your memories even when they ask in other words: a memory can hold up to five other ways to ask for it, and recall ranks memories by how many of the question's words they share. When nothing matches, it says so.
- An agent can say a memory replaces an older one, or give an end date for something true "for now". Recall puts the newer one first and marks the old one replaced or ended; the Board and Show memories fade them like memories past their check age.
- Agents can pass the project they work in, so recall leaves out other projects' work and says how many it held back. Saving the same memory twice no longer makes a copy.
- Meaning search, a separate download in Settings → Modules: agents find a memory by what it means, not only by its words, in English and Thai. Asking about "my coffee order" finds a memory about a latte, and a question about nothing you saved still says nothing matched. It runs on your computer, also while Thoth is closed. In Settings → Private Space you can turn it on for your notes too, so search finds pages by meaning.

### Changed

- Tabs are as wide as their title, and the close button shows on the current tab and under the pointer.
- Toasts sit at the bottom of the page, wait while you point at them, and a newer choice about the same setting replaces an older Undo.
- "All Private Spaces" is now "Browse Private Spaces", and "Open a folder you already use…" is now "Add a Private Space".
- The first time you open Thoth after updating, it rebuilds the search index once. In a big Private Space this can take a moment.

### Fixed

- Switching a page between Blocks and Plain, or leaving its tab and coming back, keeps the caret and the scroll where they were.
- Deleted pages with nothing in it keeps focus in the dialog, so Escape still closes it.
- In Thai, labels no longer cut off the marks above and below the letters, and titles and badges are no longer letter-spaced.
- With the system's high-contrast colours on, buttons, the current tab, the Blocks/Plain switch and Board notes keep a visible edge.
- Settings → Agents: the list of places searched for Claude Code or Codex can be scrolled with the keyboard.

## [0.14.3] - 2026-12-08

### Fixed

- On Windows, updating no longer stops on "Error opening file for writing: thoth-mcp.exe" while Claude Desktop, Cursor or another app is using Thoth's memory and notes.
- Import no longer brings in files and folders whose name starts with a dot. The scan lists them as "Hidden, not imported".
- A folder of Markdown without Obsidian's `.obsidian` folder now imports as a plain folder, so its pages name `folder` as their source instead of `obsidian`. Imports started before this update still resume.
- When the import folder's name is already taken, the new folder is called "Name (2)", "Name (3)" instead of "Name 2".
- Board: Undo of a drawn string finds the link line anywhere in the page, also after you typed below it, and leaves the line alone if you edited it. Redo writes the line once.
- Board: each board keeps its last 50 Undo steps.
- Board: a note drag that ends without letting go of the button (Esc, switching tabs, a lost pointer) puts the note back where it was.
- Board: holding an arrow key to move a note makes one Undo step.
- Settings → Servers: Sign out asks first, with Cancel focused.
- Settings → Servers: "Remove server?" starts with focus on Keep it instead of the close button.

## [0.14.2] - 2026-12-07

### Fixed

- "Delete page history?" now says that the pages in Deleted pages go too and can't be brought back after it, and how many there are.

## [0.14.1] - 2026-12-04

### Added

- Templates: a page you just made offers "Start from a template" under its title, and "New page from template…" is in the command palette (Cmd+Option+N on a Mac, Ctrl+Alt+N elsewhere) and the page tree's menus. Templates are ordinary pages in your Templates folder, filled in with the date, time and page name the way Obsidian fills them. Seven starters come with Thoth (meeting notes, daily note, project brief, weekly review, person, reading notes, to-do list), in English and Thai; Thoth adds one to your Templates folder only when you first use it, and never changes it after that. A plain new page (Cmd/Ctrl+N) is unchanged.
- Settings → Import notes now has "Import memories from Claude Code or Codex".

### Changed

- Thoth's skills are added to a Private Space as soon as you share it with connected apps.
- Import memories no longer shares the Private Space for you: a Space that is not shared shows "Share this Private Space" as its own step first.
- New invite links make people viewers unless you choose another role, and the button says which role the link gives, such as "Create viewer invite link".

### Fixed

- Connected apps: an agent you allow right away no longer waits up to a minute before its first answer.
- Connected apps: a second Settings window no longer shares a Private Space again after you stopped sharing it in the first.
- In Members…, the questions that remove someone, make you leave a workspace or delete a team now start on Cancel, so pressing Enter twice no longer removes you. Leave workspace is turned off, with the reason, when you are the only owner.
- Page history and Deleted pages: Restore and Bring back now wait until the text of the version you picked has loaded, so a quick click or arrow key can no longer restore the version before it, or bring back one page's text under another page's name.
- Proposed changes: a Decline that did not go through no longer hides the proposal. It stays in the list with the reason, so you can decline it again.
- Closing a window, Quit and "Restart now" no longer lose edits that could not be saved: the window stays open and says which page was not saved, and Quit or the restart goes ahead only once every window has saved. A window that does not answer is no longer closed without asking you (in English or Thai), and a window whose edits can never be saved can still be closed with "Discard edits and close". A board saved while you close it counts too.
- Turning off "Tell me when a new version is out" now closes an update popup already showing, and a check that was on its way when you turned it off shows nothing.

## [0.14.0] - 2026-12-02

### Added

- Page history: open History from a page (the clock button, "Page history" in the command palette, or Alt+Shift+V) to see its earlier versions, compare one with the page as it is now, and restore it. Thoth keeps every version for 7 days and one a day for 90 days, on this computer only, and says who made each change: you, an agent such as Codex, or a change made outside Thoth.
- Deleted pages keep their history for 90 days: open "Deleted pages" to bring one back, even after it was renamed or moved first.
- Backups: Settings → Backups saves a ZIP of your Private Space's pages and attachments to a folder you choose (another folder, an external drive, or iCloud Drive or Google Drive) once a day while Thoth is open, keeps the last 10, and shows when the last one ran. "Back up now" makes one at once, and "Restore from a backup" unpacks one into a new folder without touching your current Private Space.
- Workspace pages have History too, in the desktop and the web app: see every saved revision and who wrote it, compare, and restore one as a new revision.

## [0.13.1] - 2026-11-30

### Fixed

- On the Board's Overview, the Memories button now shows whether it is on: filled orange with a check mark when on, an empty grey outline when off. Before, it looked the same either way.

## [0.13.0] - 2026-11-30

### Added

- One memory for all your agents: Claude Code, Codex, Cursor and the other apps connected through MCP are now told to keep their memories in Thoth instead of their own, so what one agent learns about you, the others know too.
- Settings → Connected apps → "Your old memories": Thoth counts the memories Claude Code and Codex already keep, from their file names only; it never opens them. Import copies one line for you to paste into the agent. The agent asks before it reads anything, brings the memories over and never deletes your old ones. Agents save at most 100 memories a day, so a long list can take more than one day.
- Set up on the Claude Code and Codex cards also adds Thoth's skill for importing memories (`thoth-import-memories`) to your Private Space, and links your Space's skills into Claude Code and Codex. Apps connected through MCP can read your Space's skills too.
- Memories on the Board: the Overview shows each memory as a card coloured by its kind, near the pages it is about. A dotted string points to a page a memory mentions without linking, and Link adds the link. An agent's badge in the toolbar shows only that agent's memories, and the Memories button hides them all. About me, the summary of you that agents read first, is a card too once it has text.
- When 5 or more memories share a topic, the topic glows on the Board. "Turn into a page" makes a page of your own from it, with links to the memories under "From memories", and opens it with the cursor in an empty "In my words" section, ready for you to write.
- While the Board is open, a memory an agent saves appears on it at once, even in a big Private Space, and the status line names it with Undo. Undo leaves a memory alone if someone has edited it since.

### Changed

- Set up no longer replaces Thoth's lines in `CLAUDE.md` or `AGENTS.md` once you have edited them by hand. It updates only lines exactly as an earlier Thoth wrote them; for edited ones, "Copy the instructions" lets you put them in yourself.

### Fixed

- In the Memories view, Undo on a saved memory no longer throws away an edit made to it in another window since.
- "New page" in two windows at once no longer gives both pages the same "Untitled" name.

## [0.12.6] - 2026-11-29

### Fixed

- The Board's Overview of a big Private Space (about 1,000 pages or more) now opens on the first note, not on an empty corner where you saw nothing until you zoomed out.

## [0.12.5] - 2026-11-29

### Fixed

- On Linux, a Private Space that was open no longer re-indexes itself over and over, which kept the computer busy and could leave backlinks empty.
- Opening Settings while Thoth is still loading your pages no longer gets replaced by the first page.

## [0.12.4] - 2026-11-28

### Added

- Dragging shows what letting go will do: a small label by the pointer says Move, Copy, Open in a new window or Split, each with its own icon and colour, or why a drop is refused. Hold ⌥ Option (Alt on Windows) to see Move turn into Copy.
- When you pick up a page in the sidebar, every workspace that will take it is outlined at once, and ones that won't are greyed out.
- The Board's tag and folder filters take typing: start typing to find a tag or folder in a long list.
- Drag a page from the sidebar onto the tab bar to open it in a new tab, or onto the page to open it there.

## [0.12.3] - 2026-11-28

### Added

- Open Markdown files with Thoth: choose Thoth under Open With in Finder or File Explorer, or drop a `.md` file on Thoth's Dock icon. A file inside one of your Private Spaces opens as a tab there; any other file opens in its own window, where you can edit it and open its folder as a Private Space.

## [0.12.2] - 2026-11-23

### Fixed

- Claude Code now reads the text of pages and skills from Thoth. Before, it saw only their titles and answered from those.
- Importing in Thai puts your notes in a Thai-named folder instead of "Imports".
- The Thoth assistant steps aside while you import notes, so it no longer covers the import's buttons.

## [0.12.1] - 2026-11-22

### Added

- Connected apps on Windows: Claude Desktop, Cursor, Claude Code and Codex can now use your notes and memory there too.

### Fixed

- Windows: the tab bar no longer shows a scrollbar beside the tabs.

## [0.12.0] - 2026-11-21

### Added

- Board: see your notes as sticky notes on a board, joined by their links. Build your own boards, and draw string between two notes to link them. Boards are .canvas files that Obsidian can open too.
- Settings → Modules: download OCR, which reads Thai and English text in images and PDFs on your computer. Choose Fast or Second opinion; nothing is downloaded until you click.
- Copy text and Insert text below on an image: get the text out of a screenshot or a photo of a page. If one model misses something, try the other.
- Page from PDF…: make a page from a PDF of up to 50 pages, using its own text where it has good text and OCR for the rest.
- Under the page's path at the top: when it was created and last edited, and by whom in a workspace. The sidebar shows when a page was last edited when you point at it.
- Right-click an image for its menu, with Copy text and Insert text below.

### Changed

- Thoth opens the Private Space you had open when you quit. Back to Private Spaces before quitting shows the list of Private Spaces next time.
- Blocks and Plain show their names next to their icons, and Timeline and Board in the sidebar have icons.
- Settings shows one section at a time, with a wider list and an icon for each section.
- Dropdowns look like the rest of Thoth instead of your system's.
- Messages about images and their text float at the bottom of the window and leave on their own; errors stay until you close them.
- The block menu and its handle have bigger, clearer icons.

## [0.11.0] - 2026-11-19

### Changed

- The mascot is now the hooded ibis, the same one as on thothnotes.com, with new poses for listening, working, an error and sleeping.
- A new app icon: the Moon Ibis in paper on a Moon orange tile.
- The first screen looks like the website: "Your notes. Your files." with a short line under each choice and your recent folders.
- A calmer look: the current tab is filled with Moon orange, selected rows elsewhere are neutral, and paths no longer show as code.
- A faint paper texture behind the whole window. On macOS the sidebar is slightly see-through. Reduced transparency or more contrast turns both off.
- Pages read more like documents: headings are a little smaller and bolder, note and info callouts are grey, and tables have only row lines.
- Search shows your recent pages before you type, marks the words you typed, and no longer repeats the title in the snippet. The search index rebuilds once after the update.
- The browser pages you see after signing in now match the website.

## [0.10.1] - 2026-11-16

### Added

- The desktop app and the web app now include `THIRD-PARTY-LICENSES.txt`, the licence texts of the open-source libraries and fonts built into them.

## [0.10.0] - 2026-11-15

### Changed

- A new look, Papyrus Black, in the desktop app, the web app and shared pages: warm paper in light mode, a soft ink-black at night, Moon orange as the brand colour, and blue for links and your own messages. Menus, cards and dialogs sit on a raised surface with clear outlines, and the selected row is softer.
- Agent Hub: your messages sit in blue, and the agent's answers sit on the raised surface with a thin Moon line beside them.
- The import wizard in Settings follows your theme instead of always being dark.
- To-do checkboxes are Moon orange, so blue is kept for links.

### Fixed

- Voice control and screen readers: the sidebar's Search and space buttons, pinned tabs and "Delete permanently" in Trash are now named by the words you see.

## [0.9.2] - 2026-11-10

### Added

- Settings → Connected apps: each card now says whether the app is already set up for Thoth ("Set up", "Set up for another copy of Thoth" with "Replace it", "Not set up", "Not on this computer"), and on the Claude Code and Codex cards whether the instructions are added. The button reads "Set up again" once an app is set up. Thoth only reads each app's settings to tell.

### Changed

- Servers can delete accounts nobody has used for a while: set `INACTIVE_ACCOUNT_DAYS`, and an account with no sign-in and no app use for that many days is deleted, with the workspaces it alone owns. Unset (the default), nothing is deleted. The demo server deletes accounts after 90 days, and the sign-in page says so. Self-hosters: update your server to 0.9.2 (it migrates the database at start; with `MIGRATE_ON_START=false`, run `node src/cli.ts migrate` first).

### Fixed

- Search in a Private Space finds short words, such as a two-letter Thai word in the middle of a sentence.
- The mascot no longer covers the last cards at the bottom of Settings.

## [0.9.1] - 2026-11-09

### Added

- Settings → Connected apps → "Add the instructions" on the Claude Code and Codex cards: a few lines in `~/.claude/CLAUDE.md` or `~/.codex/AGENTS.md` tell the agent to recall and save memories in Thoth. Thoth keeps a backup of the file and leaves your own lines as they are. Claude Desktop and Cursor have "Copy the instructions" to paste into the app.
- A First steps card under Connected apps, with two prompts to try once an app is set up: one checks the connection, the other starts your profile.

### Fixed

- Timeline → Dated now says why the list looks the same as Edited when none of the pages has a date yet, and how a page gets one.

## [0.9.0] - 2026-11-09

### Added

- Agents' memory: Claude Code, Codex and the other apps you connect save what they learn about you, your preferences and your projects in a `Memory` folder in your Private Space, one Markdown file per memory, and read it back at the start of a task. Every agent shares the same memory, and you can read and edit it like any page.
- Settings → Connected apps → "Agents save memories without asking" (on by default), with a switch for each app. Off, each memory waits for your review under the bell. Agents write only inside the memory folder, never save what looks like a password or key, and save at most 100 memories a day each.
- When your Private Space already has a `Memory` folder of your own, Thoth asks which folder agents should use before they write anything.
- Memories view (Settings → Connected apps → Show memories): your memories by kind, which app saved each and when, which ones are old enough to check, and the changes of the last 30 days with Undo. The bell says which app saved memories, and how many.
- Skills: a folder in `Skills/` with a `SKILL.md` is a skill your agents can list and follow. Turn on "Use this Private Space's skills in Claude Code and Codex" to link them into `~/.claude/skills` and `~/.agents/skills`. Agents change a skill only by proposing it for your review.
- Agents can propose an addition to today's daily note; it waits for your review like any proposal.
- Set up an app from Settings → Connected apps: one card each for Claude Code, Codex (and the ChatGPT desktop app), Claude Desktop and Cursor. Each says what it changes and keeps a backup of any file it edits, and there is a prompt to copy for any other agent.
- Team memory: tick a workspace in Settings → Connected apps → Team memory, and agents can recall and save memories in its `Team memory` folder, as you, with your role. Each memory an agent saves there waits for review by you or the workspace's owners and managers, unless an owner or manager turns review off. The bell lists the team memories waiting, with Apply and Decline. Self-hosters: update your server to 0.9.0 (it migrates the database at start; with `MIGRATE_ON_START=false`, run `node src/cli.ts migrate` first).
- "Let agents use my memory folder while Thoth is closed" (off by default): agents can still recall memories, read skills and save new memories while Thoth is not running. Changing or forgetting a memory waits until Thoth is open.

### Changed

- The mascot is the new Moon Crown, an ink ibis before the moon, in the Paper colours on the light theme and Night on the dark theme.

## [0.8.0] - 2026-11-06

### Changed

- Saving a page takes the same time however many pages your Private Space has: Thoth checks only the page it saved, instead of every file in the folder.
- Opening a Private Space you have opened before is faster: Thoth reads the whole folder in one step instead of one file at a time.
- The app starts with less to load: the Plain editor, Agent Hub sessions, import, transfer and the mascot load the first time you use them.
- Typing in a long page with headings is faster: autosave checks only the section you changed, not the whole page.
## [0.7.1] - 2026-11-06

### Changed

- Saving a page is faster in a large Private Space: Thoth now updates only the links whose target changed, and no longer checks the whole folder again after its own save.
- The download is smaller: the Mac app's core is about half its earlier size, with the same safety when something goes wrong inside it.
- The app framework (Tauri 2.12.5) and the editor (TipTap 3.32.2) are updated, along with other libraries.

## [0.7.0] - 2026-11-05

### Added

- Open a folder you already use: the first screen and the space switcher open any folder of Markdown files where it is, nothing copied. Before a folder that already has notes opens, a short note says what Thoth does there.
- Pictures written as `![[photo.png]]` now show as pictures in both editor modes; `![[photo.png|300]]` sets the width. The text of the page is not changed.
- Unlinked mentions also find a page's aliases, and say which one matched; Link keeps the words as written as the link's label.
- Settings → Today: choose the folder, the file name (for example `YYYY/MM/YYYY-MM-DD`, with a preview of today's) and the template of today's page in each Private Space. It is saved in the folder, and nothing changes until you choose.
- When you open a folder that Obsidian's daily notes already use, Thoth asks once whether Today should use the same folder, file name and template. It never changes Obsidian's settings.
- `{{date}}`, `{{time}}` and `{{title}}` in a daily template are filled in when today's page is made, also with a format such as `{{date:dddd D MMMM}}`. Text in code is left as written.
- Open today's page from anywhere with Alt+Shift+T (Option+Shift+T on a Mac) or the command "Open today's page".
- Timeline: your pages by date, newest first, grouped by day, with each page's folder, time and tags. Filter by one or more tags (a page must have all of them), and choose Edited or Dated (the page's `date`, or a daily note's name). Open it from the sidebar, from Home, or with "Open Timeline" in the command palette, in the Private Space and in workspaces.
- Workspace Timelines show tags and dates on servers from 0.7.0. Self-hosters: update your server to 0.7.0 and run `node src/cli.ts backfill-tags` once so pages written earlier get their tags; an older server lists pages by when they were edited, without a tag filter.

### Changed

- Thoth never writes into a folder's `.obsidian` settings folder, so Obsidian can keep using the same folder.

## [0.6.0] - 2026-11-04

### Added

- Connections, under every page: the pages it links to, its backlinks, and unlinked mentions (pages that name it without a link, Thai included). One click on Link turns a mention into a link; the other page is written only if it has not changed meanwhile, so nothing is overwritten. In a workspace it lists only pages you may see.
- Today, on Home in the desktop app: one click opens today's page, `Daily/YYYY-MM-DD.md` in your Private Space, made on first use from `Templates/Daily.md` when you have one.

### Fixed

- Servers report their real version (from 0.6.0) instead of 0.0.0, so you can tell which release a server runs.
- A member is no longer told, by a live update, that a page they cannot see (in a folder limited to teams they are not in) has changed.
- Backspace on the empty line under a list, quote or callout now removes that line, instead of adding an empty list item or line to the block. On a line with text it joins the text to the block's last line, and Delete at the end of a list or quote pulls the next line up the same way.
- Backspace on the line under a picture, divider or formula now selects it first instead of deleting it at once; a second Backspace deletes it.

## [0.5.0] - 2026-11-03

### Added

- Type @ to link a page or a folder, in both editor modes. A folder link shows that folder in the sidebar. In a workspace page, @ also names a member by their display name; nobody is notified.
- Links in workspace pages now work: [[ and @ list that workspace's pages and folders, and a link keeps working after the page is renamed or moved. A link to a page you cannot see reads "Page not available". A link to a page limited to some teams is saved without its title, so only people who can see that page see its title; a share page shows any link to a page it leaves out as "a page that is not shared".
- Duplicate pages and folders, in the Private Space and in workspaces: "Duplicate", "Duplicate structure only" (each page keeps only its title, for templates) and "Duplicate to…" in a page's or folder's menu, Cmd/Ctrl+Shift+D on the selected item, and "Duplicate page" in the command palette. A folder is copied with everything in it; links between the copied pages point at the copies, and images a Private Space page shows are copied with it. The copy never replaces anything, and a failure part-way removes what was copied.
- Connected apps can propose changes to your pages: a new page, an edit (the whole page or exact pieces of text), or an addition at the end or under a heading. Nothing is written until you review the change under the bell and apply it. Each app needs "May propose changes", which is off until you turn it on.
- The review of proposed changes shows the app, when, the page and a diff, with Apply, Decline and "Apply all from" an app. A page that changed in the meantime is never overwritten: you see the difference against the page as it is now and choose.
- A workspace page shows who else has it open ("Ana is also here") when the server supports it.
- When someone changes a workspace page you have open, the page says so ("Updated by Grace just now.") instead of reloading silently.
- The web client gets other people's changes as soon as they are saved, on servers that send live updates; otherwise it checks every 5 seconds, as before.

### Changed

- Accessibility (WCAG 2.2 AA): stronger grey, red and amber text, larger click targets for small controls, and clearer names for screen readers (the page editor, folder colours, the lines of the conflict dialog, field errors). "Saved" is spoken only after a failed or explicit save, not after every autosave.
- In the desktop app, Cmd/Ctrl + and − zoom the window (Cmd/Ctrl 0 resets), and F6 moves focus between the sidebar and each pane. Below 600px wide the sidebar sits above the page.
- In Members, Trash and Visible to…, focus goes back to the button that asked when a question is cancelled, and "Choose at least one team" is read with the team boxes.
- The desktop app keeps a Private Space's search index in its own data folder on this computer, no longer in the notes folder, so notes on a network share or a synced drive no longer carry a changing database. The old index there is deleted and rebuilt once. A Private Space on a network drive gets a short notice.
- `read_page` now gives the page's version, so an app can say which version its proposal is based on.
- If you have unsaved edits when someone else changes the same workspace page, the choice between your version and theirs opens at once, instead of at your next save.
- Dragging a block by its handle shows a small card next to the pointer with the block's icon and the start of its text (an image shows its picture), instead of a copy of the whole block. The block fades while it moves, and the line showing where it will land sits half way between blocks, as wide as they are.

### Fixed

- In Blocks mode, the arrow keys no longer make a long page jump by half a screen when the caret reaches the top or bottom edge: the page follows the caret a line at a time, as in Plain mode. Page Up and Page Down now take the caret along, so the next arrow key no longer jumps back to where it was.

## [0.4.0] - 2026-11-02

### Added

- Teams in workspaces: group members into teams, and limit a folder or page to some teams with "Visible to…". Pages inside a limited folder are limited too. Members in none of those teams cannot see them, search them or open their share links.
- A new role, Manager. Managers edit pages, manage teams, members and invite links, and see every page. Only an Owner can make someone an Owner, change or remove an Owner, or rename or delete the workspace.
- A Trash for workspace pages ("Trash…" in the workspace menu). Deleted pages and folders stay 30 days. Owners and Managers can restore anything or delete it for good; Editors can restore what they deleted.

### Changed

- "Delete team" now asks first and lists the folders that only that team could see.
- Servers now remove deleted workspace pages 30 days after they are deleted. Pages deleted before this version get 30 days from the upgrade.

## [0.3.1] - 2026-11-01

### Added

- Settings → Help and feedback has "Keep an app log on this computer", on by default. Turning it off stops the log and deletes it.

### Changed

- Servers now delete feedback, and any app log sent with it, 90 days after it arrives (`maintenance`).

## [0.3.0] - 2026-10-31

### Added

- "Send feedback…" can include the recent app log. The app keeps a small log on your computer (errors and app events; it is built to leave out page text and titles, and it masks file paths, links and email addresses), shows you every line before it is sent, and sends it only if you tick "Include recent app log". Settings → Help and feedback also has "Save diagnostics…" to save the same log to a file.

### Changed

- Feedback from the desktop app can include your processor type (for example aarch64 or x86_64) with the system, as in "macOS (aarch64)", along with the app version, shown on screen before you send.

## [0.2.8] - 2026-10-30

### Added

- Search settings: type in the box above the list of sections to see only the settings that match, by name, hint or choice. Escape shows them all again.

### Changed

- Settings are in a clearer order, most used first: Appearance (theme and language together), Editor, Private Space (with its search index), Import notes, then servers, the assistant and the rest. The tour moved to Help and feedback.

## [0.2.7] - 2026-10-29

### Changed

- Moving pages between your Private Space and a workspace: a shorter dialog, with the details folded away and a list of your folders instead of a typed path. Dragging to another space now moves; hold Alt/Option to copy. A moved folder no longer stays behind empty.

### Added

- Open links with Cmd/Ctrl+click or a middle-click: a page link in a new tab, a web link in your browser. Shift+click opens a page link in a new window. Hover a link to see how.

## [0.2.6] - 2026-10-29

### Added

- Right-click the Private Space's header, a folder or the empty area of the tree for New page and New folder. Right-click a page for Open in new tab.
- New page and New folder go into the folder you clicked last, shown in the sidebar. A new page is called Untitled and its name is ready to type, like a new folder.
- Color… in a folder's right-click menu: eight label colors for folders. In a workspace, everyone sees the color.
- Click Thoth at the top of the sidebar to switch to a recent Private Space or a workspace in one step. All Private Spaces is still there.

## [0.2.5] - 2026-10-29

### Added

- Download as Markdown: a button in the page header and an item in a page’s right-click menu save the page as a .md file named after it, in your Private Space and in workspaces. On the desktop you choose where it goes; on the web your browser downloads it. Pictures stay as links. Not offered in workspaces that do not let pages be copied out.

## [0.2.4] - 2026-10-29

### Added

- Delete… in the right-click menu of pages and folders. Thoth asks first. In your Private Space they go to the Trash (the Recycle Bin on Windows), so you can put them back. In a workspace, a page and the pages inside it are deleted for everyone; viewers do not see it.

### Changed

- On the desktop, a new tab shows your recent pages and favorites again. The logo and the house still take you back to your Private Spaces.

## [0.2.3] - 2026-10-28

### Added

- The desktop app can update itself: click Update in the new-version popup, and Thoth downloads the new version, checks that Thoth signed it, installs it and asks before restarting. Turn it off in Settings → Updates to keep the Download button. From 0.2.2 or older, install this version by hand once. Not for .deb installs on Linux.

## [0.2.2] - 2026-10-28

### Changed

- On the desktop, the logo, the tab bar’s house, Alt/Option+Shift+H and “Back to Private Spaces” in the command palette take you back to the Private Space picker, after saving your edits; the space you left is first in Recent and opens again with its tabs. This replaces the Home tab on the desktop; a new tab is now empty. The web app keeps its Home tab.
- Share: a link you made on this device is listed with its address and a Copy button, and the dialog shows the exact date and time a new link would stop working.
- A breadcrumb too long for the page now scrolls sideways on one line, starting at the page itself, instead of cutting its parts short.

### Fixed

- Settings: choosing one of the last sections in the list no longer pushes the whole view up out of reach.
- Share: an active link shows the time it stops working, not only the day.
- A shared page shows SVG pictures instead of a download link; the file still cannot run a script.

## [0.2.1] - 2026-10-28

### Added

- Copy or move pages between two workspaces, on one server or two: from a page’s menu, its header or the command palette, or by dragging it onto the other workspace. Sub-pages, attachments and links between the pages go with them, and a move deletes the originals only after the other workspace has every page.
- A new, empty Private Space starts with Welcome pages that show every kind of block and link and the main shortcuts, then a short tour of the basic tools you can skip (and see again from Settings).
- Send feedback: report a problem, suggest an idea or ask a question from Settings or the command palette in the app, or from the new Support page on the website.
- Split view: two panes side by side, each with its own tabs, on the desktop and the web. Drag a tab to the right edge, or choose Split right (Cmd/Ctrl+Alt/Option+\).
- A Home tab with your recent pages and favorites, opened by the logo, the tab bar’s Home button or Alt/Option+Shift+H.
- Hide the whole sidebar with Cmd/Ctrl+\ or its button for more room to write; Thoth remembers it for each Private Space.
- Show in Finder or File Explorer for a page or folder in your Private Space.
- An Import button in the sidebar and the command palette, and breadcrumbs above a page that you can click.
- Copy or move between spaces from the right-click menu, and a Share… button in a workspace page’s header.
- Settings lists its sections beside the page.

### Changed

- Thoth’s website, web app, demo server and downloads moved to thothnotes.com. The old addresses keep working and lead there.
- The desktop app has a new app ID, com.thothnotes.desktop. It moves your recent Private Spaces, settings, sign-ins and assistant history over by itself, once.
- Because of the new app ID, on macOS and Windows open tabs and the sidebar’s order start fresh once, and macOS asks again for notifications and to open the app.
- Connected apps: apps you set up before this version stop connecting. Copy the setup again from Settings → Connected apps.

### Fixed

- On Windows, an Obsidian vault or Private Space on a USB stick, SD card or other FAT32 or exFAT drive opens again, instead of “The parameter is incorrect”.
- Right-click menus stay inside the window.
- A drag cancelled with Escape no longer opens the tab or folds the section when you let go.
- The highlight and selected rows are easier to see, in light and dark.

## [0.2.0] - 2026-10-26

### Added

- Codex as a second assistant next to Claude Code. It runs inside Codex’s own sandbox and has no spending limit.
- The Thoth mascot and its prompt bubble (Cmd/Ctrl+J) start assistant runs, with the pages you picked as context.
- A run’s answer appears in the bubble and in the run’s own tab, with Copy answer; the sidebar lists recent runs.
- Ask a follow-up: a run’s tab is a conversation, and each new question is sent with the earlier questions and answers.
- Notifications: a bell with a list in the app, and system notifications while Thoth is in the background.
- Drag a tab to reorder it, or out of the tab bar to open it in a new window on the same Private Space.
- Pasting a web address makes a link, and links can show a preview card fetched by the app.
- A notice when a new desktop version is out, checked at start and once a day. Nothing is downloaded by itself.
- Connected apps: a read-only MCP server that AI tools can use to search and read your pages, off until you switch it on.
- Public read-only share links for workspace pages, which you can revoke at any time.
- Workspace members and invite links: change roles, remove members, leave, and join with a link.
- Several workspaces per account: create, rename and delete them, and restore a deleted one for 30 days. The trial allows 3 per account.
- Drag pages between the Private Space and a workspace to open the copy and move dialog.
- The sidebar can be resized, and its sections can be reordered and folded. A section’s drag handle shows only while you hover over its header.
- Favorites: star a page to keep it in the sidebar’s Favorites section, in the Private Space and in workspaces.
- Pinned tabs stay at the start of the tab bar, compact, and are not closed by Cmd/Ctrl+W.
- Add an image to a page from the / menu, by pasting or by dropping a file; it is copied next to the page. Its alt text can be edited.

### Changed

- The Agent Hub tab is gone: the mascot starts runs, and Settings → Thoth assistant holds providers, history and permissions.
- Tabs are 202 pixels wide, and a dragged tab shows the new order while you drag.

### Fixed

- Pages in the sidebar can be dragged again, and a drop lands where the line is drawn.
- A moved page keeps its open tabs.
- The window no longer scrolls as a whole; only the page area scrolls.
- Closing one window no longer closes the others.
- An unknown share link no longer logs a server error behind its “not found” page.
- Images in pages show, including SVG files and the images of imported pages; a missing image names its file, and web images show as a link.
- The mascot’s bubble no longer cuts off the start of a long question or answer.
- An assistant’s answer names your pages by their paths in the Private Space, not by the run’s private copy.

## [0.1.3] - 2026-10-25

### Added

- The desktop app for Windows x64, as an installer (.exe) and an MSI package.
- On Windows, the Private Space refuses symbolic links and junctions, handles long paths, and finds names copied from a Mac.
- Claude Code on Windows: Thoth finds it from the native installer, WinGet or npm, and Cancel ends every process it started.
- Show in File Explorer opens your Private Space folder on Windows.

## [0.1.2] - 2026-10-25

### Added

- The Agent Hub runs the Claude Code CLI you installed on the pages you pick, in a private folder that holds only those pages.
- Every change Claude Code proposes is shown as a diff, and nothing is written until you choose Apply.
- A page edited while the run was going becomes a conflict, with the option to keep the agent’s version as a copy.
- Pick single pages, a folder, the whole Private Space, or workspace pages as read-only reference.
- A spending limit and a time limit for each run, and a history of runs kept on your computer only.

## [0.1.1] - 2026-10-25

### Added

- Copy or move pages between your Private Space and a workspace, with a preview of what will travel before anything is sent.
- Drag and drop in the sidebar to reorder pages and move them into folders, with Alt+Shift+Up/Down and Move to… from the keyboard.
- Rename with F2, and New folder (Cmd/Ctrl+Shift+N) in the Private Space; rename and folders in workspaces too.
- A text style toolbar in Blocks: bold, italic, underline, strikethrough, code, link, eight text colours and highlight.
- Light, Dark and System themes, in Settings and in the command palette.
- Browser-like tabs above the editor, restored when you restart; Settings opens as a tab.
- A command palette (Cmd/Ctrl+K) and a list of every shortcut (Cmd/Ctrl+/), so everything works from the keyboard.
- Gentle motion for folders, tabs and menus, switched off when your system asks for reduced motion.

### Changed

- The accent colour marks the selected item, the active tab, buttons, focus and links, with AA contrast in both themes.
- Folders look like folders, with an open and closed icon and an item count.
- Workspace folders show without downloading each page, on servers that support it.

### Fixed

- Signing in to the web app returns you to the app instead of a “not found” page.
- The sidebar’s buttons fit on one line, with Settings as a labelled icon.

## [0.1.0] - 2026-10-24

### Added

- The first public release of the desktop app, for macOS (Apple silicon and Intel) and Linux (AppImage and .deb).
- A Private Space: a folder of Markdown files on your computer that works offline, with no account.
- Two editors for the same file: Blocks, with a slash menu, block handles and toggles, and Plain, with a live preview.
- Type [[ to link to another page, in both editors.
- Import a Notion export or an Obsidian vault, as a folder or a ZIP, with a report of anything that could not come across.
- Connect to a Thoth server and open its shared workspaces, with owner, editor and viewer roles and a conflict check on every save.
- The web app at thothnotes.com/app/, which opens workspaces on the free demo server.
- The app in English and Thai, following your system, with a choice in Settings → Language.

[Unreleased]: https://github.com/Creaml4tt3/thoth/compare/v0.21.1...HEAD
[0.21.1]: https://github.com/Creaml4tt3/thoth/compare/v0.21.0...v0.21.1
[0.21.0]: https://github.com/Creaml4tt3/thoth/compare/v0.20.1...v0.21.0
[0.20.1]: https://github.com/Creaml4tt3/thoth/compare/v0.20.0...v0.20.1
[0.20.0]: https://github.com/Creaml4tt3/thoth/compare/v0.19.1...v0.20.0
[0.19.1]: https://github.com/Creaml4tt3/thoth/compare/v0.19.0...v0.19.1
[0.19.0]: https://github.com/Creaml4tt3/thoth/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/Creaml4tt3/thoth/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/Creaml4tt3/thoth/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/Creaml4tt3/thoth/compare/v0.15.1...v0.16.0
[0.15.1]: https://github.com/Creaml4tt3/thoth/compare/v0.15.0...v0.15.1
[0.15.0]: https://github.com/Creaml4tt3/thoth/compare/v0.14.3...v0.15.0
[0.14.3]: https://github.com/Creaml4tt3/thoth/compare/v0.14.2...v0.14.3
[0.14.2]: https://github.com/Creaml4tt3/thoth/compare/v0.14.1...v0.14.2
[0.14.1]: https://github.com/Creaml4tt3/thoth/compare/v0.14.0...v0.14.1
[0.14.0]: https://github.com/Creaml4tt3/thoth/compare/v0.13.1...v0.14.0
[0.13.1]: https://github.com/Creaml4tt3/thoth/compare/v0.13.0...v0.13.1
[0.13.0]: https://github.com/Creaml4tt3/thoth/compare/v0.12.6...v0.13.0
[0.12.6]: https://github.com/Creaml4tt3/thoth/compare/v0.12.5...v0.12.6
[0.12.5]: https://github.com/Creaml4tt3/thoth/compare/v0.12.4...v0.12.5
[0.12.4]: https://github.com/Creaml4tt3/thoth/compare/v0.12.3...v0.12.4
[0.12.3]: https://github.com/Creaml4tt3/thoth/compare/v0.12.2...v0.12.3
[0.12.2]: https://github.com/Creaml4tt3/thoth/compare/v0.12.1...v0.12.2
[0.12.1]: https://github.com/Creaml4tt3/thoth/compare/v0.12.0...v0.12.1
[0.12.0]: https://github.com/Creaml4tt3/thoth/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/Creaml4tt3/thoth/compare/v0.10.1...v0.11.0
[0.10.1]: https://github.com/Creaml4tt3/thoth/compare/v0.10.0...v0.10.1
[0.10.0]: https://github.com/Creaml4tt3/thoth/compare/v0.9.2...v0.10.0
[0.9.2]: https://github.com/Creaml4tt3/thoth/compare/v0.9.1...v0.9.2
[0.9.1]: https://github.com/Creaml4tt3/thoth/compare/v0.9.0...v0.9.1
[0.9.0]: https://github.com/Creaml4tt3/thoth/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/Creaml4tt3/thoth/compare/v0.7.1...v0.8.0
[0.7.1]: https://github.com/Creaml4tt3/thoth/compare/v0.7.0...v0.7.1
[0.7.0]: https://github.com/Creaml4tt3/thoth/compare/v0.6.0...v0.7.0
[0.6.0]: https://github.com/Creaml4tt3/thoth/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/Creaml4tt3/thoth/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/Creaml4tt3/thoth/compare/v0.3.1...v0.4.0
[0.3.1]: https://github.com/Creaml4tt3/thoth/compare/v0.3.0...v0.3.1
[0.3.0]: https://github.com/Creaml4tt3/thoth/compare/v0.2.8...v0.3.0
[0.2.8]: https://github.com/Creaml4tt3/thoth/compare/v0.2.7...v0.2.8
[0.2.7]: https://github.com/Creaml4tt3/thoth/compare/v0.2.6...v0.2.7
[0.2.6]: https://github.com/Creaml4tt3/thoth/compare/v0.2.5...v0.2.6
[0.2.5]: https://github.com/Creaml4tt3/thoth/compare/v0.2.4...v0.2.5
[0.2.4]: https://github.com/Creaml4tt3/thoth/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/Creaml4tt3/thoth/compare/v0.2.2...v0.2.3
[0.2.2]: https://github.com/Creaml4tt3/thoth/compare/v0.2.1...v0.2.2
[0.2.1]: https://github.com/Creaml4tt3/thoth/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/Creaml4tt3/thoth/compare/v0.1.3...v0.2.0
[0.1.3]: https://github.com/Creaml4tt3/thoth/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/Creaml4tt3/thoth/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/Creaml4tt3/thoth/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/Creaml4tt3/thoth/releases/tag/v0.1.0
