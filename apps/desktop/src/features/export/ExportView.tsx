import { parseMarkdownTree, splitFrontmatter } from "@thoth/content";
import { kindLabel } from "@thoth/app-ui/editor/callout-kinds.ts";
import { Fragment, useEffect, useState, type ReactNode } from "react";
import "./export.css";

export interface ExportPage {
  title: string;
  markdown: string;
  /** A URL the <img> can load (an object URL or a data URL) for a page-relative image, or null. */
  media: (src: string) => Promise<string | null>;
}

type Node = ReturnType<typeof parseMarkdownTree>["children"][number];
type Phrasing = Extract<Node, { type: "paragraph" }>["children"][number];
type MediaFn = ExportPage["media"];

const DIRECT = /^(https?:|data:|blob:)/i;
const WIKILINK = /(!?)\[\[([^[\]\n]+?)\]\]/g;
const HIGHLIGHT = /==([^=\n](?:[^\n]*?[^=\n])?)==/g;
const COLORS = new Set(["gray", "brown", "orange", "yellow", "green", "blue", "purple", "red"]);
const COLOR_OPEN = /^<span[ \t]+data-color[ \t]*=[ \t]*(?:"([a-z]+)"|'([a-z]+)'|([a-z]+))[ \t]*>$/;
const SIZE_LABEL = /^\d+(x\d+)?$/;
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

/** The site a web image is on. Never the rest of its address: an export is passed on, and a signed link is a key. */
function site(src: string): string {
  return /^https?:\/\/(?:[^/?#\\]*@)?([^/?#\\@]+)/i.exec(src)?.[1] ?? "";
}

function Picture({ src, alt, media }: { src: string; alt: string; media: MediaFn }) {
  const [url, setUrl] = useState<string | null | undefined>(DIRECT.test(src) ? src : undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (DIRECT.test(src)) return;
    let live = true;
    let mine: string | null = null;
    // Every media() call makes its own URL, so it is ours to release; only when this picture goes away, never earlier
    // (the image export draws the view while it is mounted).
    const release = (u: string | null) => u?.startsWith("blob:") && URL.revokeObjectURL(u);
    media(src).then(
      (u) => {
        if (!live) return release(u);
        mine = u;
        setUrl(u);
      },
      () => live && setUrl(null),
    );
    return () => {
      live = false;
      release(mine);
    };
  }, [src, media]);
  if (url && !failed) return <img src={url} alt={alt} onError={() => setFailed(true)} />;
  const label = alt || site(src);
  return (
    <span className="export-image-placeholder" role="img" aria-label={label} data-export-pending={url === undefined ? "" : undefined}>
      {label}
    </span>
  );
}

/** A `[[…]]` or `![[…]]` match: what it points at, the label it shows, and whether it shows an image. */
function wikilink(m: RegExpMatchArray): { target: string; shown: string | undefined; image: boolean } {
  const embed = m[1] === "!";
  const inner = m[2]!;
  const pipe = inner.indexOf("|");
  const target = (pipe === -1 ? inner : inner.slice(0, pipe)).replace(/\\$/, "").trim();
  const label = pipe === -1 ? undefined : inner.slice(pipe + 1);
  const shown = label !== undefined && !(embed && SIZE_LABEL.test(label)) ? label : undefined;
  return { target, shown, image: embed && (/\.(png|jpe?g|gif|webp|svg|avif)$/i.test(target) || target.startsWith("thoth:attachment/")) };
}

/** Text with Thoth's own syntax: `==mark==`, and wikilinks as their label (a page's id is never shown). */
function richText(value: string, media: MediaFn, key: string): ReactNode[] {
  const marked = (text: string, k: string) => {
    const out: ReactNode[] = [];
    let at = 0;
    for (const m of text.matchAll(HIGHLIGHT)) {
      out.push(text.slice(at, m.index), <mark key={`${k}${m.index}`}>{m[1]}</mark>);
      at = m.index + m[0].length;
    }
    out.push(text.slice(at));
    return out;
  };
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of value.matchAll(WIKILINK)) {
    out.push(...marked(value.slice(at, m.index), `${key}h${m.index}`));
    const { target, shown, image } = wikilink(m);
    if (image) out.push(<Picture key={`${key}w${m.index}`} src={target} alt={shown ?? ""} media={media} />);
    else out.push(shown ?? (target.startsWith("thoth:") ? "" : target.split("#")[0]));
    at = m.index + m[0].length;
  }
  out.push(...marked(value.slice(at), `${key}h${at}`));
  return out;
}

/** Thoth's `<u>` and color spans arrive as html nodes; only these exact tags become elements, any other html stays text. */
function styleTag(raw: string): { tag: "u" | "span"; open: boolean; color?: string } | null {
  const v = raw.trim();
  if (/^<u>$/i.test(v)) return { tag: "u", open: true };
  if (/^<\/u>$/i.test(v)) return { tag: "u", open: false };
  if (/^<\/span>$/i.test(v)) return { tag: "span", open: false };
  const c = COLOR_OPEN.exec(v);
  const color = c?.[1] ?? c?.[2] ?? c?.[3];
  return color && COLORS.has(color) ? { tag: "span", open: true, color } : null;
}

function inlines(nodes: readonly Phrasing[], media: MediaFn): ReactNode {
  const stack: { tag: "u" | "span"; color?: string | undefined; kids: ReactNode[] }[] = [{ tag: "span", kids: [] }];
  const push = (n: ReactNode) => stack.at(-1)!.kids.push(n);
  const close = () => {
    const f = stack.pop()!;
    const k = `s${stack.length}-${stack[stack.length - 1]!.kids.length}`;
    push(f.tag === "u" ? <u key={k}>{f.kids}</u> : <span key={k} className="tc" data-color={f.color}>{f.kids}</span>);
  };
  nodes.forEach((n, i) => {
    if (n.type === "html") {
      const t = styleTag(n.value);
      if (t?.open) stack.push({ tag: t.tag, color: t.color, kids: [] });
      else if (t && stack.length > 1 && stack.at(-1)!.tag === t.tag) close();
      else push(n.value);
      return;
    }
    push(<Fragment key={i}>{inline(n, i, media)}</Fragment>);
  });
  while (stack.length > 1) close();
  return stack[0]!.kids;
}

function inline(n: Phrasing, i: number, media: MediaFn): ReactNode {
  const kids = "children" in n ? inlines(n.children as Phrasing[], media) : null;
  switch (n.type) {
    case "text":
      return richText(n.value, media, `t${i}`);
    case "emphasis":
      return <em>{kids}</em>;
    case "strong":
      return <strong>{kids}</strong>;
    case "delete":
      return <del>{kids}</del>;
    case "inlineCode":
      return <code>{n.value}</code>;
    case "break":
      return <br />;
    case "link":
      return SAFE_LINK.test(n.url) ? <a href={n.url}>{kids}</a> : <span>{kids}</span>;
    case "image":
      return <Picture src={n.url} alt={n.alt ?? ""} media={media} />;
    case "footnoteReference":
      return `[${n.label ?? n.identifier}]`;
    default:
      return "value" in n && typeof n.value === "string" ? n.value : kids;
  }
}

const CALLOUT = /^\[!([A-Za-z0-9_-]+)\][+-]?[ \t]*/;

/** A quote that opens with `[!kind]` is a callout: its first line (else the kind's name) is the title, the rest its text. */
function callout(node: Extract<Node, { type: "blockquote" }>, media: MediaFn): { title: ReactNode; text: ReactNode } | null {
  const first = node.children[0];
  const head = first?.type === "paragraph" ? first.children[0] : undefined;
  const m = head?.type === "text" ? CALLOUT.exec(head.value) : null;
  if (first?.type !== "paragraph" || head?.type !== "text" || !m) return null;
  const line = [{ ...head, value: head.value.slice(m[0].length) }, ...first.children.slice(1)];
  const at = line.findIndex((n) => n.type === "break" || (n.type === "text" && n.value.includes("\n")));
  const title = at === -1 ? line : line.slice(0, at);
  const rest = at === -1 ? [] : line.slice(at + 1);
  const split = line[at];
  if (split?.type === "text") {
    const end = split.value.indexOf("\n");
    title.push({ ...split, value: split.value.slice(0, end) });
    rest.unshift({ ...split, value: split.value.slice(end + 1) });
  }
  const named = title.some((n) => n.type !== "text" || n.value.trim() !== "");
  return { title: named ? inlines(title, media) : kindLabel(m[1]!), text: rest.length > 0 ? <p>{inlines(rest, media)}</p> : null };
}

function block(node: Node, media: MediaFn, key: number, mark: Record<string, string>): ReactNode {
  const kids = (children: readonly Node[]) => children.map((c, i) => block(c, media, i, {}));
  switch (node.type) {
    case "paragraph":
      return <p key={key} {...mark}>{inlines(node.children, media)}</p>;
    case "heading": {
      const H = `h${node.depth}` as "h1";
      return <H key={key} {...mark}>{inlines(node.children, media)}</H>;
    }
    case "thematicBreak":
      return <hr key={key} {...mark} />;
    case "blockquote": {
      const c = callout(node, media);
      if (!c) return <blockquote key={key} {...mark}>{kids(node.children)}</blockquote>;
      return (
        <blockquote key={key} {...mark}>
          <p className="export-callout-title">{c.title}</p>
          {c.text}
          {kids(node.children.slice(1))}
        </blockquote>
      );
    }
    case "code":
      return <pre key={key} className="export-code" {...mark}><code>{node.value}</code></pre>;
    case "list": {
      const Tag = node.ordered ? "ol" : "ul";
      const tasks = node.children.some((i) => typeof i.checked === "boolean");
      return (
        <Tag key={key} className={tasks ? "export-tasks" : undefined} start={node.ordered && node.start != null && node.start !== 1 ? node.start : undefined} {...mark}>
          {node.children.map((item, i) => {
            const box = typeof item.checked === "boolean" ? (item.checked ? "☑ " : "☐ ") : null;
            const first = item.children[0];
            // The box goes on its text's line, so inside the paragraph.
            return (
              <li key={i}>
                {box && first?.type === "paragraph" ? <p>{box}{inlines(first.children, media)}</p> : <>{box}{kids(item.children.slice(0, 1))}</>}
                {kids(item.children.slice(1))}
              </li>
            );
          })}
        </Tag>
      );
    }
    case "table": {
      const [head, ...rows] = node.children;
      const cells = (row: typeof head, Cell: "th" | "td") => row!.children.map((c, i) => <Cell key={i} style={{ textAlign: node.align?.[i] ?? undefined }}>{inlines(c.children, media)}</Cell>);
      return (
        <table key={key} {...mark}>
          <thead><tr>{cells(head, "th")}</tr></thead>
          <tbody>{rows.map((r, i) => <tr key={i}>{cells(r, "td")}</tr>)}</tbody>
        </table>
      );
    }
    case "html":
      return <p key={key} {...mark}>{node.value}</p>;
    case "definition":
      return null;
    case "footnoteDefinition": {
      const first = node.children[0];
      // A picture alone stays a block of its own (measureBlocks), so the note's mark goes on a line before it.
      const opens = first?.type === "paragraph" && !onlyPictures(first.children);
      // Its parts are blocks of their own, so the pictures fit and cut an image or a table in it like any other.
      const note = { ...mark, "data-footnote": "" };
      return (
        <Fragment key={key}>
          <p {...note}>{`[${node.label ?? node.identifier}] `}{opens && inlines(first.children, media)}</p>
          {(opens ? node.children.slice(1) : node.children).map((c, i) => block(c, media, i, note))}
        </Fragment>
      );
    }
    default:
      return "value" in node && typeof node.value === "string" ? <p key={key} {...mark}>{node.value}</p> : null;
  }
}

/** Images and nothing else that shows (Markdown's, or `![[…]]` in text). */
function onlyPictures(nodes: readonly Node[]): boolean {
  let pictures = 0;
  const blank = (n: Node): boolean => {
    if (n.type === "image" || n.type === "imageReference") return ++pictures > 0;
    if (n.type === "text") {
      const links = [...n.value.matchAll(WIKILINK)].map(wikilink);
      pictures += links.length;
      return links.every((l) => l.image) && n.value.replace(WIKILINK, "").trim() === "";
    }
    return n.type === "break" || ("children" in n && n.children.every(blank));
  };
  return nodes.every(blank) && pictures > 0;
}

/** Short enough to stay on one printed page with the headings before it (a longer one would leave a big gap). */
const short = (n: Node) => n.position !== undefined && n.position.end.line - n.position.start.line < 20 && n.position.end.offset! - n.position.start.offset! <= 1500;

/** The blocks, with headings and the short block after them in one `.export-keep` (WebKit ignores `break-after: avoid`). */
function keepHeadings(nodes: readonly Node[], show: (n: Node, i: number) => ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  for (let i = 0; i < nodes.length; i++) {
    let next = i;
    while (nodes[next]?.type === "heading") next++;
    const after = nodes[next];
    if (next === i || !after || !short(after)) {
      out.push(show(nodes[i]!, i));
      continue;
    }
    out.push(<div key={`k${i}`} className="export-keep">{nodes.slice(i, next + 1).map((n, j) => show(n, i + j))}</div>);
    i = next;
  }
  return out;
}

interface TreeNode {
  type: string;
  children?: TreeNode[];
  value?: unknown;
  url?: unknown;
  identifier?: string;
}

function walk(node: TreeNode, visit: (n: TreeNode) => void) {
  visit(node);
  for (const child of node.children ?? []) walk(child, visit);
}

/** The page's tree, with links and images written by reference (`![Map][m]`) as plain ones. */
function parse(markdown: string) {
  const tree = parseMarkdownTree(markdown.slice(splitFrontmatter(markdown).bodyOffset));
  const urls = new Map<string, unknown>();
  walk(tree as TreeNode, (n) => {
    if (n.type === "definition" && !urls.has(n.identifier!)) urls.set(n.identifier!, n.url);
  });
  walk(tree as TreeNode, (n) => {
    if (n.type !== "linkReference" && n.type !== "imageReference") return;
    n.type = n.type === "linkReference" ? "link" : "image";
    n.url = urls.get(n.identifier!) ?? "";
  });
  return tree;
}

/**
 * Every image `src` the view asks `media` for (not the ones it loads directly), each once: what a page sent to another
 * window must carry with it (Export as PDF). Walks the same tree and the same wikilink rule as the view.
 */
export function imageSources(markdown: string): string[] {
  const found = new Set<string>();
  walk(parse(markdown) as TreeNode, (node) => {
    if (node.type === "image" && typeof node.url === "string") found.add(node.url);
    if (node.type === "text" && typeof node.value === "string") {
      for (const link of [...node.value.matchAll(WIKILINK)].map(wikilink)) if (link.image) found.add(link.target);
    }
  });
  return [...found].filter((src) => !DIRECT.test(src));
}

/**
 * A page as plain read-only DOM, from the repository's parser (`@thoth/content`, mdast). The share page's renderer
 * (apps/server) builds HTML strings for a browser reader and cannot be imported here, so this walks the same tree.
 */
export function ExportView({ page, theme, width }: { page: ExportPage; theme: "light" | "dark"; width: number }) {
  const tree = parse(page.markdown);
  const blocks = tree.children.filter((n) => n.type !== "definition");
  // As the share page does: a body that opens with its own h1 keeps it and needs no separate title heading.
  const opensWithTitle = blocks[0]?.type === "heading" && blocks[0].depth === 1;
  const mark = { "data-export-block": "" };
  return (
    <div className="export-view" data-theme={theme} style={{ width }}>
      {!opensWithTitle && <h1 {...mark}>{page.title}</h1>}
      {keepHeadings(blocks, (n, i) => block(n, page.media, i, mark))}
    </div>
  );
}
