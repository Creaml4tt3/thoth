# Using Thoth

<!-- repo-only:start -->
> The website publishes this page at `/docs/using-thoth/` and its Thai version (`using-thoth.th.md`) at `/th/docs/using-thoth/`.
> The site leaves out this block (between the `repo-only` markers) and every HTML comment. The `#` heading is the
> page's title; each `##` heading becomes an entry in "On this page", so both versions keep the same `##` headings in
> the same order.
>
> Write only what a released version does, with the app's exact labels (`packages/app-ui/src/strings/`,
> `apps/desktop/src/strings/`). If a label or a feature changes, update this page and its Thai version together.
>
> Links: `https:` and `mailto:` links, and paths on the website such as `/privacy/` or `/docs/workspaces/`.
<!-- repo-only:end -->

## Home and Today

**Home** shows your **Recent** pages, your **Favorites** and the **Today** card.

Today's page is one page per day, a daily note. Choose **Open today's page** on Home, press Alt/Option+Shift+T, or
use the command palette. The first time each day it is made, at `Daily/YYYY-MM-DD.md` unless you choose otherwise,
from `Templates/Daily.md` when you have one.

In Settings → Today you choose, for each Private Space, the **Folder**, the **File name** (for example
`YYYY/MM/YYYY-MM-DD`, with a preview of today's) and the **Template**. `{{date}}`, `{{time}}` and `{{title}}` in the
template are filled in when the page is made, also with a format such as `{{date:dddd D MMMM}}`. The setting is saved
in the folder, so it comes with it. When you open a folder that Obsidian's daily notes already use, Thoth asks once
whether Today should use the same folder, file name and template.

## Pages and folders

- **Create**: choose **New page** (Cmd/Ctrl+N) or **New folder**
  (Cmd/Ctrl+Shift+N). You can also right-click the Private Space's header, a folder
  or the empty area of the sidebar. A new page goes into the folder you clicked
  last. It is called Untitled, and its name is ready to type.
- **Rename**: press F2, or choose **Rename** in the right-click menu.
- **Move**: drag a page or folder in the sidebar. From the keyboard, use
  **Move to…** or Alt+Shift+Up/Down.
- **Duplicate**: in a page's or folder's right-click menu, choose **Duplicate**, **Duplicate structure only** (each
  page keeps only its title, handy for templates) or **Duplicate to…**. Cmd/Ctrl+Shift+D duplicates the selected
  item. A folder is copied with everything in it, and links between the copied pages point at the copies. A copy
  never replaces anything.
- **Colours**: right-click a folder and choose **Color…**. There are eight colours.
  In a workspace, everyone sees the colour.
- **Delete**: right-click and choose **Delete…**. Thoth asks first. In your Private
  Space, the page or folder goes to the Trash (the Recycle Bin on Windows), so you
  can put it back from there.
- **Pictures**: a picture written as `![[photo.png]]` shows as a picture in both modes. `![[photo.png|300]]` sets
  its width.
- **Download as Markdown**: the button in the page header, or the item in a page's
  right-click menu, saves the page as a .md file.

Pages open in tabs. Right-click a tab to pin it, or to split it to the right.
Star a page with **Favorite** to keep it in the sidebar's Favorites.

## Templates

A template is a page in the **Templates** folder at the top of your Private Space. Thoth fills in `{{title}}`,
`{{date}}` and `{{time}}` the way Obsidian does, and its links still reach the same pages from the new page.

- **On a new page**: right after you make a page with **New page**, the line **Start from a template** under its title
  shows a few templates and **More templates…**. It stays while you name the page and goes away when you start typing.
- **New page from template…** (Cmd+Option+N on a Mac, Ctrl+Alt+N on Windows and Linux): in the command palette and
  in the right-click menus of a folder, the sidebar and the Private Space's header. Pick a template, name the page,
  and the template is filled in with that name.
- **Start this page from a template…** in the command palette works on any empty page.
- **Undo**: after a template is used, **Undo** puts the page back as it was. If the page changed in the meantime,
  nothing is replaced.

Thoth comes with seven starter templates: Meeting notes, Daily note, Project brief, Weekly review, Person, Reading
notes and To-do list. A starter is added to your Templates folder only when you first use it or choose **Edit**, in
the app's language at that moment. After that it is your page: change it like any other, and Thoth never changes it.
Delete it and the starter is offered again. Thoth knows both the English and the Thai name of each starter, so
switching language does not give you a second copy. **Hide starter templates** in the picker hides them on this
computer.

The Daily note starter is `Templates/Daily.md`, the file Today uses when Settings → Today names it. Templates are
left out of Timeline and of `[[` link suggestions; search and the sidebar still show them. Dates in a Thai page are
filled in with the Gregorian calendar, and day and month names stay in English.

Obsidian uses the same folder only if its Templates plugin is set to `Templates`. If a template of your own has a
`thoth_id`, Obsidian's **Insert template** copies it too; Thoth never copies it.

## Page history

Thoth keeps earlier versions of your Private Space's pages, so you can see what changed and go back.

- **Open it**: the clock button (**History**) in a page's header, **History…** in the right-click menu of a page or
  its tab, **Page history** in the command palette, or Alt+Shift+V.
- **Compare**: pick a version on the left. **Changes to now** shows what changed between that version and the page as
  it is now; **This version** shows its whole text. **Copy text** copies it.
- **Restore**: **Restore this version** puts that text back. Your current text is kept as a version first, and
  **Undo** right after puts it back. If the page changed in another window or another app in the meantime, nothing is
  restored and Thoth says so.
- **Who changed it**: each version says who made it: You, an app you connected (for example "Codex (proposal you
  applied)"), Import, a change made outside Thoth, or "First version Thoth saw".
- **Deleted pages**: Settings → Private Space → **Deleted pages…** (or **Deleted pages** in the command palette) lists
  pages deleted in the last 90 days. Pick one and a version, then **Bring back**. If its place is taken, it comes
  back next to it with a new name. A deleted page may also still be in the system Trash.

Thoth keeps every version for 7 days, then one a day for 90 days. A page larger than 2 MB has no history. When the
history passes 1 GB, Thoth keeps fewer old versions and Settings says so.

The history stays on this computer, in Thoth's own folder, not in your notes folder. It is not in backups, and each
computer has its own. Settings → Private Space shows its size; **Delete page history…** removes it and leaves your
pages as they are.

The history follows the Private Space folder when you rename it or move it on the same disk. A copy of the folder
starts a history of its own, and so does the folder when you move it to another disk. The earlier history stays on
this computer: when the original folder is back where it was (for example, its drive is plugged in again), it uses
that history again.

## Backups

Thoth can save a copy of your Private Space to a folder you choose: another folder, an external drive, or a folder in
iCloud Drive or Google Drive.

- **Turn it on**: Settings → **Backups** → **Choose a folder…**. Thoth then makes a backup once a day while it is open,
  and keeps the last 10 in that folder. Nothing runs while Thoth is closed.
- **Back up now** makes one at once. Settings shows when the last one ran, and says why if it failed (for example, the
  drive is not connected). If the last good backup is more than 3 days old, a notice says so.
- **What is inside**: each backup is a ZIP file named after the Private Space and the time, with your pages,
  attachments and other files, and the sidebar's order and favorites. Page history and the search index are not in it.
  A file that iCloud or OneDrive has not downloaded yet is downloaded to be backed up.
- **Where it goes**: only to the folder you chose. If that folder is in iCloud Drive, Google Drive or a similar folder,
  that service uploads your backups.
- **Restore from a backup…** asks for a backup file and a folder to put it in. Thoth unpacks it into a new folder there
  (for example "Notes (restored 2026-12-01)") and opens it in a new window. Your current Private Space is not changed.
  A name this computer cannot use is renamed, and Thoth lists those files. Links to a renamed page are not changed, so
  check the links that point to it.
- **Stop backing up** forgets the folder. The backups already made stay there.

## Open a Markdown file from anywhere

Right-click any `.md` file in Finder or File Explorer and choose **Open With → Thoth**, or drop it on Thoth's icon.

- If the file is in a Private Space you have opened in Thoth before, it opens there as a tab.
- Otherwise it opens in a window of its own. You can read and edit it, and edits are saved to the same file. Thoth adds
  nothing next to it: no index and no `.thoth` folder. If another app changes the file while it is open, Thoth asks
  which version to keep before saving.
- **Open its folder as a Private Space** turns that folder into a Private Space, with this file open.
- In a file of its own, `[[links]]` and pictures stored next to the file don't show until you open its folder as a
  Private Space.

Thoth doesn't make itself the default app for Markdown files. To make it the default, use Get Info → Open with →
Change All… on a Mac, or Open with → Choose another app → Always on Windows.

## Links and Connections

Type `[[` or `@` and pick a page to link to it. This works in both modes. `@` also links a folder: the link shows that
folder in the sidebar. In a workspace page, `@` can also name a member; nobody is notified. Links keep working after a
page is renamed or moved. Cmd/Ctrl+click a link to open it in a new tab.

**Connections**, under every page, lists:

- **Links from this page**: the pages it links to.
- **Backlinks**: the pages that link to it.
- **Unlinked mentions**: pages that name this one, or one of its aliases, without a link. Choose **Link** to turn a
  mention into a link. The other page is written only if it has not changed in the meantime.

In a workspace, Connections lists only the pages you may see.

## Search and the command palette

Press Cmd/Ctrl+K to search the pages of your Private Space by title and text.

With **Meaning search** downloaded (Settings → Modules), choose **Memories and notes** under Settings → Private Space →
**Search by meaning** and search also finds pages by what they mean: "typeface" finds a page about fonts. The first
time, Thoth reads every page on this computer, which takes a while in a big Private Space; you can keep working.
Word matches show at once and pages found by meaning join them a moment later. Nothing leaves your computer.

Type `>` first to run a command by its name, for example `> new page`. Every
command can be reached from the keyboard. Press Cmd/Ctrl+/ for the list of
shortcuts.

In Settings, type in **Search settings** to see only the settings that match.

Cmd/Ctrl + and − zoom the window, and Cmd/Ctrl+0 resets it. F6 moves the focus between the sidebar and each pane.

## Timeline

**Timeline** in the sidebar, on Home or in the command palette lists the pages of one space by date, newest first,
under a heading per day. Choose the space at the top.

- **Edited** places each page on the day it was last changed.
- **Dated** places a page on the date it names: a `date: 2026-11-09` line at the top of the page (add it in Plain
  mode), or the name of a daily note. Pages without a date stay on the day they were edited. If no page in the list
  has a date, Timeline says so, and the list looks the same as Edited.
- Choose tags to see only the pages that have all of them.

A workspace shows tags and dates when its server runs Thoth 0.7.0 or later.

## Import from Notion and Obsidian

Choose **Import from Notion or Obsidian** in Settings → Import notes, the Import
button in the sidebar, or the command palette. The import only reads your originals.

- **Notion**: in Notion, export your workspace as Markdown & CSV. Pick the ZIP, or
  the folder once extracted.
- **Obsidian**: pick a vault folder, or a ZIP of one. To keep using the vault in both apps instead, open it with
  **Open a folder you already use**.

Thoth shows a preview of what will and will not carry over. Then you choose a
folder in your Private Space and start the import. At the end, a report lists
anything that could not come across. Notion does not recreate your workspace from
an export, so expect a best-effort migration. Obsidian settings and plugin code are
not imported.

## The Thoth assistant

The Thoth assistant hands a few pages to an AI tool you already use: Claude Code or Codex, which you install yourself.
It works on copies, and you review every change before anything in your Private Space is written.

Start a task from the mascot in the corner of the window, or press Cmd/Ctrl+J. To give it pages, select them in the
sidebar and choose **Ask Thoth…**. Settings → Thoth assistant holds the tools it can use, earlier runs and
permissions.

## Connected apps (MCP)

AI apps on your computer that speak MCP (the Model Context Protocol), such as Claude Code, Codex, the ChatGPT
desktop app, Claude Desktop or Cursor, can search and read your notes through Thoth. If you let them, they can also
propose changes, which you review before anything is written, and keep a shared memory of what you tell them. It is
off until you set up an app or turn it on.

After you choose your first Private Space, Thoth shows **Connect your AI apps** with the AI apps found on your computer.
The same list is at the top of **Settings → Connected apps**.

1. Choose **Set up** next to Claude Code, Codex and ChatGPT, Claude Desktop or Cursor. This lets the apps you allow read
   the Private Space you have open, adds Thoth to that app's settings, and gives Claude Code and Codex the memory
   instructions and Thoth's skills. **What changes** lists every file first. Thoth backs up the files it edits.
2. Open the app and ask it about a page. The question under **Try asking** works for this.
3. The first time an app connects, Thoth asks whether it may read your notes. Choose **Allow** or **Don't allow**. You can
   change your answer later.

An app is missing? Open it once, then come back to Thoth. If Thoth can't find Claude Code's `claude` command, it gives you
a command to run yourself. For another app, choose **Copy the setup** and paste it into the
app's MCP settings, or copy the prompt under **Any other agent** into the agent and it sets Thoth up from
[the setup guide](https://thothnotes.com/agents/setup).

**Disconnect** takes out only what Thoth added. A settings file that Thoth edited is again exactly as it was if nothing
else in it has changed since; otherwise your later changes stay. The app has to ask again next time. Your pages, memories and skill
pages stay. If you changed Thoth's lines yourself, Thoth leaves them alone and shows you the file.

To choose which Private Spaces apps may read, or to turn it all off, use **What apps may read** in the same place.

Thoth must be running, with the Private Space open in a window, for an app to read it.

- **Memory.** Agents keep what they learn about you as pages in a `Memory` folder of your Private Space, shared by
  all of your agents. You can read and edit them like any page, or choose **Show memories** to see them by kind and
  undo recent changes. Turn off **Agents save memories without asking** to review each one first. With **Let agents
  use my memory folder while Thoth is closed**, agents can still recall and save memories while Thoth is closed.
- **Skills.** A folder in `Skills/` with a `SKILL.md` page is a skill your agents can list and follow. Turn on **Use
  this Private Space's skills in Claude Code and Codex** to use them there too. Agents change a skill only by
  proposing it for your review. Thoth adds two of its own: one imports your agents' old memories, and one turns your files
  into linked pages: ask your agent to "build a wiki from these files". Every page names the files it came from, and you
  review each one before it is written.
- **Team memory.** Tick a workspace under **Team memory**, and agents can recall and save memories in its `Team
  memory` folder, as you, with your role. Each memory they save there waits for review, unless an owner or manager
  turns review off.
- **Proposed changes.** An app may change pages only when you turn on **May propose changes** for it. Each change
  waits under the bell until you apply it.
- **Requests.** **Show requests** lists every request of the last 30 days: when, which app, what it asked for and
  which pages. It is kept on this computer only, and never holds what a page says or what was searched for.
- **Terminal.** Turn on **Use Thoth from the terminal** to get the `thoth` command, for you and for scripts and
  agents without MCP. See [Use Thoth from the terminal](terminal.md).

### First steps with your agent

Your agent's memory starts empty. Once the app is connected, try these two prompts in it:

- "Connect to Thoth and tell me what you remember about me."
- "Ask me 5 short questions about who I am, how I work and what I'm working on, then save my answers to Thoth."

The first one checks the connection; Thoth asks you to allow the app if you have not yet. The second one fills in the
start of your profile, which every agent then reads.

**Set up** also has Claude Code and Codex use their Thoth memory every time: it adds a few lines to
`~/.claude/CLAUDE.md` (Claude Code) or `~/.codex/AGENTS.md` (Codex) telling the agent to recall and save memories in
Thoth, after keeping a backup of the file. If you set the app up before, choose **Add the instructions** in its row. For
Claude Desktop and Cursor, choose **Copy the instructions** and paste them into the app's own instructions.

## Updates

Thoth checks for a new version when it opens and once a day. When one is out, a
notice appears. Choose **Update**: Thoth downloads the new version, checks that
Thoth signed it, installs it, and asks before restarting. Your changes are saved
first.

In Settings → Updates you can:

- turn off **Tell me when a new version is out**, so Thoth never checks;
- turn off **Download and install updates in the app**, so **Download** opens the
  downloads page instead;
- choose **Check now**.

In-app updates do not work for the Linux .deb. Install a new .deb by hand.

## Getting help and sending feedback

Open Settings → Help and feedback and choose **Send feedback…**. It is also in the
command palette. Choose **A problem**, **An idea** or **A question**, and write your
message. Add your email only if you would like an answer.

Only what you type is sent, and these if you leave them on:

- **Include the app version and system**: you see exactly what is added.
- **Include recent app log**: Thoth shows every line before it is sent. File paths,
  links and email addresses are removed. Check that nothing private is left.

Feedback goes to the demo server, or to another server you are signed in to that
accepts it. If none can take it, write to support@thothnotes.com. The website's
support page at https://thothnotes.com/support/ has the same form.

The app keeps a small log of errors and app events on your computer. It leaves out
page text and titles. To turn it off, untick **Keep an app log on this computer**
in Settings → Help and feedback. Turning it off deletes the log. **Save
diagnostics…** saves the same log to a file.

## Privacy

Your Private Space stays on your computer. The app sends none of your pages
anywhere unless you connect it to a server, and it has no analytics. The update
check sends only the app's version number, and you can turn it off. A link on its own
line can show a preview card, which Thoth fetches from that site; choose **Off** under
Settings → Editor → **Link previews** to stop it. The
[privacy notice](/privacy/) explains what the website, the web app and the demo
server collect.
