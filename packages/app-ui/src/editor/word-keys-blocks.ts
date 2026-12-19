/**
 * Word moves and deletes for Thai and other unspaced text in Blocks mode, the same keys as Plain's `plainWordKeymap`
 * (mac: Option, elsewhere: Ctrl). The browser has no word list for these scripts. Any other text, and the edge of the
 * text run (an atom, a hard break or the block's end), falls through to the browser's own move.
 */
import { Extension } from "@tiptap/core";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import type { Platform } from "../keyboard/shortcuts.ts";
import { wordKey } from "../keyboard/word-input.ts";
import { wordBoundary, wordDeleteRange, type WordDirection } from "./word-bounds.ts";

/** The run of text around `head` and the caret's offset in it, or null outside plain text. */
function runAt(view: EditorView, head: number): { text: string; positions: number[]; at: number } | null {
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
  return run ? { ...run, at: run.positions.indexOf(head) } : null;
}

/** Where a word move from `head` lands as a document position, or null to leave the move to the browser. */
function target(view: EditorView, head: number, dir: WordDirection, platform: Platform): number | null {
  const run = runAt(view, head);
  const at = run ? wordBoundary(run.text, run.at, dir, platform) : null;
  return run && at !== null ? run.positions[at]! : null;
}

const move = (dir: WordDirection, platform: Platform, extend: boolean) => (view: EditorView): boolean => {
  if (view.composing) return false;
  const { selection, doc } = view.state;
  // A move without Shift collapses a selection: the browser's own move does that.
  if (!(selection instanceof TextSelection) || (!extend && !selection.empty)) return false;
  const to = target(view, selection.head, dir, platform);
  if (to === null) return false;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, extend ? selection.anchor : to, to)).scrollIntoView());
  return true;
};

const remove = (dir: WordDirection, platform: Platform) => (view: EditorView): boolean => {
  const { selection } = view.state;
  if (view.composing || !view.editable || !selection.empty || !(selection instanceof TextSelection)) return false;
  const run = runAt(view, selection.head);
  const range = run ? wordDeleteRange(run.text, run.at, dir, platform) : null;
  if (!run || !range) return false;
  view.dispatch(view.state.tr.delete(run.positions[range[0]]!, run.positions[range[1]]!).scrollIntoView());
  return true;
};

export function wordKeysExtension(platform: Platform) {
  return Extension.create({
    name: "thothWordKeys",
    addProseMirrorPlugins() {
      return [
        new Plugin({
          props: {
            // A plugin, not keyboard shortcuts, to see the event: an IME can own a key before `view.composing` turns on.
            handleKeyDown(view, event) {
              const key = view.composing ? null : wordKey(event, platform);
              if (!key) return false;
              if (key.deleting) return !event.shiftKey && remove(key.dir, platform)(view);
              return move(key.dir, platform, event.shiftKey)(view);
            },
          },
        }),
      ];
    },
  });
}
