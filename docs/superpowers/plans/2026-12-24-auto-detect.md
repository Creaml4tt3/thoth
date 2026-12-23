# Auto-detect Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Markdown, lists, links and tags become real elements as you type or paste in Blocks mode.

**Architecture:** Three small Tiptap extensions in `packages/app-ui/src/editor`, each its own file, added in
`createEditorExtensions`; `paste-links.ts` keeps its order (one link first). The schema in `@thoth/editor` is not changed.

**Tech Stack:** Tiptap 3 / ProseMirror, `markdownToDoc` from `@thoth/editor`, vitest (jsdom), Playwright.

**Spec:** docs/superpowers/specs/2026-12-24-auto-detect-design.md

## Global Constraints

- No new dependency. No change to `packages/editor` or the file format. Imports use `.ts`.
- Nothing pasted or typed may be lost. Nothing changes in code, with Shift held at paste, or in Plain mode.
- Undo: paste is two steps (plain text, then blocks).

## Review Focus

- Pasting in the middle of a sentence or in a list item keeps the text on both sides.
- Pasting `C:\a_b_c`, `2*3*4`, `snake_case` or a chat log stays as typed.
- CRLF text and text over 1 MB paste without a freeze.
- Typing with an IME (Thai) does not fire a rule mid-composition.
- Google Docs wraps everything in `<b style="font-weight:normal">`: that is not bold.

### Task 1: Typing rules

**Files:** create `packages/app-ui/src/editor/type-marks.ts`, `packages/app-ui/test/type-marks.test.ts`; modify `extensions.ts`.
**Produces:** `typeMarksExtension()`.

- [ ] Failing tests, typing through `handleTextInput` one character at a time: `1) a` → `1. a`; `• a` → `- a`;
  `[x] a` and `- [x] a` → `- [x] a`; each mark; `[t](https://a.b)`; `https://a.b ` and Enter; `[t](javascript:x)`,
  `2*3*4 `, `a_b_c ` and anything in code unchanged; Backspace and Mod-z right after give the typed text back;
  `ไทย**หนา**` is bold.
- [ ] Run `npx vitest run packages/app-ui/test/type-marks.test.ts`: fails. Implement. Passes. Commit.

### Task 2: Plain-text paste

**Files:** create `paste-markdown.ts`, `packages/app-ui/test/paste-markdown.test.ts`; modify `paste-links.ts`.
**Produces:** `markdownSlice(text: string, schema: Schema): Slice | null` (null: not Markdown),
`isStyledTextOnly(html: string): boolean`, `pasteThen(view, slice, convert)` (two undo steps).

- [ ] Failing tests: headings, lists, nested and `•` lists, to-dos, tables, fences, quotes, bold; plain sentences and paths
  → null; frontmatter → null; bare URLs in the Markdown are links; mid-sentence and in-item paste; one and two undos;
  Shift and code unchanged; HTML with structure wins, VS Code HTML does not.
- [ ] Fails, implement, passes, commit.

### Task 3: Web paste keeps bold, italic and checkboxes

**Files:** create `paste-html.ts`, `packages/app-ui/test/paste-html.test.ts`.
**Produces:** `normalizeHtml(html: string): string`, used as `transformPastedHTML`.

- [ ] Failing tests: `<b>`, `<i>`, `<del>`, Google Docs' wrapper and styled spans, GitHub checkboxes (checked and not), a to-do
  copied inside Thoth keeps its tick, bare `<td>` HTML unchanged. Then implement, pass, commit.

### Task 4: Tag pills

**Files:** create `tag-pills.ts`, `packages/app-ui/test/tag-pills.test.ts`; modify `packages/content/src/parse.ts` (export the
pattern), the editor CSS. **Produces:** `tagPillsExtension()`.

- [ ] Failing tests: `#work` and `#งาน` marked; `#1`, `a#b`, a link's `#x`, code and wikilinks not; the Markdown is the
  same. Implement, pass, commit. Check contrast in both themes.

### Task 5: End to end, docs

- [ ] `tests/e2e/auto-detect.e2e.ts`: paste a ChatGPT-like answer, undo, redo, type marks, read the file on disk.
- [ ] ADR-0069 and its README row, ADR-0020 note, CHANGELOG(.th), help text. Full unit suites, related e2e, typecheck. Commit.
