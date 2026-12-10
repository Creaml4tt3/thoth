/**
 * Mock-up only (`pnpm proto`, docs/dev/prototype.md): what the picker's preview shows for a template, from its Markdown.
 * A plain outline, not the editor: headings, lists, to-dos, quotes and bold labels, with the frontmatter's tags and fields.
 */
import { fillPlaceholders, parseFrontmatter } from "@thoth/content";

export type PreviewLine =
  | { kind: "h1" | "h2" | "h3" | "text" | "quote"; text: string }
  | { kind: "bullet"; text: string; n?: string }
  | { kind: "todo"; text: string; done: boolean }
  | { kind: "label"; label: string; text: string };

export interface Preview {
  tags: string[];
  fields: { name: string; value: string }[];
  lines: PreviewLine[];
}

const HIDDEN_FIELDS = new Set(["tags", "aliases", "thoth_id", "title"]);

export function previewOf(source: string, values: { now: Date; title: string }): Preview {
  const filled = fillPlaceholders(source, values);
  const { split, data } = parseFrontmatter(filled);
  const rawTags = data["tags"];
  const tags = (Array.isArray(rawTags) ? rawTags : typeof rawTags === "string" ? rawTags.split(/[,\s]+/) : []).map(String).filter(Boolean);
  const fields = Object.entries(data)
    .filter(([name, value]) => !HIDDEN_FIELDS.has(name) && value !== null && value !== "" && typeof value !== "object")
    .map(([name, value]) => ({ name, value: String(value) }));
  const lines: PreviewLine[] = [];
  for (const raw of filled.slice(split.bodyOffset).split(/\r?\n/)) {
    const line = raw.trimEnd();
    if (line.trim() === "") continue;
    let m: RegExpExecArray | null;
    if ((m = /^(#{1,3})\s+(.*)$/.exec(line))) lines.push({ kind: (["h1", "h2", "h3"] as const)[m[1]!.length - 1]!, text: m[2]! });
    else if ((m = /^\s*[-*]\s+\[([ xX]?)\]\s?(.*)$/.exec(line))) lines.push({ kind: "todo", text: m[2]!, done: m[1]!.toLowerCase() === "x" });
    else if ((m = /^\s*(\d+)\.\s?(.*)$/.exec(line))) lines.push({ kind: "bullet", text: m[2]!, n: m[1]! });
    else if ((m = /^\s*[-*]\s+\*\*(.+?):?\*\*:?\s*(.*)$/.exec(line))) lines.push({ kind: "label", label: m[1]!.replace(/:$/, ""), text: m[2]! });
    else if ((m = /^\*\*(.+?):?\*\*:?\s*(.*)$/.exec(line))) lines.push({ kind: "label", label: m[1]!.replace(/:$/, ""), text: m[2]! });
    else if ((m = /^\s*[-*](?:\s(.*)|$)/.exec(line))) lines.push({ kind: "bullet", text: m[1] ?? "" });
    else if ((m = /^>\s?(.*)$/.exec(line))) lines.push({ kind: "quote", text: m[1]! });
    else lines.push({ kind: "text", text: line.replace(/\*\*|__|\[\[|\]\]/g, "") });
  }
  return { tags, fields, lines };
}
