import { EditorSelection, type SelectionRange } from "@codemirror/state";
import type { Command, KeyBinding } from "@codemirror/view";
import type { Platform } from "../../keyboard/shortcuts.ts";
import { wordKey } from "../../keyboard/word-input.ts";
import { wordBoundary, wordDeleteRange, type WordDirection } from "../word-bounds.ts";

/** Where a word move from `range.head` lands, or null when the line there is not unspaced text. */
const target = (view: Parameters<Command>[0], range: SelectionRange, dir: WordDirection, platform: Platform): number | null => {
  const line = view.state.doc.lineAt(range.head);
  const at = wordBoundary(line.text, range.head - line.from, dir, platform);
  return at === null ? null : line.from + at;
};

const move = (dir: WordDirection, platform: Platform, extend: boolean): Command => (view) => {
  // A move without Shift collapses a selection: CodeMirror's own command does that, as for English.
  if (view.composing || (!extend && view.state.selection.ranges.some((r) => !r.empty))) return false;
  const targets = view.state.selection.ranges.map((r) => target(view, r, dir, platform));
  if (targets.some((t) => t === null)) return false;
  let i = 0;
  view.dispatch({
    selection: EditorSelection.create(view.state.selection.ranges.map((r) => extend ? EditorSelection.range(r.anchor, targets[i++]!) : EditorSelection.cursor(targets[i++]!))),
    scrollIntoView: true,
    userEvent: "select",
  });
  return true;
};

const remove = (dir: WordDirection, platform: Platform): Command => (view) => {
  // A selection is CodeMirror's to delete (and announce).
  if (view.composing || view.state.readOnly || view.state.selection.ranges.some((r) => !r.empty)) return false;
  const ranges = view.state.selection.ranges.map((r) => {
    const line = view.state.doc.lineAt(r.head);
    const range = wordDeleteRange(line.text, r.head - line.from, dir, platform);
    return range && { from: line.from + range[0], to: line.from + range[1] };
  });
  if (ranges.some((r) => r === null)) return false;
  let i = 0;
  view.dispatch(
    view.state.changeByRange(() => {
      const changes = ranges[i++]!;
      return { changes, range: EditorSelection.cursor(changes.from) };
    }),
    { scrollIntoView: true, userEvent: dir === "forward" ? "delete.forward" : "delete.backward" },
  );
  return true;
};

/**
 * Word moves and deletes for Thai and other unspaced text; any other text falls through to CodeMirror's own bindings.
 * One `any` binding, ahead of `defaultKeymap`, because a command never sees the key event: a key the input method
 * still owns (isComposing, or Safari's keyCode 229) must reach it untouched (`wordKey` declines those).
 */
export function plainWordKeymap(platform: Platform): KeyBinding[] {
  return [
    {
      any: (view, event) => {
        const key = wordKey(event, platform);
        if (!key) return false;
        if (key.deleting) return !event.shiftKey && remove(key.dir, platform)(view);
        return move(key.dir, platform, event.shiftKey)(view);
      },
    },
  ];
}
