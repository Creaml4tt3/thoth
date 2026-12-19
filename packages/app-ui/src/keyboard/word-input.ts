import type { Platform } from "./shortcuts.ts";
import { wordBoundary, wordDeleteRange, type WordDirection } from "../editor/word-bounds.ts";

/** For an <input>'s keydown: handles a word move or delete inside unspaced text and returns true, else false. */
export function handleWordKey(event: KeyboardEvent | React.KeyboardEvent<HTMLInputElement>, input: HTMLInputElement, platform: Platform): boolean {
  const mod = platform === "mac" ? event.altKey && !event.ctrlKey : event.ctrlKey && !event.altKey;
  if (!mod || event.metaKey) return false;
  if (("nativeEvent" in event ? event.nativeEvent : event).isComposing) return false;
  const dir: WordDirection | null = event.key === "ArrowLeft" || event.key === "Backspace" ? "backward" : event.key === "ArrowRight" || event.key === "Delete" ? "forward" : null;
  if (!dir) return false;
  const start = input.selectionStart ?? 0;
  const end = input.selectionEnd ?? start;
  const backwardSel = input.selectionDirection === "backward";
  const head = backwardSel ? start : end;
  const deleting = event.key === "Backspace" || event.key === "Delete";
  if (deleting) {
    if (start !== end) return false;
    const range = wordDeleteRange(input.value, start, dir, platform);
    if (!range) return false;
    event.preventDefault();
    input.setRangeText("", range[0], range[1], "end");
    input.dispatchEvent(new Event("input", { bubbles: true }));
    return true;
  }
  const at = wordBoundary(input.value, head, dir, platform);
  if (at === null) return false;
  event.preventDefault();
  if (event.shiftKey) {
    const anchor = backwardSel ? end : start;
    input.setSelectionRange(Math.min(anchor, at), Math.max(anchor, at), at < anchor ? "backward" : "forward");
  } else {
    input.setSelectionRange(at, at);
  }
  return true;
}
