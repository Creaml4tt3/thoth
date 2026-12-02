# ADR-0060: Page templates (template or blank at "New page")

- **Status:** Proposed 2026-12-03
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
   without regard to case or Unicode form. Its name is its file name. The folder is fixed in this version (this ADR).
2. **Text from a template** is made by one function shared with Today: links rewritten for the new page's folder,
   placeholders filled as ADR-0051 rule 10 says (title = the page's name), the template's title replaced by the
   page's, and a `thoth_id` that is never the template's.
3. **New page stays blank.** Cmd/Ctrl+N, the sidebar button and the tree's "New page" make `# Untitled` as before and
   read no template list.
4. **An empty page offers templates** (this ADR): under the title of a Private Space page whose body after the
   frontmatter is empty or one level-1 heading, a row "Start from a template" shows up to three templates and "More
   templates…". It is drawn outside the document, disappears when the body has any other text, and is not shown for
   read-only pages, conflicts, boards, files opened from the system, or workspace pages.
5. **Applying to an open page is a restore-style save** (this ADR): through `PageSession.restore`, on the hash the
   page knows. If the page changed, nothing is written. Undo puts the text from before back the same way.
6. **"New page from template…"** in the command palette and the tree's menus opens a picker and makes an "Untitled"
   page with the template's text in the folder New page would use, then puts its name into rename. **"Start this page
   from a template…"** is offered in the palette while the active page is empty. No new shortcut (this ADR).
7. **Eight built-in starters** (this ADR): Daily note, Meeting notes, Project brief, Weekly review, Person, Reading
   notes, To-do list, Decision, in English and Thai, with the text in the spec. They use only frontmatter `tags`,
   quoted `date`, headings, lists and task lists, and `{{title}}`, `{{date}}`, `{{time}}`.
8. **Starters are offered, then written on first use** (this ADR). A starter is listed while no page in `Templates/`
   has its name in the UI language and the person has not hidden starters; listing writes nothing. Using or editing a
   starter writes `Templates/<name>.md` with an exclusive create, in the UI language of that moment; if the file
   appeared meanwhile, that file is used. The Daily starter's file is `Templates/Daily.md` in every language, so
   Today uses it once written.
9. **Starters are updated only when untouched** (this ADR): a written starter whose file is exactly a text Thoth
   shipped before is replaced by the current text with compare-and-swap; any other text is the person's and is never
   changed. Nothing about starters is recorded in the Space; a deleted starter is offered again.
10. **Hiding starters** is a preference of this computer per Space (this ADR), not a file in the Space.
11. **Workspaces and the web app are later.** The picker and the row live in `packages/app-ui` for that work.

## Consequences

- Positive: blank is unchanged; a template is one click on a new page or one palette command.
- Positive: templates are plain files that Obsidian's core Templates plugin also reads; nothing hidden.
- Positive: a Space only gets the starter files a person used; an Obsidian user's own templates win on name.
- Negative: `{{title}}` in a page made with "New page from template…" is "Untitled" except in the title, which rename
  updates; other places keep "Untitled".
- Negative: the template folder is fixed to `Templates` until a setting or an Obsidian read exists.
- Negative: hidden starters do not follow the Space to another computer.
- Follow-up: templates in workspaces and the web app; a default template per folder; a template folder setting or
  reading Obsidian's once; weekly and monthly pages opened like Today.

## Alternatives considered

- **Write every starter into `Templates/` when a Space opens.** Eight files nobody asked for, beside an Obsidian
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

- The starter set, and whether the Daily starter should share Today's `Templates/Daily.md` (spec open questions 1, 2).
  Blocks: the starter files only.
- The template folder: a setting, or reading Obsidian's setting once (spec open question 3). Does not block 0.14.1.
- Thai file names for starters (spec open question 4). Blocks: the Thai starter files.
- Workspaces and the web app (spec §7). Does not block 0.14.1.
