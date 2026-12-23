/**
 * Pasted text that reads as Markdown becomes blocks (ADR-0069), Blocks mode only. Thoth's own reader decides
 * (`markdownToDoc`), so the paste looks as the same text in a file would.
 *
 * - It counts as Markdown when it holds a heading, list, to-do, quote, table, code fence, divider, picture, `[[link]]`
 *   or styled text. Raw HTML, indented text and an empty list do not count, and text with frontmatter is left alone.
 * - Lines that start with `•` (also `◦`, `▪`, `‣`), as chat apps and Word copy lists, are list lines.
 * - The text goes in as it is first, then turns into blocks: one undo gives the plain text back.
 */
import { closeHistory } from "@tiptap/pm/history";
import { Fragment, Slice, type Mark, type Node as PMNode, type Schema } from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { markdownToDoc, stripSourceAttrs } from "@thoth/editor";
import { normalizeHtml } from "./paste-html.ts";
import { isPasteLinkHref } from "./paste-links.ts";

/** shortcut: a longer text stays plain, since reading it would hold up the window; read it off the main thread if people paste that much. */
const MAX = 1_000_000;
const FENCE = /^\s*(```|~~~)/;
const COUNTS = new Set(["heading", "list", "taskList", "blockquote", "callout", "table", "image", "inlineImage", "wikilink", "embed", "math"]);

/** `•` lines as Markdown's, outside code fences: one ends at a line of its own character, as many or more, and no other text. */
function dashed(text: string): string {
  let fence: string | null = null;
  return text
    .split("\n")
    .map((line) => {
      const dash = line.replace(/^([ \t]*)[•◦▪‣][ \t]+/, "$1- ");
      const run = /^(?:[ \t]|>|[-*+][ \t]|\d{1,9}[.)][ \t])*(`{3,}|~{3,})(.*)$/.exec(dash);
      if (fence === null) {
        fence = run?.[1] ?? null;
        return dash;
      }
      if (run && run[1]!.startsWith(fence) && run[2]!.trim() === "") fence = null;
      return line;
    })
    .join("\n");
}

const isMarkdown = (doc: PMNode, source: PMNode): boolean => {
  let found = false;
  doc.descendants((node, _pos, parent, index) => {
    const before = index > 0 ? parent!.child(index - 1) : null;
    // `2*3*4` reads as italic, but is more likely a sum: a style right after a Latin letter or a digit does not count.
    const styled = node.marks.some((m) => m.type.name === "link" || m.type.name === "inlineCode") || (node.marks.length > 0 && !/[A-Za-z0-9]$/.test(before?.text ?? ""));
    if (styled || node.type.name === "thematicBreak" || (COUNTS.has(node.type.name) && (node.isLeaf || node.isAtom || node.textContent.trim() !== ""))) found = true;
    return !found;
  });
  source.forEach((node) => {
    if (node.type.name === "code" && FENCE.test(String(node.attrs["mdSrc"] ?? ""))) found = true;
  });
  return found;
};

/** Links to an address that a paste may not make keep only their text; a relative one is a page of this space. */
function safeLinks(fragment: Fragment): Fragment {
  const bad = (m: Mark) => m.type.name === "link" && /^[a-z][a-z0-9+.-]*:/i.test(String(m.attrs["href"])) && !isPasteLinkHref(String(m.attrs["href"]));
  const out: PMNode[] = [];
  fragment.forEach((node) => out.push(node.isText ? node.mark(node.marks.filter((m) => !bad(m))) : node.copy(safeLinks(node.content))));
  return Fragment.fromArray(out);
}

/** The blocks `text` stands for, or null when it is not Markdown. */
export function markdownSlice(text: string, schema: Schema): Slice | null {
  if (text.length > MAX) return null;
  const read = markdownToDoc(dashed(text.replace(/\r\n?/g, "\n")));
  if (read.frontmatter !== "") return null;
  const doc = schema.nodeFromJSON(stripSourceAttrs(read.doc));
  if (!isMarkdown(doc, schema.nodeFromJSON(read.doc))) return null;
  const content = safeLinks(doc.content);
  const only = content.childCount === 1 ? content.firstChild! : null;
  if (only?.type.name !== "paragraph") return new Slice(content, 0, 0);
  // One paragraph goes into the line the caret is on, with the spaces around it, which Markdown leaves out.
  const space = (find: RegExp) => Fragment.from(find.exec(text)![0] === "" ? null : schema.text(find.exec(text)![0]));
  return new Slice(Fragment.from(only.copy(space(/^[ \t]*/).append(only.content).append(space(/[ \t]*$/)))), 1, 1);
}

/** HTML that says no more than the text beside it: lines and colours, as code editors copy. */
export function isPlainHtml(html: string): boolean {
  // Read as it is pasted: what a style makes bold or italic is an element by now.
  const { body } = new DOMParser().parseFromString(normalizeHtml(html), "text/html");
  return [...body.querySelectorAll("*")].every((el) => ["P", "DIV", "SPAN", "BR", "META", "FONT"].includes(el.tagName) && !el.hasAttribute("data-pm-slice"));
}

/** `slice` as it goes in where the caret is: its lines join a list of their own kind that the caret is in. */
function fitted(slice: Slice, view: EditorView): Slice {
  const { $from } = view.state.selection;
  const only = slice.content.childCount === 1 ? slice.content.firstChild! : null;
  const list = $from.depth > 1 ? $from.node(-2) : null;
  if (!only || !list || list.type !== only.type || list.attrs["ordered"] !== only.attrs["ordered"] || !$from.parent.isTextblock) return slice;
  return Slice.maxOpen(slice.content);
}

/**
 * Pastes `plain`, then turns it into `blocks` as a second undo step, finished by `after` (its links). Where the blocks do
 * not fit without losing text (a table cell), the plain paste stands.
 */
export function pasteBlocks(view: EditorView, plain: Slice, blocks: Slice, after: (tr: Transaction, from: number, to: number) => void): void {
  const before = view.state;
  const slice = fitted(blocks, view);
  const first = closeHistory(before.tr).replaceSelection(plain).setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView();
  view.dispatch(first);
  if (!view.state.doc.eq(first.doc)) return;
  const tr = closeHistory(view.state.tr);
  for (let i = first.steps.length - 1; i >= 0; i--) tr.step(first.steps[i]!.invert(first.docs[i]!));
  tr.setSelection(before.selection.getBookmark().resolve(tr.doc)).deleteSelection();
  const [from, kept] = [tr.selection.from, tr.doc.textContent.length];
  const steps = tr.steps.length;
  tr.replaceSelection(slice);
  if (tr.doc.textContent.length < kept + slice.content.textBetween(0, slice.content.size).length) return;
  after(tr, tr.mapping.slice(steps).map(from, -1), tr.selection.to);
  view.dispatch(tr.scrollIntoView());
  view.dispatch(closeHistory(view.state.tr));
}
