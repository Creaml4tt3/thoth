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

/**
 * `{{title}}` in the frontmatter, written so the YAML still reads back the title: escaped for the quoted value it is
 * in, and a plain value holding it double-quoted when the title would change its meaning (`'`, `:`, `#`…).
 */
function fillFrontmatterTitle(source: string, title: string): string {
  const split = splitFrontmatter(source);
  if (!split.present || !hasTitle(split.yaml)) return source;
  const yamlStart = split.bomLength + (/^---[ \t]*\r?\n/.exec(source.slice(split.bomLength))?.[0].length ?? 0);
  const doc = parseDocument(split.yaml, { uniqueKeys: false });
  const edits: { from: number; to: number; text: string }[] = [];
  if (doc.errors.length === 0) {
    visit(doc, {
      Scalar(_, node: Scalar) {
        const [from, to] = node.range ?? [];
        if (from === undefined || to === undefined || !isScalar(node)) return;
        const raw = split.yaml.slice(from, to);
        if (!hasTitle(raw)) return;
        const filled = (escaped: string) => raw.replace(TITLE, () => escaped);
        if (node.type === "QUOTE_DOUBLE") edits.push({ from, to, text: filled(JSON.stringify(title).slice(1, -1)) });
        else if (node.type === "QUOTE_SINGLE") edits.push({ from, to, text: filled(title.replaceAll("'", "''")) });
        else if (node.type === "PLAIN") {
          const plain = filled(title);
          edits.push({ from, to, text: plainSafe(plain) ? plain : JSON.stringify(plain) });
        } else edits.push({ from, to, text: filled(title) });
      },
    });
  }
  let yaml = split.yaml;
  for (const edit of edits.sort((a, b) => b.from - a.from)) yaml = yaml.slice(0, edit.from) + edit.text + yaml.slice(edit.to);
  // Left over outside any scalar (`title: {{title}}` reads as a flow mapping): a whole value.
  yaml = yaml.replace(TITLE, () => (plainSafe(title) ? title : JSON.stringify(title)));
  return source.slice(0, yamlStart) + yaml + source.slice(yamlStart + split.yaml.length);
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
