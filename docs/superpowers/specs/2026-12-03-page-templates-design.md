# 0.14.1: page templates (template or blank at "New page")

- **Date:** 2026-12-03
- **Owner's decisions (given to the design agent):** Private Spaces first; workspaces only if this spec shows the work
  is small (it does not: see §7). At "new page" the choice is a template or a blank page; blank stays one click or
  one keystroke away and templates never slow a plain new page down. Templates are ordinary Markdown pages in the
  Space, with no hidden format, so they also work in Obsidian.
- **Background:** ADR-0050 (Today from `Templates/Daily.md`), ADR-0051 rule 10 (placeholders, implemented in
  `packages/content/src/placeholders.ts`) and its follow-up "New page from template", and the backlog line
  "'New page from template' command (S), ADR-0051".
- **Decision record:** ADR-0060 (`docs/adr/0060-page-templates.md`, Proposed).
- **Plan:** `docs/superpowers/plans/2026-12-03-0-14-1-templates.md` (also carries four unrelated 0.14.1 fixes).
- **Status:** draft for the owner. Calls marked "(my call)" are the design agent's and open to review.

## Intent

People who come from Notion or Obsidian expect to start a meeting page, a weekly review or a project brief from a
shape they already like. Thoth can fill `{{date}}`, `{{time}}` and `{{title}}` and rewrite links when Today makes a
page from `Templates/Daily.md`, but nothing else uses templates, and a new Space has none.

This version makes three things true:

1. Any page can start from a template: from an empty page, from the command palette, or from the tree's menus.
2. A new Space has a small set of useful starters without the folder filling up with files nobody asked for.
3. A plain new page is exactly as fast as in 0.14.0: Cmd/Ctrl+N, the sidebar button and the tree's "New page" are
   unchanged.

**Success:** a person presses Cmd+N, types the name "Design sync", presses Enter, sees "Start from a template:
Meeting notes · Daily note · Project brief · More templates…" under the title, clicks Meeting notes, and the page
has the agenda, notes, decisions and action items sections with today's date filled in. The file
`Templates/Meeting notes.md` is now in their Space, and Obsidian's "Insert template" offers it too.

## Goals

- Template or blank with no extra step for blank.
- Templates are `.md` pages in `Templates/` (Obsidian's usual folder name), with Obsidian's placeholder syntax.
- Eight built-in starters, in English and Thai, written into the Space only when the person uses or edits one.
- A built-in that the person changed is never overwritten; one left exactly as Thoth wrote it is kept up to date.
- Keyboard and screen reader use on equal terms with the mouse (WCAG 2.2 AA, as the rest of the app).

## Non-goals (this version)

- Templates in workspaces and the web app (§7, later).
- A default template per folder (OneNote, Notion databases, Templater folder templates). Listed as later.
- Templater-style scripts or prompts (`<% … %>`, "ask for a value"). ADR-0051 rule 10 stays: nothing runs code.
- A template gallery online, template sharing, or importing Notion's template gallery.
- Weekly, monthly or yearly pages opened like Today (Periodic Notes). The weekly review is a template only.
- Agents creating pages from templates through MCP. Agents can already read `Templates/` pages with `read_page`.

## Anti-goals (a failure even if it works)

- **A slower or different blank page.** Cmd/Ctrl+N waits for a template list, opens a dialog, or makes anything but
  `# Untitled` in 0.14.1.
- **Files appear that the person did not ask for.** Opening the app, a page or the picker writes nothing.
- **An edit is lost.** Applying a template to a page that changed since it was shown as empty, or updating a
  built-in the person edited.
- **A hidden format.** Template metadata in `.thoth/`, or a template that only Thoth can read.

## Research

Sources were read on 2026-12-03. Counts are snapshots and change daily.

### How other apps offer templates

| App | What comes built in | How a person picks one at "new page" | Default per folder or type |
| --- | --- | --- | --- |
| Notion | A gallery and a marketplace of 30,000+ templates. | The new page opens blank with options at the bottom of the empty page ("use a template", import, table…) ([create your first page](https://www.notion.com/help/create-your-first-page)); `/` inserts blocks; databases have their own templates under the "New ▾" menu ([database templates](https://www.notion.com/help/database-templates)). | Databases: a default template and repeating templates (same page). |
| Obsidian, core Templates | None. The person sets a template folder, often `Templates` ([Templates plugin help, source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Plugins/Templates.md)). | "Insert template" adds a template to the note that is open; there is no "new note from template". `{{title}}`, `{{date}}`, `{{time}}`, with Moment formats. | Daily notes has one "Template file location" ([Daily notes help, source](https://github.com/obsidianmd/obsidian-help/blob/master/en/Plugins/Daily%20notes.md)). |
| Obsidian, Templater | None. | "Create new note from template", or a template applied when a file is created ([settings](https://silentvoid13.github.io/Templater/settings.html)). | Folder templates: a template per folder ([guide](https://codybontecou.com/blog/auto-apply-templater-templates-by-folder/)). |
| Obsidian, Periodic Notes | None. | Opens or makes the daily, weekly or monthly note from its template ([plugin page](https://community.obsidian.md/plugins/periodic-notes)). | One template per period. |
| Apple Notes | No templates; people duplicate a note ([Apple Community](https://discussions.apple.com/thread/254594483), [guide](https://www.digitalcitizen.life/apple-notes-templates-guide/)). | n/a | n/a |
| Bear | No templates; people use Shortcuts, and "New from template" is an open feature request ([request](https://community.bear.app/t/new-from-template/19559/2), [Shortcuts workaround](https://community.bear.app/t/templates-in-bear-an-apple-shortcut/14103/3)). | n/a | n/a |
| Craft | A Template Gallery (journals, planners, trackers) in the app's language, own templates, a Daily Note template ([templates help](https://support.craft.do/en/write-and-edit/templates)). | Templates section or "My Templates", then a template makes a new document. | Daily Note template. |
| Logseq | None. A block with `template::` is a template ([forum](https://discuss.logseq.com/t/daily-journal-template-not-being-used/2690)). | `/template` inside a page. | `:default-templates {:journals "…"}` in `config.edn` ([example](https://gist.github.com/crazy4pi314/9a26720e73e9d9c5c3d1191a35e34889)). |
| Capacities | Templates per object type (Day, Meeting, Person, Book…) ([templates](https://docs.capacities.io/reference/templates)). | A template section at the bottom of an empty object; "+ New"; Cmd/Ctrl+Shift+N then the template's name; `/name` in a page. | A starred default per type, for example the daily note. |
| Tana | Supertags carry a template of fields (#meeting, #contact, #task) ([supertags](https://tana.inc/supertags)); installable template packs ([templates](https://outliner.tana.inc/learn/features/tana-templates)). | Tag a node. | The supertag is the default. |
| Evernote | A gallery: Meeting Notes, Daily Journaling, Project Plan, Weekly and Daily Planner, Class Notes, Cornell Notes, Home Tasks Checklist and more ([gallery](https://evernote.com/templates)). | A Templates button on a new, empty note ([announcement](https://evernote.com/blog/introducing-templates), [forum](https://discussion.evernote.com/forums/topic/138564-vertical-cornell-notes/)); any note can be saved as a template ([help](https://help.evernote.com/hc/en-us/articles/209006007-Tools-Templates)). | No. |
| OneNote | Page templates by group: Academic, Blank, Business, Decorative, Planners, including To Do lists ([apply a template](https://support.microsoft.com/en-us/onenote/apply-a-onenote-template-to-a-page)). | Insert → Page Templates, a task pane. | "Set as default template" for new pages in a section ([Microsoft Q&A](https://learn.microsoft.com/en-us/answers/questions/2337510/how-to-add-templates-in-onenote)). |
| Google Docs | A template gallery, and `@` building blocks, of which "Meeting notes" and "Email draft" are the built-in ones ([@ menu](https://support.google.com/docs/answer/11276813)). | `@meeting notes` inside a document; custom building blocks are private to their creator. | No. |
| Microsoft Loop | A page template gallery; a blank page offers a few common templates and the gallery; templates apply only to blank pages ([overview](https://sharepointmaven.com/loop-page-template-gallery/), [save a page as a template](https://support.microsoft.com/en-us/loop/save-an-existing-loop-page-as-a-template)). | On the blank page. | No. |
| Anytype | Templates per type, one default ([docs](https://doc.anytype.io/anytype-docs/~/revisions/VVkTFJAcFQJvCdGaoSxn/basics/types/templates)). | The default is applied, or the person is asked to choose, depending on how the object is made ([docs mirror](https://github.com/NovaStream2030/anytype-docs/blob/main/basics/types/templates.md)). | Yes. |

What this says for Thoth:

- **Blank first, templates offered on the empty page** is the common pattern (Notion, Evernote, Loop, Capacities).
  The page exists at once; the offer disappears once the person types. Loop and Evernote offer templates only while
  the page is blank, which avoids merging a template into text.
- **A keyboard path by name** (Capacities' Cmd/Ctrl+Shift+N plus the name, Logseq's `/template`, Google's `@`)
  serves people who never touch the mouse. Thoth's command palette is that path.
- **Templates as ordinary pages in a folder** (Obsidian, Logseq, Bear's workaround, Apple Notes' duplicate) is what
  people moving from Obsidian already have. Thoth's Today already reads `Templates/Daily.md`.
- **A default template per folder or type** is a power feature everywhere it exists. Later for Thoth.
- **Built-in sets are small where they exist in the app itself** (Google: 2 building blocks; Loop: a few on the blank
  page; OneNote: a handful per group) and large only in online galleries.

### Which templates people use

Three kinds of evidence, none perfect alone:

1. **Templates people keep in public Markdown vaults.** GitHub code search for Markdown files under a `Templates`
   path that use Templater (`tp.file`), counted by a word in the file name (query
   `tp.file path:Templates filename:<word> extension:md`, 2026-12-03). It counts files in public repositories only,
   and a name can hold two words, but it is the closest thing to usage data for Markdown templates.
2. **Obsidian plugin downloads** from Obsidian's own `community-plugin-stats.json`
   ([file](https://github.com/obsidianmd/obsidian-releases/blob/master/community-plugin-stats.json), 11,074 plugins,
   2026-12-03): Templater 6.32 million (2nd), Tasks 4.71 million (4th), Calendar 3.32 million (8th), QuickAdd 2.39
   million (14th), Periodic Notes 0.82 million (36th).
3. **What galleries put first.** Notion's "Top 10 most popular Notion templates" collection
   ([collection](https://www.notion.com/templates/collections/top-10-most-popular-notion-templates)) lists Personal
   Finance Tracker, Simple Weekly To-do List, Projects & Tasks, To-do List, Simple To-do List, Student Planner, Habit
   tracker, Assignment Tracker and Quick Notes. Evernote's gallery front page features Daily Journaling, Monthly
   Planner, Project Management, Class Notes, Meeting Notes, Weekly and Daily Planner and Home Tasks Checklist. Craft's
   help names meeting notes, weekly updates, project briefs, journals and planning documents as what people template.

No Thai-specific usage data turned up; Thai search results pointed back to Notion's own gallery.

| Rank | Kind | Public Templater templates (file name word) | Plugin and gallery signals | Starter? |
| --- | --- | --- | --- | --- |
| 1 | Daily note | Daily 175 | Calendar 3.32M, Periodic Notes 0.82M; Logseq, Capacities and Craft have a daily template; Evernote features Daily Journaling; Thoth's Today | **Yes** |
| 2 | Project (brief, plan) | Project 105 | Notion's Projects & Tasks in its top 10; Evernote Project Plan and Project Management; Craft "project briefs" | **Yes** |
| 3 | Person (people, contact, 1:1 log) | Person 66, People 23 | Tana #contact, Capacities Person type, Evernote Contact Information | **Yes** |
| 4 | Weekly note or review | Weekly 82 | Periodic Notes; Notion Simple Weekly To-do List; Evernote Weekly Planner; Craft "weekly updates" | **Yes** |
| 5 | Reading notes (book, article, literature) | Book 55, Reading 26, Article 22, Literature 18 | Capacities Book type; book trackers among Notion's most viewed | **Yes** |
| 6 | Meeting notes | Meeting 62 | Google Docs' built-in "Meeting notes" block; Evernote Meeting Notes; Notion's database example; Tana #meeting; Craft | **Yes** |
| 7 | To-do list or checklist | Task 25, Todo 11 | Tasks plugin 4.71M; three to-do lists in Notion's top 10; OneNote To Do list; Evernote Home Tasks Checklist | **Yes** |
| 8 | Monthly, quarterly, yearly | Monthly 39, Yearly 27, Quarterly 24 | Periodic Notes; Evernote Monthly Planner | Later, with periodic pages |
| 9 | Class or lecture notes | Lecture 21, Course 19 | Evernote Class Notes and Cornell Notes; Notion Student Planner and Assignment Tracker | No (open question 8) |
| 10 | Journal (apart from the daily note) | Journal 16 | Evernote Daily Journaling (a daily page) | No: the daily note covers it |
| 11 | Idea or brainstorm | Idea 14 | Evernote Ideas Brainstorming | No: a blank page does it |
| 12 | Decision record | Decision 11 (2,436 Markdown files named "Decision…" under any `templates` path, mostly software ADR templates) | Michael Nygard's ADR form (title, status, context, decision, consequences) is common in teams ([summary](https://www.ciopages.com/toolbox/architecture-decision-record-template)) | **Yes**, (my call) |
| 13 | Habit, finance and other trackers | Habit 3 | Notion's top 10 (Personal Finance Tracker, Habit tracker) | No: they need databases, not a page |
| — | One-on-one | 1on1 13 (any `templates` path) | — | No: Person page keeps the 1:1 log; Meeting notes covers the meeting |

Meeting notes ranks below its real weight in the GitHub count: it is the one template that both Google Docs and
Evernote put in front, and Capacities documents it as a use case of its own. Daily note leads every source.

## Approaches considered

**Where built-in templates come from.**

- **A. Write all built-ins into `Templates/` when a Space opens** (as Thoth's skills are written at Set up).
  Simple, and Obsidian sees them at once, but eight files appear that nobody asked for, beside an Obsidian user's own
  templates, and a deleted one comes back. Fails the "files nobody asked for" anti-goal.
- **B. Keep built-ins in the app only, never as files.** No clutter, but a built-in cannot be edited, Obsidian never
  sees it, and it is a hidden format. Fails an owner's decision.
- **C. Offer built-ins from the app, write one into `Templates/` the first time it is used or edited (chosen, my
  call).** The folder holds only what the person used; each written built-in is an ordinary page from then on; a page
  in `Templates/` with the same name always wins, so an Obsidian user's own `Meeting notes.md` is never shadowed. A
  deleted built-in goes back to being offered, which is what a person who deleted a template they used expects.

**Where the choice happens.**

- **A. A dialog at every New page** (OneNote's pane, Anytype's "choose"). Slows down blank. Rejected.
- **B. Templates offered on the empty page, plus a "New page from template…" command (chosen).** Blank is unchanged;
  a template is one click on the new page, or one command by name.
- **C. A `/template` item in the editor's `/` menu.** Merging a template into a page that has text is the hard case
  Loop and Evernote avoid. Later, if people ask.

## Design

### 1. What a template is

1. **A template is any `.md` page under `Templates/`** at the top of the Private Space, in subfolders too, matched
   without regard to letter case or Unicode form (`collisionKey`). Boards (`.canvas`) and other files are not
   templates. The folder name is fixed in 0.14.1, as `Daily` and `Templates/Daily.md` were in 0.6.0 (open question 3).
2. **Its name is its file name** without `.md`. A template in a subfolder shows the folder after the name
   ("Retro · Work").
3. **Making text from a template** is the same function Today uses (`todayText` in
   `apps/desktop/src/features/shell/today.ts`, moved to its own module and shared):
   - links are rewritten so they reach the same pages from the new page's folder (`relinked` + `applyRewrites`);
   - placeholders are filled (`fillPlaceholders`): `{{title}}` is the new page's name, `{{date}}` and `{{time}}` the
     local date and time, with patterns as in ADR-0051 rule 10; code is left alone;
   - the template's own title is replaced by the page's (`retitle`);
   - `thoth_id` is new for a new page; when a template is applied to an existing empty page, that page keeps its
     `thoth_id` (or gets a new one when it had none). A template's own `thoth_id` is never copied.
   - Images a template shows are linked, not copied, as for Today (ADR-0050).
4. **Templates are ordinary pages everywhere else:** search, links, the tree, Timeline, history and backups treat them
   like any page (open question 7 asks whether Timeline should leave them out).

### 2. The starter set

Eight starters, chosen from the ranking above for individuals and small teams, people moving from Notion and
Obsidian, and people who work with AI agents:

| Starter | File | Why it is in |
| --- | --- | --- |
| Daily note | `Templates/Daily.md` | Rank 1 in every source; it is the file Today already reads. |
| Meeting notes | `Templates/Meeting notes.md` | The template both Google Docs and Evernote put first; teams' most repeated page. |
| Project brief | `Templates/Project brief.md` | Rank 2; Notion's Projects & Tasks; a brief is also what a person hands an agent. |
| Weekly review | `Templates/Weekly review.md` | Rank 4; Periodic Notes and weekly planners; pairs with the daily note. |
| Person | `Templates/Person.md` | Rank 3; replaces a separate one-on-one template (its 1:1 log is a section). |
| Reading notes | `Templates/Reading notes.md` | Rank 5 (books, articles, literature notes together). |
| To-do list | `Templates/To-do list.md` | The most installed kind on Notion and the 4th most downloaded Obsidian plugin (Tasks). |
| Decision | `Templates/Decision.md` | (My call, the weakest evidence in notes apps.) Small teams and agent users need a place for "what we chose and why"; Thoth's own memory guidance tells agents to save decisions. Drop it first if the owner wants seven. |

Dropped, with the evidence: monthly, quarterly and yearly notes (ranks 8, later with periodic pages); class notes
(rank 9, students are not the core audience, open question 8); a separate journal (the daily note covers it); idea
(a blank page does it); trackers (they need databases); one-on-one (Person and Meeting notes cover it).

Every starter uses only Markdown that Obsidian and Thoth both read: frontmatter with `tags`, headings, lists and
task lists. Dates in frontmatter are quoted (`"{{date}}"`), as Obsidian's own example does, so the template file's
frontmatter is valid YAML before it is filled. `date` makes the page "Dated" in Timeline (ADR-0051 rule 15).

The English text of each starter, exactly as shipped (`{{…}}` filled when used):

**Daily note** (`Daily.md`)

```markdown
---
date: "{{date}}"
tags: [daily]
---
# {{title}}

## Plan
- [ ] 

## Notes


## Done
- 
```

**Meeting notes** (`Meeting notes.md`)

```markdown
---
date: "{{date}}"
tags: [meeting]
---
# {{title}}

**When:** {{date}} {{time}}
**Who:** 

## Agenda
- 

## Notes


## Decisions
- 

## Action items
- [ ] 
```

**Project brief** (`Project brief.md`)

```markdown
---
status: planned
tags: [project]
---
# {{title}}

## Why


## What done looks like


## In scope
- 

## Out of scope
- 

## People
- Owner: 

## Milestones
- [ ] 

## Risks and open questions
- 

## Links
- 
```

**Weekly review** (`Weekly review.md`)

```markdown
---
date: "{{date}}"
tags: [weekly]
---
# {{title}}

## What went well
- 

## What did not
- 

## What I learned
- 

## Still open
- [ ] 

## Top three for next week
1. 
2. 
3. 
```

**Person** (`Person.md`)

```markdown
---
tags: [person]
aliases: []
---
# {{title}}

- **Role:** 
- **Organisation:** 
- **How we met:** 

## About


## Notes and one-on-ones

### {{date}}
- 
```

**Reading notes** (`Reading notes.md`)

```markdown
---
tags: [reading]
author: 
source: 
status: reading
---
# {{title}}

## In one sentence


## Key ideas
- 

## Quotes
> 

## What I will do with it
- 

## Related
- 
```

**To-do list** (`To-do list.md`)

```markdown
---
tags: [todo]
---
# {{title}}

## Now
- [ ] 

## Next
- [ ] 

## Later
- [ ] 

## Waiting on
- [ ] 
```

**Decision** (`Decision.md`)

```markdown
---
date: "{{date}}"
status: proposed
tags: [decision]
---
# {{title}}

## Context


## Options
1. 
2. 

## Decision


## Consequences


## Decided by
- 
```

**Thai versions** are a task (plan Task 2): the same structure with Thai headings, the same tags in English (tags
are identifiers that agents and Obsidian searches share), reviewed by a Thai speaker (`<!-- REVIEW -->` in each
file until then). Thai file names, my call (open question 4): บันทึกการประชุม, สรุปโครงการ, ทบทวนประจำสัปดาห์,
บุคคล, บันทึกการอ่าน, รายการสิ่งที่ต้องทำ, บันทึกการตัดสินใจ; the daily note stays `Daily.md` in both languages
because Today's default template path is `Templates/Daily.md`.

### 3. How built-ins are offered, written and updated

1. **Offered.** A starter is listed (in the empty-page row and the picker) while no page in `Templates/` has its file
   name in the current UI language (case and Unicode form ignored), and the person has not hidden the starters.
   Listing never writes anything.
2. **Written on first use.** Picking a starter, or choosing "Edit" on it, first writes it as
   `Templates/<name>.md` with an exclusive create (`expectedHash: null`), in the UI language of that moment, then uses
   it. If the create meets a file (another window made it a moment ago), that file is used instead, as Today does. The
   first write says so once: "Added Templates/Meeting notes.md. Change it like any page." For the daily note it adds:
   "Today's page starts from this template too."
3. **Updated only when untouched.** Each starter ships with every text Thoth shipped before (per language), as
   `thoth-skills.ts` does. When a written starter is about to be used and its file is exactly an older shipped text,
   it is replaced by the current one with compare-and-swap on its hash, then used. A file that differs in any byte is
   the person's and is never changed. The state function is the skills one (`skillState`), generalised to
   `{ text, past }`.
4. **Deleted.** A written starter that the person deletes is offered again as a starter (rule 1). Nothing is recorded
   in the Space about built-ins.
5. **Hidden.** The picker has "Hide starter templates" (and "Show Thoth's starter templates" when hidden). It is a
   preference of this computer for this Space (stored like the sidebar's state, keyed by the Space's root), my call
   (open question 9): it changes what Thoth shows, not the person's files.
6. **Today is unchanged** (ADR-0050 rule 13, refined): Today reads only the file `Templates/Daily.md` (or the
   template set in Settings → Today). An unwritten Daily starter does not change Today's pages; once the person writes
   it (rule 2), Today uses it, which is what the file name means in Thoth and in Obsidian (open question 2).

### 4. Template or blank: the desktop interface

**4.1 New page stays blank.** Cmd/Ctrl+N, the sidebar's New page button, "New page" in the tree's menus and the
palette's "New page" make `# Untitled` exactly as in 0.14.0 (`PrivateTree.newPage`), open it and put its name into
rename. No template list is read on this path.

**4.2 The empty-page row.** Under the title of a Private Space page whose body is empty, the page shows one quiet row:

> Start from a template: **Meeting notes** · **Daily note** · **Project brief** · **More templates…**

- *Empty* means: after the frontmatter, the text is nothing, or one level-1 heading and white space. Any other
  character makes the page non-empty and the row goes away; it comes back if the body is emptied again (my call; Loop
  and Evernote do the same).
- The row shows up to three templates: the person's own templates first (by name), then starters in the order of the
  table in §2. "More templates…" opens the picker (4.3).
- It is drawn by the page frame, outside the document, so it is the same in Blocks and Markdown mode, never saved,
  and never part of undo. It is not shown for read-only pages, conflicts, boards, files opened from the system
  (`FileWindow`), or workspace pages.
- The list is read from the index (`vault.listPages()`) after the page is on screen; the row appears when it is ready,
  below the title, so nothing above it moves.
- **Choosing a template here** fills the page through the page session's `restore` (ADR-0059: pending edits saved,
  the new text written on the hash the session knows, loaded into the editor). If the page changed meanwhile
  (another window, an agent, disk), nothing is written and the page says "The page changed, so the template was not
  used." Afterwards a notice says "Started from Meeting notes." with **Undo**, which restores the text from before
  (`replaced`), the same way History's Undo works. The page's history records "you".
- The caret goes to the start of the body, after the title.

**4.3 The picker.** A dialog "Choose a template", from "More templates…", from the palette and from the tree's
menus:

- A filter field ("Find a template") over a list in two groups, "Your templates" (`Templates/`) and "Thoth's starter
  templates" (offered starters), each item with its name and, for starters, a one-line description. Filtering
  matches names in Thai and English with the app's existing `searchable()` folding.
- Up and Down move, Enter uses the highlighted template, Escape closes without doing anything. Each item has an
  "Edit" button: it writes the starter first if needed (§3 rule 2) and opens the template page in a tab.
- Footer: "Hide starter templates" or "Show Thoth's starter templates".
- With no templates at all (starters hidden, folder empty) the list says "No templates yet. Add a page to the
  Templates folder, or show Thoth's starters."

**4.4 New page from a template.** A palette command "New page from template…" and an item of the same name after
"New page" in the tree's folder menu and the Private Space header menu. It opens the picker; picking
makes a page named "Untitled" (then "Untitled 2"…) in the same folder New page would use (`contextFolder`), with
the template's text for that name, opens it and puts the name into rename, exactly like New page. Renaming updates the
title heading as it does today; other `{{title}}` spots keep "Untitled" (a documented limit; the empty-page path
fills the real name).

**4.5 This page from a template.** A palette command "Start this page from a template…" is offered only while the
active page is empty (4.2). It opens the picker and applies like 4.2. It is the keyboard path to the row.

**4.6 No new shortcut in 0.14.1** (my call, open question 6). Cmd/Ctrl+Shift+N is New folder; the palette reaches both
commands by name. Alt+Shift+N is free on the desktop if the owner wants one.

### 5. Accessibility

- The row is a `group` named by its visible label "Start from a template"; each template is a button with its name;
  "More templates…" has `aria-haspopup="dialog"`. It follows the title in reading and Tab order and is never a live
  region, so it does not interrupt someone typing.
- The picker is the app's `Modal` with the combobox pattern the search palette uses: the filter is a `combobox` that
  controls a `listbox` through `aria-activedescendant`; groups are `group`s with their headings as names; a starter's
  description is its option's `aria-describedby`. "Edit" buttons are reachable with Tab, not inside the option name.
- Results are announced politely through the app's existing status line: "Started from Meeting notes.", "Added
  Templates/Meeting notes.md…", the conflict message. Undo is a real button in the notice.
- Focus: closing the picker returns focus to what opened it; using a template moves focus to the editor.
- Contrast, target size (24 by 24 px at least) and reduced motion follow the app's WCAG 2.2 AA rules; the row has no
  animation.
- Thai: labels wrap, never truncate mid-word; the row wraps onto two lines in a narrow pane.

### 6. Obsidian compatibility

- `Templates/` is the folder Obsidian users most often set, and the starters use only `{{title}}`, `{{date}}` and
  `{{time}}`, which Obsidian's core plugin fills the same way. A person who sets Obsidian's template folder to
  `Templates` gets Thoth's written starters in "Insert template".
- Thoth never writes `.obsidian/` (ADR-0045, ADR-0051 rule 5). Reading Obsidian's template folder setting once, as
  ADR-0051 rule 11 does for daily notes, is open question 3; its file and keys must be checked against Obsidian
  before relying on them.
- Templater syntax in a person's own template is left as written (ADR-0051 rule 10).

### 7. Workspaces and the web app: later

Not small enough for 0.14.1:

- The server has no folder for templates; workspace pages are found by id and the tree is filtered by permissions, so
  a "Templates" folder needs a rule for who may add to it and what a member who cannot see a template gets.
- Writing a starter into a workspace is a write every member sees; it needs the same "first use" rule decided for a
  team, and a writer with permission.
- The web app has no Today and no picker; the empty-page row and picker would move into shared code
  (`packages/app-ui`) and the web would need its own list source and `createPage` plus write.

Sketch for later (S–M): a top-level workspace page titled "Templates" whose child pages are the workspace's
templates; the same picker (already in `packages/app-ui`); links in workspace pages are by id and need no rewriting;
starters written by the first member who uses one, as a normal page creation. This spec puts the picker and row
components in `packages/app-ui` so that work starts from them.

## Privacy

Templates are pages in the person's folder; nothing leaves the computer. Starter texts are bundled with the app.
The hidden-starters preference stays on this computer. Logs get no template names or paths.

## Performance

The blank path is unchanged. The row reads the index's page list once per empty page shown (already in memory for
the tree), filtered by a path prefix; on a 50,000-page Space this is a filter over an array the tree already has.
Making text from a template reads one page and scans links as Today does.

## Windows, macOS and Linux

File names with spaces and Thai are already supported by the vault. `collisionKey` handles case-insensitive file
systems (a `templates/` folder on Windows or macOS is the same folder). Nothing platform-specific.

## Tests

Listed per task in the plan. In short: unit tests for empty-page detection, the starter state machine and the shared
"text from a template" function; component tests for the row, the picker's keyboard and filter, and Undo; an e2e run
in English and Thai with axe on the row and the picker, which also checks that Cmd/Ctrl+N still makes `# Untitled`
with no dialog.

## Docs

- `docs/user/using-thoth.md` and `.th.md`: a "Templates" section (the row, the picker, the folder, starters, Obsidian).
- `docs/user/getting-started.md` and `.th.md`: one line under making pages.
- `docs/backlog.md`: remove "'New page from template' command (S), ADR-0051"; add "Templates in workspaces and the web
  app (S–M), ADR-0060" and "A default template per folder (S), ADR-0060".

## CHANGELOG lines

### Added

- Templates: a new, empty page offers "Start from a template" under its title, and "New page from template…" is in
  the command palette and the page tree's menus. Templates are ordinary pages in your Templates folder, filled in with
  the date, time and page name the way Obsidian fills them. Eight starters come with Thoth (meeting notes, daily note,
  project brief, weekly review, person, reading notes, to-do list, decision), in English and Thai; Thoth adds one to
  your Templates folder only when you first use it. A plain new page (Cmd/Ctrl+N) is unchanged.

## Strings (English and Thai)

Thai marked `// REVIEW`. Thai uses "แม่แบบ" for template, as Settings → Today already does.

| Key (desktop unless noted) | English | Thai |
| --- | --- | --- |
| `templates.row` | Start from a template | เริ่มจากแม่แบบ |
| `templates.more` | More templates… | แม่แบบอื่น… |
| `templates.title` (app-ui) | Choose a template | เลือกแม่แบบ |
| `templates.filter` (app-ui) | Find a template | ค้นหาแม่แบบ |
| `templates.yours` (app-ui) | Your templates | แม่แบบของคุณ |
| `templates.starters` (app-ui) | Thoth's starter templates | แม่แบบเริ่มต้นของ Thoth |
| `templates.hide` (app-ui) | Hide starter templates | ซ่อนแม่แบบเริ่มต้น |
| `templates.show` (app-ui) | Show Thoth's starter templates | แสดงแม่แบบเริ่มต้นของ Thoth |
| `templates.edit(name)` (app-ui) | Edit ${name} | แก้ไข ${name} |
| `templates.none` (app-ui) | No templates match. | ไม่พบแม่แบบที่ตรงกัน |
| `templates.empty` (app-ui) | No templates yet. Add a page to the Templates folder, or show Thoth's starters. | ยังไม่มีแม่แบบ เพิ่มหน้าในโฟลเดอร์ Templates หรือแสดงแม่แบบเริ่มต้นของ Thoth |
| `templates.started(name)` | Started from ${name}. | เริ่มจาก ${name} แล้ว |
| `templates.added(path)` | Added ${path}. Change it like any page. | เพิ่ม ${path} แล้ว แก้ไขได้เหมือนหน้าทั่วไป |
| `templates.today` | Today's page starts from this template too. | หน้าของวันนี้จะเริ่มจากแม่แบบนี้ด้วย |
| `templates.changed` | The page changed, so the template was not used. | หน้านี้เปลี่ยนไปแล้ว จึงไม่ได้ใช้แม่แบบ |
| `templates.failed(detail)` | Could not use the template: ${detail} | ใช้แม่แบบไม่ได้: ${detail} |
| `commands.pageFromTemplate` (app-ui) | New page from template… | หน้าใหม่จากแม่แบบ… |
| `commands.applyTemplate` (app-ui) | Start this page from a template… | เริ่มหน้านี้จากแม่แบบ… |
| `tree.newPageFromTemplate` (app-ui) | New page from template… | หน้าใหม่จากแม่แบบ… |
| starter names | Meeting notes, Daily note, Project brief, Weekly review, Person, Reading notes, To-do list, Decision | บันทึกการประชุม, บันทึกประจำวัน, สรุปโครงการ, ทบทวนประจำสัปดาห์, บุคคล, บันทึกการอ่าน, รายการสิ่งที่ต้องทำ, บันทึกการตัดสินใจ |
| starter descriptions | Agenda, notes, decisions and action items · Plan, notes and what got done · Why, scope, people and milestones · Wins, lessons and next week's top three · Who they are, with a running log · Key ideas, quotes and what to do next · Now, next, later and waiting · Context, options, the choice and its consequences | วาระ บันทึก ข้อสรุป และงานที่ต้องทำ · แผน บันทึก และสิ่งที่ทำเสร็จ · เหตุผล ขอบเขต คน และหมุดหมาย · สิ่งที่ดี บทเรียน และสามเรื่องหลักของสัปดาห์หน้า · เขาเป็นใคร พร้อมบันทึกต่อเนื่อง · แนวคิดหลัก คำพูด และสิ่งที่จะทำต่อ · ตอนนี้ ถัดไป ภายหลัง และรออยู่ · บริบท ทางเลือก สิ่งที่เลือก และผลที่ตามมา |

## Left to the builder

- Where the "empty body" check runs (the editor's update event or the session's text), as long as typing stays as
  fast as it is.
- `createUniquePage` takes a synchronous text callback: prepare the relinked template for the folder first, then
  fill `{{title}}` and the title per candidate name in the callback.
- Exact wording of descriptions, within the table's meaning.

## Open questions

1. **The starter set.** Eight as in §2? Decision is the weakest by usage data; To-do list overlaps a blank page with a
   task list. Blocks: Task 2's files only.
2. **The Daily starter and Today.** Writing `Templates/Daily.md` (first use of the Daily starter) makes Today start
   from it. My call: yes, and say so in the notice. The alternative is a different file name, which Obsidian users
   would not expect. Blocks: nothing; it is the file name.
3. **The template folder.** Fixed `Templates` in 0.14.1 (my call). A setting, or reading Obsidian's template folder
   once as ADR-0051 rule 11 does for daily notes, is a small later task; which one? Blocks: nothing in 0.14.1.
4. **Thai file names for starters** when the UI is Thai (my call: yes; Craft's gallery follows the app language).
   Always-English names would keep one name per template across languages. Blocks: Task 2.
5. **The row on every empty page,** not only pages just made (my call: every empty page; it is quiet and stateless).
   Blocks: Task 5's empty-page rule.
6. **A shortcut** for "New page from template…": none (my call) or Alt+Shift+N on the desktop. Blocks: nothing.
7. **Leave `Templates/` out of Timeline and link suggestions?** My call: no, they are ordinary pages, and a person may
   look for one. Blocks: nothing.
8. **A class notes starter** for students (rank 9). My call: not in the first set. Blocks: nothing.
9. **Hidden starters:** per computer (my call) or recorded in the Space so every computer agrees? Blocks: Task 3.
10. **Workspaces and the web app** (§7): 0.15 or later? Blocks: nothing in 0.14.1.
