/**
 * Template placeholders (ADR-0051 rule 10): `{{date}}`, `{{time}}`, `{{title}}`, `{{date:<pattern>}}` and
 * `{{time:<pattern>}}`, filled when a page is made from a template, as Obsidian's Templates plugin fills them
 * (defaults `YYYY-MM-DD` and `HH:mm`). Anything else in double braces, a pattern Thoth cannot make, and everything in
 * code blocks and inline code is left exactly as written. Nothing here runs code.
 */
import type { Nodes } from "mdast";
import { isScalar, parseDocument, visit, type Scalar } from "yaml";
import { datePatternProblem, formatDate } from "./dates.ts";
import { splitFrontmatter } from "./frontmatter.ts";
import { parseMarkdownTree } from "./parse.ts";

const PLACEHOLDER = /\{\{\s*(date|time|title)\s*(?::([^{}\n]*))?\}\}/g;
const DEFAULTS = { date: "YYYY-MM-DD", time: "HH:mm" } as const;

/** Spans of code (fenced, indented and inline) in `source`, as offsets into it. */
function codeSpans(source: string): [number, number][] {
  const base = splitFrontmatter(source).bodyOffset;
  const spans: [number, number][] = [];
  const visit = (node: Nodes) => {
    const { start, end } = node.position ?? {};
    if ((node.type === "code" || node.type === "inlineCode") && start?.offset !== undefined && end?.offset !== undefined) spans.push([base + start.offset, base + end.offset]);
    if ("children" in node) for (const child of node.children) visit(child);
  };
  visit(parseMarkdownTree(source.slice(base)));
  return spans;
}

const TITLE = /\{\{\s*title\s*\}\}/g;
const hasTitle = (text: string): boolean => new RegExp(TITLE.source).test(text);

/** True when `text`, written as a plain YAML value, reads back as exactly that string. */
function plainSafe(text: string): boolean {
  if (text !== text.trim() || text === "") return false;
  const doc = parseDocument(`k: ${text}`, { uniqueKeys: false });
  const value: unknown = doc.errors.length === 0 ? doc.get("k") : undefined;
  return value === text;
}

/** A double-quoted YAML string for `text`: JSON's escapes are YAML's, so any title reads back exactly. */
const quoted = (text: string): string => JSON.stringify(text);

/**
 * `{{title}}` in the frontmatter, written so the YAML still reads back the title. Each scalar's value is worked out from
 * its parsed text, each placeholder in it replaced once, and written back in a form that holds it: the scalar's own style
 * when that can (a plain value that stays plain, a single-quoted one without line breaks), else double-quoted. Every
 * edit is made from the original text in one pass, so a title that itself holds `{{title}}` is never filled again.
 */
function fillFrontmatterTitle(source: string, title: string): string {
  const split = splitFrontmatter(source);
  if (!split.present || !hasTitle(split.yaml)) return source;
  const yamlStart = split.bomLength + (/^---[ \t]*\r?\n/.exec(source.slice(split.bomLength))?.[0].length ?? 0);
  const yaml = split.yaml;
  const doc = parseDocument(yaml, { uniqueKeys: false });
  const edits: { from: number; to: number; text: string }[] = [];
  if (doc.errors.length === 0) {
    visit(doc, {
      Scalar(_, node: Scalar) {
        const [from, end] = node.range ?? [];
        if (from === undefined || end === undefined || !isScalar(node) || typeof node.value !== "string") return;
        let to = end;
        const raw = yaml.slice(from, to);
        if (!hasTitle(node.value)) return;
        const value = node.value.replace(TITLE, () => title);
        let text: string;
        if (node.type === "PLAIN" && plainSafe(value)) text = value;
        else if (node.type === "QUOTE_SINGLE" && !/[\r\n]/.test(value)) text = `'${value.replaceAll("'", "''")}'`;
        else text = quoted(value);
        // A block's range takes its last line break; the line after it stays a line of its own.
        if (raw.endsWith("\n")) to -= 1;
        edits.push({ from, to, text });
      },
    });
  }
  // Left over outside any scalar (`title: {{title}}` reads as a flow mapping): a whole value.
  for (const match of yaml.matchAll(TITLE)) {
    const at = match.index;
    if (edits.some((e) => at >= e.from && at < e.to)) continue;
    edits.push({ from: at, to: at + match[0].length, text: plainSafe(title) ? title : quoted(title) });
  }
  let out = yaml;
  for (const edit of edits.sort((a, b) => b.from - a.from)) out = out.slice(0, edit.from) + edit.text + out.slice(edit.to);
  return source.slice(0, yamlStart) + out + source.slice(yamlStart + yaml.length);
}

/** `source` with its placeholders filled for `now` (local time) and `title`. */
export function fillPlaceholders(source: string, values: { now: Date; title: string }): string {
  if (!source.includes("{{")) return source;
  const code = codeSpans(source);
  const frontmatterEnd = splitFrontmatter(source).bodyOffset;
  // The frontmatter's titles go last, so a placeholder inside the title itself is never filled.
  const filled = source.replace(PLACEHOLDER, (match: string, name: "date" | "time" | "title", pattern: string | undefined, offset: number) => {
    if (code.some(([start, end]) => offset < end && offset + match.length > start)) return match;
    if (name === "title" && pattern === undefined && offset < frontmatterEnd) return match;
    if (name === "title") return pattern === undefined ? values.title : match;
    const format = pattern?.trim() || DEFAULTS[name];
    return datePatternProblem(format, { time: true }) ? match : formatDate(format, values.now, { time: true });
  });
  return fillFrontmatterTitle(filled, values.title);
}
