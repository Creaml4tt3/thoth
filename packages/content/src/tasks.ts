import type { Nodes, Root } from "mdast";
import { toString } from "mdast-util-to-string";
import { parseFrontmatter } from "./frontmatter.ts";
import { isCalendarDay, parseMarkdownTree } from "./parse.ts";

/** One checkbox list item of a page, with what the Tasks view and its edits need (spec 5.1, 5.4). */
export interface ParsedTask {
  /** 1-based line of the check character. */
  line: number;
  /** Full-source UTF-16 offset of the character between the brackets. */
  check: number;
  done: boolean;
  /** For display: due markers removed, [[t|l]] → l, [[t]] → t, [l](u) → l, spaces collapsed, trimmed. */
  text: string;
  /** YYYY-MM-DD when the line has exactly one readable due marker. */
  due: string | null;
  /** The marker [start,end) and its 10 date characters at `date`; set only when `due` is set. */
  dueMarker: { start: number; end: number; date: number } | null;
  /** Two due markers, or one Thoth cannot read: no date is shown, and the date cannot be set. */
  dueFixed: boolean;
  repeats: boolean;
  /** Full-source offset where " 📅 YYYY-MM-DD" goes when there is no date. */
  dateAt: number;
  /** Text of the nearest heading above. */
  heading: string | null;
}

const ANY_TASK = /^\uFEFF?[ \t>]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\]/m;
const BOX = /(?:[-*+]|\d{1,9}[.)])[ \t]{1,4}\[([ xX])\]/y;
// Each emoji counts as a due marker; it is readable only with one space and a real date after it.
const EMOJI_DUE = /(?:📅|📆|🗓)️?(?: (\d{4})-(\d{2})-(\d{2})(?!\d))?/gu;
const FIELD_DUE = /([[(])due::[ \t]*([^\])\n]*?)[ \t]*([\])])/g;
const REPEAT = /🔁|[[(]repeat::/g;
// Wikilinks, %% comments, and link-shaped text CommonMark does not parse as a link (a space in the destination).
const SKIPPED = /\[\[[^\]\n]*\]\]|%%.*?%%|\[[^\]\n]*\]\([^)\n]*\)/g;
// A done or cancelled date ends the task in Obsidian Tasks' order: only such dates or a block id may follow it.
const DONE = /(?:❌|✅)️? \d{4}-\d{2}-\d{2}/gu;
const AFTER_DONE = /^(?:[ \t]*(?:❌|✅)️? \d{4}-\d{2}-\d{2})*(?:[ \t]+\^[A-Za-z0-9-]+)?[ \t]*$/u;
const BLOCK_ID = /[ \t]\^[A-Za-z0-9-]+[ \t]*$/u;

interface Span {
  start: number;
  end: number;
}
interface Marker extends Span {
  date: string | null;
  dateAt: number;
}

const realDate = (y: string, m: string, d: string) => (isCalendarDay(Number(y), Number(m), Number(d)) ? `${y}-${m}-${d}` : null);

/**
 * Finds every checkbox in `source` by walking its Markdown tree, so code, HTML and front matter never count. `parsed`:
 * the body tree and offset parsePageTree already made for this same source, so it is not parsed twice.
 */
export function parseTasks(source: string, parsed?: { tree: Root; bodyOffset: number }): ParsedTask[] {
  if (!ANY_TASK.test(source)) return [];
  const base = parsed?.bodyOffset ?? parseFrontmatter(source).split.bodyOffset;
  const tree = parsed?.tree ?? parseMarkdownTree(source.slice(base));
  // The tree counts lines from the body; a lone CR ends a line there as LF and CRLF do.
  const linesBefore = source.slice(0, base).split(/\r\n|\r|\n/).length - 1;
  const tasks: ParsedTask[] = [];
  let heading: string | null = null;
  const walk = (node: Nodes) => {
    if (node.type === "heading") heading = toString(node).trim() || null;
    if (node.type === "listItem" && typeof node.checked === "boolean" && node.position?.start.offset !== undefined) {
      const task = readTask(source, base, node, linesBefore, heading);
      if (task) tasks.push(task);
    }
    if ("children" in node) for (const child of node.children) walk(child);
  };
  walk(tree);
  return tasks;
}

/** The check offsets of every checkbox list item of `source`, empty ones too, in order: the editor's task items, one for one. */
export function taskChecks(source: string): number[] {
  if (!ANY_TASK.test(source)) return [];
  const base = parseFrontmatter(source).split.bodyOffset;
  const checks: number[] = [];
  const walk = (node: Nodes) => {
    if (node.type === "listItem" && typeof node.checked === "boolean" && node.position?.start.offset !== undefined) {
      BOX.lastIndex = node.position.start.offset + base;
      const box = BOX.exec(source);
      if (box) checks.push(box.index + box[0].length - 2);
    }
    if ("children" in node) for (const child of node.children) walk(child);
  };
  walk(parseMarkdownTree(source.slice(base)));
  return checks;
}

function readTask(source: string, base: number, item: Extract<Nodes, { type: "listItem" }>, linesBefore: number, heading: string | null): ParsedTask | null {
  BOX.lastIndex = item.position!.start.offset! + base;
  const box = BOX.exec(source);
  if (!box) return null;
  const check = box.index + box[0].length - 2;
  const lineEnd = endOfLine(source, check);
  let contentEnd = lineEnd;
  while (contentEnd > check + 2 && (source[contentEnd - 1] === " " || source[contentEnd - 1] === "\t")) contentEnd--;
  const allowed = textSpans(source, base, item, check + 2, lineEnd);

  const markers: Marker[] = [];
  for (const m of matchesIn(source, EMOJI_DUE, allowed)) {
    const date = m[1] ? realDate(m[1], m[2]!, m[3]!) : null;
    markers.push({ start: m.index, end: m.index + m[0].length, date, dateAt: m.index + m[0].length - 10 });
  }
  for (const m of matchesIn(source, FIELD_DUE, allowed)) {
    if ((m[1] === "[") !== (m[3] === "]")) continue;
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(m[2]!);
    const date = d ? realDate(d[1]!, d[2]!, d[3]!) : null;
    markers.push({ start: m.index, end: m.index + m[0].length, date, dateAt: m.index + m[0].indexOf(m[2]!) });
  }
  const one = markers.length === 1 && markers[0]!.date !== null ? markers[0]! : null;
  const repeats = matchesIn(source, REPEAT, allowed).length > 0;

  const line = source.slice(check + 2, contentEnd);
  // Read in the task's own text, so a ✅ in a link's address or a code span is never taken for one.
  const done = matchesIn(source, DONE, allowed).find((m) => AFTER_DONE.test(source.slice(m.index + m[0].length, contentEnd)));
  const blockId = BLOCK_ID.exec(line);
  const dateAt = done ? done.index : blockId ? check + 2 + blockId.index : contentEnd;

  let shown = line;
  if (one) shown = source.slice(check + 2, one.start) + source.slice(one.end, contentEnd);
  const text = shown
    .replace(/\[\[([^\]|\n]*)\|([^\]\n]*)\]\]/g, "$2")
    .replace(/\[\[([^\]\n]*)\]\]/g, "$1")
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  // `&#x20;`: how the editor writes an empty first line that has blocks below it.
  if (text === "" || text === "&#x20;") return null;
  return {
    line: linesBefore + item.position!.start.line,
    check,
    done: box[1] !== " ",
    text,
    due: one?.date ?? null,
    dueMarker: one ? { start: one.start, end: one.end, date: one.dateAt } : null,
    dueFixed: markers.length > 0 && !one,
    repeats,
    dateAt,
    heading,
  };
}

/** Where `from`'s line ends: at its CR or LF (a CRLF is one break). */
function endOfLine(source: string, from: number): number {
  const re = /[\r\n]/g;
  re.lastIndex = from;
  return re.exec(source)?.index ?? source.length;
}

/** Source spans of the first paragraph's plain text on the check's line, minus wikilinks and %% comments. */
function textSpans(source: string, base: number, item: Extract<Nodes, { type: "listItem" }>, from: number, to: number): Span[] {
  const paragraph = item.children[0];
  if (paragraph?.type !== "paragraph") return [];
  const spans: Span[] = [];
  const collect = (node: Nodes) => {
    if (node.type === "text" && node.position?.start.offset !== undefined && node.position.end.offset !== undefined) {
      const start = Math.max(from, node.position.start.offset + base);
      const end = Math.min(to, node.position.end.offset + base);
      if (start < end) spans.push({ start, end });
      return;
    }
    if (node.type === "link" || node.type === "linkReference" || node.type === "image" || node.type === "imageReference") return;
    if ("children" in node) for (const child of node.children) collect(child);
  };
  collect(paragraph);
  const skipped: Span[] = [];
  SKIPPED.lastIndex = 0;
  const line = source.slice(from, to);
  for (const m of line.matchAll(SKIPPED)) skipped.push({ start: from + m.index, end: from + m.index + m[0].length });
  return spans.flatMap((s) => subtract(s, skipped));
}

function subtract(span: Span, holes: Span[]): Span[] {
  let parts = [span];
  for (const h of holes) parts = parts.flatMap((p) => (h.end <= p.start || h.start >= p.end ? [p] : [{ start: p.start, end: h.start }, { start: h.end, end: p.end }].filter((q) => q.start < q.end)));
  return parts;
}

/** Matches of `pattern` that lie wholly inside one allowed span and are not escaped with a backslash. */
function matchesIn(source: string, pattern: RegExp, spans: Span[]): RegExpExecArray[] {
  const found: RegExpExecArray[] = [];
  for (const span of spans) {
    const re = new RegExp(pattern.source, pattern.flags);
    const text = source.slice(span.start, span.end);
    for (let m = re.exec(text); m; m = re.exec(text)) {
      const at = span.start + m.index;
      if (source[at - 1] === "\\") continue;
      const abs = Object.assign([...m], { index: at, input: source, groups: m.groups }) as unknown as RegExpExecArray;
      found.push(abs);
    }
  }
  return found;
}
