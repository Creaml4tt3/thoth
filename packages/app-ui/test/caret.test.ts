import { describe, expect, it } from "vitest";
import { Node } from "@tiptap/pm/model";
import { getSchema } from "@tiptap/core";
import { docToMarkdown, markdownToDoc } from "@thoth/editor";
import { createEditorContext } from "../src/editor/context.ts";
import { createEditorExtensions } from "../src/editor/extensions.ts";
import { docPosition, markdownOffset } from "../src/editor/caret.ts";

const ctx = createEditorContext({ lookup: () => ({}) as never, suggester: () => ({}) as never, openPage: () => {} } as never);
const schema = getSchema(createEditorExtensions(ctx));

function page(source: string) {
  const { doc, frontmatter } = markdownToDoc(source);
  const node = Node.fromJSON(schema, doc);
  const text = docToMarkdown(doc, { frontmatter });
  return { node, frontmatter, text };
}

/** The position just after the first `needle` in the doc's text. */
function after(node: Node, needle: string): number {
  let found = -1;
  node.descendants((child, pos) => {
    if (found >= 0 || !child.isText) return found < 0;
    const at = child.text!.indexOf(needle);
    if (at >= 0) found = pos + at + needle.length;
    return false;
  });
  if (found < 0) throw new Error(`no ${needle}`);
  return found;
}

describe("a Blocks position and its Markdown offset", () => {
  const source = "---\nthoth_id: 1\n---\n# Title\n\nFirst para.\n\nSecond **bold** para here.\n\n- one\n- two\n";

  it("maps a caret mid-paragraph, inside and after a mark, and in a list, both ways", () => {
    const { node, frontmatter, text } = page(source);
    for (const needle of ["Fir", "Sec", "bold", " para h", "tw"]) {
      const pos = after(node, needle);
      const offset = markdownOffset(node, pos, text, frontmatter);
      expect(text.slice(0, offset).replace(/\*\*/g, "").endsWith(needle)).toBe(true);
      expect(docPosition(node, offset, text, frontmatter)).toBe(pos);
    }
    // Inside the bold text, the offset is inside its markers.
    expect(text.slice(0, markdownOffset(node, after(node, "bo"), text, frontmatter))).toMatch(/Second \*\*bo$/);
  });

  it("maps the start of a line to the start of its block", () => {
    const { node, frontmatter, text } = page(source);
    const offset = text.indexOf("Second");
    const pos = docPosition(node, offset, text, frontmatter);
    expect(node.resolve(pos).parentOffset).toBe(0);
    expect(node.resolve(pos).parent.textContent).toBe("Second bold para here.");
    expect(markdownOffset(node, pos, text, frontmatter)).toBe(offset);
  });

  it("falls back to the block's start where Blocks writes the block differently, never to the page's", () => {
    const { node, frontmatter, text } = page("# T\n\n* star   bullet\n");
    const offset = markdownOffset(node, after(node, "star"), text, frontmatter);
    expect(offset).toBeGreaterThanOrEqual(text.indexOf("*"));
    expect(offset).toBeLessThanOrEqual(text.indexOf("star") + 4);
  });

  it("keeps the ends", () => {
    const { node, frontmatter, text } = page(source);
    expect(markdownOffset(node, 0, text, frontmatter)).toBeLessThanOrEqual(text.indexOf("#"));
    expect(docPosition(node, text.length, text, frontmatter)).toBeGreaterThan(node.content.size - 4);
    expect(docPosition(node, 0, text, frontmatter)).toBe(0);
  });
});
