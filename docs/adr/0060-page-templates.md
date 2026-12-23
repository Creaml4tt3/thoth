# ADR-0060: Page templates (template or blank at "New page")

- **Status:** Accepted 2026-12-03 (the owner's decisions of that day, and the fixes of a review of the plan)
- **Date:** 2026-12-03
- **Deciders:** owner (Private Spaces first; template or blank, with blank one step away and never slower;
  templates are ordinary Markdown pages that work in Obsidian); design agent (the rest, marked "(this ADR)")
- **Refines:** ADR-0050 rule 13 (Thoth may write `Templates/Daily.md`, but only when the person uses or edits the
  Daily starter), ADR-0051 (its follow-up "New page from template" is this ADR; rule 10's placeholders are reused
  unchanged). **Keeps:** ADR-0045 and ADR-0051 rule 5 (nothing written in `.obsidian/`), ADR-0059 (an applied template
  is an ordinary save with compare-and-swap, recorded in history).
- **Spec:** `docs/superpowers/specs/2026-12-03-page-templates-design.md`

## Context

Today (ADR-0050, ADR-0051) makes the day's page from `Templates/Daily.md`, filling `{{date}}`, `{{time}}`,
`{{title}}` and `{{date:<pattern>}}` and rewriting links for the new page's place. Nothing else uses templates, and a
new Private Space has none. People moving from Notion expect templates offered on a new page; people moving from
Obsidian keep templates as notes in a folder, usually `Templates`, with the same placeholders.

The research in the spec found that apps with templates in the app itself open a blank page at once and offer
templates on the empty page (Notion, Evernote, Microsoft Loop, Capacities), with a keyboard path by name; and that the
most used kinds are daily notes, project pages, people, weekly reviews, reading notes, meeting notes and to-do lists
(public Templater templates on GitHub, Obsidian plugin downloads, Notion's and Evernote's galleries).

## Decision

1. **A template is a `.md` page under `Templates/`** at the top of the Private Space, subfolders included, matched
   without regard to case or Unicode form (`collisionKey`). Its name is its file name. The folder is fixed to
   `Templates` (owner). Boards (`.canvas`) and other files are never templates. The folder's real spelling on disk is
   found when a template is picked; two files that fold to the same name are reported, never replaced; a plain file
   named `Templates` stops the action with a message.
2. **Text from a template** is made by one function shared with Today: links rewritten for the new page's final
   folder and name, placeholders filled as ADR-0051 rule 10 says (title = the page's final name; `{{title}}` in the
   frontmatter written so the YAML stays valid), the template's title replaced by the page's, and the template's
   `thoth_id` removed. A new page gets its `thoth_id` once, from `Vault.createPage`; an existing page keeps its own.
3. **New page stays blank.** Cmd/Ctrl+N, the sidebar button and the tree's "New page" make `# Untitled` (with the
   `thoth_id` `createPage` adds) as before and read no template list.
4. **A page just made offers templates** (owner): under the title of a Private Space page that New page made in this
   window, while it is empty (frontmatter with nothing but `thoth_id`; a body that is nothing or one level-1 heading),
   a row "Start from a template" shows up to three templates and "More templates…". The row stays through the first
   rename in the tree and goes once the person types. It is drawn outside the document and is not shown for read-only
   pages, conflicts, boards, files opened from the system, or workspace pages.
5. **Applying to an open page is a conditional restore** (this ADR): through `PageSession.restore`, only while the
   page's last read text, the live editor text and the hash on disk are all the version the picker saw; otherwise
   nothing is written. Undo puts the text from before back the same way, only while the page is still exactly the
   applied text.
6. **"New page from template…"** in the command palette (Cmd+Option+N on a Mac, Ctrl+Alt+N elsewhere, owner) and the
   tree's menus opens a picker, makes the page as New page does, puts its name into rename, and applies the template
   (rule 5) once the rename ends, under the final name. **"Start this page from a template…"** is offered in the
   palette while the active page is empty.
7. **Seven built-in starters** (owner): Daily note, Meeting notes, Project brief, Weekly review, Person, Reading
   notes, To-do list, in English and Thai, with the text in the spec. They use only frontmatter `tags`, quoted `date`,
   headings, lists and task lists, and `{{title}}`, `{{date}}`, `{{time}}`.
8. **Starters are offered, then written on first use** (this ADR). A starter is listed while no page in `Templates/`
   has its English or its Thai name (owner: switching language never offers a duplicate) and the person has not
   hidden starters; listing writes nothing. Using or editing a starter writes `Templates/<name>.md` with an exclusive
   create, in the UI language of that moment (owner); if the file appeared meanwhile, that file is used. The Daily
   starter's file is `Templates/Daily.md` in every language (owner); the notice that Today now starts from it shows
   only when Today's template setting is that file.
9. **Starters are never updated in 0.14.1** (review): a file name and bytes cannot prove Thoth wrote a file, so a
   written starter is the person's page. Nothing about starters is recorded in the Space; a deleted starter is
   offered again.
10. **Hiding starters** is a preference of this computer per Space (owner), not a file in the Space.
11. **Timeline and `[[` link suggestions leave out `Templates/`** (owner). Search, the tree and link resolution see
    templates as pages.
12. **Workspaces and the web app come after 0.15.0** (owner). The picker and the row live in `packages/app-ui` for that
    work.

**Amendment 2026-12-23** (owner: "I cannot write the notes right away I need to choose template first"): a page just
made is ready to write in. When its first rename ends with Enter or Escape, the caret goes to an empty line under the
title, not back to the page's row in the tree. Until the caret has been there, "Start writing…" stands on that line,
above the template row, and a click on it or on any blank space of the page puts the caret there. The empty line is not
an edit: nothing is saved until something is typed, and the row stays until then (rule 4). It is kept across a mode
switch and a tab left and come back to. The caret goes there only while focus is free: a palette or another page opened
meanwhile keeps it. A template already chosen (rule 6) is unchanged. While a page's file is being renamed or moved,
however that was asked for, its editors refuse every change: they still save to the old path. Moves run one at a
time. What is typed between Enter on a new page's name and the page under that name is kept and typed into the page.

## Consequences

- Positive: blank is unchanged; a template is one click on a new page or one palette command.
- Positive: templates are plain files that Obsidian's core Templates plugin also reads; nothing hidden.
- Positive: a Space only gets the starter files a person used; an Obsidian user's own templates win on name.
- Negative: an improved starter text in a later version does not reach a Space that already wrote that starter.
- Negative: Obsidian uses `Templates/` only when its Templates plugin is set to that folder, and inserting a template
  that carries a `thoth_id` copies it there.
- Negative: the template folder is fixed to `Templates` until a setting or an Obsidian read exists.
- Negative: hidden starters do not follow the Space to another computer.
- Follow-up: templates in workspaces and the web app (after 0.15.0); updating starters with a record of what Thoth
  wrote; a default template per folder; a template folder setting or
  reading Obsidian's once; weekly and monthly pages opened like Today.

## Alternatives considered

- **Write every starter into `Templates/` when a Space opens.** Seven files nobody asked for, beside an Obsidian
  user's own; deleted ones come back. Preferable only if the owner wants every Space to look the same from day one.
- **Keep starters in the app only.** Not editable, not visible to Obsidian: a hidden format.
- **A dialog at every New page.** Slows down blank, which the owner ruled out.
- **A `/template` item in the editor's `/` menu.** Merging a template into existing text is the hard case Loop and
  Evernote avoid by offering templates only on blank pages. Can be added later.
- **A record of written starters in `.thoth/templates.json`.** Would keep deleted starters gone, at the cost of a new
  record file and a Space-level state for something the folder already shows.

## Spec references

Section 2 (locked decisions: Markdown is the source of truth, local-first, works beside Obsidian).

## Open questions

- The template folder: a setting, or reading Obsidian's setting once. Does not block 0.14.1.
