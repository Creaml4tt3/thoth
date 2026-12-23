/**
 * HTML from another app, in the terms the schema reads (ADR-0069), Blocks mode only: bold, italic and strikethrough
 * written with `<b>`, `<i>`, `<del>` or a style, and list items with a checkbox. The schema itself knows only
 * `<strong>`, `<em>`, `<s>` and its own to-do markup.
 */
import { Extension } from "@tiptap/core";
import { listStart } from "@thoth/editor";
import type { TagParseRule } from "@tiptap/pm/model";
import { Plugin } from "@tiptap/pm/state";

/** How to-dos in pasted HTML are read: before the plain list's `ul` and `li`, and with their tick. */
export const TODO_RULES: Record<string, TagParseRule[]> = {
  taskList: [{ tag: 'ul[data-type="taskList"], ol[data-type="taskList"]', priority: 60, getAttrs: (el) => ({ ordered: el.tagName === "OL", start: listStart(el) }) }],
  taskItem: [{ tag: 'li[data-type="taskItem"]', priority: 60, getAttrs: (el) => ({ checked: el.dataset["checked"] === "true" }) }],
};

/** Moves what `el` holds into new elements, the first outermost; none of them takes `el` away and keeps its content. */
function rewrap(el: Element, tags: string[]): void {
  let nodes: Node[] = [...el.childNodes];
  for (const tag of [...tags].reverse()) {
    const outer = document.createElement(tag);
    outer.append(...nodes);
    nodes = [outer];
  }
  el.replaceWith(...nodes);
}

export function normalizeHtml(html: string): string {
  // A template keeps cells that stand alone (`<td>…`), which a document would drop, and runs nothing.
  const template = document.createElement("template");
  template.innerHTML = html;
  const { content } = template;
  // A code editor's colours: its bold and italic are the theme's, not the text's.
  const code = [...content.querySelectorAll<HTMLElement>("div, span")].some((el) => el.style.whiteSpace === "pre");
  for (const el of content.querySelectorAll<HTMLElement>(code ? "b, i, del, strike" : "b, i, del, strike, span[style]")) {
    const { fontWeight: weight, fontStyle: style, textDecorationLine: line, textDecoration: decoration } = el.style;
    // A title and a header cell are bold already.
    const heavy = weight === "" ? el.tagName === "B" : /^bold/.test(weight) || Number(weight) >= 600;
    const tags = [
      ...(heavy && !el.closest("h1, h2, h3, h4, h5, h6, th") ? ["strong"] : []),
      ...((style === "" ? el.tagName === "I" : style !== "normal") ? ["em"] : []),
      ...(/^(DEL|STRIKE)$/.test(el.tagName) || `${line} ${decoration}`.includes("line-through") ? ["s"] : []),
    ];
    if (tags.length > 0 || el.tagName !== "SPAN") rewrap(el, tags);
  }
  for (const box of content.querySelectorAll<HTMLInputElement>(':is(ul, ol) > li input[type="checkbox"]')) {
    const item = box.closest("li")!;
    item.dataset["type"] = "taskItem";
    item.dataset["checked"] = String(box.hasAttribute("checked"));
    item.parentElement!.dataset["type"] = "taskList";
    box.remove();
  }
  return template.innerHTML;
}

export const pasteHtmlExtension = () =>
  Extension.create({ name: "thothPasteHtml", addProseMirrorPlugins: () => [new Plugin({ props: { transformPastedHTML: normalizeHtml } })] });
