import { parseMarkdownTree } from "@thoth/content";
import type { JSONContent } from "@tiptap/core";
import {
  ImageAttrsSchema,
  LinkMarkAttrsSchema,
  MentionAttrsSchema,
  SourceOnlyAttrsSchema,
  TextColorMarkAttrsSchema,
  WikiAttrsSchema,
  readAttrs,
} from "./attrs.ts";
import { entityFirst, entityLastIfBlank, escapeEntities, escapeText } from "./escape.ts";
import { classify } from "./styles.ts";

/**
 * Canonical inline serializer. Marks are rendered as a nesting tree so that
 * adjacent runs share delimiters; whitespace at the edge of a mark moves
 * outside the delimiters (otherwise `** x**` would not be emphasis).
 */
export interface InlineOptions {
  /** The first character begins a line of a Markdown block. */
  start: boolean;
  /** Escape block-start syntax at line starts (paragraphs, list items). */
  blockEscapes: boolean;
  /** Single-line context (heading, table cell): breaks become spaces. */
  flatten: boolean;
  /** Table cell: pipes inside code spans need a backslash. */
  cell: boolean;
  /** Inside link text, where autolink literals are not recognized. */
  inLink?: boolean;
  /** Filled in while writing. */
  addresses?: Addresses;
  /** The last node of the content: its trailing blank needs a character reference. */
  last?: JSONContent;
}

type Mark = { type: string; attrs?: Record<string, unknown> | undefined };
/**
 * Nesting order, outermost first. The HTML marks (ADR-0016) go outside the delimiter marks: a tag can sit anywhere,
 * while `==` next to `**` must still pass the flanking rules.
 */
export const MARK_ORDER = ["link", "textColor", "underline", "highlight", "bold", "italic", "strike", "inlineCode"];
const DELIMITERS: Record<string, string> = { highlight: "==", bold: "**", italic: "*", strike: "~~" };

const colorOf = (m: Mark) => readAttrs(TextColorMarkAttrsSchema, m).color;

function markKey(m: Mark): string {
  if (m.type === "textColor") return `textColor:${colorOf(m)}`;
  if (m.type !== "link") return m.type;
  const a = readAttrs(LinkMarkAttrsSchema, m);
  return `link:${JSON.stringify([a.href, a.title])}`;
}

/**
 * Known marks, deduplicated and in nesting order (outermost first). A colour outside the palette, or a second one, is
 * dropped, and so is code around a picture or a line break, which can't be in it.
 */
function marksOf(node: JSONContent): Mark[] {
  const seen = new Map<string, Mark>();
  for (const m of (node.marks ?? []) as Mark[]) {
    if (m.type === "textColor" && (colorOf(m) === null || [...seen.values()].some((s) => s.type === "textColor"))) continue;
    if (m.type === "inlineCode" && (node.type === "inlineImage" || node.type === "hardBreak")) continue;
    if (MARK_ORDER.includes(m.type) && !seen.has(markKey(m))) seen.set(markKey(m), m);
  }
  return [...seen.values()].sort((a, b) => MARK_ORDER.indexOf(a.type) - MARK_ORDER.indexOf(b.type));
}

const sameMarks = (a: JSONContent, b: JSONContent) => marksOf(a).map(markKey).join("\0") === marksOf(b).map(markKey).join("\0");

/** Drops empty text, merges equal-mark neighbours, applies flattening and trims trailing breaks. */
function normalize(content: JSONContent[], o: InlineOptions): JSONContent[] {
  const out: JSONContent[] = [];
  for (const n of content) {
    const node: JSONContent =
      n.type === "hardBreak" && o.flatten ? { type: "text", text: " ", ...(n.marks ? { marks: n.marks } : {}) } : n;
    if (node.type === "text") {
      if (!node.text) continue;
      const prev = out.at(-1);
      if (prev?.type === "text" && sameMarks(prev, node)) {
        out[out.length - 1] = { ...prev, text: (prev.text ?? "") + node.text };
        continue;
      }
    }
    out.push(node);
  }
  while (out.at(-1)?.type === "hardBreak") out.pop();
  return out;
}

type Tree = { kind: "leaf"; node: JSONContent } | { kind: "mark"; mark: Mark; key: string; children: Tree[] };

function buildTree(nodes: JSONContent[]): Tree[] {
  const root: Tree[] = [];
  const stack: Extract<Tree, { kind: "mark" }>[] = [];
  for (const node of nodes) {
    const marks = marksOf(node);
    const keys = marks.map(markKey);
    let keep = 0;
    // Code goes innermost: with a style not open yet, it closes and opens again inside that one.
    while (keep < stack.length && keys.includes(stack[keep]!.key) && (stack[keep]!.key !== "inlineCode" || keys.length === keep + 1)) keep++;
    stack.length = keep;
    for (const m of marks) {
      if (stack.some((s) => s.key === markKey(m))) continue;
      const entry: Extract<Tree, { kind: "mark" }> = { kind: "mark", mark: m, key: markKey(m), children: [] };
      (stack.at(-1)?.children ?? root).push(entry);
      stack.push(entry);
    }
    (stack.at(-1)?.children ?? root).push({ kind: "leaf", node });
  }
  return root;
}

function wikiText(attrs: ReturnType<typeof readWiki>, embed: boolean, cell: boolean): string {
  const clean = (s: string) => s.replace(/[[\]\n\r]/g, "");
  const target = clean(attrs.target).replace(/[|#]/g, "");
  const fragment = attrs.fragment === null ? "" : `#${clean(attrs.fragment).replace(/\|/g, "")}`;
  const label = attrs.label === null ? "" : `${cell ? "\\|" : "|"}${clean(attrs.label)}`;
  return `${embed ? "!" : ""}[[${target}${fragment}${label}]]`;
}
const readWiki = (n: JSONContent) => readAttrs(WikiAttrsSchema, n);
export const wikilinkText = (n: JSONContent, embed: boolean, cell: boolean) => wikiText(readWiki(n), embed, cell);

/** A person mention's link prefix (ADR-0049): `[@Name](thoth:user/<id>)`. */
export const USER_LINK_PREFIX = "thoth:user/";
/** IDs are opaque and URL-unreserved (the protocol's `OpaqueId`), so they need no escaping in a link destination. */
export const USER_ID = /^[A-Za-z0-9_.~-]{1,128}$/;

/** `[@Name](thoth:user/<id>)`; reads as "@Name" in any Markdown editor. */
export function mentionText(id: string, label: string): string {
  const name = escapeText(label, { blockEscapes: false, firstLineStart: false, flatten: true, urls: "off" });
  return `[@${name}](${USER_LINK_PREFIX}${USER_ID.test(id) ? id : encodeURIComponent(id)})`;
}

const balanced = (s: string) => {
  let depth = 0;
  for (const c of s) {
    if (c === "(") depth++;
    else if (c === ")" && --depth < 0) return false;
  }
  return depth === 0;
};

/** Link destination: bare when safe, otherwise `<...>`. */
export function destination(href: string): string {
  if (href !== "" && !/[\s<>\\\u0000-\u001f]/.test(href) && balanced(href) && !/&#?[A-Za-z0-9]+;/.test(href)) return href;
  return `<${escapeEntities(href.replace(/[<>\\]/g, "\\$&")).replace(/\r?\n|\r/g, "%0A")}>`;
}

export function titleSuffix(title: string | null): string {
  if (title === null) return "";
  return ` "${escapeEntities(title.replace(/[\\"]/g, "\\$&")).replace(/\r?\n|\r/g, " ")}"`;
}

/** In a table cell a `|` anywhere would end the cell. */
const inCell = (s: string, cell: boolean) => (cell ? s.replace(/\|/g, "\\|") : s);

export function imageText(n: JSONContent, cell = false): string {
  const a = readAttrs(ImageAttrsSchema, n);
  const alt = escapeText(a.alt, { blockEscapes: false, firstLineStart: false, flatten: true, urls: "off" });
  return `![${alt}](${inCell(destination(a.src) + titleSuffix(a.title), cell)})`;
}

/** The length of the longest run of `ch` in `text`: the fence around it must be longer. */
export function longestRun(text: string, ch: string): number {
  let longest = 0;
  for (let at = text.indexOf(ch), end = at; at >= 0; at = text.indexOf(ch, end)) {
    for (end = at; text[end] === ch; ) end++;
    longest = Math.max(longest, end - at);
  }
  return longest;
}

function codeSpan(text: string, cell: boolean): string {
  const t = inCell(text.replace(/\r?\n|\r/g, " "), cell);
  const fence = "`".repeat(longestRun(t, "`") + 1);
  const pad = /^`|`$/.test(t) || (t.length > 1 && t.startsWith(" ") && t.endsWith(" ") && /[^ ]/.test(t));
  return pad ? `${fence} ${t} ${fence}` : `${fence}${t}${fence}`;
}

const AUTOLINK = /^[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>\u0000-\u001f]*$/;

/** What a node is inside code. */
function plainText(n: JSONContent): string {
  if (n.type === "wikilink") return wikilinkText(n, false, false);
  if (n.type === "mention") return `@${readAttrs(MentionAttrsSchema, n).label}`;
  if (n.type === "inlineRaw") return readAttrs(SourceOnlyAttrsSchema, n).source;
  return n.text ?? "";
}

/** Which edges of a text leaf touch a highlight's `==` (its `=` there must be escaped, or the run grows). */
type EqEdges = { start: boolean; end: boolean };
const NO_EDGES: EqEdges = { start: false, end: false };

function renderLeaf(node: JSONContent, o: InlineOptions, atStart: boolean, eq: EqEdges): string {
  switch (node.type) {
    case "text":
      return escapeText(node.text ?? "", { blockEscapes: o.blockEscapes, firstLineStart: atStart, flatten: o.flatten, urls: o.inLink ? "off" : o.cell ? "cell" : "verify", endsLine: node === o.last, eqStart: eq.start, eqEnd: eq.end });
    case "hardBreak":
      return "\\\n";
    case "wikilink":
      return wikilinkText(node, false, o.cell);
    case "mention": {
      const m = readAttrs(MentionAttrsSchema, node);
      return mentionText(m.id, m.label);
    }
    case "inlineImage":
      return imageText(node, o.cell);
    case "inlineRaw":
      return readAttrs(SourceOnlyAttrsSchema, node).source;
    default:
      throw new Error(`Cannot serialize inline node "${String(node.type)}"`);
  }
}

/** Where `s` starts and ends without the blanks and line breaks at its edges: `**x\` at a line's end would escape the closing `*`. */
function styledPart(s: string): [from: number, to: number] {
  const from = /^(?:\\\n|[ \t\n])*/.exec(s)![0].length;
  let to = s.length;
  while (to > from && " \t\n".includes(s[to - 1]!)) {
    if (s[--to] !== "\n") continue;
    let slashes = 0;
    while (s[to - 1 - slashes] === "\\") slashes++;
    // An even number are backslashes of the text.
    to -= slashes % 2;
  }
  return [from, to];
}

function renderMark(t: Extract<Tree, { kind: "mark" }>, o: InlineOptions): string {
  if (t.mark.type === "inlineCode") {
    const text = t.children.map((c) => (c.kind === "leaf" ? plainText(c.node) : "")).join("");
    return text === "" ? "" : codeSpan(text, o.cell);
  }
  if (t.mark.type === "underline" || t.mark.type === "textColor") {
    // HTML marks keep their content as is (edge blanks included): a tag needs no flanking.
    const inner = renderNodes(t.children, false, o);
    if (inner === "") return "";
    return t.mark.type === "underline" ? `<u>${inner}</u>` : `<span data-color="${colorOf(t.mark)!}">${inner}</span>`;
  }
  const highlight = t.mark.type === "highlight";
  const inner = renderNodes(t.children, false, t.mark.type === "link" ? { ...o, inLink: true } : o, highlight ? { start: true, end: true } : NO_EDGES);
  if (t.mark.type === "link") {
    const a = readAttrs(LinkMarkAttrsSchema, t.mark);
    const bare = t.children.every((c) => c.kind === "leaf" && c.node.type === "text" && marksOf(c.node).length === 1);
    const raw = t.children.map((c) => (c.kind === "leaf" ? (c.node.text ?? "") : "")).join("");
    if (bare && a.title === null && raw === a.href && AUTOLINK.test(a.href) && !(o.cell && raw.includes("|"))) return `<${a.href}>`;
    return `[${inner}](${inCell(destination(a.href) + titleSuffix(a.title), o.cell)})`;
  }
  const d = DELIMITERS[t.mark.type] ?? "";
  const [from, to] = styledPart(inner);
  return from === to ? inner : `${inner.slice(0, from)}${d}${inner.slice(from, to)}${d}${inner.slice(to)}`;
}

const isHighlight = (t: Tree | undefined) => t?.kind === "mark" && t.mark.type === "highlight";

/** HTML that ends the paragraph when it begins a line (`<pre>`), and takes the blocks below with it. */
const endsParagraph = (source: string) => parseMarkdownTree(`x\n${source}`).children.length > 1;

/** A letter as a character reference, which counts as a symbol to the delimiter beside it. */
const reference = (c: string) => `&#x${c.codePointAt(0)!.toString(16).toUpperCase()};`;

/** May `c` be written as one? Not a control character or an unassigned one: the reader has `�` for those. */
const referable = (c: string | undefined): c is string => c !== undefined && classify(c) === undefined && !/[\p{Cc}\p{Cn}\p{Cs}]/u.test(c);

/** A web or email address is read as it stands: a reference in one would change it. */
const ADDRESS = /https?:\/\/|www\.|@/i;
const startsAddress = (piece: string) => /^(?:https?:\/\/|www\.|[\w.+-]+@)/i.test(piece);

/** Where the writer is with web and email addresses that stand in the text itself: a link's own ends with the link. */
export type Addresses = {
  /** One may go on right here: it began since the last blank. */
  open: boolean;
  /** The text's last characters since that blank, for an address that begins in two pieces. */
  near: string;
  /** A character reference was written where one may go on. */
  met: boolean;
  /** Write none there: the reader took one for a part of the address. */
  asIs: boolean;
};

/** `piece` was written: text of the page, or something else that only a blank in it ends an address. */
function follow(at: Addresses, piece: string, isText: boolean): void {
  let from = piece.length;
  while (from > 0 && !/\s/.test(piece[from - 1]!)) from--;
  if (from > 0) [at.open, at.near] = [false, ""];
  if (!isText) return;
  const word = at.near + piece.slice(from);
  at.open ||= ADDRESS.test(word);
  at.near = word.slice(-7);
}

/** Does the delimiter `d` at that edge of `piece` have a symbol inside it? Not another style's `*`, the `~` that CommonMark lets it open before, or a page link, which the reader takes for a letter. */
function symbolInside(piece: string, d: string, edge: "start" | "end"): boolean {
  const at = (i: number) => piece.at(edge === "start" ? i : -i - 1);
  if (d === "" || !(edge === "start" ? piece.startsWith(d) : piece.endsWith(d))) return false;
  let i = d.length;
  while (d[0] === "*" && at(i) === "*") i++;
  const pageLink = edge === "start" ? at(i) === "[" && at(i + 1) === "[" && at(i + 2) !== "[" : at(i) === "]" && at(i + 1) === "]";
  return classify(at(i)) === 2 && !pageLink && !(d[0] === "*" && at(i) === "~");
}

/**
 * `edges`: the children sit directly inside `==` (a highlight), so the first and last leaves touch it.
 *
 * A delimiter between a letter and a symbol, as in `ไทย**(หนา)**ต่อ`, neither opens nor closes in CommonMark: that letter
 * is written as a character reference.
 */
function renderNodes(children: Tree[], start: boolean, o: InlineOptions, edges: EqEdges = NO_EDGES): string {
  /** All but the last piece: a long paragraph has thousands, and looking at the end of one growing text takes ever longer. */
  const done: string[] = [];
  let out = "";
  /** The last piece ends with a delimiter that has a symbol before it. */
  let closed = false;
  for (const [i, ch] of children.entries()) {
    const atStart = out === "" ? start : out.endsWith("\n");
    const eq = { start: i === 0 ? edges.start : isHighlight(children[i - 1]), end: i === children.length - 1 ? edges.end : isHighlight(children[i + 1]) };
    const at = o.addresses!;
    const mayRefer = !(at.open && at.asIs);
    const wasOpen = at.open;
    let piece = ch.kind === "leaf" ? renderLeaf(ch.node, o, atStart, eq) : renderMark(ch, o);
    if (ch.kind === "leaf" || ch.mark.type === "inlineCode") follow(at, piece, ch.kind === "leaf" && ch.node.type === "text" && !o.inLink);
    // An address that touches a link may take its `[`: then the link's own address stands in the text.
    if (wasOpen && ch.kind === "mark" && ch.mark.type === "link") at.open = true;
    if (atStart && /^[ \t]/.test(piece)) piece = entityFirst(piece);
    // Four spaces keep it in the paragraph, and are not part of its text.
    if (out.endsWith("\n") && ch.kind === "leaf" && ch.node.type === "inlineRaw" && endsParagraph(piece)) piece = `    ${piece}`;
    const first = [...piece.slice(0, 2)][0];
    if (closed && referable(first) && !startsAddress(piece) && mayRefer) {
      piece = reference(first) + piece.slice(first.length);
      at.met ||= wasOpen;
    }
    const d = ch.kind === "mark" ? (DELIMITERS[ch.mark.type] ?? "") : "";
    const last = [...out.slice(-2)].at(-1);
    if (referable(last) && symbolInside(piece, d, "start") && mayRefer) {
      out = out.slice(0, -last.length) + reference(last);
      at.met ||= wasOpen;
    }
    if (piece === "") continue;
    closed = symbolInside(piece, d, "end");
    done.push(out);
    out = piece;
  }
  return done.join("") + out;
}

export function renderInline(content: JSONContent[] | undefined, o: InlineOptions): string {
  // Leading and trailing line breaks have no Markdown form.
  const nodes = normalize(content ?? [], o);
  const render = (addresses: Addresses) =>
    entityLastIfBlank(renderNodes(buildTree(nodes), o.start, { ...o, addresses, ...(nodes.length ? { last: nodes[nodes.length - 1]! } : {}) }).replace(/^\n+|\n+$/g, ""));
  const fresh = { open: false, near: "", met: false };
  const first = { ...fresh, asIs: false };
  const out = render(first);
  return first.met && JSON.stringify(parseMarkdownTree(out)).includes("&#x") ? render({ ...fresh, asIs: true }) : out;
}
