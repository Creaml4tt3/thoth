# Auto-detect while typing and pasting: design

**Owner's request (2026-12-24):** "Auto detect element like list or tags etc. when paste or typing." Design approved the
same day. The decision is ADR-0069.

**Why:** people paste notes from ChatGPT, GitHub, Word and chat apps, and type Markdown from habit. Today both stay as
escaped symbols, and they have to format it again by hand.

## What a person gets (Blocks mode)

1. **Paste of plain text.** Text that reads as Markdown becomes real blocks. `•` lines count as list lines. One undo
   gives back the plain text; a second takes the paste away.
2. **Typing.** New: `1) `, `• `, `[x] `, `- [x] `, `**bold**`, `*italic*`, `` `code` ``,
   `~~strike~~`, `==highlight==`, `[text](https://…)`, and a web address followed by a space or Enter. Backspace or undo
   right after gives back what was typed.
3. **Paste from a web page.** Bold and italic made with `<b>`, `<i>` or a style are kept, and so are checkboxes.
4. **Tags.** `#work` shows as a soft pill as you type or paste, by the rules the index already uses. The file does not
   change.
5. **Left alone:** code, Cmd/Ctrl+Shift+V (always plain), and Plain mode.

**Not now:** clicking a tag, tag suggestions, tables while typing.

## Approaches

- **Thoth's own Markdown reader (`markdownToDoc`) decides (chosen).** Text is Markdown when reading it gives anything but
  plain paragraphs. One reader, so a paste looks as the same text in a file would.
- A list of patterns ("has `# `, `- `…"): a second set of rules that drifts from the reader.
- A Markdown paste library: a new dependency with its own dialect.

## Details

- Clipboard HTML wins when it has structure (lists, headings, links, bold, tables…). HTML that only colours text, as code
  editors give, is ignored for the plain text beside it.
- Text with frontmatter is pasted as it is: the reader would take the frontmatter out, and nothing may be lost.
- Raw HTML in the text does not count as Markdown on its own, and neither does an indented block.
- `_` typed does nothing: `__init__` and `snake_case` are more common than underscored italics. (Pasted Markdown keeps it.)
- `2*3*4` typed stays as it is: nothing opens after a Latin letter or a digit. Thai has no spaces
  between words, so it may start after a Thai letter.
- A typed or pasted link keeps ADR-0020's rules (`http`, `https`, `mailto` only).
