/**
 * Word moves and deletes for Thai and other unspaced text in Blocks mode, the same keys as Plain's `plainWordKeymap`
 * (mac: Option, elsewhere: Ctrl). The browser has no word list for these scripts. Any other text, and the edge of the
 * text run (an atom, a hard break or the block's end), falls through to the browser's own move.
 */
import { Extension } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Platform } from "../keyboard/shortcuts.ts";
import { wordBoundary, type WordDirection } from "./word-bounds.ts";

/** Where a word move from `head` lands as a document position, or null to leave the move to the browser. */
function target(view: EditorView, head: number, dir: WordDirection, platform: Platform): number | null {
  const $head = view.state.doc.resolve(head);
  const block = $head.parent;
  if (!block.isTextblock || block.type.spec.code) return null;
  // Runs of text across mark edges; an atom or a hard break ends one. `positions` holds the doc position of each UTF-16 unit, plus the run's end.
  const runs: { text: string; positions: number[] }[] = [];
  let open = false;
  block.forEach((child, offset) => {
    const pos = $head.start() + offset;
    if (!child.isText) {
      open = false;
      return;
    }
    if (!open) runs.push({ text: "", positions: [] });
    open = true;
    const run = runs[runs.length - 1]!;
    run.positions.pop(); // the previous node's end is this node's first position
    for (let k = 0; k <= child.text!.length; k++) run.positions.push(pos + k);
    run.text += child.text!;
  });
  const run = runs.find((r) => r.positions.includes(head));
  if (!run) return null;
  const at = wordBoundary(run.text, run.positions.indexOf(head), dir, platform);
  return at === null ? null : run.positions[at]!;
}

const move = (dir: WordDirection, platform: Platform, extend: boolean) => (view: EditorView): boolean => {
  if (view.composing) return false;
  const { selection, doc } = view.state;
  if (!(selection instanceof TextSelection)) return false;
  const to = target(view, selection.head, dir, platform);
  if (to === null) return false;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, extend ? selection.anchor : to, to)).scrollIntoView());
  return true;
};

const remove = (dir: WordDirection, platform: Platform) => (view: EditorView): boolean => {
  const { selection } = view.state;
  if (view.composing || !view.editable || !selection.empty || !(selection instanceof TextSelection)) return false;
  const to = target(view, selection.head, dir, platform);
  if (to === null) return false;
  view.dispatch(view.state.tr.delete(Math.min(to, selection.head), Math.max(to, selection.head)).scrollIntoView());
  return true;
};

export function wordKeysExtension(platform: Platform) {
  return Extension.create({
    name: "thothWordKeys",
    addKeyboardShortcuts() {
      const mod = platform === "mac" ? "Alt" : "Ctrl";
      const run = (f: (view: EditorView) => boolean) => () => f(this.editor.view);
      return {
        [`${mod}-ArrowLeft`]: run(move("backward", platform, false)),
        [`${mod}-ArrowRight`]: run(move("forward", platform, false)),
        [`Shift-${mod}-ArrowLeft`]: run(move("backward", platform, true)),
        [`Shift-${mod}-ArrowRight`]: run(move("forward", platform, true)),
        [`${mod}-Backspace`]: run(remove("backward", platform)),
        [`${mod}-Delete`]: run(remove("forward", platform)),
      };
    },
  });
}
