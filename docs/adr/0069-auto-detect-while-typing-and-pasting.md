# ADR-0069: Lists, styles and tags are detected while typing and pasting

- **Status:** Accepted. The owner asked for it and approved the design on 2026-12-24
  (`docs/superpowers/specs/2026-12-24-auto-detect-design.md`); the details are this ADR's.
- **Date:** 2026-12-24
- **Deciders:** project owner (the feature, tags as pills, what is left for later); the details are this ADR's.
- **Refines:** ADR-0020 (pasted text that is Markdown becomes blocks; an address becomes a link as it is typed too),
  ADR-0002 (what goes in is written in the serializer's usual form).

## Context

People paste notes from ChatGPT, GitHub, Word and chat apps, and type Markdown from habit. Both stayed as escaped
symbols in Blocks mode, to be formatted again by hand. `#tags` counted in the index, but looked like plain text.

## Decision

1. **Thoth's own reader decides.** Pasted text goes through `markdownToDoc`. It is Markdown when that gives a heading,
   list, to-do, quote, table, code fence, divider, picture, page link or styled text. So a paste looks as the same text
   in a file would, and there is no second set of rules. Raw HTML, an indented block, and text with frontmatter do not
   count: they go in as they are. Nor does copied code without a fence (`isCode` in `paste-markdown.ts`): one line that
   prose hardly has (`def f(`, `import x from "y"`, `__name__ =`), and at least half of the lines looking like code. So
   `__init__` keeps its `__`, and `# comment` is no heading. Copied `.md` text still counts, wherever it comes from.
2. **`•` lines are list lines** (also `◦`, `▪`, `‣`). Chat apps copy lists that way (Word too, but it adds HTML, which is pasted as before). They change
   only where the reader then finds a list item: not in code, raw HTML or a line that goes on.
3. **Two undo steps, as in ADR-0020.** The first undo gives the pasted text back, the second takes the paste away. A paste of formatted HTML is one step.
   Where the blocks would lose text, the plain paste stands. A table cell, a callout's title and inline code hold one
   line, so whatever is pasted goes in as one there, a grid of cells too. List lines pasted in a list of their own kind
   (both numbered, or both not) become items beside the caret's, each with its own tick; so do two or more from a web
   page. What Thoth itself copied may start in the middle of an item, and goes in as before.
4. **Clipboard HTML wins when it has structure.** HTML that holds only lines and colours is ignored for the text beside
   it. Bold and italic count as structure, except in what a code editor copied (`white-space: pre`), where they are the
   theme's: of that, the plain text goes in, tabs and all, and is read as Markdown like any other: people copy their
   `.md` files from there. `<b>`, `<i>`, their styles and checkboxes are kept.
5. **Typing.** `1) `, `• `, `[x] `, `**bold**`, `*italic*`, `` `code` ``, `~~strike~~`, `==highlight==`,
   `[text](https://…)`, and a web address at the space or Enter after it. Backspace or undo right after gives back what
   was typed; after Enter, the first undo takes the new line away and the second the link.
   - Nothing opens after a Latin letter, a digit or a `)`, so `2*3*4` and `(a+b)*c*d` stay, typed or pasted. The price:
     `un**believ**able` pasted stays as written too. It does open after a Thai letter: Thai has no spaces between words.
   - A pasted `[text](obsidian://…)` stays as it is written: a paste makes links to `http`, `https`, `mailto` and pages only
     (ADR-0020), and the address must not be lost.
   - A `*` in a web address is part of the address, the last one of `?q=*word*` too.
   - After an open backtick nothing else turns into a style or a link: it may be code. A backtick opens nothing before a
     space or after a Latin letter or a digit.
   - `ไทย**(หนา)**ต่อ` is not bold in Markdown: a `**` between a letter and a symbol neither opens nor closes. It is made
     bold as it is typed, and the letter beside it is written as a character reference (`&#xE15;`), which every Markdown
     app shows as the letter. Only then: `ไทย**หนา**ต่อ` is written as it is. The same goes for a style set with the
     toolbar or a shortcut.
   - `_` typed does nothing: `__init__` and `snake_case` are more common than underscored italics.
6. **A `#tag` is a decoration.** The pill is drawn by the index's own rule (`INLINE_TAG`); neither the document nor the
   file changes. It is not drawn in code, links or addresses.
7. **Thai tags are read whole.** `INLINE_TAG` counts combining marks: `#งานที่บ้าน` was indexed as `#งานท`. Index
   version 8 reads again only the pages with a `#` in their text. On a server, `backfill-tags` does the same for pages
   written before. The `#` of an address is no longer a tag in the index either.
8. **Left alone:** code, Cmd/Ctrl+Shift+V, and Plain mode.

## Not now

Clicking a tag, tag suggestions, tables while typing.

## Consequences

- Text that only looks like Markdown is changed too; one undo puts it back.
- A pasted text over 1,000,000 characters stays plain: reading it would hold up the window. So does one nested too
  deep to read.
- A piece of code with no line that is surely code (a lone `# comment`, the middle of a long comment) is still read as
  Markdown; one undo, or Cmd/Ctrl+Shift+V, gives the text. The clipboard doesn't say which language it was.
- A colour such as `#fff` looks like a tag, as it already was one in the index: `#add` and `#cafe` are words too.
- The first open after the update reads the pages with a `#` once more.

## Alternatives rejected

- A list of patterns ("has `# `, `- `…"): a second set of rules that drifts from the reader.
- A Markdown paste library: a new dependency with its own dialect.
