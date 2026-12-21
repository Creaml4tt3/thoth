import { parseMarkdownTree, splitFrontmatter } from "@thoth/content";
import { useEffect, useState, type ReactNode } from "react";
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
const SAFE_LINK = /^(https?:\/\/|mailto:)/i;

function Picture({ src, alt, media }: { src: string; alt: string; media: MediaFn }) {
  const [url, setUrl] = useState<string | null | undefined>(DIRECT.test(src) ? src : undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (DIRECT.test(src)) return;
    let live = true;
    media(src).then(
      (u) => live && setUrl(u),
      () => live && setUrl(null),
    );
    return () => {
      live = false;
    };
  }, [src, media]);
  if (url && !failed) return <img src={url} alt={alt} onError={() => setFailed(true)} />;
  return (
    <span className="export-image-placeholder" role="img" aria-label={alt} data-export-pending={url === undefined ? "" : undefined}>
      {alt}
    </span>
  );
}

function inlines(nodes: readonly Phrasing[], media: MediaFn): ReactNode {
  return nodes.map((n, i) => {
    const kids = "children" in n ? inlines(n.children as Phrasing[], media) : null;
    switch (n.type) {
      case "text":
        return n.value;
      case "emphasis":
        return <em key={i}>{kids}</em>;
      case "strong":
        return <strong key={i}>{kids}</strong>;
      case "delete":
        return <del key={i}>{kids}</del>;
      case "inlineCode":
        return <code key={i}>{n.value}</code>;
      case "break":
        return <br key={i} />;
      case "link":
        return SAFE_LINK.test(n.url) ? <a key={i} href={n.url}>{kids}</a> : <span key={i}>{kids}</span>;
      case "image":
        return <Picture key={i} src={n.url} alt={n.alt ?? ""} media={media} />;
      default:
        return "value" in n && typeof n.value === "string" ? n.value : kids;
    }
  });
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
    case "blockquote":
      return <blockquote key={key} {...mark}>{kids(node.children)}</blockquote>;
    case "code":
      return <pre key={key} className="export-code" {...mark}><code>{node.value}</code></pre>;
    case "list": {
      const Tag = node.ordered ? "ol" : "ul";
      const tasks = node.children.some((i) => typeof i.checked === "boolean");
      return (
        <Tag key={key} className={tasks ? "export-tasks" : undefined} {...mark}>
          {node.children.map((item, i) => (
            <li key={i}>
              {typeof item.checked === "boolean" ? (item.checked ? "☑ " : "☐ ") : null}
              {kids(item.children)}
            </li>
          ))}
        </Tag>
      );
    }
    case "table": {
      const [head, ...rows] = node.children;
      const cells = (row: typeof head, Cell: "th" | "td") => row!.children.map((c, i) => <Cell key={i}>{inlines(c.children, media)}</Cell>);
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
    case "footnoteDefinition":
      return null;
    default:
      return "value" in node && typeof node.value === "string" ? <p key={key} {...mark}>{node.value}</p> : null;
  }
}

/**
 * A page as plain read-only DOM, from the repository's parser (`@thoth/content`, mdast). The share page's renderer
 * (apps/server) builds HTML strings for a browser reader and cannot be imported here, so this walks the same tree.
 */
export function ExportView({ page, theme, width }: { page: ExportPage; theme: "light" | "dark"; width: number }) {
  const tree = parseMarkdownTree(page.markdown.slice(splitFrontmatter(page.markdown).bodyOffset));
  const blocks = tree.children.filter((n) => n.type !== "definition" && n.type !== "footnoteDefinition");
  // The title is the page's h1; a leading level-1 heading in the body would repeat it.
  const body = blocks[0]?.type === "heading" && blocks[0].depth === 1 ? blocks.slice(1) : blocks;
  const mark = { "data-export-block": "" };
  return (
    <div className="export-view" data-theme={theme} style={{ width }}>
      <h1 {...mark}>{page.title}</h1>
      {body.map((n, i) => block(n, page.media, i, mark))}
    </div>
  );
}
