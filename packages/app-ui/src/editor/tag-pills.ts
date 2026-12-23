/**
 * `#tags` show as soft pills in Blocks mode (ADR-0069), by the rule the index reads them with. Only how the text looks:
 * the document and the file do not change.
 */
import { Extension } from "@tiptap/core";
import type { Node as PMNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { INLINE_TAG } from "@thoth/content";

/** An address as the index reads one, `http://localhost` too: a `#` in it is not a tag. */
const ADDRESS = /(?:(?<![a-z])https?:\/\/|(?<![^\s*_~([\]])www\.)[^\s<]+/gi;

const key = new PluginKey<DecorationSet>("thothTagPills");

/** The tags in the text blocks that `from` to `to` touches. */
function tagsIn(doc: PMNode, from: number, to: number): Decoration[] {
  const out: Decoration[] = [];
  doc.nodesBetween(from, to, (block, pos) => {
    if (!block.isTextblock) return true;
    if (block.type.spec.code) return false;
    // Each run of text by itself, as the index reads it: `**#a**b` is the tag `a`.
    block.forEach((node, offset) => {
      if (!node.text?.includes("#") || node.marks.some((m) => m.type.name === "inlineCode" || m.type.name === "link")) return;
      const at = pos + 1 + offset;
      const urls = [...node.text.matchAll(ADDRESS)].map((m) => ({ from: m.index, to: m.index + m[0].length }));
      let next = 0;
      for (const m of node.text.matchAll(INLINE_TAG)) {
        while (next < urls.length && urls[next]!.to <= m.index) next++;
        if (!(urls[next] && urls[next]!.from <= m.index)) out.push(Decoration.inline(at + m.index, at + m.index + m[0].length, { class: "tag-pill" }));
      }
    });
    return false;
  });
  return out;
}

export const tagPillsExtension = () =>
  Extension.create({
    name: "thothTagPills",
    addProseMirrorPlugins: () => [
      new Plugin<DecorationSet>({
        key,
        state: {
          init: (_, { doc }) => DecorationSet.create(doc, tagsIn(doc, 0, doc.content.size)),
          apply(tr, old) {
            if (!tr.docChanged) return old;
            let [from, to] = [Infinity, -Infinity];
            tr.mapping.maps.forEach((map, i) =>
              map.forEach((_a, _b, start, end) => {
                const rest = tr.mapping.slice(i + 1);
                from = Math.min(from, rest.map(start, -1));
                to = Math.max(to, rest.map(end, 1));
              }),
            );
            // A mark (code, a link) changes no position, so its steps give no range.
            for (const step of tr.steps) if ("mark" in step) [from, to] = [Math.min(from, tr.mapping.map((step as unknown as { from: number }).from, -1)), Math.max(to, tr.mapping.map((step as unknown as { to: number }).to))];
            if (from > to) return old.map(tr.mapping, tr.doc);
            const $from = tr.doc.resolve(from);
            const $to = tr.doc.resolve(Math.min(to, tr.doc.content.size));
            [from, to] = [$from.depth ? $from.start() : from, $to.depth ? $to.end() : to];
            const next = old.map(tr.mapping, tr.doc);
            return next.remove(next.find(from, to)).add(tr.doc, tagsIn(tr.doc, from, to));
          },
        },
        props: { decorations: (state) => key.getState(state) },
      }),
    ],
  });
