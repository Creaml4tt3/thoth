/**
 * A selection carried across a mode switch (Blocks and Plain) or a remount (a tab left and come back to). Plain mode is
 * the page's Markdown, so its offsets are the common measure; a Blocks position is mapped to one by serializing the
 * document up to it and seeing how far that text agrees with the whole page's. Inside a block that is still written as
 * it was read this is exact; inside one Blocks writes differently (a `*` bullet it would write `-`) it is that block's start.
 */
import type { JSONContent } from "@tiptap/core";
import { Fragment, Slice, type Node } from "@tiptap/pm/model";
import { docToMarkdown } from "@thoth/editor";

/** Where the selection is, as offsets in the page's Markdown (what `markdown()` returns); `pm` is Blocks' own selection (its JSON). */
export interface Caret {
  anchor: number;
  head: number;
  pm?: unknown;
  /** On the empty line after the page's text, which has no Markdown in Blocks: `restore` makes it again. */
  line?: boolean;
}

function agreed(a: string, b: string): number {
  const n = Math.min(a.length, b.length);
  let i = 0;
  while (i < n && a.charCodeAt(i) === b.charCodeAt(i)) i++;
  return i;
}

/** Put where the cut is, so the text agrees up to it even in a block that ends there (an empty one has no Markdown). */
const MARK = "\uFFFF";

/** The offset in `text` (the doc's Markdown, with `frontmatter`) of position `pos` of `doc`. */
export function markdownOffset(doc: Node, pos: number, text: string, frontmatter: string): number {
  const upTo = (at: number) => {
    const cut = doc.cut(0, at);
    const marked = cut.resolve(at).parent.inlineContent ? cut.replace(at, at, new Slice(Fragment.from(doc.type.schema.text(MARK)), 0, 0)) : cut;
    return agreed(docToMarkdown(marked.toJSON() as JSONContent, { frontmatter, verify: false }), text);
  };
  const at = Math.max(0, Math.min(pos, doc.content.size));
  try {
    return upTo(at);
  } catch {
    // A block cut in two that cannot be written (a table's half): the top-level block's start.
    const $at = doc.resolve(at);
    return upTo($at.depth > 0 ? $at.before(1) : at);
  }
}

/** The position of `doc` that `markdownOffset` maps to `offset`, or the last one before it (this takes `markdownOffset` to never go back). */
export function docPosition(doc: Node, offset: number, text: string, frontmatter: string): number {
  let lo = 0;
  let hi = doc.content.size;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (markdownOffset(doc, mid, text, frontmatter) <= offset) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
