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
import { TextSelection, type Transaction } from "@tiptap/pm/state";
import { canSplit } from "@tiptap/pm/transform";
import type { EditorView } from "@tiptap/pm/view";
import { parseMarkdownTree } from "@thoth/content";
import { markdownToDoc, stripSourceAttrs } from "@thoth/editor";
import { normalizeHtml } from "./paste-html.ts";
import { isPasteLinkHref } from "./paste-links.ts";

/** shortcut: a longer text stays plain, since reading it would hold up the window; read it off the main thread if people paste that much. */
const MAX = 1_000_000;
const FENCE = /^\s*(```|~~~)/;
const COUNTS = new Set(["heading", "list", "taskList", "blockquote", "callout", "table", "image", "inlineImage", "wikilink", "embed", "math"]);

type MdNode = { type: string; position?: { start: { line: number; offset?: number | undefined }; end: { offset?: number | undefined } } | undefined; children?: MdNode[] };

/**
 * `2*3*4`, `(a+b)*c*d` and `x==y==z` read as styles, but are more likely sums and comparisons: what would open one right
 * after a Latin letter, a digit or a `)` is text, as when it is typed.
 */
function sums(text: string): string {
  const literal = new Set<number>();
  const read = (node: MdNode, inside: boolean): void => {
    const [from, to] = [node.position?.start.offset ?? 0, node.position?.end.offset ?? 0];
    // An address that stands by itself, not `[text](address)`, is all address.
    if (node.type === "link" && text[from] !== "[") return;
    const size = { emphasis: 1, strong: 2, delete: text.startsWith("~~", from) ? 2 : 1 }[node.type] ?? 0;
    const sum = size > 0 && (inside || /[A-Za-z0-9)]/.test(text[from - 1] ?? ""));
    if (sum) for (let i = 0; i < size; i++) literal.add(from + i).add(to - 1 - i);
    if (node.type === "text") for (const m of text.slice(from, to).matchAll(/(?<=[A-Za-z0-9)])==[^\s=](?:[^=]*[^\s=])?(?===)/g)) literal.add(from + m.index).add(from + m.index + m[0].length);
    node.children?.forEach((child) => read(child, sum && child.position?.start.offset === from + size));
  };
  read(parseMarkdownTree(text), false);
  return literal.size === 0 ? text : Array.from(text.split(""), (c, i) => (literal.has(i) ? `\\${c}` : c)).join("");
}

/** `•` lines as Markdown's, where the reader then finds a list item: not in code, HTML or a line that goes on. */
function dashed(text: string): string {
  const lines = text.split("\n");
  const out = lines.map((line) => line.replace(/^([ \t]*)[•◦▪‣][ \t]+/, "$1- "));
  if (out.every((line, i) => line === lines[i])) return text;
  const items = new Set<number>();
  const read = (node: MdNode): void => {
    if (node.type === "listItem") items.add(node.position!.start.line);
    node.children?.forEach(read);
  };
  read(parseMarkdownTree(out.join("\n")));
  return out.map((line, i) => (items.has(i + 1) ? line : lines[i]!)).join("\n");
}

const isMarkdown = (doc: PMNode, source: PMNode): boolean => {
  let found = false;
  doc.descendants((node) => {
    if (node.marks.length > 0 || node.type.name === "thematicBreak" || (COUNTS.has(node.type.name) && (node.isLeaf || node.isAtom || node.textContent.trim() !== ""))) found = true;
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

/** The blocks `text` stands for, or null when it is not Markdown, or nested too deep to read. */
export function markdownSlice(text: string, schema: Schema): Slice | null {
  if (text.length > MAX) return null;
  try {
    return readSlice(text, schema);
  } catch (e) {
    if (e instanceof RangeError) return null;
    throw e;
  }
}

function readSlice(text: string, schema: Schema): Slice | null {
  const read = markdownToDoc(sums(dashed(text.replace(/\r\n?/g, "\n"))));
  if (read.frontmatter !== "") return null;
  const doc = schema.nodeFromJSON(stripSourceAttrs(read.doc));
  if (!isMarkdown(doc, schema.nodeFromJSON(read.doc))) return null;
  const content = safeLinks(doc.content);
  const only = content.childCount === 1 ? content.firstChild! : null;
  if (only?.type.name !== "paragraph") return new Slice(content, 0, 0);
  // One paragraph goes into the line the caret is on, with the spaces around it, which Markdown leaves out.
  let [start, end] = [0, text.length];
  while (" \t".includes(text[start] ?? "x")) start++;
  while (end > start && " \t".includes(text[end - 1]!)) end--;
  const space = (s: string) => Fragment.from(s === "" ? null : schema.text(s));
  return new Slice(Fragment.from(only.copy(space(text.slice(0, start)).append(only.content).append(space(text.slice(end))))), 1, 1);
}

/** HTML that says no more than the text beside it: lines and colours, as code editors copy. */
export function isPlainHtml(html: string): boolean {
  // Read as it is pasted: what a style makes bold or italic is an element by now.
  const { body } = new DOMParser().parseFromString(normalizeHtml(html), "text/html");
  return [...body.querySelectorAll("*")].every((el) => ["P", "DIV", "SPAN", "BR", "META", "FONT"].includes(el.tagName) && !el.hasAttribute("data-pm-slice"));
}

/** The lines of `text` as one, a space between them; the spaces around it all stay. */
export function joinLines(text: string): string {
  const lines = text.split(/[\r\n]+/);
  const last = lines.length - 1;
  return lines.map((line, i) => (last === 0 ? line : i === 0 ? line.trimEnd() : i === last ? line.trimStart() : line.trim())).filter(Boolean).join(" ");
}

/** `slice` as one line, its blocks a space apart: what a table cell or a callout's title holds. Null when it is empty or something in it can't be in a line. */
export function oneLine(slice: Slice, schema: Schema): Slice | null {
  const out: PMNode[] = [];
  let [gap, fits] = [false, true];
  const add = (node: PMNode) => {
    if (gap && out.length > 0) out.push(schema.text(" "));
    gap = false;
    out.push(node);
  };
  const read = (fragment: Fragment) =>
    fragment.forEach((node) => {
      if (node.isText) add(schema.text(node.text!.replace(/\s+/g, (run) => (run.includes("\n") ? " " : run)), node.marks));
      else if (node.type.name === "hardBreak") gap = true;
      else if (node.isInline) add(node);
      else {
        gap = true;
        if (node.type.name === "image") add(schema.nodes["inlineImage"]!.create(node.attrs));
        else if (node.isAtom && node.type.name !== "thematicBreak") fits = false;
        else read(node.content);
        gap = true;
      }
    });
  read(slice.content);
  return fits && out.length > 0 ? new Slice(Fragment.from(schema.nodes["paragraph"]!.create(null, out)), 1, 1) : null;
}

/**
 * Puts pasted list items into the list of their own kind that the caret is in, as items beside the caret's: before it,
 * after it, or between its two halves; or in place of a selection from one item to another. Returns where they start, or null when there is no such list.
 */
export function joinList(tr: Transaction, slice: Slice): number | null {
  const { $from, $to, empty } = tr.selection;
  const only = slice.content.childCount === 1 ? slice.content.firstChild! : null;
  const list = $from.depth > 2 ? $from.node(-2) : null;
  if (!only || !list || list.type !== only.type || list.attrs["ordered"] !== only.attrs["ordered"] || !$from.parent.isTextblock) return null;
  if (!empty) {
    if ($to.depth !== $from.depth || $to.node(-2) !== list || $to.node(-1) === $from.node(-1) || !$to.parent.isTextblock) return null;
    // What is left of each item stays that item, its tick too; nothing left, and it goes.
    const left = $from.parentOffset > 0 || $from.index(-1) > 0;
    const right = $to.parentOffset < $to.parent.content.size || $to.index(-1) < $to.node(-1).childCount - 1;
    const half = ($at: typeof $from) => $at.node(-1).copy(Fragment.from($at.parent.type.create($at.parent.attrs)));
    const items = Fragment.from(left ? half($from) : null).append(only.content).append(Fragment.from(right ? half($to) : null));
    const start = left ? $from.pos : $from.before(-1);
    tr.replace(start, right ? $to.pos : $to.after(-1), new Slice(items, left ? 2 : 0, right ? 2 : 0));
    const at = left ? start + 2 : start;
    tr.setSelection(TextSelection.near(tr.doc.resolve(at + only.content.size), -1));
    return at;
  }
  let at = $from.before(-1);
  if ($from.parent.content.size === 0 && $from.node(-1).childCount === 1) tr.replaceWith(at, $from.after(-1), only.content);
  else {
    if ($from.parentOffset === $from.parent.content.size) at = $from.after(-1);
    else if ($from.parentOffset > 0 || $from.index(-1) > 0) {
      const [cut, depth] = $from.parentOffset > 0 ? [$from.pos, 2] : [$from.before(), 1];
      if (!canSplit(tr.doc, cut, depth)) return null;
      tr.split(cut, depth);
      at = cut + depth;
    }
    tr.insert(at, only.content);
  }
  tr.setSelection(TextSelection.near(tr.doc.resolve(at + only.content.size), -1));
  return at;
}

/**
 * Pastes `plain`, then turns it into `blocks` as a second undo step, finished by `after` (its links). Where the blocks do
 * not fit without losing text (a table cell), the plain paste stands.
 */
export function pasteBlocks(view: EditorView, plain: Slice, blocks: Slice, after: (tr: Transaction, from: number, to: number) => void): void {
  const before = view.state;
  const first = closeHistory(before.tr).replaceSelection(plain).setMeta("paste", true).setMeta("uiEvent", "paste").scrollIntoView();
  view.dispatch(first);
  if (!view.state.doc.eq(first.doc)) return;
  const tr = closeHistory(view.state.tr);
  for (let i = first.steps.length - 1; i >= 0; i--) tr.step(first.steps[i]!.invert(first.docs[i]!));
  tr.setSelection(before.selection.getBookmark().resolve(tr.doc));
  const { $from, $to, from, to } = tr.selection;
  const kept = tr.doc.textContent.length - tr.doc.textBetween(from, to).length;
  const steps = tr.steps.length;
  let joined = joinList(tr, blocks);
  const list = $from.depth > 2 ? $from.node(-2) : null;
  // Deleting first joins what is left of two blocks, so only where they are of one kind: else a paragraph's end becomes a heading's.
  if (joined === null && !tr.selection.empty && ($from.sameParent($to) || ($from.parent.type === $to.parent.type && (list?.type.name === "list" || list?.type.name === "taskList") && $from.sharedDepth($to.pos) >= $from.depth - 2))) {
    tr.deleteSelection();
    joined = joinList(tr, blocks);
  }
  if (joined === null) tr.replaceSelection(blocks);
  if (tr.doc.textContent.length < kept + blocks.content.textBetween(0, blocks.content.size).length) return;
  after(tr, joined ?? tr.mapping.slice(steps).map(from, -1), tr.selection.to);
  view.dispatch(tr.scrollIntoView());
  view.dispatch(closeHistory(view.state.tr));
}
