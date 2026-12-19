import { EditorSelection, type SelectionRange } from "@codemirror/state";
import type { Command, KeyBinding } from "@codemirror/view";
import type { Platform } from "../../keyboard/shortcuts.ts";
import { wordBoundary, type WordDirection } from "../word-bounds.ts";

/** Where a word move from `range.head` lands, or null when the line there is not unspaced text. */
const target = (view: Parameters<Command>[0], range: SelectionRange, dir: WordDirection, platform: Platform): number | null => {
  const line = view.state.doc.lineAt(range.head);
  const at = wordBoundary(line.text, range.head - line.from, dir, platform);
  return at === null ? null : line.from + at;
};

const move = (dir: WordDirection, platform: Platform, extend: boolean): Command => (view) => {
  if (view.composing) return false;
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
  if (view.composing || view.state.readOnly) return false;
  const targets = view.state.selection.ranges.map((r) => (r.empty ? target(view, r, dir, platform) : r.head));
  if (targets.some((t) => t === null)) return false;
  let i = 0;
  view.dispatch(
    view.state.changeByRange((r) => {
      const to = targets[i++]!;
      // A selection is deleted as it is; an empty range deletes up to the word boundary.
      const start = r.empty ? Math.min(r.head, to) : r.from;
      const end = r.empty ? Math.max(r.head, to) : r.to;
      return { changes: { from: start, to: end }, range: EditorSelection.cursor(start) };
    }),
    { scrollIntoView: true, userEvent: dir === "forward" ? "delete.forward" : "delete.backward" },
  );
  return true;
};

/** Word moves and deletes for Thai and other unspaced text; any other text falls through to CodeMirror's own bindings. */
export function plainWordKeymap(platform: Platform): KeyBinding[] {
  const mod = platform === "mac" ? "Alt" : "Ctrl";
  return [
    { key: `${mod}-ArrowLeft`, run: move("backward", platform, false), shift: move("backward", platform, true) },
    { key: `${mod}-ArrowRight`, run: move("forward", platform, false), shift: move("forward", platform, true) },
    { key: `${mod}-Backspace`, run: remove("backward", platform) },
    { key: `${mod}-Delete`, run: remove("forward", platform) },
  ];
}
