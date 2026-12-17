# Capture and the Inbox: design

- **Date:** 2026-12-17
- **Status:** draft for the owner's approval. The approach (C, below) was picked by the owner on 2026-12-17.
- **Replaces:** the "Capture: not decided yet" items of `2026-11-19-second-brain-roadmap.md`. Its decision A (phone
  capture through an inbox folder in iCloud or Google Drive) stands and is part of this design.
- **Releases:** 0.21.0 (Capture core), 0.22.0 (voice, screenshots, images, the weekly review), and the server doors
  with the PWA release (web app picks its server; decided 2026-12-17). Each later part gets its own short design
  before it is built; this document fixes what they share.
- **ADR:** ADR-0069 "Capture and the Inbox" is written with the 0.21.0 build and records the decisions below.

## Why

The owner's goal for Thoth is "a fast, reliable and smart second brain". The needs behind Capture, from the
2026-11-19 roadmap: people are "too lazy to type and decorate" and want quick idea dumps; capture on the phone was
the reason people switched to Notion; data must never be lost; and there should be one core of knowledge any AI can
use. Today a thought reaches Thoth only if Thoth's window is open and you pick a folder and a page first.

What the research found (December 2026; about 20 tools and their user complaints):

1. **Capturing is not the hard part; what comes after is.** The most common complaint, for Google Keep, Drafts and
   GTD alike, is the inbox that turns into a junk drawer nobody empties ("collector's fallacy").
2. **People do not trust AI that files things silently.** Mem's auto-organising "works 70% of the time" with "no easy
   manual override". The trusted pattern (Google Drive's Organize, Paperless-ngx) is: the AI suggests, nothing moves
   until the person approves. Thoth already works this way with agent proposals (ADR-0048).
3. **Capture services die and take the notes with them.** Omnivore (2024), Pocket (2025), Rewind (2025), and LINE
   Keep (2024), which many Thai users used to send notes to themselves. Captures that are the user's own files cannot
   be taken away.
4. **The best tools ask nothing at capture time.** Drafts opens on a blank page. Tana gives each home-screen widget
   its own destination, so pressing the button is the filing.
5. **"Talk, then clean up" changes meaning.** AudioPen turned "start before I check my email" into "start without
   checking my email". Keep the raw source beside any cleaned text.
6. **Recording everything feels like spying** (Microsoft Recall). Capture happens only when the person asks.

Hard limits found: a web app on iPhone cannot appear in the Share menu (only Android supports Web Share Target), so
iPhone capture without a native app goes through Shortcuts, a synced folder or a chat bot. iCloud Drive folders have
known traps (placeholder files, conflict copies, late sync). Stock Whisper is poor at Thai; Thai fine-tunes are good.

## The promise

Four sentences every part of Capture is checked against:

1. **A thought is safe in two seconds.** One shortcut, type, Enter. The file is on disk before the box closes.
2. **Nothing to decide while capturing.** No folder, no page, no title. Optional lanes decide the rest.
3. **Nothing piles up into guilt.** Thoth suggests where things go; old items step aside on their own.
4. **Nothing is lost and nothing is changed behind your back.** Raw sources are kept; Thoth never moves, merges or
   rewrites a capture without the person's click.

## Goals, non-goals, anti-goals

**Goals (0.21.0):** a quick-capture box on a global shortcut; lanes; an Inbox view with one-click suggestions; phone
capture through a synced folder with a QR setup; photos arrive with their text read (OCR); agents and the `thoth` CLI
can capture; agent-assisted sorting through proposals; every door writes the same file format.

**Non-goals for 0.21.0** (later parts or the backlog): voice notes, screenshot capture, an image search index, the
weekly review, the server doors (PWA share, LINE, Telegram, email), reading context from other apps (browser URL,
selected text outside Thoth), reading the clipboard without a paste, a native phone app, launching Thoth at login.

**Anti-goals** (would make Capture a failure even if it works):
- Recording anything the person did not explicitly capture.
- AI moving, merging, rewriting or deleting a capture without approval.
- An unread count that grows forever and nags.
- Captures stored anywhere but the user's own files (no hidden database as the source).
- Basic capture that needs the internet, a server or an account.
- Losing a capture in any failure: sync, crash, full disk, a file that cannot be read.

## Approaches considered

| | What | Good | Bad |
|---|---|---|---|
| A. Folder only | Desktop box, Inbox, synced phone folder, agent sorting | No server, offline, the user's files, small pieces | Phone items arrive only while the computer runs; no chat bots |
| B. Server only | Every capture goes through a server queue | Works with the computer off; LINE, Android share and email possible | Needs a server; trial users' notes sit on the demo server; Private Spaces still need the desktop to take items in |
| **C. Both, one pipeline (picked)** | A first; B's doors later feed the same Inbox and the same file format | Everyone gets Capture without a server; server users get more doors | A little more design now so every door shares one format |

The owner picked C on 2026-12-17. The structural consequence: **every door calls one host function that writes a
capture** (below, "One pipeline"). The server doors added later produce the same files as the desktop box.

## Concepts

### The Inbox folder

- A folder at the root of a Private Space, `Inbox/` by default. The name is a per-Space setting stored in
  `.thoth/capture.json` (`{ "folder": "Inbox" }`), like the daily-note settings in `.thoth/daily.json`
  (`packages/local-store/src/daily.ts`). A Thai user may rename it (for example to `กล่องจดหมาย`); Thoth never renames it.
- Changing the setting asks "Move the N captures in <old> too?" (default yes, one Undo). Captures with an open move
  proposal stay put, and their proposals are checked again when applied (below). The Inbox view only reads the
  folder in the setting.
- It is an ordinary folder: its pages show in the file tree, search, links, backups and page history like any other.
- One Private Space is the **capture Space** (a per-app setting, default: the Space opened most recently). The box
  shows which one and can switch for one capture.

### A capture

One Markdown file per capture, in the Inbox folder, never edited by Thoth after it is written.

- **Name:** `YYYY-MM-DD HHmm <title>.md`, in local time. The title is the first line cut to 60 graphemes (Thai-safe,
  no cutting a combining mark) and then made a safe file name with the file-name rules in
  `packages/local-store/src/names.ts`, not `normalizeVaultPath` (which takes `/` as a folder and keeps characters
  Windows refuses). The whole name, with the date prefix and any ` 2` suffix, must fit a byte budget (Thai is 3 bytes
  per character in UTF-8). No text (a photo alone) gives `Capture`. A taken name gets ` 2`, ` 3`, as new pages do.
- **Frontmatter** (`packages/content/src/frontmatter.ts` keeps frontmatter as written):

  ```yaml
  ---
  captured: 2026-12-17T22:41:05+07:00
  from: desktop          # desktop | phone | cli | <connected app name> | server
  lane: idea             # idea | task | read-later
  context: "[[Projects/Bike trip]]"   # optional: the page open when it was captured
  source: https://example.com/article # optional: a link the capture came from
  ---
  ```

- **Body by kind:**
  - Text: as typed. The Task lane writes `- [ ] <text>` so the Tasks view (ADR-0068) lists it with no extra work.
  - A link alone: the URL on its own line. The editor shows it as a link card the way it shows any link, under the
    person's link-preview setting (`editor/link-previews.ts`). Saving never fetches the site: a phone share must not
    contact a site the person has not opened in Thoth.
  - A photo or image: the image file next to the page (as `image-insert.ts` does) and `![](name.jpg)`. When the OCR
    module is installed, the text is read **after** the save (OCR can take a minute) and added once under a quote
    headed "Text in the image". This one addition is part of making the capture, not a later change: it is skipped
    if the person edited the capture in the meantime (the file's hash changed). The image stays the raw source; the
    text is a copy that can be wrong.
  - A PDF: the file next to the page, linked, with a "Turn into a page" action (the existing PDF to page,
    `PdfToPage.tsx`).
  - Audio: the file next to the page, linked. Transcripts come in 0.22.0.
  - Any other file: the file next to the page, linked. A file Thoth cannot read is still taken in this way, never
    dropped.

### Lanes

Lanes are how a capture is filed without sorting. Four, fixed:

| Lane | Key | Where it goes |
|---|---|---|
| 💡 Idea (default) | ⌘1 / Ctrl+1 | Inbox |
| ✅ Task | ⌘2 / Ctrl+2 | Inbox, written as a task line, so it also shows in Tasks |
| 📖 Read later | ⌘3 / Ctrl+3 | Inbox, `lane: read-later` (the Inbox can filter it) |
| 🧠 For my agents | ⌘4 / Ctrl+4 | Not the Inbox: saved as a memory (kind `note`, certainty `stated`, from "you") through the same path as `remember`, so every connected agent knows it. Shown only when the Space has a memory folder. |

"For my agents" is Capture's link to agent memory ("Ask once, every agent knows", ADR-0061 Phase 3). It is the one
lane that skips the Inbox, because a memory is already its own home. It exists only where the person types: the
desktop box and the Inbox field. Agents, the CLI and the phone cannot use it, so a memory marked "from you" is always
from the person.

### One pipeline

Every door builds the same envelope and calls one host command, `capture.save`:

```
{ text?, files: [path…], lane, from, captured (time + offset), context?, source?, space }
```

`capture.save` writes the attachments first, then the page, each new file only (never overwriting), then reads back
**every** file it wrote and compares its SHA-256, and only then answers. Doors: the desktop box, the Inbox view's own
field, the phone folder's intake, the MCP `capture` tool, the `thoth capture` CLI, a file dropped on the Inbox view
(after 0.20.0's file-drop work), and later the server queue. One function means one set of rules and one set of
tests for "never lose".

`capture.save` and the intake live in Rust in `thoth-host`, writing through `VaultFs` (which never follows a
symbolic link), so the same code runs in the app, in the app with no window open, and in the `thoth-mcp` sidecar
when Thoth is closed. Only enrichment (OCR, below) needs the app running.

## 0.21.0 in detail

### 1. The quick-capture box

**Opening it**
- A global shortcut, set in Settings → Capture. Default **⌃⇧Space** on macOS and **Ctrl+Shift+Space** on Windows and
  Linux. Not ⌃Space, ⌥Space or Alt+Shift: those switch input language for many Thai users (macOS input sources,
  Windows' Alt+Shift) or belong to Spotlight, Raycast and ChatGPT. If the system refuses the shortcut (taken), Settings
  says so and asks for another; nothing fails silently.
- Also from the App menu ("Quick capture…"), the command palette, the tray menu (below) and the Dock menu on macOS.
- Uses Tauri's official global-shortcut plugin (new dependency, the only one in 0.21.0).

**The box**
- A small window (about 520 × 160 px, grows with text to a limit), centred in the top third of the screen with the
  pointer, always on top, shown over full-screen apps and on every desktop/Space. No title bar. Papyrus Black styles,
  light and dark.
- The window is created once and hidden, not destroyed, so it opens in under 150 ms.
- Focus lands in the text field. Enter saves; Shift+Enter is a new line; Esc hides the box and keeps the unsent text
  for the next opening (cleared after it is saved, or after 30 minutes). Enter while an input method is composing
  (Thai, Japanese and other IMEs) belongs to the input method, as in the rest of Thoth (`useShortcuts.ts`).
- Paste or drop an image or file into the box: it shows as a chip with a thumbnail and goes in as an attachment.
- Lane chips under the field (⌘1–4). Tab moves focus as usual; the chips are a radio group for screen readers.
- A context chip "From: <page title>" when a Thoth page was in front; × or Backspace at the start removes it.
- The Space name shows small at the right ("Inbox · My notes ▾") when more than one Space is open.

**Saving**
- `capture.save` runs; the box shows "Saved to Inbox · Undo" for 1.5 s, then hides. Undo moves the new file and its
  attachments to Thoth's trash, as deleting a page does. A screen reader hears "Saved to Inbox".
- If the write fails (full disk, no permission, the Space folder gone), the box stays open with the text, says what
  went wrong and offers Retry or "Save to another Space". It never closes with the text unsaved.

**Keeping Thoth ready**
- Today Thoth quits when its last window closes (`prevents_exit` in `src-tauri/src/lib.rs`). A shortcut is only
  useful if Thoth is running, so with the capture shortcut on, closing the last window keeps Thoth running:
  - macOS: Thoth stays in the Dock, as Mail and Notes do. Clicking the Dock icon opens the last Space.
  - Windows and Linux: a tray icon appears while no window is open, with Quick capture, Open Thoth and Quit.
  - Quit (menu, ⌘Q, tray) still quits, through the usual save-then-quit path.
- With the shortcut off, Thoth behaves as today.
- Closing the last window still releases that window's Space (vault, watcher), as today. What keeps running is the
  host: the shortcut, the hidden box, and the phone intake, which opens the capture Space's folder itself through
  `VaultFs` and needs no window.

### 2. The Inbox view

**Where it is**
- A sidebar entry "Inbox" under Home, with a count of this week's items only (not everything ever captured), opening
  a view in a tab like Tasks does (`features/tasks/TasksView.tsx` is the model).
- The view has its own capture field at the top, the same as the box, for when Thoth is already in front.

**The list**
- Groups: Today, This week, and **Earlier (n)**, folded. Items older than 7 days move to Earlier and stop counting.
  They are not moved, edited or written anywhere; they only step aside. (Thoth does not auto-write into daily notes:
  that would be a change behind the person's back.)
- A card shows: the first lines, an image thumbnail, the lane icon, where it came from (desktop, phone, the agent's
  name, CLI), the time, and the context link. Clicking opens the page in a tab; it is a normal page, edit freely.
- Filters: All, Ideas, Tasks, Read later, From agents.

**Actions** (each one is instant with an Undo toast, and each has a visible hint and a keyboard key, per the owner's
UX rules):
- **Move to…** the existing folder picker, then a new host command `capture.move`, not the tree's rename. It moves
  the capture **and the attachments it owns** (files in the Inbox folder that only this capture links to), picks
  ` 2` names on a collision, and does not rewrite links in other pages (a fresh capture has none; if it has, they are
  rewritten as the vault's move does). Undo moves every file back.
- **Add to page…** appends the capture's body to a chosen page (under a chosen heading, or today's daily note) and
  marks the capture handled (below). The capture file is **not** deleted. Undo is two text edits (remove the
  appended block, remove `handled:`), which the existing text Undo already covers.
- **Done** marks it handled: the file stays, gets `handled: <date>` in frontmatter, and leaves the list (findable
  under a "Handled" filter). This and Add to page are the only writes Thoth makes to a capture, and only on a click
  or an applied proposal.
- **Delete** moves the capture and its owned attachments to Thoth's trash together; Undo restores them together.

**Suggestions (instant, local, free)**
- Each card shows up to two suggestion chips, for example "→ Projects/Bike trip", with a short reason on hover
  ("like 3 pages there"). One click moves the capture there, with Undo.
- Source: meaning search over the Space's notes when the meaning module is installed and notes are on for the Space
  (`page_meaning.rs`, which may return nothing even when on); otherwise the Thai-aware word search
  (`local-store/src/vault.ts`). The capture itself and every page in the Inbox folder are left out before ranking.
  The suggested place is the folder holding most of the top 5 matches, or a single page when one match is far ahead
  (then the chip says "Add to <page>"). No suggestion when nothing matches well; a wrong chip is worse than none.

**"Sort with <agent>"**
- A button when an agent is set up in the Agent Hub (ADR-0007). It starts a run with Thoth's built-in skill
  `thoth-sort-inbox`, which reads the Inbox through MCP and sends one proposal per capture: move, add to a page, or
  leave. Each proposal carries a one-line reason.
- Proposals show in the existing review (`ProposalsReview.tsx`), with Apply all and Undo. Nothing moves until the
  person applies.
- This needs a new proposal kind, **Move** (`proposals.rs` has Create, Edit and Append), and an MCP tool
  `propose_move { path, to }`. It only moves a page out of the Inbox folder. The proposal is bound to the capture's
  hash and its owned attachments when made; at Apply, Thoth checks again that the capture is still in the Inbox,
  unchanged, and that the destination folder exists, and applies through `capture.move`. Otherwise it is
  Conflicted, as edits are today. Agents cannot move other pages with it.
- An agent's "add to a page" is an ordinary Append proposal that also names the capture (`capture: <path>`). The
  review shows both parts ("adds this to Shopping.md and marks the capture handled"), and applying it does both.

**Empty**
- "Inbox clear." When the mascot is on, the ibis gives a short, quiet reaction, respecting the mascot settings and
  Reduce motion.

### 3. The phone door (synced folder)

**Setup: Settings → Capture → Phone**
- Pick where the phone sends to: "iCloud Drive" (creates `Thoth Inbox` in iCloud Drive), "Google Drive" (the Drive
  for desktop folder, set to Mirror; Settings warns when it is in Stream mode), or "Another folder".
- One phone folder per app, taken into the capture Space.
- A setup panel with QR codes:
  - **iPhone:** a ready-made Shortcut "Send to Thoth", published by the owner as an iCloud Shortcut link. It accepts
    text, links, photos and files from the Share menu, and run alone it asks "What's on your mind?" with dictation.
    It saves each item to `iCloud Drive/Thoth Inbox/` as `<timestamp>.<ext>`. Tips show how to put it on the Action
    Button, Back Tap and the Lock Screen.
  - **Android:** steps for Share → "Save to Drive" → `Thoth Inbox`.
- Plain words about the limit: items arrive when this computer is on and the cloud folder has synced.

**How Thoth knows an upload is complete**
- **From the Thoth Shortcut (the supported way):** each share writes the item as `<id>.<ext>` and then a receipt
  `<id>.thoth.json` with the item's name, size and SHA-256 (Shortcuts' Generate Hash action). `<id>` is a fresh
  timestamp plus random part, so sharing the same photo twice on purpose gives two captures. Thoth takes an item only
  when its receipt is there and the bytes it read match the receipt's size and hash. A receipt that arrives before
  its item (cloud folders sync files in any order) waits.
- **Anything else in the folder** (Android's "Save to Drive", a file dropped in by hand): no receipt, so Thoth waits
  until the file's size and time have not changed for 10 seconds across three scans and the file is fully local,
  then takes it. Settings says the Shortcut is the reliable way.

**Intake rules (never lose)**
1. Watch the folder (`watch.rs`'s notifier gives change hints) and also rescan every 15 seconds while Thoth runs,
   and when it starts or the computer wakes: cloud folders do not always send change events.
2. Skip hidden files and iCloud placeholders (`.Name.ext.icloud`, and files not yet downloaded). A placeholder is a
   file on its way, never a file that is gone. Ask the system to download it and wait.
3. Read the source once through a single open file handle into a temporary file in the app data folder, hashing as
   it reads. Everything after works from that one copy, so an eviction or a new upload of the same name mid-read
   cannot mix versions. A changed size or hash during the read means "not ready yet".
4. Write an intake record **before** saving (source name, hash, the capture name it will get) in the app data
   folder; call `capture.save` with `from: phone`; then mark the record done. On start, a record not done is
   finished: if its capture exists and matches, it is marked done, otherwise the save runs again. So a crash at any
   point gives exactly one capture.
5. Only then move the original, the exact version that was read (same hash), into `Thoth Inbox/Taken in/`, with the
   time it was moved. Never delete it at this step. Thoth deletes files that have been in `Taken in` for 30 days,
   counted from the move, as Settings says.
6. The record keeps (source name, hash), so the same file syncing again, or an iCloud conflict copy with the same
   content (`photo 2.jpg`), is not taken twice. Files from the Shortcut are told apart by their `<id>`, never by
   content.
7. A file that cannot be converted goes in as a file capture ("Thoth could not read this file"), never skipped.
8. Intake runs in the host while Thoth runs, with or without windows (above).

### 4. Agents and launchers

- **MCP tool `capture`** `{ text (up to 20,000 characters), title?, source?, lane? (idea | task | read-later) }`. It
  writes a new Inbox file with `from: <app name>`, without review, like `remember` writes a new memory (ADR-0052 rule
  5): new files only, never an edit.
- **Consent is its own, not borrowed.** An app may capture only into a capture Space it is already allowed in, and
  only after the person said yes to "Let <app> add to your Inbox?". Thoth asks this the first time the app calls
  `capture`, the way it asks before an app's first proposal. The answer is per app, can be changed in Settings →
  Connected apps, and is off until given.
- **History and Undo like memories.** Agent captures show in the Inbox under "From agents" with the app's name, and
  Settings → Connected apps lists each app's captures with "Undo all from <app> today". App names are reported by
  the apps themselves, so the daily limit (50 per app name) and the secret check (`no_secret`, a heuristic) only
  slow down mistakes. The consent and the visible history are the real guard.
- **With Thoth closed:** a separate opt-in, "Let allowed apps add to your Inbox while Thoth is closed", off by
  default and next to the existing memory one (`mcp/closed.rs`). The memory opt-in does not cover it.
- **CLI `thoth capture [text]`** (or stdin), with `--lane` (idea, task, read-later) and `--source`. The CLI is the
  person at their own terminal, so it counts as `from: cli` with no consent prompt. With Thoth open it goes through
  the app; with Thoth closed it writes through the shared Rust code directly (no opt-in needed, for the same
  reason). With it, Raycast, Alfred, Apple Shortcuts on the Mac, PowerToys Run and scripts can capture, without
  Thoth building integrations.
- The connected-app instructions (0.20.0's new setup) gain one line: "When you find something the person should see
  later, capture it to their Inbox rather than creating a page."

### 5. Photos with their text

- An image capture gets OCR text when the module is installed, so search already finds what a photo says. Without
  the module, the card offers "Read the text in photos" (installs the module).
- This covers most of "search inside images" for captures. The index over every image in a Space is 0.22.0.

### Settings → Capture (one page)

Shortcut (record, or off); capture Space; phone folder and its QR setup; `Taken in` cleanup (30 days); the Inbox
folder name for this Space. Per-app "add to your Inbox" answers and the closed-app opt-in live in Settings →
Connected apps, next to the memory ones. English and Thai strings, Thai marked
`// REVIEW` as usual.

## 0.22.0 outline (own design before building)

- **Voice notes.** A "Voice to text" module, downloaded like OCR. A spike first, with a gate like meaning search had:
  Thai measured by character error rate (CER) on our own recordings, English by WER. Candidates: Typhoon Whisper
  Turbo (MIT), Thonburian Whisper, Typhoon ASR real-time (streaming, CPU), Whisper large-v3-turbo, and Apple's
  SpeechTranscriber on macOS 26 if it lists `th-TH`. A microphone button in the box. Audio from the phone folder is
  transcribed at intake. The raw audio and the raw transcript are always kept; "Clean up with <agent>" is an
  optional proposal that shows the difference.
- **Screenshot capture.** A second shortcut: the system's area capture, then an image capture with its text read.
  Only on a key press.
- **Search inside images.** The OCR index over all images in a Space, off by default (ADR-0055 feature B).
- **Your week.** On a day the person picks, a Home card "5-minute review": this week's unsorted items with their
  suggestions, and three older captures brought back on a spaced schedule (1 week, 1 month, 3 months), like Readwise.
- **Ask later.** A fifth lane: capture a question; the agent answers it into the page as a proposal when asked.

## Server doors (with the PWA and server-pick release; own ADR)

- A **capture queue** on the server: `POST /api/v1/capture` with a capture-only token (a scoped personal access
  token that can add to its owner's queue and nothing else). The desktop pulls the queue into the capture Space
  through `capture.save` and deletes each item only after it confirms. Items wait at most 30 days.
- Doors: the PWA's share target (Android), an iPhone Shortcut that posts to the server (works with the computer off),
  a **LINE bot** (the self-hoster connects their own LINE Official Account in `/admin`; webhook signatures checked),
  a Telegram bot, and email later.
- The trial server keeps a small queue (for example 100 items, 7 days).
- Workspaces can have an Inbox folder too; a capture can target one directly.

## Never-lose cases the tests must cover

- The app is killed between writing an attachment and the page; at any point of intake (no loss, no duplicate).
- A receipt arrives before its item; an item never gets its receipt; a file grows during the read; a file is
  replaced by a new upload of the same name mid-read.
- An iCloud placeholder appears, is evicted, or turns into a conflict copy (`name 2.jpg`); the same photo is shared
  twice on purpose (two captures).
- A move proposal is applied after the capture was edited, moved, or its destination deleted (Conflicted).
- The disk is full; the Space folder is gone or read-only; the capture Space is not open.
- Two captures in the same minute with the same title; Thai titles; Windows path rules and length.
- The global shortcut is taken; the box is opened while a Quit is in progress.
- An agent hits its daily limit; an agent's capture contains a secret.

## Success measures

- The box appears within 150 ms of the shortcut, and a save confirms within 100 ms on a normal Space.
- A phone item appears within 60 s of its file landing in the synced folder.
- Zero lost captures across the never-lose tests, run on CI for every door.
- The owner uses Capture daily for a week before release and says it is faster than LINE Keep was.

## Decided here (Head of Development's calls; the owner can change any)

1. Lanes are fixed at four; "For my agents" saves a memory instead of an Inbox item.
2. Old items fold into Earlier after 7 days instead of being written into daily notes.
3. With the capture shortcut on, Thoth keeps running after its last window closes (Dock on macOS, tray elsewhere).
4. The default shortcut is ⌃⇧Space / Ctrl+Shift+Space, chosen to avoid Thai input switching.
5. Phone originals move to `Taken in/` and are deleted after 30 days.
6. Agents capture without review of each item (new files only), but only after a one-time yes per app, with a
   visible history and "Undo all"; closed-app capture is a separate opt-in, off by default.
7. Local suggestions come from meaning or word search, not an AI call; AI sorting is the explicit "Sort with" button.
8. The mascot reacts to an empty Inbox when the mascot is on.
9. `Done` and "Add to page" write `handled:` into the capture's frontmatter; captures are never deleted by sorting.
10. The Thoth Shortcut writes a receipt with a hash; that is the reliable phone path. Other files use a slower
    stability rule.
11. The CLI counts as the person: no consent prompt, works with Thoth closed.

A Codex builder check and review (2026-12-17) shaped decisions 6, 9, 10 and 11, the intake rules, the Rust home of
`capture.save`, keeping link cards and OCR off the save path, and the Thai file-name and input-method rules.

## Left to the builder

- Where the tray and Dock menus live in `src-tauri`, and how the hidden capture window is built (`build_window`).
- The exact suggestion thresholds, tuned on the owner's real Space and kept in one constant.
- How the iCloud download request is made on each macOS version Thoth supports.
- Whether HEIC photos are converted for display on Windows and Linux, or shown as files there.
- The Thai strings, marked for the owner's review.

## Risks

- **Keeping Thoth running changes how quitting feels.** Some people expect closing the window to quit. Mitigated by
  tying it to the shortcut switch and saying so in Settings.
- **Cloud folders are slow or odd.** iCloud can take minutes. Mitigated by rescans, placeholder rules and honest
  wording; the server door later fixes "computer off".
- **Suggestion quality.** A bad chip teaches people to ignore it. Mitigated by showing none when unsure.
- **The iPhone Shortcut is published by the owner** and must be kept working across iOS updates.
